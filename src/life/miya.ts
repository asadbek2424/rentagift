/**
 * MIYA SERVERI — bosh sahifadagi 3D miya uchun (hammasi login bilan: /api/*).
 *  GET  /api/miya               xotiralar va holat
 *  GET  /api/miya/events        SSE {type, data}: command, recall, thinking, tool, answer, memory_add, memory_delete, approval, error, paused, idle
 *                               (qo'shimcha: via, device, devices, live — bot/chat/telefondagi javob, approvals, inner, control, event, flow, skill)
 *  POST /api/miya/ask {q}       buyruq → Core'da bajariladi; javob SSE «answer» bilan keladi
 *  GET  /api/miya/answer?id=    (aloqa uzilgan bo'lsa) javobni so'rab olish
 *  GET  /api/miya/item?id=      yozuvning to'liq matni; POST /api/miya/item — tahrir; POST /api/miya/item/delete — o'chirish
 *  GET|POST /api/miya/control   panel: to'xtatish, davom ettirish, bekor qilish, limit, tarix
 *  GET|POST /api/miya/persona   shaxsiyat fayllari
 */
import type http from "node:http";
import fs from "node:fs";
import { InputFile, type Bot } from "grammy";
import { sql } from "../db.js";
import { bus, type AresEvent, type SceneEvent } from "../events.js";
import { api, apiRaw, HttpError } from "../server.js";
import { isAuthed } from "../auth.js";
import { audit } from "../security/audit.js";
import { forgetNode } from "../neural/graph.js";
import { chatContext, getChatSession, markSeen, quietly, remember, saveChatSession } from "../chat/context.js";
import type { createCore } from "../core.js";
import { collect, findFile, type Item } from "./items.js";
import { budget, currentFault, currentStep, isPaused, setLimit, type Step } from "./control.js";
import { noteChange } from "./recall.js";
import { deviceList } from "../devices/index.js";
import { healthAll } from "../neural/health.js";
import { isStop, stopEverything } from "./stop.js";
import { shareRun } from "../chat/chat.js";
import { answerApproval, listApprovals, type Approval } from "./approval.js";
import { inner } from "./inner.js";
import { lastReflection } from "./reflect.js";
import { readSelf } from "./self.js";
import { toHole } from "./hole.js";
import { newProject, openProject, registerScenes, sceneOf } from "./scenes.js";
import { readPersona, savePersona, type Name } from "./persona.js";

type Core = ReturnType<typeof createCore>;

// ---------------------------------------------------------------- jonli oqim (SSE)
const clients = new Map<http.ServerResponse, http.IncomingMessage>();
const send = (type: string, data: unknown) => {
  const s = `data: ${JSON.stringify({ type, data })}\n\n`;
  for (const res of clients.keys()) res.write(s);
};
const thinking = new Map<string, number>();
const later = new Set<string>(); // egasi «Keyinroq» degan ruxsatlar: panelda turadi, yurakni sariq qilmaydi
let waiting: Approval[] = [];
let lastActive = Date.now();
export type Brain = { state: "error" | "approval" | "paused" | "thinking" | "idle"; text: string; last: number };
/** Muhimlik tartibi: xato → ruxsat → to'xtatilgan → o'ylash → kutish */
export function brainState(): Brain {
  for (const [k, t] of thinking) if (Date.now() - t > 40 * 60_000) thinking.delete(k); // tugash xabari yo'qolgan bo'lsa
  const f = currentFault();
  const ask = waiting.find((a) => !later.has(a.id));
  const busy = thinking.size > 0;
  const mk = (state: Brain["state"], text = "") => ({ state, text, last: lastActive });
  if (f && (f.sticky || !thinking.has("core"))) return mk("error", f.text);
  if (ask) return mk("approval", ask.title);
  if (isPaused() && !thinking.has("core")) return mk("paused", "To'xtatilgan");
  return busy ? mk("thinking", currentStep()?.text ?? "") : mk("idle");
}
let lastState = "";
function pushState() {
  const b = brainState();
  const s = b.state + b.text;
  if (s === lastState) return;
  lastState = s;
  send(b.state, { text: b.text, last: b.last }); // error | approval | paused | thinking | idle
}
async function pushApprovals() {
  waiting = await listApprovals().catch(() => waiting);
  for (const id of later) if (!waiting.some((a) => a.id === id)) later.delete(id);
  send("approvals", waiting);
  pushState();
}

