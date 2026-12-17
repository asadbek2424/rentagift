import { EventEmitter } from "node:events";
import { sql, kvGet } from "./db.js";
import { agents } from "./agents.js";
import { errorAgent } from "./universe.js";
import { pendingApprovals } from "./permissions.js";
import { studioStats } from "./studio/store.js";
import { stickerStats } from "./stickers/store.js";
import { ffmpegAvailable } from "./studio/ffmpeg.js";
import { linkEvent, touchConnection } from "./neural/connections.js";
import { nodeOf } from "./neural/model.js";
import { agentDef, agentNode, observe } from "./neural/graph.js";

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
  "studio",
  "stickers",
  "pc",
  "planner",
  "critic",
  "ops",
  "social",
  "data",
  "browser",
  "devops",
  "cs2",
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
  | "node" // koinotda yangi yulduz (loyiha, xotira, vazifa...)
  | "process" // yadro/agent ma'lumotni qayta ishlayapti (status: running → ok/error)
  | "plan"; // ARES BRAIN: Core reja tuzdi (qaysi agentlar, qaysi tartibda)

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
  /** NEURAL ENGINE: holat (ok | running | error), bog'liq agent ishi, oqim (bir jarayonning hodisalari), bog'lanish, hajm (bayt) */
  status?: string;
  taskId?: number | null;
  flowId?: string | null;
  connectionId?: number | null;
  size?: number | null;
};

export type EventOpts = { status?: "ok" | "running" | "error"; taskId?: number | null; flowId?: string | null; size?: number | null };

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
  | "disconnected"
  | "planned"; // active: true — agent rejada, navbatini kutyapti; false — ishga tushdi yoki reja tugadi
export type SceneEvent = { type: SceneType; agent: AgentId; chatId?: number | null; timestamp: string; active?: boolean };
export function emitScene(type: SceneType, agent: AgentId, opts: { chatId?: number; active?: boolean } = {}) {
  const ev: SceneEvent = { type, agent, timestamp: new Date().toISOString() };
  if (opts.chatId !== undefined) ev.chatId = opts.chatId;
  if (opts.active !== undefined) ev.active = opts.active;
  bus.emit("scene", ev);
}

/**
 * YAGONA HODISA QUVURI. Har bir hodisa: unikal id (events.id), manba, nishon, tur, vaqt, holat, agent ishi (task_id), oqim (flow_id).
 * Manba ≠ nishon bo'lsa — neural_connections dagi bog'lanish topiladi/yaratiladi va hodisa unga bog'lanadi;
 * frontenddagi yorug'lik impulsi aynan shu event id va connection id bilan uchadi.
 */
export async function emitEvent(kind: EventKind, from: AgentId, to: AgentId, text: string, chatId?: number, node?: string, opts: EventOpts = {}): Promise<number | null> {
  const short = text.replace(/\s+/g, " ").slice(0, 200);
  const status = opts.status ?? (kind === "error" ? "error" : "ok");
  try {
    const connectionId = await touchConnection(nodeOf(from), nodeOf(to), kind, status).catch(() => null);
    const [row] = await sql(
      `INSERT INTO events (kind, src, dst, text, chat_id, node, status, task_id, flow_id, connection_id, size)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, created_at`,
      [kind, from, to, short, chatId ?? null, node ?? null, status, opts.taskId ?? null, opts.flowId ?? null, connectionId, opts.size ?? null]
    );
    if (connectionId) await linkEvent(connectionId, row.id).catch(() => {});
    await sql(`UPDATE agents SET last_activity=now() WHERE agent_id = ANY($1)`, [[from, to]]).catch(() => {});
    const ev: AresEvent = {
      id: row.id,
      ts: row.created_at.toISOString(),
      kind,
      from,
      to,
      text: short,
      chatId: chatId ?? null,
      node: node ?? null,
      status,
      taskId: opts.taskId ?? null,
      flowId: opts.flowId ?? null,
      connectionId,
      size: opts.size ?? null,
    };
    bus.emit("event", ev);
    void graphFromEvent(kind, from, to, chatId, status);
    return row.id as number;
  } catch (e) {
    console.error("emitEvent:", e);
    return null;
  }
}

/**
 * TIRIK TARMOQ: har real hodisa agentlar orasidagi bog'lanishni kuchaytiradi va yo'l bo'ylab impuls yuboradi.
 * Telegram xabari (chatId bilan) — kontakt tuguni: kontakt ↔ Telegram AI.
 */
