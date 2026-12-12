import { EventEmitter } from "node:events";
import { sql, kvGet } from "./db.js";
import { agents } from "./agents.js";
import { errorAgent } from "./universe.js";
import { pendingApprovals } from "./permissions.js";

/** Shaxsiy agentning subagentlari — agents.ts dagi haqiqiy ro'yxatdan */
const SUBAGENTS = Object.keys(agents);

/**
 * ARES hodisalar shinasi. Har bir hodisa:
 *  - bazaga yoziladi (Live Activity va statistika uchun)
 *  - WebSocket orqali 3D dashboardga uzatiladi (nur impulsi from → to)
 */

export const AGENT_IDS = [
  "core",
  "telegram",
  "developer",
  "research",
  "computer",
  "business",
  "secretary",
  "security",
  "memory",
] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export type EventKind =
  | "message_in" // telegram → core: begona odam yozdi
  | "reply" // core → telegram: ARES javob berdi
  | "notify" // telegram → core: sizga yetkazildi
  | "spam" // telegram: spam bloklandi
  | "task" // core: siz topshiriq berdingiz
  | "delegate" // core → agent: topshiriq taqsimlandi
  | "agent_done" // agent → core: natija qaytdi
  | "result" // core: yakuniy javob
  | "memory" // agent → memory: xotiraga yozildi
  | "reminder" // secretary: eslatma
  | "error" // xatolik: tegishli yulduz qizil pulsatsiya qiladi
  | "task_done" // vazifa bajarildi: bog'langan yulduzlar yashil yonadi
  | "node"; // koinotda yangi yulduz (loyiha, xotira, vazifa...)

export type AresEvent = {
  id: number;
  ts: string;
  kind: EventKind;
  from: AgentId;
  to: AgentId;
  text: string;
  /** Telegram suhbati (to'liq suhbatni ochish uchun) */
  chatId?: number | null;
  /** Koinotdagi aniq yulduz (masalan "task:12", "project:3") */
  node?: string | null;
};

export const bus = new EventEmitter();
bus.setMaxListeners(100);

/**
 * 3D sahna uchun yengil hodisalar (bazaga yozilmaydi, xabar matni YO'Q — faqat tur):
 *   { type, agent, chatId?, timestamp, active? }
 */
export type SceneType =
  | "message_received" // agent → yadro impulsi
  | "ai_thinking" // active: true/false — yadro va agent orasidagi ip yonib turadi
  | "reply_sent" // yadro → agent → tashqariga
  | "escalated" // tushunarsiz/muhim: shar to'q sariq miltillaydi
  | "pending_approval" // tasdiq kutilmoqda: shar atrofida aylanuvchi halqa
  | "approval_resolved"
  | "error" // shar qizil va xira
  | "disconnected";
export type SceneEvent = { type: SceneType; agent: AgentId; chatId?: number | null; timestamp: string; active?: boolean };
export function emitScene(type: SceneType, agent: AgentId, opts: { chatId?: number; active?: boolean } = {}) {
  const ev: SceneEvent = { type, agent, timestamp: new Date().toISOString() };
  if (opts.chatId !== undefined) ev.chatId = opts.chatId;
  if (opts.active !== undefined) ev.active = opts.active;
  bus.emit("scene", ev);
}

export async function emitEvent(kind: EventKind, from: AgentId, to: AgentId, text: string, chatId?: number, node?: string) {
  const short = text.replace(/\s+/g, " ").slice(0, 200);
  try {
    const [row] = await sql(
      `INSERT INTO events (kind, src, dst, text, chat_id, node) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, created_at`,
      [kind, from, to, short, chatId ?? null, node ?? null]
    );
    const ev: AresEvent = { id: row.id, ts: row.created_at.toISOString(), kind, from, to, text: short, chatId: chatId ?? null, node: node ?? null };
    bus.emit("event", ev);
  } catch (e) {
    console.error("emitEvent:", e);
  }
}

/** Eski hodisalarni tozalash (oxirgi 30 kun qoladi). */
export function startEventsCleanup() {
  setInterval(
    () => sql(`DELETE FROM events WHERE created_at < now() - interval '30 days'`).catch(() => {}),
    6 * 3600_000
  );
}

/**
 * NAVBAT — yagona tushuncha, hamma joyda shu funksiyadan olinadi:
 *   drafts  — tasdiq kutayotgan AI javoblari
 *   waiting — sizning javobingizni kutayotgan xabarlar (qoralamasi yo'q)
 *   total   — drafts + waiting
 */
export async function queueStats(): Promise<{ drafts: number; waiting: number; total: number }> {
  const [r] = await sql(`
    SELECT (SELECT count(*)::int FROM drafts WHERE status IN ('pending','editing')) AS drafts,
           (SELECT count(*)::int FROM escalations e WHERE e.status='open'
              AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.esc_id=e.id AND d.status IN ('pending','editing'))) AS waiting`);
  return { drafts: r.drafts, waiting: r.waiting, total: r.drafts + r.waiting };
}