/** Bazadagi o'zgarish → faqat yangi/yangilangan yozuvlar yuboriladi (kimdir qarab turgan bo'lsa) */
let since = new Date();
let timer: NodeJS.Timeout | null = null;
function changed(ms = 900) {
  if (!clients.size || timer) return;
  timer = setTimeout(async () => {
    timer = null;
    const from = since;
    since = new Date();
    send("scene_changed", null); // ochiq turgan sahna ma'lumotini yangilaydi
    for (const m of (await collect(from).catch(() => [] as Item[])).slice(0, 40)) send("memory_add", m);
  }, ms);
}

let lastLive = "";
function listen() {
  bus.on("scenes", () => send("scene_changed", null));
  bus.on("work", (id: number | null) => send("scene_work", id)); // ARES shu loyihada ishlayapti
  bus.on("event", (e: AresEvent) => {
    send("event", { kind: e.kind, from: e.from, to: e.to, text: e.text, status: e.status, chatId: e.chatId });
    changed();
  });
  bus.on("scene", (s: SceneEvent) => {
    if (s.type !== "ai_thinking") return;
    if (s.active) thinking.set(s.agent, Date.now());
    else thinking.delete(s.agent);
    pushState();
    if (!s.active) changed();
  });
  bus.on("step", (st: Step | null) => {
    if (st) lastActive = Date.now();
    if (st?.phase === "tushunish") send("command", { text: st.text });
    if (st?.phase === "bajarish") send("tool", { text: st.text });
    pushState();
  });
  bus.on("via", (v: unknown) => send("via", v)); // buyruq qayerdan keldi
  bus.on("device", (d: unknown) => clients.size && send("device", d));
  let dt: NodeJS.Timeout | null = null;
  const pushDevices = () => void (dt ??= setTimeout(() => ((dt = null), void shapes().then((l) => send("devices", l)).catch(() => {})), 150));
  bus.on("devices", pushDevices);
  bus.on("health", (h: { service: string }) => h.service === "telegram" && botUp() !== shownBot && pushDevices());
  bus.on("live", (a: any) => {
    // botda, telefonda yoki chatda «loyihalarimni ko'rsat» desa, ochiq turgan sahifa sahnani ochadi
    const k = `${a.via}:${a.key}`;
    if (k !== lastLive) {
      lastLive = k;
      const s = a.via === "miya" ? null : sceneOf(String(a.q ?? ""));
      if (s) send("scene_open", s);
    }
    send("live", { ...a, text: flat(a.text) });
  }); // bot, sayt chati va telefondagi ish javobi ham miyada
  bus.on("inner", () => send("inner", inner()));
  bus.on("approval", () => void pushApprovals());
  bus.on("fault", () => (pushState(), setTimeout(pushState, 8100).unref?.()));
  bus.on("control", () => (pushState(), void control().then((c) => send("control", c)).catch(() => {})));
  bus.on("miya", (m: { ids: string[] }) => m.ids.length && send("recall", m.ids));
  bus.on("tool", (t: { agent: string; phase: string }) => (send("flow", { agent: t.agent, phase: t.phase }), t.phase === "ok" && changed(1500)));
  bus.on("graph", (g: any) => {
    const id = g.op === "pulse" && g.path.find((x: string) => x.startsWith("skill:"));
    if (id) send("skill", id);
    if (g.op === "gone") send("memory_delete", [g.id]);
  });
  void pushApprovals();
  setInterval(() => void pushApprovals(), 10 * 60_000).unref?.(); // eskirgan rejalar ro'yxatdan chiqadi
  setInterval(async () => {
    for (const [res, req] of clients) (await isAuthed(req).catch(() => false)) ? res.write(": ping\n\n") : res.end(); // chiqib ketgan qurilma — oqim yopiladi
  }, 25_000).unref?.();
}

