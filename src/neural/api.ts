/**
 * NEURAL ENGINE API (sessiya bilan, server.ts orqali):
 *   GET /api/neural/agents                 — har bir agentning real holati
 *   GET /api/neural/agents/:id             — + so'nggi ishlar, bog'lanishlar, hodisalar
 *   GET /api/neural/connections            — ?node=agent:telegram  yoki  ?between=core,agent:telegram  yoki  hammasi (agent darajasi)
 *   GET /api/neural/connections/:id        — bog'lanish + so'nggi hodisalar
 *   GET /api/neural/events/:id             — hodisa + shu oqimdagi boshqa hodisalar + agent ishi
 *   GET /api/neural/tools                  — agent tool'lari (koddan) + real ishlatish hisoblagichlari
 *   GET /api/neural/tasks/:id              — agent ishi (operatsiya) + uning hodisalari
 */
import { api, HttpError } from "../server.js";
import { sql } from "../db.js";
import { agentRuntimes, AGENT_LIST } from "./runtime.js";
import { LIVE_STATUS_SQL } from "./connections.js";
import { toolList } from "./tools.js";

const int = (s: string) => {
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, "id");
  return n;
};
const NODE_RE = /^[a-z_]+(:[\w:.-]{1,80})?$/;

const CONN_SELECT = `
  SELECT c.connection_id, c.source_node_id, c.target_node_id, c.connection_type, c.origin, c.note, c.event_count,
         c.last_event_id, c.created_at, c.updated_at, ${LIVE_STATUS_SQL} AS status,
         e.kind AS last_kind, e.text AS last_text, e.created_at AS last_event_at, e.status AS last_event_status
    FROM neural_connections c LEFT JOIN events e ON e.id = c.last_event_id`;

const EVENT_COLS = `id, kind, src AS source, dst AS target, text, status, task_id, flow_id, connection_id, size, chat_id, node, created_at AS ts`;

export function registerNeuralApi() {
  api("GET", /^\/api\/neural\/agents$/, async () => agentRuntimes());
  api("GET", /^\/api\/neural\/tools$/, async () => toolList());

  api("GET", /^\/api\/neural\/agents\/([a-z]+)$/, async ({ params }) => {
    const id = params[0];
    if (!(AGENT_LIST as readonly string[]).includes(id)) throw new HttpError(404, "Agent yo'q");
    const node = id === "core" ? "core" : `agent:${id}`;
    const [rt] = await agentRuntimes(id);
    const [tasks, connections, events] = await Promise.all([
      sql(`SELECT id, kind, title, status, flow_id, ref, error, started_at, finished_at FROM agent_tasks WHERE agent_id=$1 ORDER BY id DESC LIMIT 15`, [id]),
      sql(`${CONN_SELECT} WHERE (c.source_node_id=$1 OR c.target_node_id=$1) AND c.status<>'removed' AND c.origin<>'data' ORDER BY c.updated_at DESC LIMIT 30`, [node]),
      sql(`SELECT ${EVENT_COLS} FROM events WHERE src=$1 OR dst=$1 ORDER BY id DESC LIMIT 15`, [id]),
    ]);
    return { ...rt, tasks, connectionsList: connections, events };
  });

  api("GET", /^\/api\/neural\/connections$/, async ({ query }) => {
    const node = query.get("node");
    const between = query.get("between");
    if (between) {
      const [a, b] = between.split(",");
      if (!NODE_RE.test(a ?? "") || !NODE_RE.test(b ?? "")) throw new HttpError(400, "between");
      return sql(
        `${CONN_SELECT} WHERE ((c.source_node_id=$1 AND c.target_node_id=$2) OR (c.source_node_id=$2 AND c.target_node_id=$1)) AND c.status<>'removed' ORDER BY c.connection_id`,
        [a, b]
      );
    }
    if (node) {
      if (!NODE_RE.test(node)) throw new HttpError(400, "node");
      return sql(`${CONN_SELECT} WHERE (c.source_node_id=$1 OR c.target_node_id=$1) AND c.status<>'removed' ORDER BY c.updated_at DESC LIMIT 100`, [node]);
    }
    // Agent darajasidagi (code + event) bog'lanishlar — koinotdagi iplar uchun
    return sql(`${CONN_SELECT} WHERE c.origin<>'data' AND c.status<>'removed' ORDER BY c.connection_id`);
  });

  api("GET", /^\/api\/neural\/connections\/(\d+)$/, async ({ params }) => {
    const id = int(params[0]);
    const [c] = await sql(`${CONN_SELECT} WHERE c.connection_id=$1`, [id]);
    if (!c) throw new HttpError(404, "Bog'lanish yo'q");
    const events = await sql(`SELECT ${EVENT_COLS} FROM events WHERE connection_id=$1 ORDER BY id DESC LIMIT 20`, [id]);
    return { ...c, events };
  });

  api("GET", /^\/api\/neural\/events\/(\d+)$/, async ({ params }) => {
    const id = int(params[0]);
    const [e] = await sql(`SELECT ${EVENT_COLS} FROM events WHERE id=$1`, [id]);
    if (!e) throw new HttpError(404, "Hodisa yo'q (30 kundan eski hodisalar o'chiriladi)");
    const [flow, task, conn] = await Promise.all([
      e.flow_id ? sql(`SELECT ${EVENT_COLS} FROM events WHERE flow_id=$1 ORDER BY id LIMIT 30`, [e.flow_id]) : Promise.resolve([]),
      e.task_id ? sql(`SELECT id, agent_id, kind, title, status, error, started_at, finished_at FROM agent_tasks WHERE id=$1`, [e.task_id]) : Promise.resolve([]),
      e.connection_id ? sql(`${CONN_SELECT} WHERE c.connection_id=$1`, [e.connection_id]) : Promise.resolve([]),
    ]);
    return { ...e, flow, task: task[0] ?? null, connection: conn[0] ?? null };
  });

  api("GET", /^\/api\/neural\/tasks\/(\d+)$/, async ({ params }) => {
    const id = int(params[0]);
    const [t] = await sql(`SELECT * FROM agent_tasks WHERE id=$1`, [id]);
    if (!t) throw new HttpError(404, "Ish topilmadi");
    const events = await sql(`SELECT ${EVENT_COLS} FROM events WHERE task_id=$1 ORDER BY id`, [id]);
    return { ...t, events };
  });
}
