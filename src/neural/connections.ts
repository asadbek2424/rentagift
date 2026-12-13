import { sql } from "../db.js";

/** Hodisa turi → bog'lanish turi (bir juft tugun orasida bir nechta turdagi bog'lanish bo'lishi mumkin). */
export const CONNECTION_TYPE: Record<string, string> = {
  message_in: "message",
  reply: "reply",
  notify: "notify",
  spam: "notify",
  delegate: "dispatch",
  agent_done: "result",
  result: "result",
  memory: "memory",
  reminder: "reminder",
  node: "create",
  task_done: "result",
  process: "process",
  task: "command",
  error: "error",
};

/**
 * Hodisa bo'yicha bog'lanishni topish yoki yaratish (faqat haqiqiy manba → nishon juftligi uchun).
 * Qaytaradi: connection_id (o'z-o'ziga hodisalarda null).
 */
export async function touchConnection(source: string, target: string, kind: string, eventStatus: string): Promise<number | null> {
  if (source === target) return null;
  const type = CONNECTION_TYPE[kind] ?? kind;
  const err = eventStatus === "error" || eventStatus === "failed";
  const status = err ? "error" : "active";
  const at = err ? new Date() : null;
  const [u] = await sql(
    `UPDATE neural_connections SET status=$4, updated_at=now(), last_error_at=COALESCE($5, last_error_at)
      WHERE source_node_id=$1 AND target_node_id=$2 AND connection_type=$3 RETURNING connection_id`,
    [source, target, type, status, at]
  );
  if (u) return u.connection_id as number;
  const [r] = await sql(
    `INSERT INTO neural_connections (source_node_id, target_node_id, connection_type, origin, status, event_count, last_error_at)
     VALUES ($1,$2,$3,'event',$4,0,$5)
     ON CONFLICT (source_node_id, target_node_id, connection_type) DO UPDATE SET status=$4, updated_at=now()
     RETURNING connection_id`,
    [source, target, type, status, at]
  );
  return r.connection_id as number;
}

export async function linkEvent(connectionId: number, eventId: number) {
  await sql(`UPDATE neural_connections SET last_event_id=$2, event_count=event_count+1 WHERE connection_id=$1`, [connectionId, eventId]);
}

/**
 * Ko'rsatiladigan holat: faol (oxirgi 60 s da hodisa), xato (oxirgi 2 daq ichida xato — vaqtincha), aks holda bo'sh.
 * Bazadagi "active/error" qiymati vaqt o'tishi bilan shu funksiya orqali "idle"ga qaytadi.
 */
export const LIVE_STATUS_SQL = `CASE
  WHEN c.status='removed' THEN 'removed'
  WHEN c.last_error_at > now() - interval '2 minutes' THEN 'error'
  WHEN e.created_at > now() - interval '60 seconds' THEN 'active'
  ELSE 'idle' END`;
