/**
 * QURILMALAR — bot va sayt uchun umumiy: ulash kodi, «Bu sizmisiz?», navbat, papka/ilova qoidalari, panel.
 *  Tasdiqlanmagan qurilma buyruq ham, ma'lumot ham olmaydi. O'chiq qurilma ishi yo'qolmaydi: yonganda egasidan qayta so'raladi.
 */
import { InlineKeyboard, type Bot, type Context } from "grammy";
import QRCode from "qrcode";
import { sql } from "../db.js";
import { bus } from "../events.js";
import { api, externalRoute, HttpError, publicBase } from "../server.js";
import { audit } from "../security/audit.js";
import { quietly } from "../chat/context.js";
import { dropDevice, pcApproved, pcCancelAll, pcDevices, refreshDevices, sendRules } from "../pc/hub.js";
import { newPairCode, revokeDevice, type Rules } from "../pc/store.js";
import { newPhoneCode, phoneApproved, phoneCancelAll, phoneDevices, revokePhone } from "../phone/hub.js";
import { devicesChanged, keyOf, lastActions, type Kind } from "./log.js";
import type { Approval } from "../life/approval.js";

const AGENT_URL = process.env.PC_AGENT_URL ?? "https://github.com/asadbek2424/rentagift/releases/download/pc-agent/ares-agent.exe";
const APK_URL = process.env.PHONE_APK_URL ?? "https://github.com/asadbek2424/rentagift/releases/download/phone-app/ares.apk";
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const table = (k: Kind) => (k === "pc" ? "pc_devices" : "phone_devices");
const parse = (key: string): [Kind, number] | null => {
  const m = /^(pc|phone):(\d{1,9})$/.exec(key);
  return m ? [m[1] as Kind, Number(m[2])] : null;
};
let bot: Bot, owner = 0;
let runOwner: (text: string) => void = () => {};

export async function migrateDevices() {
  await sql(`CREATE TABLE IF NOT EXISTS device_queue (
    id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), device TEXT NOT NULL, prompt TEXT NOT NULL, said TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'wait')`);
}

// ---------------------------------------------------------------- yangi qurilma: «Bu sizmisiz?»
const about = (info: any) => [info?.os ?? (info?.android ? `Android ${info.android}` : null), info?.model, info?.user ? `foydalanuvchi: ${info.user}` : null].filter(Boolean).join(", ");
const fresh = `NOT revoked AND NOT approved AND created_at > now() - interval '10 minutes'`;
export async function announce(kind: Kind, id: number, name: string, ip: string) {
  const [d] = await sql(`SELECT info FROM ${table(kind)} WHERE id=$1`, [id]);
  const text = `🔗 <b>Yangi qurilma ulanmoqchi. Bu sizmisiz?</b>\n\n${kind === "pc" ? "💻" : "📱"} <b>${esc(name)}</b>${about(d?.info) ? `\n${esc(about(d?.info))}` : ""}\nManzil: ${esc(ip)}\n\nTasdiqlamaguningizcha hech narsa qila olmaydi. 10 daqiqada javob bo'lmasa, rad etiladi.`;
  await quietly(() => bot.api.sendMessage(owner, text, { parse_mode: "HTML", reply_markup: new InlineKeyboard().text("✅ Ha, meniki", `dv:ok:${kind}:${id}`).text("⛔ Yo'q", `dv:no:${kind}:${id}`) })).catch(() => {});
  bus.emit("approval");
  setTimeout(async () => {
    const r = await sql(`UPDATE ${table(kind)} SET revoked=true WHERE id=$1 AND NOT approved AND NOT revoked RETURNING id`, [id]).catch(() => []);
    if (r.length) kind === "pc" ? dropDevice(id) : void revokePhone(id), bus.emit("approval");
  }, 10 * 60_000).unref();
}
export async function answerNew(key: string, ok: boolean, via: string): Promise<string> {
  const p = parse(key);
  if (!p) return "Noto'g'ri so'rov.";
  const [kind, id] = p;
  const [r] = await sql(`UPDATE ${table(kind)} SET ${ok ? "approved=true" : "revoked=true"} WHERE id=$1 AND ${fresh} RETURNING name`, [id]);
  if (!r) return "Bu so'rovning vaqti o'tgan. /ulash bilan yangi kod oling.";
  audit(kind, ok ? "Qurilma tasdiqlandi" : "Qurilma rad etildi", { target: r.name, decision: via });
  if (kind === "pc") await refreshDevices(), ok ? pcApproved(id) : dropDevice(id);
  else if (ok) await phoneDevices(), phoneApproved(id);
  else await revokePhone(id);
  bus.emit("approval");
  devicesChanged();
  return ok ? `«${r.name}» ulandi.` : `«${r.name}» rad etildi.`;
}

