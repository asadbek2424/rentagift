/**
 * TIRIK TARMOQ — tool'lar HAQIQATAN ulanganmi: har bir tashqi xizmat real chaqiruv bilan tekshiriladi.
 *  telegram  — Bot API getMe            business — Business ulanishi (javob yozish ruxsati)
 *  userbot   — gramjs ulanishi (TG_SESSION) postgres — SELECT 1 (kechikish ms)
 *  ffmpeg    — serverda bor/yo'q          youtube  — refresh token bilan access token olish (kvota sarflamaydi)
 *  claude    — kalit bor + oxirgi 30 daq ichida autentifikatsiya xatosi yo'q
 *  workspace — yozish mumkin + bo'sh joy   voice    — Groq/OpenAI kaliti bilan /models (bepul so'rov)
 * Har 3 daqiqada (YouTube — 15 daqiqada); dashboard'dagi "Tekshirish" tugmasi — darhol.
 * WS: { type: "health", health: { service, ... } }
 */
import { tokenChangedAt } from "../claude-token.js";
import fs from "node:fs";
import path from "node:path";
import type { Bot } from "grammy";
import { sql, kvGet } from "../db.js";
import { bus } from "../events.js";
import { ffmpegAvailable } from "../studio/ffmpeg.js";
import { ytHealth } from "../studio/youtube.js";
import { userbotClient, userbotConfigured } from "../userbot/userbot.js";
import { observe, pulse } from "./graph.js";
const WORKSPACE = path.join(process.env.DATA_DIR ?? path.resolve("data"), "workspace");

export type ServiceId = "telegram" | "business" | "userbot" | "postgres" | "ffmpeg" | "youtube" | "claude" | "workspace" | "voice";
export type Health = { service: ServiceId; state: "ok" | "warn" | "down" | "off"; detail: string; latency_ms: number | null; checked_at: string };

export const SERVICE_LABEL: Record<ServiceId, string> = {
  telegram: "Telegram Bot API",
  business: "Telegram Business",
  userbot: "Userbot (akkaunt)",
  postgres: "PostgreSQL (xotira)",
  ffmpeg: "ffmpeg (montaj)",
  youtube: "YouTube API",
  claude: "Claude (AI)",
  workspace: "Workspace (fayllar)",
  voice: "Ovoz (Groq/OpenAI)",
};

/** Tool → u bog'liq xizmatlar (birinchisi asosiy) */
export function servicesOf(agent: string, tool: string): ServiceId[] {
  if (tool.startsWith("memory_") || tool.startsWith("reminder_") || tool === "studio_overview") return ["postgres"];
  if (agent === "telegram") return tool === "tg_receive" || tool === "tg_reply" ? ["telegram", "business"] : tool === "jarvis" ? ["postgres", "telegram"] : ["telegram"];
  if (agent === "studio") return tool === "upload" || tool === "publish" ? ["youtube"] : tool === "ingest_tg" ? ["telegram", "userbot"] : ["ffmpeg"];
  if (["Read", "Write", "Edit", "Glob", "Grep", "Bash"].includes(tool)) return ["workspace"];
  if (tool === "WebSearch" || tool === "WebFetch") return ["claude"];
  if (tool === "send_file") return ["telegram", "workspace"];
  if (tool.startsWith("ops_") || tool.startsWith("devops_backup") || tool === "plan") return ["postgres"];
  if (tool.startsWith("social_")) return tool === "social_stats" ? ["telegram", "youtube"] : ["telegram"];
  if (tool.startsWith("browser_")) return ["workspace"];
  return [];
}

/** Xizmat tarmoqda qaysi agentga bog'langan (yurak urishi impulsi: yadro → agent → xizmat) */
const SERVICE_AGENT: Record<ServiceId, string> = {
  telegram: "agent:telegram",
  business: "agent:telegram",
  userbot: "agent:telegram",
  postgres: "agent:memory",
  ffmpeg: "agent:studio",
  youtube: "agent:studio",
  claude: "core",
  workspace: "agent:developer",
  voice: "core",
};
const inGraph = new Set<ServiceId>();
/** Real tekshiruv natijasi tarmoqda: xizmat tuguni (bir marta) + har tekshiruvda yurak urishi impulsi */
async function toGraph(h: Health) {
  if (h.state === "off") return; // sozlanmagan xizmat tarmoqda ko'rinmaydi
  const sid = `service:${h.service}`;
  const ag = SERVICE_AGENT[h.service];
  if (!inGraph.has(h.service)) {
    inGraph.add(h.service);
    await observe({ nodes: [{ id: sid, type: "service", label: SERVICE_LABEL[h.service], parent: ag }], edges: [[ag, sid, "depends"]] });
  }
  pulse(ag === "core" ? ["core", sid] : ["core", ag, sid], h.state === "ok" ? "heartbeat" : "heartbeat_err");
}
export const serviceRefs = (agent: string, tool: string) =>
  servicesOf(agent, tool)
    .filter((s) => state.get(s)?.state !== "off")
    .map((s) => ({ id: s, label: SERVICE_LABEL[s] }));

