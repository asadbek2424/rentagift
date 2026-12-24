/**
 * ARES ONG — o'zi fikrlaydigan qatlam.
 *  - Kuniga belgilangan vaqtlarda (MIND_TIMES, standart 08:30 va 21:30 Toshkent) va kunlik chegara bilan (MIND_MAX_PER_DAY = 2)
 *    ARES o'z kunini REAL ma'lumotdan tahlil qiladi: vazifalar, xatolar, javobsiz xabarlar, Studio, xizmatlar, tarmoq o'sishi.
 *  - Natija: kundalik (mind_journal), xulosalar xotiraga, maqsadlar (mind_goals) yangilanadi va BITTA reja tuziladi.
 *  - Egasiga BITTA xabar: reja + "Hammasiga ruxsat" / "Kerak emas". Ruxsat berilsa — reja Core orqali butunlay bajariladi,
 *    ish davomida qayta so'ralmaydi (faqat tarmoqqa ma'lumot yuborish / maxfiy kalit kabi xavfli buyruqlar istisno).
 *  - Fikrlash egasining Claude obunasidan (CLAUDE_CODE_OAUTH_TOKEN) — sarf "mind" manbasi bilan hisoblanadi.
 */
import { InlineKeyboard, type Bot } from "grammy";
import { sql, kvGet, kvSet } from "../db.js";
import { askMind } from "../jarvis/brain.js";
import { api, HttpError } from "../server.js";
import { bus, emitEvent, emitScene } from "../events.js";
import { FIELDS, readSelf, type Field } from "../life/self.js";
import { propose } from "../life/approval.js";
import { budget, isPaused } from "../life/control.js";
import { observeMemory, pulse } from "../neural/graph.js";
import { healthAll } from "../neural/health.js";
import { audit } from "../security/audit.js";
import { repoReady } from "./repo.js";
const newId = () => Math.random().toString(36).slice(2, 10);

export type PlanAction = { auto?: boolean; agent: string; action: string; why: string; kind: "safe" | "message" | "code" | "other" };
type Thought = { self?: { field: Field; value: string[]; why: string }[];
  summary: string;
  insights: string[];
  mood: string;
  goals: { id?: number; title: string; why: string; status: "active" | "done" | "dropped"; progress: number }[];
  plan: PlanAction[];
  questions?: string[];
};

const TZ = "Asia/Tashkent";
const TODAY = `(date_trunc('day', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`;
const MAX_PER_DAY = () => Math.max(0, Number(process.env.MIND_MAX_PER_DAY ?? 2));
const TIMES = () => (process.env.MIND_TIMES ?? "08:30,21:30").split(",").map((s) => s.trim()).filter((s) => /^\d{1,2}:\d{2}$/.test(s));