// ---------------------------------------------------------------- navbat
/** Qurilma o'chiq bo'lgani uchun bajarilmagan ish. Bir xil ish ikki marta yozilmaydi */
export async function later(device: string, prompt: string, said: string): Promise<string | null> {
  const p = parse(device);
  if (!p) return null;
  const [d] = await sql(`SELECT name FROM ${table(p[0])} WHERE id=$1 AND NOT revoked`, [p[1]]);
  if (!d) return null;
  await sql(`INSERT INTO device_queue (device, prompt, said) SELECT $1,$2,$3 WHERE NOT EXISTS (SELECT 1 FROM device_queue WHERE device=$1 AND prompt=$2 AND status IN ('wait','asked'))`, [device, prompt, said]);
  return d.name;
}
const askable = `status IN ('wait','asked') AND at > now() - interval '3 days'`;
/** Qurilma yondi: kutib turgan ishlar o'zi bajarilmaydi, egasidan qayta so'raladi */
export async function cameOnline(kind: Kind, id: number, name: string) {
  const l = await sql(`UPDATE device_queue SET status='asked' WHERE device=$1 AND status='wait' AND at > now() - interval '3 days' RETURNING id, said`, [keyOf(kind, id)]).catch(() => []);
  for (const q of l.slice(0, 5))
    await quietly(() => bot.api.sendMessage(owner, `💡 «${name}» yondi. O'chiqligida aytgan ishingiz kutib turibdi:\n\n«${String(q.said).slice(0, 600)}»\n\nHozir bajaraymi?`, { reply_markup: new InlineKeyboard().text("✅ Bajar", `dq:ok:${q.id}`).text("⛔ Kerak emas", `dq:no:${q.id}`) })).catch(() => {});
  if (l.length) bus.emit("approval");
}
export async function answerQueue(id: string, ok: boolean): Promise<string> {
  const [q] = await sql(`UPDATE device_queue SET status=$2 WHERE id=$1 AND ${askable} RETURNING prompt`, [id, ok ? "done" : "no"]);
  bus.emit("approval");
  if (!q) return "Bu ish allaqachon hal qilingan.";
  if (ok) runOwner(q.prompt);
  return ok ? "Boshladim." : "Mayli, bajarmayman.";
}

/** Miyadagi ruxsat oynasi uchun (yurak sariq) */
export async function deviceApprovals(): Promise<Approval[]> {
  const n = await sql(`SELECT 'pc' AS kind, id, name, info FROM pc_devices WHERE ${fresh} UNION ALL SELECT 'phone', id, name, info FROM phone_devices WHERE ${fresh}`).catch(() => []);
  const q = await sql(`SELECT id, said FROM device_queue WHERE status='asked' AND at > now() - interval '3 days' ORDER BY id LIMIT 5`).catch(() => []);
  return [
    ...n.map((d) => ({ id: `newd:${d.kind}:${d.id}`, title: `Yangi qurilma: ${d.name}. Bu sizmisiz?`, detail: about(d.info) })),
    ...q.map((x) => ({ id: `wait:${x.id}`, title: "Qurilma yondi. Kutgan ishni bajaraymi?", detail: String(x.said).slice(0, 600) })),
  ];
}