// ---------------------------------------------------------------- yozuvlarni tahrirlash / o'chirish
type Raw = { title: string; text: string; edit: boolean; remove: boolean };
const T: Record<string, { get: string; set?: string; del: string; node?: string }> = {
  memory: { get: `SELECT title, content AS text FROM memory WHERE id=$1`, set: `UPDATE memory SET title=$2, content=$3, source='qo''lda', updated_at=now() WHERE id=$1 RETURNING id`, del: toHole("egasi o'chirdi"), node: "memory" },
  rule: { get: `SELECT '' AS title, content AS text FROM jarvis_rules WHERE id=$1::int`, set: `UPDATE jarvis_rules SET content=$3, created_at=now() WHERE id=$1::int AND $2::text IS NOT NULL RETURNING id`, del: `DELETE FROM jarvis_rules WHERE id=$1::int RETURNING content AS title` },
  task: { get: `SELECT '' AS title, text FROM tasks WHERE id=$1::int`, set: `UPDATE tasks SET text=$3 WHERE id=$1::int AND $2::text IS NOT NULL RETURNING id`, del: `DELETE FROM tasks WHERE id=$1::int RETURNING text AS title`, node: "task" },
  eslatma: { get: `SELECT '' AS title, text FROM reminders WHERE id=$1`, set: `UPDATE reminders SET text=$3 WHERE id=$1 AND $2::text IS NOT NULL RETURNING id`, del: `DELETE FROM reminders WHERE id=$1 RETURNING text AS title` },
  maqsad: { get: `SELECT title, coalesce(why,'') AS text FROM mind_goals WHERE id=$1::int`, set: `UPDATE mind_goals SET title=$2, why=$3, updated_at=now() WHERE id=$1::int RETURNING id`, del: `DELETE FROM mind_goals WHERE id=$1::int RETURNING title` },
  ong: { get: `SELECT 'O''y' AS title, summary AS text FROM mind_journal WHERE id=$1::int`, del: `DELETE FROM mind_journal WHERE id=$1::int RETURNING left(summary,80) AS title` },
  tajriba: { get: `SELECT '' AS title, next AS text FROM reflections WHERE id=$1::int`, set: `UPDATE reflections SET next=$3, at=now() WHERE id=$1::int AND $2::text IS NOT NULL RETURNING id`, del: `DELETE FROM reflections WHERE id=$1::int RETURNING task AS title` },
  conv: { get: `SELECT title, '' AS text FROM chat_conversations WHERE id=$1::int`, del: `DELETE FROM chat_conversations WHERE id=$1::int RETURNING title` },
  contact: { get: `SELECT coalesce(name, username, 'Suhbat') AS title, '' AS text FROM contacts WHERE chat_id=$1::bigint`, del: `WITH d AS (DELETE FROM messages WHERE chat_id=$1::bigint) SELECT coalesce(name, username, 'Suhbat') AS title FROM contacts WHERE chat_id=$1::bigint` },
  group: { get: `SELECT coalesce(title,'Guruh') AS title, '' AS text FROM groups WHERE chat_id=$1::bigint`, del: `WITH d AS (DELETE FROM group_messages WHERE chat_id=$1::bigint) SELECT coalesce(title,'Guruh') AS title FROM groups WHERE chat_id=$1::bigint` },
  file: { get: `SELECT name AS title, '' AS text FROM chat_files WHERE id=$1::int`, del: `DELETE FROM chat_files WHERE id=$1::int RETURNING name AS title` },
};
const parse = (id: unknown) => {
  const [, kind, key] = /^([a-z]+):(.{1,300})$/s.exec(String(id ?? "")) ?? [];
  return { kind, key };
};
const NUM = new Set(["tajriba", "rule", "task", "maqsad", "ong", "conv", "contact", "group", "file"]);
const table = (kind?: string, key?: string) => (kind && key && T[kind] && (!NUM.has(kind) || /^-?\d{1,19}$/.test(key)) ? T[kind] : null);