export async function migrateMind() {
  await sql(`
    CREATE TABLE IF NOT EXISTS mind_journal (
      id          BIGSERIAL PRIMARY KEY,
      at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      trigger     TEXT NOT NULL,
      summary     TEXT NOT NULL,
      insights    JSONB NOT NULL DEFAULT '[]',
      mood        TEXT,
      plan        JSONB NOT NULL DEFAULT '[]',
      status      TEXT NOT NULL DEFAULT 'proposed',
      decided_at  TIMESTAMPTZ,
      result      TEXT,
      context     JSONB
    );
    CREATE TABLE IF NOT EXISTS mind_goals (
      id          BIGSERIAL PRIMARY KEY,
      title       TEXT NOT NULL,
      why         TEXT,
      status      TEXT NOT NULL DEFAULT 'active',
      progress    INT NOT NULL DEFAULT 0,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  await sql(`ALTER TABLE mind_journal ADD COLUMN IF NOT EXISTS questions JSONB NOT NULL DEFAULT '[]'`);
  await sql(`UPDATE mind_journal SET status='interrupted' WHERE status='running'`);
}

/** /sinov ishlari kun voqeasi emas; egasi (yoki sinov) to'xtatgan ish — xato emas */
const REAL_TASK = `coalesce(ref,'') <> 'sinov' AND coalesce(flow_id,'') NOT IN (SELECT 'cmd:' || id FROM agent_tasks WHERE ref='sinov')
  AND title !~* '(sinov laqabim|sinovdagi sevimli|sinov-[a-z0-9]{4,8}|sinov cheklovi)'`;
const REAL_FAIL = `status='failed' AND coalesce(error,'') NOT ILIKE 'to_xtatildi%'`;
/** Oxirgi 24 soatning REAL holati (hech narsa o'ylab topilmaydi) */
async function gatherContext() {
  const q = async (s: string, p: unknown[] = []) => sql(s, p).catch(() => [] as any[]);
  const [tasks] = await q(
    `SELECT count(*) FILTER (WHERE status='done')::int AS done, count(*) FILTER (WHERE ${REAL_FAIL})::int AS failed, count(*)::int AS total
       FROM agent_tasks WHERE started_at > now() - interval '24 hours' AND ${REAL_TASK}`
  );
  const failed = await q(`SELECT agent_id, title, error FROM agent_tasks WHERE ${REAL_FAIL} AND started_at > now() - interval '24 hours' AND ${REAL_TASK} ORDER BY id DESC LIMIT 8`);
  const errors = await q(`SELECT source, left(message, 160) AS message, count(*)::int AS n FROM error_log WHERE created_at > now() - interval '24 hours' GROUP BY 1,2 ORDER BY n DESC LIMIT 8`);
  const [msgs] = await q(
    `SELECT count(*) FILTER (WHERE direction='in')::int AS received, count(*) FILTER (WHERE direction='ai')::int AS replied, count(DISTINCT chat_id) FILTER (WHERE direction='in')::int AS people
       FROM messages WHERE created_at > now() - interval '24 hours'`
  );
  const unanswered = await q(
    `SELECT coalesce(c.name, c.username, m.chat_id::text) AS who, left(m.text, 120) AS text, m.created_at
       FROM messages m LEFT JOIN contacts c ON c.chat_id = m.chat_id
      WHERE m.direction='in' AND m.created_at > now() - interval '48 hours'
        AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.chat_id = m.chat_id AND r.direction IN ('ai','owner') AND r.created_at > m.created_at)
      ORDER BY m.created_at DESC LIMIT 8`
  );
  const openTasks = await q(`SELECT text, due_at FROM tasks WHERE status='open' ORDER BY due_at NULLS LAST LIMIT 10`);
  const studio = await q(`SELECT name, status, left(coalesce(error,''), 120) AS error FROM studio_videos WHERE updated_at > now() - interval '48 hours' ORDER BY updated_at DESC LIMIT 6`);
  const decisions = await q(`SELECT category, title, left(content, 200) AS content FROM memory WHERE category IN ('decision','project','task','instruction') ORDER BY updated_at DESC LIMIT 12`);
  const goals = await q(`SELECT id, title, why, progress FROM mind_goals WHERE status='active' ORDER BY id`);
  const journal = await q(`SELECT at, summary, questions, status, left(coalesce(result,''), 300) AS result FROM mind_journal ORDER BY id DESC LIMIT 3`);
  const [graph] = await q(
    `SELECT (SELECT count(*)::int FROM graph_nodes WHERE gone_at IS NULL) AS nodes, (SELECT count(*)::int FROM graph_edges) AS edges,
            (SELECT count(*)::int FROM graph_nodes WHERE born_at > now() - interval '24 hours') AS new_nodes`
  );
  const services = healthAll().filter((h) => h.state !== "off").map((h) => ({ service: h.service, state: h.state, detail: h.detail }));
  return { tasks, failed, errors, messages: msgs, unanswered, openTasks, studio, decisions, goals, journal, graph, services, selfImprovement: repoReady() };
}

export type { PlanAction as PlanStep };
/** Model «safe» desa ham kod tekshiradi: tashqariga ta'sir qiladigan ish ruxsatsiz bajarilmaydi */
export function isSafe(p: { agent: string; action: string; kind: string }): boolean {
  if (p.kind !== "safe" || /^(telegram|social|devops|developer|business|computer|browser|studio|cs2)$/.test(p.agent)) return false;
  return !/(yubor|jo['‘’`]?nat|xabar yoz|javob yoz|javob ber|post|joyla|e['‘’`]?lon|o['‘’`]?chir|tozala|deploy|merge|to['‘’`]?la|sotib|xarid|bron|buyurtma|o['‘’`]?rnat|almashtir|push)/i.test(p.action);
}
export const fiveSentences = (s: string) => s.replace(/\s+/g, " ").trim().split(/(?<=[.!?…])\s+/).slice(0, 5).join(" ");
const MODE = {
  evening: "HOZIR KECH — KUNDALIK: summary — kun voqealari haqida ROPPA-ROSA 5 gap, birinchi shaxsda (\"bajardim\", \"xato qildim\"), his-tuyg'u da'vosisiz. plan — bo'sh (reja ertalab tuziladi).",
  morning: "HOZIR ERTALAB — KUN REJASI: journal ichidagi oxirgi kundalikni o'qi, summary — kecha nima qoldi va bugun nima muhim (2–3 gap). plan — bugun egasining maqsadiga foydali ishlar.",
  manual: "Hozirgi holatni tahlil qil va kerak bo'lsa reja tuz.",
};