// ---------------------------------------------------------------- papka va ilova qoidalari
export const FOLDERS: Record<string, string> = { desktop: "Ish stoli", documents: "Hujjatlar", downloads: "Yuklanmalar", pictures: "Rasmlar", videos: "Videolar", music: "Musiqa" };
export const APPS_BASE: Record<string, string[]> = { Word: ["winword"], Excel: ["excel"], PowerPoint: ["powerpnt"], Outlook: ["outlook"], Chrome: ["chrome"], Edge: ["msedge"], Firefox: ["firefox"], Bloknot: ["notepad"], Kalkulyator: ["calc", "calculatorapp", "applicationframehost"], Paint: ["mspaint"], "Fayllar oynasi": ["explorer"], "VS Code": ["code"], Telegram: ["telegram", "tg://"], Sozlamalar: ["ms-settings:", "systemsettings"], "Vazifalar dispetcheri": ["taskmgr"] };
/** Windows'ning o'z qobig'i — ro'yxatda ko'rsatilmaydi, lekin tanlovga qo'shilib boradi */
const SHELL = ["searchhost", "startmenuexperiencehost", "shellexperiencehost"];
export async function getRules(id: number): Promise<Rules> {
  const [r] = await sql(`SELECT rules FROM pc_devices WHERE id=$1 AND NOT revoked`, [id]);
  return r?.rules ?? {};
}
const allApps = () => [...Object.values(APPS_BASE).flat(), ...SHELL];
export async function setRules(id: number, r: Rules) {
  await sql(`UPDATE pc_devices SET rules=$2 WHERE id=$1`, [id, JSON.stringify(r)]);
  sendRules(id, r);
  await refreshDevices();
  devicesChanged();
}
export async function addRule(id: number, kind: "PAPKA" | "ILOVA", what: string) {
  const r = await getRules(id);
  if (kind === "PAPKA") r.folders = [...new Set([...(r.folders ?? Object.keys(FOLDERS)), what])];
  else r.apps = [...new Set([...(r.apps ?? allApps()), what.toLowerCase().replace(/\.exe$/, "")])];
  await setRules(id, r);
  audit("permission", `Kompyuterda ${kind === "PAPKA" ? "papkaga" : "ilovaga"} ruxsat`, { target: what, decision: "egasi" });
}
export async function toggleRule(id: number, kind: "folder" | "app", what: string) {
  const r = await getRules(id);
  if (kind === "folder") {
    const l = r.folders ?? Object.keys(FOLDERS);
    r.folders = l.includes(what) ? l.filter((x) => x !== what) : [...l, what];
  } else {
    const names = APPS_BASE[what] ?? [what.toLowerCase()];
    const l = r.apps ?? allApps();
    r.apps = names.every((n) => l.includes(n)) ? l.filter((x) => !names.includes(x)) : [...new Set([...l, ...names])];
  }
  await setRules(id, r);
}
/** Ko'rsatish uchun: har papka va ilova yoqilganmi */
export function ruleView(r: Rules | null | undefined) {
  const f = r?.folders ?? Object.keys(FOLDERS), a = r?.apps ?? allApps();
  const known = new Set(allApps());
  return {
    folders: [...Object.entries(FOLDERS).map(([key, name]) => ({ key, name, on: f.includes(key) })), ...f.filter((x) => !FOLDERS[x]).map((x) => ({ key: x, name: x, on: true }))],
    apps: [...Object.entries(APPS_BASE).map(([name, ps]) => ({ key: name, name, on: ps.every((p) => a.includes(p)) })), ...a.filter((x) => !known.has(x)).map((x) => ({ key: x, name: x, on: true }))],
  };
}