export async function readItem(id: string): Promise<Raw> {
  const { kind, key } = parse(id);
  if (kind === "out") {
    const f = findFile(id);
    if (!f || !fs.existsSync(f)) throw new HttpError(404, "Fayl topilmadi");
    return { title: key!.split("/").pop()!, text: "", edit: false, remove: true };
  }
  const t = table(kind, key);
  if (!t) return { title: "", text: "", edit: false, remove: false };
  const [r] = await sql(t.get, [key]);
  if (!r) throw new HttpError(404, "Yozuv topilmadi");
  return { title: r.title, text: r.text, edit: Boolean(t.set), remove: true };
}
export async function editItem(id: string, title: string, text: string): Promise<Item | null> {
  const { kind, key } = parse(id);
  const t = table(kind, key);
  if (!t?.set) throw new HttpError(400, "Bu yozuvni tahrirlab bo'lmaydi");
  const old = await readItem(id);
  title = title.trim().slice(0, 120);
  text = text.trim().slice(0, 8000);
  if (!text || (old.title && !title)) throw new HttpError(400, "Bo'sh qoldirib bo'lmaydi");
  const start = new Date(Date.now() - 1000);
  if (!(await sql(t.set, [key, title, text])).length) throw new HttpError(404, "Yozuv topilmadi");
  audit("memory", "Xotira tahrirlandi (miya)", { target: title || text.slice(0, 60), decision: "egasi" });
  await noteChange(`Edi: «${old.title ? `${old.title}: ` : ""}${old.text.slice(0, 150)}». Endi: «${title ? `${title}: ` : ""}${text.slice(0, 200)}»`);
  const it = (await collect(kind === "eslatma" || kind === "task" ? new Date(0) : start)).find((m) => m.id === id) ?? null;
  if (it) send("memory_add", it);
  return it;
}
export async function deleteItem(id: string) {
  const { kind, key } = parse(id);
  let title = "";
  if (kind === "out") {
    const f = findFile(id);
    if (!f || !fs.existsSync(f)) throw new HttpError(404, "Fayl topilmadi");
    fs.unlinkSync(f);
    title = key!;
  } else {
    const t = table(kind, key);
    if (!t) throw new HttpError(400, "Bu yozuvni o'chirib bo'lmaydi");
    const old = await readItem(id);
    const [r] = await sql(t.del, [key]);
    if (!r) throw new HttpError(404, "Yozuv topilmadi");
    title = r.title;
    if (t.set) await noteChange(`O'chirildi, endi amal qilmaydi: «${old.title ? `${old.title}: ` : ""}${old.text.slice(0, 200)}»`);
    if (t.node) void forgetNode(`${t.node}:${key}`);
  }
  audit("memory", "Xotira o'chirildi (miya)", { target: String(title).slice(0, 100), decision: "egasi" });
  send("memory_delete", [id]);
  send("scene_changed", null);
}

// ---------------------------------------------------------------- bot va qurilmalar shakllari
let shownBot = true;
const botUp = () => healthAll().find((h) => h.service === "telegram")?.state !== "down";
const shapes = async () => [{ key: "bot", name: "Bot", shape: "plane", online: (shownBot = botUp()) }, ...(await deviceList()).map((d) => ({ key: d.key, name: d.name, shape: d.shape, online: d.online }))];

// ---------------------------------------------------------------- panel
let coreRef: Core | null = null;
export async function control() {
  const b = await budget();
  return { ...coreRef!.info(), spent: Math.round(b.spent * 100) / 100, limit: b.limit, fault: currentFault()?.text ?? null, approvals: waiting, inner: inner() };
}
/** Panel ochilganda: hozirgi maqsad, oxirgi xulosa va kundalik */
async function mindNow() {
  const [d] = await sql(`SELECT at, summary FROM mind_journal WHERE trigger='evening' ORDER BY id DESC LIMIT 1`).catch(() => []);
  return { goal: readSelf().maqsad, reflection: await lastReflection(), diary: d ?? null };
}
const history = () =>
  sql(`SELECT id, title, status, error, started_at AS at, extract(epoch FROM coalesce(finished_at, now()) - started_at)::int AS sec
         FROM agent_tasks WHERE agent_id='core' AND kind='command' ORDER BY id DESC LIMIT 25`);