async function graphFromEvent(kind: EventKind, from: AgentId, to: AgentId, chatId: number | undefined, status: string) {
  if (status === "error") return;
  const a = agentNode(from);
  const b = agentNode(to);
  const nodes = [agentDef(from), agentDef(to)];
  const edges: [string, string, string][] = [];
  // bir juft agent orasida bitta bog'lanish (Core har doim boshida) — yo'nalishni impuls ko'rsatadi
  if (a !== b) edges.push(a === "core" || (b !== "core" && a < b) ? [a, b, kind] : [b, a, kind]);
  let path = a !== b ? [a, b] : [];
  if (chatId && chatId > 0 && (kind === "message_in" || kind === "reply")) {
    const [c] = await sql(`SELECT coalesce(name, username, chat_id::text) AS name, is_spam FROM contacts WHERE chat_id=$1`, [chatId]).catch(() => []);
    if (c && !c.is_spam) {
      const cid = `contact:${chatId}`;
      nodes.push({ id: cid, type: "contact", label: c.name, parent: "agent:telegram" });
      edges.push([cid, "agent:telegram", "message"]);
      path = kind === "message_in" ? [cid, "agent:telegram", "core"] : ["core", "agent:telegram", cid];
    }
  }
  if (!edges.length) return;
  await observe({ nodes, edges, pulse: path, pulseKind: kind });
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
    await sql(`SELECT id, created_at, kind, src, dst, text, chat_id, node, status, task_id, flow_id, connection_id, size FROM events ORDER BY id DESC LIMIT 40`)
  ).map(
    (r): AresEvent => ({
      id: r.id, ts: r.created_at.toISOString(), kind: r.kind, from: r.src, to: r.dst, text: r.text, chatId: r.chat_id ? Number(r.chat_id) : null, node: r.node ?? null,
      status: r.status, taskId: r.task_id, flowId: r.flow_id, connectionId: r.connection_id, size: r.size,
    })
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
  const studio = await studioStats().catch(() => null) ?? { total: 0, working: 0, awaiting: 0, published: 0, failed: 0, today: 0, src_sec: 0, out_sec: 0, on_youtube: 0 };
  const stickers = await stickerStats().catch(() => null) ?? { total: 0, working: 0, ready: 0, failed: 0, in_pack: 0, today: 0 };
  // KOMPYUTER AGENTI: egasining kompyuterlari (Uy, Noutbuk…) va ish kanallari
  const pcList = await import("./pc/hub.js").then((m) => m.pcDevices()).catch(() => []);
  const rooms = await import("./rooms.js").then((m) => m.getRooms()).catch(() => ({}) as Record<string, { title: string }>);
  const pc = {
    devices: pcList.length,
    online: pcList.filter((d) => d.online).length,
    list: pcList.map((d) => ({ name: d.name, online: d.online, default: d.default, os: String(d.info?.os ?? ""), agent: String(d.info?.agent ?? "") })),
    rooms: Object.fromEntries(Object.entries(rooms).map(([k, v]) => [k, (v as { title: string }).title])),
  };
  const [ytCh, stCh] = await Promise.all([kvGet<{ title: string } | null>("yt_channel", null), kvGet<{ title: string } | null>("studio_channel", null)]);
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
    if (id === "studio") {
      if (!ffmpegAvailable()) reason = "Serverda ffmpeg yo'q (Dockerfile)";
      status[id] = reason
        ? { state: "not_configured", reason }
        : erroring.has(id)
          ? { state: "error", reason: erroring.get(id) }
          : { state: studio.working > 0 || recentlyActive.has(id) ? "active" : "idle" };
      continue;
    }
    if (id === "stickers") {
      if (!hasAi && !ffmpegAvailable()) reason = "AI token ham, ffmpeg ham yo'q";
      status[id] = reason
        ? { state: "not_configured", reason }
        : erroring.has(id)
          ? { state: "error", reason: erroring.get(id) }
          : { state: stickers.working > 0 || recentlyActive.has(id) ? "active" : "idle" };
      continue;
    }
    if (id === "pc") {
      status[id] = !pc.devices
        ? { state: "not_configured", reason: "Kompyuter ulanmagan — botga /kompyuter" }
        : erroring.has(id)
          ? { state: "error", reason: erroring.get(id) }
          : { state: recentlyActive.has(id) ? "active" : "idle", reason: pc.online ? undefined : "Hamma kompyuterlar oflayn" };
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
  const pending: Record<string, number> = { telegram: queue.drafts, core: pendingApprovals(), studio: studio.awaiting };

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
    studio: { ...studio, youtube: ytCh?.title ?? null, channel: stCh?.title ?? null, ffmpeg: ffmpegAvailable() },
    stickers,
    pc,
  };
}