// ---------------------------------------------------------------- umumiy ro'yxat
export async function deviceList() {
  const ph = await phoneDevices().catch(() => []);
  return [
    ...pcDevices().map((d) => ({ key: keyOf("pc", d.id), kind: "pc" as Kind, id: d.id, name: d.name, shape: (d.info as any)?.laptop ? "laptop" : "monitor", online: d.online, last: d.last_seen, main: d.default })),
    ...ph.map((d) => ({ key: keyOf("phone", d.id), kind: "phone" as Kind, id: d.id, name: d.name, shape: "phone", online: d.online, last: d.last_seen, main: false })),
  ];
}
export async function unlink(key: string, via: string) {
  const p = parse(key);
  if (!p) throw new HttpError(400, "Qurilma noto'g'ri");
  const [kind, id] = p;
  const [d] = await sql(`SELECT name FROM ${table(kind)} WHERE id=$1 AND NOT revoked`, [id]);
  if (!d) throw new HttpError(404, "Qurilma allaqachon uzilgan");
  if (kind === "pc") await revokeDevice(id), dropDevice(id);
  else await revokePhone(id);
  audit(kind, "Qurilma uzildi", { target: d.name, decision: via });
  return d.name as string;
}
const host = () => (publicBase() ?? "").replace(/^https?:\/\//, "");
/** Ulash kodi (5 daqiqa, bir marta). Android uchun telefonda ochiladigan sahifa va QR ham */
export async function newCode(type: "windows" | "android") {
  if (!host()) throw new HttpError(503, "Serverning ochiq manzili (PUBLIC_URL) yo'q");
  const code = type === "windows" ? `ARES-${newPairCode()}@${host()}` : newPhoneCode()!;
  audit(type === "windows" ? "pc" : "phone", "Ulash kodi berildi", { decision: "egasi" });
  const page = type === "android" ? `${publicBase()!.replace(/\/$/, "")}/u/${code.split("@")[0]}` : null;
  return { type, code, install: type === "windows" ? AGENT_URL : APK_URL, page, qr: page ? await QRCode.toDataURL(page, { margin: 1, width: 440, color: { dark: "#061024", light: "#ffffff" } }) : null, until: Date.now() + 5 * 60_000 };
}

export function registerDevices(b: Bot, ownerId: number, run: (text: string) => void, stopRun: (via: string) => void) {
  bot = b;
  owner = ownerId;
  runOwner = run;
  const finish = async (ctx: Context, text: string) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await quietly(() => ctx.reply(text));
  };
  b.callbackQuery(/^dv:(ok|no):((?:pc|phone):\d+)$/, async (ctx) => {
    const t = await answerNew(ctx.match[2], ctx.match[1] === "ok", "bot");
    await finish(ctx, t);
    if (ctx.match[1] === "ok" && ctx.match[2].startsWith("pc:") && /ulandi/.test(t)) {
      const id = ctx.match[2].slice(3);
      await quietly(() => ctx.reply("Unga nom beramizmi? Keyin «Noutbukda Word och» deb aytasiz.", { reply_markup: new InlineKeyboard().text("🏠 Uy", `pc:qn:${id}:Uy`).text("💻 Noutbuk", `pc:qn:${id}:Noutbuk`).row().text("🏢 Ish", `pc:qn:${id}:Ish`).text("✏️ Boshqa nom", `pc:nm:${id}`) }));
    }
  });
  b.callbackQuery(/^dq:(ok|no):(\d+)$/, async (ctx) => finish(ctx, await answerQueue(ctx.match[2], ctx.match[1] === "ok")));

  // ---- papka va ilovalar (botda)
  const rulesKb = async (id: number) => {
    const v = ruleView(await getRules(id));
    const kb = new InlineKeyboard();
    v.folders.forEach((f, i) => (kb.text(`${f.on ? "✅" : "▫️"} ${f.name.slice(-28)}`, `dr:f:${id}:${i}`), i % 2 && kb.row()));
    kb.row();
    v.apps.forEach((f, i) => (kb.text(`${f.on ? "✅" : "▫️"} ${f.name.slice(0, 18)}`, `dr:a:${id}:${i}`), i % 3 === 2 && kb.row()));
    return kb;
  };
  b.callbackQuery(/^dr:open:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const id = Number(ctx.match[1]);
    const d = pcDevices().find((x) => x.id === id);
    if (!d) return;
    await quietly(async () => ctx.reply(`⚙️ <b>${esc(d.name)}</b>: ARES nimalarga tegishi mumkin\n\nYuqorida papkalar, pastda ilovalar. Bosib yoqasiz yoki o'chirasiz. Boshqa papka yoki ilova kerak bo'lib qolsa, ARES o'zi ruxsat so'raydi.\n\nParol, bank dasturlari va buyruq oynalariga hech qachon tegmaydi.`, { parse_mode: "HTML", reply_markup: await rulesKb(id) }));
  });
  b.callbackQuery(/^dr:([fa]):(\d+):(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[2]);
    const v = ruleView(await getRules(id));
    const x = (ctx.match[1] === "f" ? v.folders : v.apps)[Number(ctx.match[3])];
    if (x) await toggleRule(id, ctx.match[1] === "f" ? "folder" : "app", x.key);
    await ctx.answerCallbackQuery(x ? `${x.name}: ${x.on ? "o'chirildi" : "yoqildi"}` : "Ro'yxat o'zgardi");
    await ctx.editMessageReplyMarkup({ reply_markup: await rulesKb(id) }).catch(() => {});
  });

  // ---- sayt
  api("GET", /^\/api\/devices$/, async () => {
    const l = await deviceList();
    const wait = await sql(`SELECT device, count(*)::int AS n FROM device_queue WHERE ${askable} GROUP BY 1`).catch(() => []);
    return { devices: await Promise.all(l.map(async (d) => ({ ...d, queued: wait.find((w) => w.device === d.key)?.n ?? 0, actions: await lastActions(d.key), rules: d.kind === "pc" ? ruleView(await getRules(d.id)) : null }))) };
  });
  api("POST", /^\/api\/devices\/code$/, async ({ body }) => {
    if (body?.type !== "windows" && body?.type !== "android") throw new HttpError(400, "Bu qurilma turi hali tayyor emas");
    return newCode(body.type);
  });
  api("POST", /^\/api\/devices\/(unlink|stop|rule)$/, async ({ params, body }) => {
    const key = String(body?.key ?? "");
    const p = parse(key);
    if (!p) throw new HttpError(400, "Qurilma noto'g'ri");
    if (params[0] === "unlink") return { message: `«${await unlink(key, "sayt")}» uzildi.` };
    if (params[0] === "rule") {
      if (p[0] !== "pc" || (body.kind !== "folder" && body.kind !== "app") || typeof body.what !== "string" || body.what.length > 300) throw new HttpError(400, "Noto'g'ri");
      await toggleRule(p[1], body.kind, body.what);
      return { rules: ruleView(await getRules(p[1])) };
    }
    const n = p[0] === "pc" ? pcCancelAll(p[1]) : phoneCancelAll(p[1]);
    if (n.length) stopRun(`sayt: ${n.join(", ")}`); // shu qurilmada ishlayotgan ish boshqa yo'l bilan davom etib ketmasin
    return { message: n.length ? "To'xtatildi." : "Bu qurilmada hozir ish yo'q." };
  });

  // Telefonda QR ochadigan sahifa: o'rnatish + ilovani shu kod bilan ochish. Kod to'g'riligini aytmaydi
  externalRoute("GET", /^\/u\/(ARES-[A-Z0-9]{6,12})$/, async ({ res, params }) => {
    const key = `${params[0]}@${host()}`;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(`<!doctype html><html lang="uz"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ARES: telefonni ulash</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#03060f;color:#eaf4ff;font:17px/1.5 system-ui}main{max-width:420px;padding:24px}h1{font-size:24px}a{display:block;margin:14px 0;padding:16px;border-radius:14px;text-align:center;text-decoration:none;color:#061024;background:#8fd0ff;font-weight:600}a.b{background:none;color:#8fd0ff;border:1px solid #2a4a7a}code{display:block;padding:12px;border:1px solid #2a4a7a;border-radius:12px;word-break:break-all;user-select:all}p{color:#a9c3e6}</style>
<main><h1>Telefonni ARES'ga ulash</h1><p>1. Ilova hali yo'q bo'lsa, o'rnating.</p><a class="b" href="${esc(APK_URL)}">ARES ilovasini yuklab olish</a><p>2. Shu tugma ilovani kod bilan ochadi.</p><a href="intent://ulash?kod=${encodeURIComponent(key)}#Intent;scheme=ares;package=uz.ares.phone;end">Ilovada ochish va ulash</a><p>Ochilmasa, kodni ilovaga qo'lda kiriting:</p><code>${esc(key)}</code><p>Kod 5 daqiqa ishlaydi. Keyin botda yoki saytda «Ha, meniki» ni bosasiz.</p></main></html>`);
  });
}