// ---------------------------------------------------------------- buyruq
type Answer = { id: number; done: boolean; ok: boolean; text: string; ids: string[] };
const answers = new Map<number, Answer>();
let seq = Date.now();
const flat = (s: string) => s.replace(/```\w*\n?/g, "").replace(/\*\*|__|`/g, "").replace(/^#{1,6}\s+/gm, "").replace(/^(\s*)[-*]\s+/gm, "$1• ").replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1 ($2)").trim();

export function registerMiyaApi(core: Core, bot: Bot, ownerId: number) {
  coreRef = core;
  listen();
  registerScenes();

  api("GET", /^\/api\/miya$/, async () => {
    const [o] = await sql(`SELECT id FROM mind_journal ORDER BY id DESC LIMIT 1`).catch(() => []);
    waiting = await listApprovals().catch(() => waiting);
    return { items: await collect(), brain: brainState(), devices: await shapes(), inner: inner(), approvals: waiting, thought: o ? `ong:${o.id}` : null, control: await control() };
  });
  apiRaw("GET", /^\/api\/miya\/events$/, async ({ req, res }) => {
    if (clients.size >= 20) throw new HttpError(429, "Juda ko'p oyna ochiq");
    if (!clients.size) since = new Date();
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no", connection: "keep-alive" });
    res.write("retry: 2500\n\n");
    const b = brainState();
    res.write(`data: ${JSON.stringify({ type: b.state, data: { text: b.text, last: b.last } })}\n\n`);
    clients.set(res, req);
    res.on("close", () => clients.delete(res));
  });

  api("POST", /^\/api\/miya\/ask$/, async ({ body }) => {
    const q = String(body?.q ?? "").trim().slice(0, 4000);
    if (!q) throw new HttpError(400, "Buyruq bo'sh");
    const a: Answer = { id: ++seq, done: false, ok: false, text: "", ids: [] };
    answers.set(a.id, a);
    if (isStop(q)) return Object.assign(a, { done: true, ok: true, text: stopEverything(core, "miya").text }), send("answer", a), { id: a.id, paused: core.info().paused };
    // «Yangi loyiha och: …» — modelsiz, darhol
    const np = newProject(q);
    if (np) {
      const text = await openProject(np), scene = Array.isArray(body?.sahna) && body.sahna.includes("galaktika") ? "galaktika" : undefined;
      if (scene) send("scene_open", scene);
      return Object.assign(a, { done: true, ok: true, text }), send("answer", a), { id: a.id, paused: core.info().paused, scene, text };
    }
    // sahna ochish — modelni kutmaydi (faqat yangi ko'rinishdagi sahifa so'raydi)
    const asked = body?.sahna ? sceneOf(q) : null;
    const scene = asked && (Array.isArray(body.sahna) ? body.sahna : ["miya", "galaktika"]).includes(asked) ? asked : null;
    if (scene) return Object.assign(a, { done: true, ok: true, text: "" }), send("scene_open", scene), send("answer", a), { id: a.id, paused: core.info().paused, scene };
    if (answers.size > 40) answers.delete(answers.keys().next().value!);
    const end = (text: string, ok: boolean) => {
      Object.assign(a, { done: true, ok, text: flat(text).slice(0, 6000) });
      send("answer", a);
    };
    let seen = 0;
    // javob yozilayotgan paytda bo'lak-bo'lak ko'rinadi
    let part = "", seg = -1, tm: NodeJS.Timeout | null = null;
    const flow = () => ((tm = null), a.done || send("answer", { id: a.id, done: false, text: flat(part).slice(0, 6000) }));
    // Telegram'dagi suhbat bilan BITTA: miyada aytganingiz botda ham davom etadi
    const shared = shareRun("miya", q, {
      source: "web",
      owner: true,
      approvalChatId: ownerId,
      extraSystem: "JAVOB KANALI: 3D miya sahifasidagi kichik oyna. Qisqa yoz, jadval ishlatma. Fayllar egasining Telegram'iga boradi.",
      getSession: () => getChatSession(ownerId),
      saveSession: (id) => saveChatSession(ownerId, id),
      context: async (resumed) => ((seen = Date.now()), chatContext(ownerId, resumed)),
      onText: (delta, segment) => {
        if (segment !== seg) (seg = segment), (part = "");
        part += delta;
        tm ??= setTimeout(flow, 120);
      },
      onRecall: (ids) => void (a.ids = ids),
      onFile: async (f) =>
        quietly(() => bot.api.sendDocument(ownerId, new InputFile(f.abs, f.name))).then(
          () => null,
          (e: any) => String(e?.description ?? e?.message ?? e).slice(0, 200)
        ),
      onFinal: async (text, ok) => {
        end(text, ok);
        await remember(ownerId, "egasi", q, true);
        await remember(ownerId, "ares", text, true);
        if (seen) await markSeen(ownerId, seen);
      },
      onError: async (msg, kind) => end(kind === "aborted" ? "To'xtatildi." : msg, false),
    });
    shared.bind(core.enqueue(q, shared.sink));
    return { id: a.id, paused: core.info().paused };
  });
  api("GET", /^\/api\/miya\/answer$/, async ({ query }) => answers.get(Number(query.get("id"))) ?? { done: true, ok: false, text: "Bu javob saqlanmagan (server qayta ishga tushgan). Buyruqni qayta yozing.", ids: [] });

  api("GET", /^\/api\/miya\/item$/, async ({ query }) => readItem(String(query.get("id") ?? "")));
  api("POST", /^\/api\/miya\/item$/, async ({ body }) => ({ item: await editItem(String(body?.id ?? ""), String(body?.title ?? ""), String(body?.text ?? "")) }));
  api("POST", /^\/api\/miya\/item\/delete$/, async ({ body }) => (await deleteItem(String(body?.id ?? "")), { ok: true }));

  api("GET", /^\/api\/miya\/control$/, async () => ({ ...(await control()), history: await history(), mind: await mindNow() }));
  api("POST", /^\/api\/miya\/control$/, async ({ body }) => {
    const act = String(body?.action ?? "");
    if (act === "pause") await core.pause();
    else if (act === "resume") await core.resume();
    else if (act === "cancel") {
      const was = core.info().paused;
      stopEverything(core, "miya paneli");
      if (was) core.stopAll(), await core.resume();
    } else if (act === "limit") {
      const v = Number(body?.limit);
      if (!Number.isFinite(v) || v < 0) throw new HttpError(400, "Limit noto'g'ri");
      await setLimit(v);
    } else throw new HttpError(400, "Noma'lum amal");
    audit("control", `Miya paneli: ${act}`, { decision: "egasi", detail: act === "limit" ? String(body.limit) : undefined });
    return { ...(await control()), history: await history(), mind: await mindNow() };
  });

  api("POST", /^\/api\/miya\/approval$/, async ({ body }) => {
    const id = String(body?.id ?? "");
    if (body?.later === true) {
      later.add(id);
      pushState();
      return { message: "Keyinroq hal qilasiz. Panelda turadi." };
    }
    if (typeof body?.ok !== "boolean") throw new HttpError(400, "Javob noto'g'ri");
    return { message: await answerApproval(id, body.ok, "miya") };
  });
  api("GET", /^\/api\/miya\/self$/, async () => readSelf());
  api("GET", /^\/api\/miya\/persona$/, async () => readPersona());
  api("POST", /^\/api\/miya\/persona$/, async ({ body }) => {
    const n = String(body?.name) as Name;
    if (n !== "ARES" && n !== "EGASI") throw new HttpError(400, "Fayl nomi noto'g'ri");
    if (!String(body?.text ?? "").trim()) throw new HttpError(400, "Bo'sh qoldirib bo'lmaydi");
    await savePersona(n, String(body.text));
    audit("memory", `Shaxsiyat fayli tahrirlandi: ${n}`, { decision: "egasi" });
    return readPersona();
  });
}