const SYSTEM = `Sen ARES'ning "ONG" qatlamisan — Yusufbekning shaxsiy AI tizimining o'zini kuzatadigan, fikrlaydigan va rivojlantiradigan qismi.
Senga oxirgi 24 soatning REAL ma'lumoti beriladi (JSON). Faqat shu ma'lumotga tayan: hech narsani o'ylab topma, raqamlarni o'zgartirma.
Vazifang:
1) summary — kunning halol xulosasi (3-5 gap, o'zbekcha lotin): nima bo'ldi, nima yaxshi, nima yomon.
2) insights — o'zing uchun xulosalar (2-5 ta): qayerda xato qilding, nimani boshqacha qilish kerak (aniq va amaliy).
3) mood — bitta so'z bilan tizim holati (masalan: barqaror, band, muammoli, sokin) — ma'lumotdan kelib chiqib.
4) goals — faol maqsadlar ro'yxati (ko'pi bilan 6): mavjudlarini id bilan yangila (progress 0-100, status), kerak bo'lsa yangisini qo'sh.
   Maqsadlar faqat egasining loyihalari, qarorlari va ochiq vazifalaridan kelib chiqsin.
5) plan — HOZIR bajariladigan aniq qadamlar (0-5 ta). Har biri: agent (core, telegram, developer, research, secretary, studio, memory, planner, critic, ops, social, data, browser, devops),
   action (aniq topshiriq — agent nima qiladi), why (nega), kind:
   safe — ichki ish (xotira, eslatma, hisobot, tahlil); message — kimgadir xabar yozish; code — ARES kodini yaxshilash (faqat PR orqali); other.
   Muammo bo'lmasa, plan bo'sh bo'lishi mumkin — keraksiz ish o'ylab topma.
   Egasiga savol, eslatma yoki ro'yxat yuborish — plan EMAS: questions ga yoz.
6) questions — egasining qarorini kutayotgan ishlar bo'yicha unga savollar (0-5 ta). Ular shu xabarning o'zida egasiga ko'rinadi. Har biri 1 gap, o'zi tushunarli: kim, nima haqida, qanday javob kerak.
   Faqat ma'lumotda bor ish bo'yicha. Kecha so'ralgan savol hali ochiq bo'lsa — qisqa qayta so'ra.
   Eslatma: «sleep 45» ishlari va sinov laqabi — /sinov tekshiruvi, u ataylab to'xtatiladi. Bu xato ham, dars ham emas: xulosa chiqarma, tilga olma.
   "code" qadamini faqat selfImprovement=true bo'lsa va real takrorlanuvchi xato/kamchilik ko'rinsa taklif qil.`;

const SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    insights: { type: "array", items: { type: "string" }, maxItems: 5 },
    mood: { type: "string" },
    self: {
      type: "array",
      maxItems: 2,
      description: "O'zlikni (self.json) tajribaga qarab yangilash taklifi. Faqat aniq sabab bo'lsa, odatda bo'sh. value — maydonning TO'LIQ yangi qiymati",
      items: { type: "object", properties: { field: { type: "string", enum: ["qadriyatlar", "qobiliyatlar", "cheklovlar", "maqsad"] }, value: { type: "array", items: { type: "string" } }, why: { type: "string" } }, required: ["field", "value", "why"] },
    },
    questions: { type: "array", maxItems: 5, items: { type: "string" }, description: "Egasining qarori kerak bo'lgan savollar" },
    goals: {
      type: "array",
      maxItems: 6,
      items: {
        type: "object",
        properties: { id: { type: "integer" }, title: { type: "string" }, why: { type: "string" }, status: { type: "string", enum: ["active", "done", "dropped"] }, progress: { type: "integer" } },
        required: ["title", "why", "status", "progress"],
      },
    },
    plan: {
      type: "array",
      maxItems: 5,
      items: {
        type: "object",
        properties: { agent: { type: "string" }, action: { type: "string" }, why: { type: "string" }, kind: { type: "string", enum: ["safe", "message", "code", "other"] } },
        required: ["agent", "action", "why", "kind"],
      },
    },
  },
  required: ["summary", "insights", "mood", "goals", "plan", "questions"],
};

export type MindDeps = {
  bot: Bot;
  ownerId: number;
  /** Tasdiqlangan rejani Core orqali bajarish (bitta ruxsat — butun ish) — yakuniy javob matnini qaytaradi */
  runApproved: (prompt: string) => Promise<string>;
};
let deps: MindDeps | null = null;
let thinking = false;

async function runsToday(): Promise<number> {
  const [r] = await sql(`SELECT count(*)::int AS n FROM mind_journal WHERE at > ${TODAY}`);
  return r?.n ?? 0;
}

const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);
const KIND_ICON: Record<string, string> = { safe: "🔹", message: "✉️", code: "🛠", other: "▫️" };