const state = new Map<ServiceId, Health>();
export const healthAll = () => [...state.values()];

async function timed<T>(f: () => Promise<T>): Promise<[T, number]> {
  const t = Date.now();
  const r = await f();
  return [r, Date.now() - t];
}

export async function checkService(id: ServiceId, bot: Bot): Promise<Health> {
  const at = () => new Date().toISOString();
  let h: Health;
  try {
    switch (id) {
      case "telegram": {
        const [me, ms] = await timed(() => bot.api.getMe());
        h = { service: id, state: "ok", detail: `@${me.username} javob berdi`, latency_ms: ms, checked_at: at() };
        break;
      }
      case "business": {
        const c = await kvGet<{ enabled: boolean; canReply: boolean } | null>("business_connection", null);
        h = !c?.enabled
          ? { service: id, state: "off", detail: "Ulanmagan (Telegram → Business → Chatbots)", latency_ms: null, checked_at: at() }
          : { service: id, state: c.canReply ? "ok" : "warn", detail: c.canReply ? "Ulangan, javob yozish ruxsati bor" : "Ulangan, lekin javob yozish ruxsati yo'q", latency_ms: null, checked_at: at() };
        break;
      }
      case "userbot": {
        if (!userbotConfigured()) h = { service: id, state: "off", detail: "TG_SESSION sozlanmagan", latency_ms: null, checked_at: at() };
        else {
          const c: any = userbotClient();
          if (!c) h = { service: id, state: "down", detail: "Ulanmagan — TG_SESSION eskirgan bo'lishi mumkin (npm run tg:login)", latency_ms: null, checked_at: at() };
          else {
            const [, ms] = await timed(() => c.getMe());
            h = { service: id, state: "ok", detail: "Akkaunt ulangan", latency_ms: ms, checked_at: at() };
          }
        }
        break;
      }
      case "postgres": {
        const [, ms] = await timed(() => sql(`SELECT 1`));
        h = { service: id, state: ms > 800 ? "warn" : "ok", detail: ms > 800 ? "Sekin javob berdi" : "Javob berdi", latency_ms: ms, checked_at: at() };
        break;
      }
      case "ffmpeg":
        h = ffmpegAvailable() ? { service: id, state: "ok", detail: "Serverda bor", latency_ms: null, checked_at: at() } : { service: id, state: "down", detail: "Serverda yo'q", latency_ms: null, checked_at: at() };
        break;
      case "youtube": {
        const [r, ms] = await timed(() => ytHealth());
        const off = /Sozlanmagan|ulanmagan/i.test(r.detail) && !r.ok;
        h = { service: id, state: r.ok ? "ok" : off ? "off" : "down", detail: r.detail, latency_ms: r.ok ? ms : null, checked_at: at() };
        break;
      }
      case "claude": {
        const has = Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN || process.env.JARVIS_ANTHROPIC_API_KEY);
        const [e] = has
          ? await sql(`SELECT message FROM error_log WHERE created_at > greatest(now() - interval '30 minutes', $1::timestamptz) AND message ~* '(401|403|authenticat|oauth|invalid.*(key|token)|credit balance|billing)' ORDER BY id DESC LIMIT 1`, [tokenChangedAt()]).catch(() => [])
          : [];
        const [u] = await sql(`SELECT max(created_at) AS at FROM ai_usage`).catch(() => [{ at: null }]);
        h = !has
          ? { service: id, state: "down", detail: "Kalit yo'q (CLAUDE_CODE_OAUTH_TOKEN)", latency_ms: null, checked_at: at() }
          : e
            ? { service: id, state: "down", detail: `Autentifikatsiya xatosi: ${String(e.message).slice(0, 120)}`, latency_ms: null, checked_at: at() }
            : { service: id, state: "ok", detail: u?.at ? `Oxirgi muvaffaqiyatli so'rov: ${new Date(u.at).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent" })}` : "Kalit bor, xato yo'q", latency_ms: null, checked_at: at() };
        break;
      }
      case "workspace": {
        const probe = path.join(WORKSPACE, ".ares-health");
        const [, ms] = await timed(async () => {
          fs.mkdirSync(WORKSPACE, { recursive: true });
          fs.writeFileSync(probe, String(Date.now()));
          fs.unlinkSync(probe);
        });
        const st = await fs.promises.statfs(WORKSPACE).catch(() => null);
        const freeMb = st ? Math.round((st.bavail * st.bsize) / 1048576) : null;
        h = { service: id, state: freeMb !== null && freeMb < 300 ? "warn" : "ok", detail: `Yozish mumkin${freeMb !== null ? ` · bo'sh joy ${freeMb >= 1024 ? (freeMb / 1024).toFixed(1) + " GB" : freeMb + " MB"}` : ""}`, latency_ms: ms, checked_at: at() };
        break;
      }
      case "voice": {
        const groq = process.env.GROQ_API_KEY, oa = process.env.OPENAI_API_KEY;
        if (!groq && !oa) h = { service: id, state: "off", detail: "Kalit yo'q", latency_ms: null, checked_at: at() };
        else {
          const url = groq ? "https://api.groq.com/openai/v1/models" : "https://api.openai.com/v1/models";
          const [r, ms] = await timed(() => fetch(url, { headers: { authorization: `Bearer ${groq ?? oa}` }, signal: AbortSignal.timeout(8000) }));
          h = { service: id, state: r.ok ? "ok" : "down", detail: r.ok ? `${groq ? "Groq" : "OpenAI"} javob berdi` : `HTTP ${r.status}`, latency_ms: ms, checked_at: at() };
        }
        break;
      }
    }
  } catch (e: any) {
    h = { service: id, state: "down", detail: String(e?.description ?? e?.message ?? e).slice(0, 160), latency_ms: null, checked_at: at() };
  }
  const prev = state.get(id);
  state.set(id, h!);
  bus.emit("health", h!);
  void toGraph(h!).catch(() => {});
  if (prev && prev.state !== h!.state) bus.emit("health_change", { prev, next: h! });
  return h!;
}