/** Dashboard uchun to'liq holat. */
export async function snapshot() {
  const [today] = await sql(`
    SELECT
      (SELECT count(*)::int FROM messages WHERE direction='in' AND created_at > date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent') AS received,
      (SELECT count(*)::int FROM messages WHERE direction='ai' AND created_at > date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent') AS replies,
      (SELECT count(*)::int FROM contacts) AS contacts,
      (SELECT count(*)::int FROM contacts WHERE is_spam) AS spam,
      (SELECT count(*)::int FROM memory) AS memory,
      (SELECT count(*)::int FROM reminders) AS reminders,
      (SELECT count(*)::int FROM jarvis_rules) AS rules`);

  const perAgent = await sql(`
    SELECT dst AS agent,
           count(*) FILTER (WHERE kind='delegate')::int AS tasks,
           count(*) FILTER (WHERE kind='delegate' AND created_at > now() - interval '24 hours')::int AS tasks_24h,
           max(created_at) AS last_active
      FROM events GROUP BY dst`);
  const coreRow = await sql(`
    SELECT count(*) FILTER (WHERE kind='task')::int AS tasks,
           count(*) FILTER (WHERE kind='task' AND created_at > now() - interval '24 hours')::int AS tasks_24h,
           max(created_at) AS last_active
      FROM events WHERE src='core' OR dst='core'`);

  const recent = (
    await sql(`SELECT id, created_at, kind, src, dst, text, chat_id, node FROM events ORDER BY id DESC LIMIT 40`)
  ).map(
    (r): AresEvent => ({ id: r.id, ts: r.created_at.toISOString(), kind: r.kind, from: r.src, to: r.dst, text: r.text, chatId: r.chat_id ? Number(r.chat_id) : null, node: r.node ?? null })
  );

  const conn = await kvGet<{ enabled: boolean; canReply: boolean } | null>("business_connection", null);
  const mode = await kvGet<string>("jarvis_mode", "on");
  const storedReply = await kvGet<string | null>("reply_mode", null);
  const hasKey = Boolean(process.env.JARVIS_ANTHROPIC_API_KEY);
  const hasSub = Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN);
  const replyMode = storedReply === "auto" && (hasKey || hasSub) ? "auto" : storedReply === "draft" ? "draft" : "notify";
  const queue = await queueStats();
  const [proc] = await sql(
    `SELECT count(*)::int AS n FROM ai_usage WHERE source IN ('telegram','group','digest','report') AND created_at > now() - interval '24 hours'`
  );
  const hasAi = hasKey || hasSub;

  // Haqiqiy holat: active (oxirgi 2 daqiqada ishlagan) / idle (tayyor) / not_configured (sababi bilan)
  const recentlyActive = new Set(
    (await sql(`SELECT DISTINCT unnest(ARRAY[src, dst]) AS a FROM events WHERE created_at > now() - interval '2 minutes'`)).map((r) => r.a)
  );
  const status: Record<string, { state: "active" | "idle" | "not_configured" | "error"; reason?: string }> = {};
  // So'nggi 10 daqiqadagi xatolar → tegishli agent "error" (qizil)
  const errRows = await sql(`SELECT source, max(message) AS message FROM error_log WHERE created_at > now() - interval '10 minutes' GROUP BY source`);
  const erroring = new Map<string, string>();
  for (const r of errRows) erroring.set(errorAgent(r.source), String(r.message).slice(0, 160));
  for (const id of AGENT_IDS) {
    let reason: string | undefined;
    if (id === "telegram" && conn && !conn.enabled) {
      status[id] = { state: "error", reason: "Telegram Business uzilgan" };
      continue;
    }
    if (id === "telegram") {
      if (!conn?.enabled) reason = "Telegram Business ulanmagan";
      else if (!conn.canReply) reason = "Business'da \"Xabarlarga javob berish\" ruxsati yo'q";
      else if (!hasAi) reason = "AI token yo'q";
    } else if (id !== "memory" && !hasSub) {
      reason = "CLAUDE_CODE_OAUTH_TOKEN yo'q (shaxsiy agent ishlamaydi)";
    }
    status[id] = reason
      ? { state: "not_configured", reason }
      : erroring.has(id)
        ? { state: "error", reason: erroring.get(id) }
        : { state: recentlyActive.has(id) ? "active" : "idle" };
  }
  // Tasdiq kutayotganlar: qoralamalar (Telegram) + ruxsat so'rovlari (Core)
  const pending: Record<string, number> = { telegram: queue.drafts, core: pendingApprovals() };

  const agents: Record<string, { tasks: number; tasks_24h: number; last_active: string | null }> = {};
  for (const r of perAgent)
    agents[r.agent] = { tasks: r.tasks, tasks_24h: r.tasks_24h, last_active: r.last_active?.toISOString() ?? null };
  agents.core = {
    tasks: coreRow[0]?.tasks ?? 0,
    tasks_24h: coreRow[0]?.tasks_24h ?? 0,
    last_active: coreRow[0]?.last_active?.toISOString() ?? null,
  };

  return {
    ts: new Date().toISOString(),
    telegram: {
      connected: Boolean(conn?.enabled),
      canReply: Boolean(conn?.canReply),
      mode,
      aiKey: hasKey,
      replyMode,
      queue,
      ...today,
    },
    pending,
    core: {
      subscription: Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN),
      subagents: SUBAGENTS,
      processed_24h: proc.n,
    },
    status,
    agents,
    recent,
  };
}