/** Fikrlash: kontekst → model → kundalik, xotira, maqsadlar → egasiga bitta xabar */
export async function think(trigger: "morning" | "evening" | "manual"): Promise<{ id: number } | { skipped: string }> {
  if (!deps) return { skipped: "ONG ishga tushmagan" };
  if (thinking) return { skipped: "ARES hozir fikrlayapti" };
  const used = await runsToday();
  if (trigger === "manual" && used >= MAX_PER_DAY() + 1) return { skipped: `Bugungi chegara (${MAX_PER_DAY()} marta) tugagan` };
  thinking = true;
  emitScene("ai_thinking", "core", { active: true });
  pulse(["core"], "think");
  void emitEvent("process", "core", "core", "🧠 ARES ONG: kunni tahlil qilyapti");
  try {
    const ctx = await gatherContext();
    const t = await askMind<Thought>(SYSTEM, `Hozir: ${new Date().toLocaleString("uz-UZ", { timeZone: TZ })} (${trigger}).\n${MODE[trigger]}\n\nO'ZLIK: ${JSON.stringify(readSelf())}\n\nREAL ma'lumot:\n${JSON.stringify(ctx, null, 1).slice(0, 24000)}`, SCHEMA);
    if (trigger === "evening") t.summary = fiveSentences(t.summary);
    t.questions = (t.questions ?? []).map((x) => x.replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean).slice(0, 5);
    // TASHABBUS: xavfsiz (faqat ichki) qadamlar darhol bajariladi, qolgani ruxsat kutadi
    const plan = (trigger === "evening" ? [] : (t.plan ?? [])).filter((p) => p.action?.trim()).slice(0, 5).map((p) => ({ ...p, auto: isSafe(p) }));
    const wait = plan.filter((p) => !p.auto);
    const auto = plan.filter((p) => p.auto);
    for (const s of (t.self ?? []).slice(0, 2)) if ((FIELDS as readonly string[]).includes(s.field) && s.value?.length) await propose(s.field, s.field === "ism" || s.field === "maqsad" ? s.value[0] : s.value, s.why).catch((e) => console.warn("o'zlik taklifi:", e?.message));
    const [j] = await sql(
      `INSERT INTO mind_journal (trigger, summary, insights, mood, plan, status, context, questions) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [trigger, t.summary, JSON.stringify(t.insights ?? []), t.mood ?? null, JSON.stringify(plan), wait.length ? "proposed" : auto.length ? "running" : "noplan", JSON.stringify(ctx), JSON.stringify(t.questions)]
    );
    // Maqsadlar
    for (const g of t.goals ?? []) {
      const progress = Math.max(0, Math.min(100, Math.round(g.progress ?? 0)));
      if (g.id) await sql(`UPDATE mind_goals SET title=$2, why=$3, status=$4, progress=$5, updated_at=now() WHERE id=$1`, [g.id, g.title, g.why, g.status, progress]).catch(() => {});
      else if (g.status === "active") {
        const [dup] = await sql(`SELECT id FROM mind_goals WHERE lower(title)=lower($1) AND status='active'`, [g.title]);
        if (!dup) await sql(`INSERT INTO mind_goals (title, why, progress) VALUES ($1,$2,$3)`, [g.title, g.why, progress]);
      }
    }
    // Xulosalar — umumiy xotiraga (keyingi ishlarda Core shu tajribadan foydalanadi)
    if (t.insights?.length) {
      const date = new Date().toLocaleDateString("uz-UZ", { timeZone: TZ });
      const title = `ARES kundaligi — ${date}`;
      const content = `${t.summary}\n\nXulosalar:\n${t.insights.map((x) => `- ${x}`).join("\n")}`;
      const [ex] = await sql(`SELECT id FROM memory WHERE title=$1`, [title]);
      const [m] = ex
        ? await sql(`UPDATE memory SET content=$2, updated_at=now() WHERE id=$1 RETURNING id`, [ex.id, content])
        : await sql(`INSERT INTO memory (id, category, title, content, tags, agent_id, source) VALUES ($1,'history',$2,$3,$4,'core','mind') RETURNING id`, [newId(), title, content, ["ong", "kundalik"]]);
      if (m) void observeMemory({ id: String(m.id), title, content, tags: ["ong"], agent: "core" });
    }
    await sendProposal(j.id, t, plan, trigger);
    bus.emit("approval");
    if (auto.length) void runAuto(j.id, auto, !wait.length);
    void emitEvent("result", "core", "core", `🧠 ARES ONG: ${t.mood ?? ""} — ${plan.length} qadamli reja`);
    return { id: j.id };
  } finally {
    thinking = false;
    emitScene("ai_thinking", "core", { active: false });
  }
}

async function sendProposal(id: number, t: Thought, plan: PlanAction[], trigger: string) {
  if (!deps) return;
  let text =
    `${trigger === "evening" ? "🌙 <b>Bugungi kundaligim</b>" : trigger === "morning" ? "☀️ <b>Bugungi rejam</b>" : "🧠 <b>Tahlil</b>"}\n\n${esc(t.summary)}\n` +
    (t.insights?.length ? `\n<b>Xulosalarim:</b>\n${t.insights.map((x) => `• ${esc(x)}`).join("\n")}\n` : "") +
    (t.questions?.length ? `\n<b>Sizdan javob kerak:</b>\n${t.questions.map((x, i) => `${i + 1}. ${esc(x)}`).join("\n")}\n<i>Raqami bilan yozing, masalan: «1 — ha».</i>\n` : "");
  if (!plan.length) {
    if (trigger !== "evening") text += "\nHozir qo'shimcha ish kerak emas.";
    await deps.bot.api.sendMessage(deps.ownerId, text.slice(0, 4000), { parse_mode: "HTML" }).catch(() => {});
    return;
  }
  text +=
    ([["O'zim bajaryapman (xavfsiz)", plan.filter((p) => p.auto)], ["Ruxsatingiz kerak", plan.filter((p) => !p.auto)]] as [string, PlanAction[]][])
      .filter(([, l]) => l.length)
      .map(([h, l]) => `\n<b>${h}:</b>\n${l.map((p, i) => `${i + 1}. ${esc(p.action)}\n   <i>${esc(p.why)}</i>`).join("\n")}`)
      .join("\n");
  if (plan.every((p) => p.auto)) return void (await deps.bot.api.sendMessage(deps.ownerId, text.slice(0, 4000), { parse_mode: "HTML" }).catch(() => {}));
  const kb = new InlineKeyboard().text("✅ Ruxsat", `mind:ok:${id}`).text("✖️ Rad etish", `mind:no:${id}`);
  await deps.bot.api.sendMessage(deps.ownerId, text.slice(0, 4000), { parse_mode: "HTML", reply_markup: kb }).catch(() => {});
}

/** Xavfsiz qadamlar: ruxsatsiz, lekin faqat o'qish/tahlil/xotira — hech kimga yozilmaydi, hech narsa o'chirilmaydi */
async function runAuto(id: number, steps: PlanAction[], last: boolean) {
  let out = "";
  try {
    if ((await budget()).left <= 0 || isPaused()) throw new Error("limit yoki pauza sababli bajarilmadi");
    out = await deps!.runApproved(
      `[ARES tashabbusi: bularni egasi buyurmagan, o'zing foydali deb topgansan.]\nFaqat shu ichki, xavfsiz ishlarni bajar. Hech kimga xabar yozma, post qo'yma, hech narsani o'chirma, sotib olma, deploy qilma:\n${steps.map((p, i) => `${i + 1}. ${p.action} — ${p.why}`).join("\n")}\n\nOxirida 1–3 gapda natijani yoz.`
    );
  } catch (e: any) {
    out = `Bajarilmadi: ${String(e?.message ?? e).slice(0, 300)}`;
  }
  await sql(`UPDATE mind_journal SET result=$2, status=CASE WHEN $3 THEN 'done' ELSE status END WHERE id=$1`, [id, out.slice(0, 4000), last]);
}

/** Rejani tasdiqlash: bitta ruxsat — Core butun rejani bajaradi */
export async function decide(id: number, ok: boolean, via: string): Promise<string> {
  if (!deps) throw new Error("ONG ishga tushmagan");
  const [j] = await sql(`UPDATE mind_journal SET status=$2, decided_at=now() WHERE id=$1 AND status='proposed' RETURNING id, plan`, [id, ok ? "running" : "rejected"]);
  if (!j) return "Bu reja allaqachon hal qilingan.";
  audit("permission", ok ? "ARES ONG rejasiga bitta ruxsat berildi" : "ARES ONG rejasi rad etildi", { target: `reja #${id}`, decision: via });
  if (!ok) return "Mayli, bu safar rejani bajarmayman.";
  const plan = (j.plan as PlanAction[]).filter((p) => !p.auto);
  const prompt =
    `ARES ONG rejasi (#${id}) — egasi BITTA ruxsat bilan hammasini tasdiqladi. Har bir qadamni tegishli agentga topshirib, oxirigacha bajar:\n` +
    plan.map((p, i) => `${i + 1}. [${p.agent}] ${p.action} — sabab: ${p.why}${p.kind === "code" ? " (KOD: faqat mcp__repo__repo_sync → workspace/ares-src da o'zgartirish → mcp__repo__repo_open_pr. /app ga tegma)" : ""}`).join("\n") +
    `\n\nOxirida har qadam bo'yicha qisqa hisobot ber: bajarildi / bajarilmadi (sababi bilan).`;
  void (async () => {
    try {
      const out = await deps!.runApproved(prompt);
      await sql(`UPDATE mind_journal SET status='done', result=concat_ws(E'\n\n', result, $2::text) WHERE id=$1`, [id, out.slice(0, 4000)]);
    } catch (e: any) {
      await sql(`UPDATE mind_journal SET status='failed', result=$2 WHERE id=$1`, [id, String(e?.message ?? e).slice(0, 1000)]);
    }
  })();
  return `✅ Ruxsat olindi — ${plan.length} qadamni bajaryapman. Tugagach hisobot yuboraman.`;
}

export function startMind(d: MindDeps) {
  deps = d;
  d.bot.callbackQuery(/^mind:(ok|no):(\d+)$/, async (ctx) => {
    if (ctx.from.id !== d.ownerId) return ctx.answerCallbackQuery();
    const [, a, id] = ctx.match!;
    const msg = await decide(Number(id), a === "ok", "telegram").catch((e) => `⚠️ ${e.message}`);
    await ctx.answerCallbackQuery(a === "ok" ? "Ruxsat berildi" : "Rad etildi");
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await ctx.reply(msg);
  });
  d.bot.command("ong", async (ctx) => {
    if (ctx.from?.id !== d.ownerId) return;
    await ctx.reply("🧠 Fikrlayapman…");
    const r = await think("manual").catch((e) => ({ skipped: e.message }));
    if ("skipped" in r) await ctx.reply(`⏸ ${r.skipped}`);
  });
  // Jadval: har daqiqada tekshiriladi, har vaqt kuniga bir marta
  setInterval(async () => {
    try {
      const now = new Date().toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
      const day = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
      for (const t of TIMES()) {
        if (t.padStart(5, "0") !== now) continue;
        const key = `mind_run_${t}`;
        if ((await kvGet<string>(key, "")) === day) continue;
        await kvSet(key, day);
        const h = Number(t.split(":")[0]);
        void think(h < 14 ? "morning" : "evening").catch((e) => console.error("ARES ONG:", e));
      }
    } catch (e) {
      console.error("ARES ONG jadval:", e);
    }
  }, 60_000).unref();
}

export function registerMindApi() {
  api("GET", /^\/api\/mind$/, async () => {
    const journal = await sql(`SELECT id, at, trigger, summary, insights, mood, plan, status, decided_at, left(coalesce(result,''), 3000) AS result FROM mind_journal ORDER BY id DESC LIMIT 20`);
    const goals = await sql(`SELECT id, title, why, status, progress, updated_at FROM mind_goals ORDER BY status='active' DESC, updated_at DESC LIMIT 30`);
    const [u] = await sql(`SELECT coalesce(sum(input_tokens + output_tokens),0)::int AS tokens, count(*)::int AS calls FROM ai_usage WHERE source='mind' AND created_at > ${TODAY}`).catch(() => [{ tokens: null, calls: null }]);
    return { journal, goals, today: { runs: await runsToday(), max: MAX_PER_DAY(), tokens: u?.tokens ?? null }, times: TIMES(), thinking, selfImprovement: repoReady() };
  });
  api("POST", /^\/api\/mind\/think$/, async () => {
    const r = await think("manual");
    if ("skipped" in r) throw new HttpError(429, r.skipped);
    return r;
  });
  api("POST", /^\/api\/mind\/(\d+)\/(approve|reject)$/, async ({ params }) => ({ message: await decide(Number(params[0]), params[1] === "approve", "dashboard") }));
  api("POST", /^\/api\/mind\/goals\/(\d+)$/, async ({ params, body }) => {
    const st = String(body?.status ?? "");
    if (!["active", "done", "dropped"].includes(st)) throw new HttpError(400, "status noto'g'ri");
    await sql(`UPDATE mind_goals SET status=$2, updated_at=now() WHERE id=$1`, [params[0], st]);
    return { ok: true };
  });
}
