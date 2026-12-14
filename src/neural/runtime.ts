/**
 * Agentlarning haqiqiy ish holati: har bir ish (operatsiya) agent_tasks jadvalida yoziladi.
 *   beginTask → status "working", current_task
 *   endTask   → done/failed, completed_tasks / failed_tasks hisoblagichlari
 * Holat (status) har doim bazadan hisoblanadi — taymer yoki tasodif yo'q:
 *   offline — sozlanmagan (token, ffmpeg, Business ulanish yo'q)
 *   error   — oxirgi 10 daqiqada xato (error_log yoki muvaffaqiyatsiz ish)
 *   working — hozir bajarilayotgan ish bor
 *   online  — oxirgi 5 daqiqada faol bo'lgan
 *   idle    — tayyor, ish yo'q
 */
import fs from "node:fs";
import { browserAvailable } from "../tools/browser.js";
import { sql, kvGet } from "../db.js";
import { bus, type AgentId } from "../events.js";
import { errorAgent } from "../universe.js";
import { AGENT_LIST } from "./model.js";
import { ffmpegAvailable } from "../studio/ffmpeg.js";
import { recordTool } from "./tools.js";

export type AgentStatus = "online" | "idle" | "working" | "error" | "offline";

export async function beginTask(
  agent: AgentId,
  kind: string,
  title: string,
  o: { flowId?: string | null; ref?: string | null; input?: string | null; attempt?: number } = {}
): Promise<number> {
  const [r] = await sql(`INSERT INTO agent_tasks (agent_id, kind, title, flow_id, ref, input, attempt) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [
    agent,
    kind,
    title.replace(/\s+/g, " ").slice(0, 200),
    o.flowId ?? null,
    o.ref ?? null,
    o.input ? o.input.slice(0, 4000) : null,
    o.attempt ?? 1,
  ]);
  await sql(`UPDATE agents SET current_task=$2, last_activity=now(), updated_at=now() WHERE agent_id=$1`, [agent, r.id]);
  void pushAgent(agent);
  void recordTool(agent, kind, "start"); // Studio ishlari — o'z tool tugunlarida
  return r.id as number;
}

export async function endTask(id: number | null | undefined, ok: boolean, error?: string, result?: string, metrics?: { tokens?: number | null; toolUses?: number | null }) {
  if (!id) return;
  const [t] = await sql(
    `UPDATE agent_tasks SET status=$2, error=$3, result=COALESCE($4, result), tokens=COALESCE($5, tokens), tool_uses=COALESCE($6, tool_uses), finished_at=now()
      WHERE id=$1 AND status='running' RETURNING agent_id, kind`,
    [id, ok ? "done" : "failed", error ? error.slice(0, 500) : null, result ? result.slice(0, 4000) : null, metrics?.tokens ?? null, metrics?.toolUses ?? null]
  );
  if (!t) return;
  void recordTool(t.agent_id, t.kind, ok ? "ok" : "error", error);
  const next = await sql(`SELECT id FROM agent_tasks WHERE agent_id=$1 AND status='running' ORDER BY id DESC LIMIT 1`, [t.agent_id]);
  await sql(
    `UPDATE agents SET current_task=$2, last_activity=now(), updated_at=now(),
            completed_tasks = completed_tasks + $3, failed_tasks = failed_tasks + $4,
            last_error = CASE WHEN $4=1 THEN $5 ELSE last_error END,
            last_error_at = CASE WHEN $4=1 THEN now() ELSE last_error_at END
      WHERE agent_id=$1`,
    [t.agent_id, next[0]?.id ?? null, ok ? 1 : 0, ok ? 0 : 1, error?.slice(0, 300) ?? null]
  );
  void pushAgent(t.agent_id);
}

/** Qisqa ish uchun: boshlash + natijani kutish + yopish (xato bo'lsa failed, xato qayta otiladi) */
export async function withTask<T>(agent: AgentId, kind: string, title: string, o: { flowId?: string | null; ref?: string | null }, fn: (taskId: number) => Promise<T>): Promise<T> {
  const id = await beginTask(agent, kind, title, o);
  try {
    const r = await fn(id);
    await endTask(id, true);
    return r;
  } catch (e: any) {
    await endTask(id, false, String(e?.message ?? e));
    throw e;
  }
}

/** Sozlanmaganlik sababi (offline) */
async function offlineReason(agent: string): Promise<string | null> {
  const hasSub = Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN);
  const hasKey = Boolean(process.env.JARVIS_ANTHROPIC_API_KEY);
  if (agent === "telegram") {
    const conn = await kvGet<{ enabled: boolean } | null>("business_connection", null);
    if (!hasSub && !hasKey) return "AI token yo'q";
    if (!conn?.enabled) return "Telegram Business ulanmagan";
    return null;
  }
  if (agent === "studio") return ffmpegAvailable() ? null : "Serverda ffmpeg yo'q";
  if (agent === "memory") return null; // PostgreSQL
  if (agent === "browser" && !browserAvailable()) return "Serverda Chromium yo'q";
  if (agent === "data" && !pythonAvailable()) return "Serverda Python (pandas) yo'q";
  if (agent === "ops") return null; // ichki ma'lumot (PostgreSQL) — har doim
  // Core (xabar tahlili), Secretary (vazifa, pochta), Security (haqorat tekshiruvi) API key bilan ham ishlaydi
  if (agent === "core" || agent === "secretary" || agent === "security") return hasSub || hasKey ? null : "AI token yo'q";
  return hasSub ? null : "CLAUDE_CODE_OAUTH_TOKEN yo'q (subagentlar Pro obuna bilan ishlaydi)";
}

const pythonAvailable = () => ["/usr/bin/python3", "/usr/local/bin/python3"].some((p) => fs.existsSync(p));

/** ai_usage.source → agent (resurs sarfi) */
const USAGE_SOURCES: Record<string, string[]> = {
  core: ["agent", "mind"],
  telegram: ["telegram", "group", "digest", "report"],
  secretary: ["mail"],
  studio: ["studio"],
};

export type AgentRuntime = {
  agent_id: string;
  status: AgentStatus;
  reason: string | null;
  current_task: { id: number; kind: string; title: string; started_at: string } | null;
  completed_tasks: number;
  failed_tasks: number;
  memory_id: string;
  memory_count: number;
  connections: number;
  last_activity: string | null;
  last_error: string | null;
  resource_usage: {
    tokens_24h: number | null;
    cost_usd_24h: number | null;
    calls_24h: number | null;
    cpu_sec_24h?: number | null;
    /** LIVE: vazifalar soni va ularga ketgan vaqt (agent_tasks, 24 soat) */
    tasks_24h?: number;
    time_sec_24h?: number;
    note?: string;
  };
};

export async function agentRuntimes(only?: string): Promise<AgentRuntime[]> {
  const list = only ? AGENT_LIST.filter((a) => a === only) : [...AGENT_LIST];
  const rows = await sql(
    `SELECT a.*, t.kind AS t_kind, t.title AS t_title, t.started_at AS t_started
       FROM agents a LEFT JOIN agent_tasks t ON t.id=a.current_task AND t.status='running'
      WHERE a.agent_id = ANY($1)`,
    [list]
  );
  const errs = await sql(`SELECT source, max(created_at) AS at, max(message) AS message FROM error_log WHERE created_at > now() - interval '10 minutes' GROUP BY source`);
  const errBy = new Map<string, string>();
  for (const e of errs) errBy.set(errorAgent(e.source), String(e.message).slice(0, 200));
  const conns = await sql(
    `SELECT n, count(*)::int AS c FROM (
       SELECT source_node_id AS n FROM neural_connections WHERE status<>'removed' AND origin<>'data'
       UNION ALL SELECT target_node_id FROM neural_connections WHERE status<>'removed' AND origin<>'data') x GROUP BY n`
  );
  const connBy = new Map<string, number>(conns.map((r) => [r.n, r.c]));
  const mem = await sql(`SELECT coalesce(agent_id,'') AS a, count(*)::int AS c FROM memory GROUP BY 1`);
  const memBy = new Map<string, number>(mem.map((r) => [r.a, r.c]));
  const memTotal = mem.reduce((t, r) => t + r.c, 0);
  const usage = await sql(
    `SELECT source, count(*)::int AS calls, sum(input_tokens + output_tokens)::int AS tokens, sum(cost_usd)::float AS cost
       FROM ai_usage WHERE created_at > now() - interval '24 hours' GROUP BY source`
  );
  // LIVE: har agentning 24 soatlik vazifalari — soni, vaqti, subagent tokenlari
  const taskUse = await sql(
    `SELECT agent_id, count(*)::int AS n, coalesce(sum(EXTRACT(EPOCH FROM (COALESCE(finished_at, now()) - started_at))),0)::float AS sec,
            sum(tokens)::int AS tokens
       FROM agent_tasks WHERE started_at > now() - interval '24 hours' GROUP BY agent_id`
  );
  const tuBy = new Map(taskUse.map((x: any) => [x.agent_id, x]));
  const [cpu] = await sql(`SELECT coalesce(sum(render_sec),0)::float AS s FROM studio_videos WHERE updated_at > now() - interval '24 hours'`).catch(() => [{ s: null }]);

  const out: AgentRuntime[] = [];
  for (const id of list) {
    const r = rows.find((x) => x.agent_id === id) ?? {};
    const reason = await offlineReason(id);
    const recentFail = r.last_error_at && Date.now() - new Date(r.last_error_at).getTime() < 10 * 60_000;
    const err = errBy.get(id) ?? (recentFail ? r.last_error : null);
    const working = Boolean(r.t_kind);
    const recent = r.last_activity && Date.now() - new Date(r.last_activity).getTime() < 5 * 60_000;
    // Haqiqatan ish bajarayotgan agent "offline" ko'rsatilmaydi
    const status: AgentStatus = working ? "working" : reason ? "offline" : err ? "error" : recent ? "online" : "idle";
    const src = USAGE_SOURCES[id];
    const u = src ? usage.filter((x) => src.includes(x.source)) : [];
    out.push({
      agent_id: id,
      status,
      reason: reason ?? err ?? null,
      current_task: working ? { id: r.current_task, kind: r.t_kind, title: r.t_title, started_at: new Date(r.t_started).toISOString() } : null,
      completed_tasks: r.completed_tasks ?? 0,
      failed_tasks: r.failed_tasks ?? 0,
      memory_id: id === "memory" ? "memory:*" : `memory:agent:${id}`,
      memory_count: id === "memory" ? memTotal : memBy.get(id) ?? 0,
      connections: connBy.get(id === "core" ? "core" : `agent:${id}`) ?? 0,
      last_activity: r.last_activity ? new Date(r.last_activity).toISOString() : null,
      last_error: r.last_error ?? null,
      resource_usage: (() => {
        const tu: any = tuBy.get(id);
        const live = { tasks_24h: tu?.n ?? 0, time_sec_24h: Math.round(tu?.sec ?? 0) };
        const subTokens: number | null = tu?.tokens ?? null; // Agent SDK <usage> — subagent o'zi sarflagan tokenlar
        if (src)
          return {
            tokens_24h: u.reduce((t, x) => t + (x.tokens ?? 0), 0) + (id === "core" ? 0 : subTokens ?? 0),
            cost_usd_24h: u.some((x) => x.cost !== null) ? u.reduce((t, x) => t + (x.cost ?? 0), 0) : null,
            calls_24h: u.reduce((t, x) => t + x.calls, 0),
            ...live,
            ...(id === "studio" ? { cpu_sec_24h: cpu?.s ?? null } : {}),
            ...(id === "core" ? { note: "Narx — butun sessiya (subagentlar bilan); tokenlar har agentda alohida ham ko'rsatiladi" } : {}),
          };
        return {
          tokens_24h: subTokens,
          cost_usd_24h: null,
          calls_24h: null,
          ...live,
          note: subTokens === null ? "Token o'lchovi hali yo'q (yangi vazifalardan boshlab)" : "Tokenlar — Agent SDK o'lchovi; narx Core sessiyasi hisobida",
        };
      })(),
    });
  }
  return out;
}

/** WebSocket: agent holati o'zgarganda */
async function pushAgent(agent: string) {
  try {
    const [rt] = await agentRuntimes(agent);
    if (rt) bus.emit("agent", rt);
  } catch {
    /* */
  }
}

/** Eski operatsiyalarni tozalash (30 kun) */
export function startNeuralCleanup() {
  setInterval(() => sql(`DELETE FROM agent_tasks WHERE status<>'running' AND started_at < now() - interval '30 days'`).catch(() => {}), 6 * 3600_000);
}

export { AGENT_LIST };