const ALL: ServiceId[] = ["telegram", "business", "userbot", "postgres", "ffmpeg", "claude", "workspace", "voice", "youtube"];
export async function checkAll(bot: Bot, include = ALL) {
  return Promise.all(include.map((s) => checkService(s, bot)));
}

/** Arzon ichki tekshiruvlar (Telegram getMe, SELECT 1, workspace, userbot) — tez-tez: tarmoqning real "yurak urishi" */
const FAST: ServiceId[] = ["telegram", "business", "userbot", "postgres", "ffmpeg", "claude", "workspace"];
export function startHealth(bot: Bot) {
  void checkAll(bot);
  const fastSec = Math.max(20, Number(process.env.HEALTH_FAST_SEC ?? 45));
  let n = 0;
  setInterval(() => {
    n++;
    const slow = n % Math.round(300 / fastSec) === 0 ? ["voice" as ServiceId] : []; // tashqi API — ~5 daqiqada
    const yt = n % Math.round(900 / fastSec) === 0 ? ["youtube" as ServiceId] : []; // ~15 daqiqada
    void checkAll(bot, [...FAST, ...slow, ...yt]);
  }, fastSec * 1000).unref();
}

/** API: GET /api/neural/health — hammasi; POST /api/neural/health/check { service? } — darhol tekshirish */
export function registerHealthApi(bot: Bot, api: (m: "GET" | "POST", re: RegExp, h: (c: any) => Promise<unknown>) => void) {
  api("GET", /^\/api\/neural\/health$/, async () => ({ services: healthAll(), labels: SERVICE_LABEL }));
  api("POST", /^\/api\/neural\/health\/check$/, async ({ body }) => {
    const s = body?.service as ServiceId | undefined;
    if (s && !ALL.includes(s)) throw new Error("Noma'lum xizmat");
    return { services: await checkAll(bot, s ? [s] : ALL) };
  });
}
