/**
 * Dynamic Neural Universe: ARES'ning "miyasi".
 * Har bir HAQIQIY yulduz (Real Node) bazadagi haqiqiy narsadan quriladi: agent, loyiha, xotira, vazifa, integratsiya.
 * Graf har safar bazadan qayta yig'iladi, shuning uchun o'chirilgan narsa koinotdan ham yo'qoladi.
 * Dekorativ yulduzlar (Ambient Stars) faqat frontendda, ular bazada yo'q.
 */
import { sql, kvGet } from "./db.js";
import { AGENT_IDS, type AgentId } from "./events.js";

export type NodeType = "core" | "agent" | "project" | "memory" | "task" | "integration" | "video" | "sticker";
export type NodeStatus = "ok" | "active" | "error" | "done" | "off";
export type UNode = {
  id: string;
  type: NodeType;
  name: string;
  status: NodeStatus;
  /** Bog'langan asosiy yulduz (ota): yangi yulduz shu yerdan "tug'iladi" */
  parent: string | null;
  /** Qo'shimcha bog'lanishlar (masalan, xotira ↔ loyiha) */
  links: string[];
  detail?: string;
  created_at?: string;
  /** NEURAL ENGINE: doimiy joylashuv (otaga nisbatan) — neural_nodes'dan */
  pos?: { dist: number; az: number; el: number };
  /** ota bilan bog'lanishning connection_id si */
  parentConn?: number | null;
  /** Bu yulduz real obyektmi (hammasi true; dekorativ yulduzlar bu ro'yxatga kirmaydi) */
  ref?: { table: string; id: string } | null;
};

export async function migrateUniverse() {
  await sql(`
    CREATE TABLE IF NOT EXISTS projects (
      id          SERIAL PRIMARY KEY,
      name        TEXT NOT NULL UNIQUE,
      status      TEXT NOT NULL DEFAULT 'active',   -- active | paused | done | idea
      description TEXT NOT NULL DEFAULT '',
      tech        TEXT NOT NULL DEFAULT '',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE events ADD COLUMN IF NOT EXISTS node TEXT;
  `);
}

/** Xato manbasi → qaysi yulduz qizarsin */
export function errorNode(source: string): string {
  const s = source.toLowerCase();
  if (s.includes("userbot")) return "int:userbot";
  if (s.includes("guruh") || s.includes("group")) return "agent:telegram";
  if (s.includes("telegram") || s.includes("jarvis") || s.includes("brain")) return "agent:telegram";
  if (s.includes("hq")) return "int:hq";
  if (s.includes("mail")) return "int:mail";
  if (s.includes("studio") || s.includes("youtube")) return "agent:studio";
  if (s.includes("sticker") || s.includes("stiker")) return "agent:stickers";
  if (s === "pc" || s.startsWith("pc ") || s.startsWith("pc:") || s.includes("kompyuter")) return "agent:pc";
  const a = AGENT_IDS.find((id) => id !== "pc" && s.includes(id));
  return a ? (a === "core" ? "core" : `agent:${a}`) : "core";
}
export function errorAgent(source: string): AgentId {
  const n = errorNode(source);
  if (n.startsWith("agent:")) return n.slice(6) as AgentId;
  return n === "int:userbot" ? "telegram" : "core";
}

const AGENT_NAMES: Record<string, string> = {
  telegram: "Telegram AI",
  developer: "Developer AI",
  research: "Research AI",
  computer: "Computer AI",
  business: "Business AI",
  secretary: "Secretary AI",
  planner: "Planner AI",
  critic: "Critic/QA AI",
  ops: "Monitor/Ops AI",
  social: "Social Media AI",
  data: "Data/Analyst AI",
  browser: "Browser AI",
  devops: "DevOps AI",
  security: "Security AI",
  memory: "Memory AI",
  studio: "Stick War Video Studio",
  stickers: "Sticker Studio",
  pc: "Kompyuter agenti",
};

const clip = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export async function buildUniverse(): Promise<{ nodes: UNode[]; ts: string }> {
  const nodes: UNode[] = [];
  const errs = await sql(
    `SELECT source, max(message) AS message FROM error_log WHERE created_at > now() - interval '1 hour' GROUP BY source`
  );
  const erroring = new Map<string, string>();
  for (const e of errs) erroring.set(errorNode(e.source), e.message);
  const st = (id: string, base: NodeStatus = "ok"): NodeStatus => (erroring.has(id) ? "error" : base);

  // ---- Core va agentlar ----
  nodes.push({ id: "core", type: "core", name: "ARES Core", status: st("core"), parent: null, links: [], detail: erroring.get("core") });
  for (const a of AGENT_IDS) {
    if (a === "core") continue;
    const id = `agent:${a}`;
    nodes.push({ id, type: "agent", name: AGENT_NAMES[a] ?? a, status: st(id), parent: "core", links: [], detail: erroring.get(id) });
  }

  // ---- Loyihalar ----
  const projects = await sql(`SELECT id, name, status, description, tech, created_at FROM projects ORDER BY id`);
  const projByName = projects.map((p) => ({ id: `project:${p.id}`, key: String(p.name).toLowerCase() }));
  const findProject = (text: string) => {
    const t = text.toLowerCase();
    return projByName.find((p) => p.key.length >= 3 && t.includes(p.key))?.id ?? null;
  };
  for (const p of projects) {
    nodes.push({
      id: `project:${p.id}`,
      type: "project",
      name: p.name,
      status: p.status === "done" ? "done" : p.status === "paused" ? "off" : "ok",
      parent: "agent:developer",
      links: ["core"],
      detail: [p.description, p.tech && `Texnologiyalar: ${p.tech}`, `Holat: ${p.status}`].filter(Boolean).join("\n"),
      created_at: p.created_at.toISOString(),
    });
  }

  // ---- Xotira (oxirgi 60 ta) ----
  const mem = await sql(`SELECT id, category, title, content, created_at FROM memory ORDER BY updated_at DESC LIMIT 60`);
  for (const m of mem) {
    const proj = findProject(`${m.title} ${m.content}`);
    nodes.push({
      id: `memory:${m.id}`,
      type: "memory",
      name: clip(m.title),
      status: "ok",
      parent: proj ?? "agent:memory",
      links: proj ? ["agent:memory"] : [],
      detail: `${m.category}\n${clip(String(m.content), 240)}`,
      created_at: m.created_at.toISOString(),
    });
  }

  // ---- Vazifalar: ochiqlari va oxirgi 3 kunda bajarilganlari ----
  const tasks = await sql(
    `SELECT id, who, text, status, due_at, created_at FROM tasks
      WHERE status='open' OR created_at > now() - interval '3 days'
      ORDER BY id DESC LIMIT 60`
  );
  for (const t of tasks) {
    const proj = findProject(t.text);
    nodes.push({
      id: `task:${t.id}`,
      type: "task",
      name: clip(t.text),
      status: t.status === "done" ? "done" : "active",
      parent: proj ?? "agent:secretary",
      links: proj ? ["agent:secretary"] : [],
      detail: [t.who && `Kimdan: ${t.who}`, t.due_at && `Muddat: ${new Date(t.due_at).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent" })}`]
        .filter(Boolean)
        .join("\n"),
      created_at: t.created_at.toISOString(),
    });
  }

  // ---- Integratsiyalar (faqat holat, hech qanday token qiymati yo'q) ----
  const conn = await kvGet<{ enabled?: boolean } | null>("business_connection", null);
  const hq = await kvGet<{ channelId?: number; groupId?: number }>("hq", {});
  const userbotOn = !!process.env.TG_SESSION;
  const ints: [string, string, boolean, string][] = [
    ["int:business", "Telegram Business", !!conn?.enabled, "agent:telegram"],
    ["int:userbot", "Userbot", userbotOn, "agent:telegram"],
    ["int:hq", "ARES HQ", !!(hq.channelId || hq.groupId), "core"],
    ["int:github", "GitHub", !!process.env.GITHUB_TOKEN, "agent:developer"],
    ["int:railway", "Railway", !!process.env.RAILWAY_API_TOKEN, "agent:computer"],
    ["int:mail", "Gmail", !!(process.env.MAIL_USER && process.env.MAIL_APP_PASSWORD), "agent:secretary"],
  ];
  for (const [id, name, on, parent] of ints) {
    nodes.push({ id, type: "integration", name, status: st(id, on ? "ok" : "off"), parent, links: [], detail: erroring.get(id) ?? (on ? "Ulangan" : "Ulanmagan") });
  }
  // ---- STICK WAR VIDEO STUDIO: har bir video — kichik yulduz (studio bilan bog'langan) ----
  const yt = await kvGet<{ title?: string } | null>("yt_channel", null);
  const stCh = await kvGet<{ title?: string } | null>("studio_channel", null);
  nodes.push({ id: "int:youtube", type: "integration", name: "YouTube", status: st("int:youtube", yt ? "ok" : "off"), parent: "agent:studio", links: [], detail: yt ? `Kanal: ${yt.title}` : "Ulanmagan — Studio → YouTube Manager" });
  nodes.push({ id: "int:studio_channel", type: "integration", name: "Studio kanali", status: stCh ? "ok" : "off", parent: "agent:studio", links: [], detail: stCh ? `Telegram: ${stCh.title}` : "Ulanmagan — botga /studio connect" });
  const vids = await sql(
    `SELECT id, name, status, meta->>'title' AS title, duration, output_duration, yt_id, created_at FROM studio_videos ORDER BY id DESC LIMIT 40`
  ).catch(() => []);
  const VST: Record<string, NodeStatus> = { published: "done", failed: "error", ready: "ok", approved: "ok" };
  const fmt = (t: number | null) => (t ? `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, "0")}` : "—");
  for (const v of vids) {
    nodes.push({
      id: `video:${v.id}`,
      type: "video",
      name: clip(`#${v.id} ${v.title ?? v.name}`),
      status: VST[v.status] ?? "active",
      parent: "agent:studio",
      links: v.yt_id ? ["int:youtube"] : [],
      detail: [`Holat: ${v.status}`, `Gameplay: ${fmt(v.duration)} → video: ${fmt(v.output_duration)}`, v.yt_id && `YouTube: youtu.be/${v.yt_id}`].filter(Boolean).join("\n"),
      created_at: v.created_at.toISOString(),
    });
  }

  // ---- STICKER STUDIO: har bir stiker — kichik yulduz ----
  // Telegram'da paketdan o'chirilganlarni bilib olamiz (ko'pi bilan daqiqada bir marta)
  await import("./stickers/pipeline.js").then((m) => m.syncPacks()).catch(() => {});
  const stks = await sql(`SELECT id, kind, title, prompt, status, in_pack, created_at FROM stickers WHERE removed_at IS NULL ORDER BY id DESC LIMIT 40`).catch(() => []);
  const SST: Record<string, NodeStatus> = { ready: "ok", failed: "error" };
  for (const k of stks) {
    nodes.push({
      id: `sticker:${k.id}`,
      type: "sticker",
      name: clip(`#${k.id} ${k.title || k.prompt || "Stiker"}`),
      status: k.in_pack ? "done" : SST[k.status] ?? "active",
      parent: "agent:stickers",
      links: [],
      detail: [`${k.kind === "tgs" ? "Animatsiya (.tgs)" : "Video stiker (.webm)"} · ${k.status}`, k.in_pack ? "Paketda" : null].filter(Boolean).join("\n"),
      created_at: k.created_at.toISOString(),
    });
  }

  // ---- KOMPYUTER AGENTI: egasining kompyuterlari (Uy, Noutbuk…) — yadro → agent → kompyuter ----
  const { pcDevices } = await import("./pc/hub.js");
  for (const d of pcDevices()) {
    nodes.push({
      id: `int:pc:${d.id}`,
      type: "integration",
      name: `${d.name}${d.default ? " ⭐" : ""}`,
      status: d.online ? "ok" : "off",
      parent: "agent:pc",
      links: [],
      detail: [d.online ? "🟢 Onlayn" : "⚪ Oflayn", d.info?.os && String(d.info.os), d.info?.host && `Kompyuter: ${d.info.host}`, d.info?.agent && `ARES Agent ${d.info.agent}`]
        .filter(Boolean)
        .join("\n"),
    });
  }
  // ---- ISH KANALLARI: 💻 Kompyuter va 🎨 Stiker kanallari ----
  const rooms = await kvGet<Record<string, { title?: string }>>("rooms", {});
  nodes.push({ id: "int:room:pc", type: "integration", name: "Kompyuter kanali", status: rooms.pc ? "ok" : "off", parent: "agent:pc", links: [], detail: rooms.pc ? `Telegram: ${rooms.pc.title}` : "Ulanmagan — botga /kanal" });
  nodes.push({ id: "int:room:stickers", type: "integration", name: "Stiker kanali", status: rooms.stickers ? "ok" : "off", parent: "agent:stickers", links: [], detail: rooms.stickers ? `Telegram: ${rooms.stickers.title}` : "Ulanmagan — botga /kanal" });

  const groups = await sql(`SELECT chat_id, title FROM groups ORDER BY added_at LIMIT 20`);
  for (const g of groups) {
    nodes.push({ id: `int:group:${g.chat_id}`, type: "integration", name: g.title ?? "Guruh", status: "ok", parent: "agent:telegram", links: [], detail: "Bot qo'shilgan guruh" });
  }

  await persistGraph(nodes);
  return { nodes, ts: new Date().toISOString() };
}


// ---------------- NEURAL ENGINE: tugun va bog'lanishlarni bazada saqlash ----------------

const REF: Record<string, string> = { project: "projects", memory: "memory", task: "tasks", video: "studio_videos", sticker: "stickers", integration: "kv", agent: "agents", core: "agents" };
const DIST: Record<string, number> = { project: 2.7, integration: 1.8, memory: 1.35, task: 1.35, video: 1.5 };

/** Deterministik [0,1) — node_id'dan (joylashuv har safar bir xil) */
function h01(s: string, salt: number) {
  let x = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  return ((x >>> 0) % 100000) / 100000;
}

/**
 * Har bir real yulduz neural_nodes'ga yoziladi (joylashuv faqat BIRINCHI marta beriladi va keyin o'zgarmaydi),
 * ota → bola va qo'shimcha bog'lanishlar neural_connections'ga (origin='data'). Yo'qolganlari removed bo'ladi.
 */
async function persistGraph(nodes: UNode[]) {
  const ids = nodes.map((n) => n.id);
  const types = nodes.map((n) => n.type);
  const labels = nodes.map((n) => n.name.slice(0, 120));
  const parents = nodes.map((n) => n.parent);
  const statuses = nodes.map((n) => n.status);
  const details = nodes.map((n) => n.detail ?? null);
  const refT = nodes.map((n) => REF[n.type] ?? null);
  const refI = nodes.map((n) => (n.id.includes(":") ? n.id.slice(n.id.indexOf(":") + 1) : n.id));
  const dist = nodes.map((n) => (DIST[n.type] ?? 1.5) * (0.85 + h01(n.id, 1) * 0.4));
  const az = nodes.map((n) => h01(n.id, 2) * Math.PI * 2);
  const el = nodes.map((n) => (h01(n.id, 3) - 0.5) * 1.3);
  await sql(
    `INSERT INTO neural_nodes (node_id, node_type, label, parent_id, status, detail, ref_table, ref_id, pos_dist, pos_az, pos_el)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::real[], $10::real[], $11::real[])
     ON CONFLICT (node_id) DO UPDATE SET node_type=EXCLUDED.node_type, label=EXCLUDED.label, parent_id=EXCLUDED.parent_id,
       status=EXCLUDED.status, detail=EXCLUDED.detail, removed_at=NULL,
       updated_at = CASE WHEN neural_nodes.label IS DISTINCT FROM EXCLUDED.label OR neural_nodes.status IS DISTINCT FROM EXCLUDED.status THEN now() ELSE neural_nodes.updated_at END`,
    [ids, types, labels, parents, statuses, details, refT, refI, dist, az, el]
  );
  await sql(`UPDATE neural_nodes SET removed_at=now() WHERE removed_at IS NULL AND NOT (node_id = ANY($1))`, [ids]);

  // Bog'lanishlar: ota → bola ("contains"), qo'shimcha ("related"/"mentions")
  const src: string[] = [];
  const dst: string[] = [];
  const typ: string[] = [];
  const note: string[] = [];
  for (const n of nodes) {
    if (n.parent && n.type !== "agent") {
      src.push(n.parent);
      dst.push(n.id);
      typ.push("contains");
      note.push(n.parent.startsWith("project:") ? "Matnda loyiha nomi uchragan" : "Obyekt shu agentga tegishli");
    }
    for (const l of n.links) {
      src.push(n.id);
      dst.push(l);
      typ.push(n.type === "memory" || n.type === "task" ? "mentions" : "related");
      note.push(n.type === "video" ? "Video YouTube'ga yuklangan" : "Qo'shimcha bog'lanish");
    }
  }
  if (src.length) {
    // faqat yangilarini qo'shamiz (sequence behuda o'smasin), mavjudlarini qayta tiklaymiz
    await sql(
      `INSERT INTO neural_connections (source_node_id, target_node_id, connection_type, origin, status, note)
       SELECT s, t, ty, 'data', 'idle', no FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS x(s, t, ty, no)
        WHERE NOT EXISTS (SELECT 1 FROM neural_connections c WHERE c.source_node_id=x.s AND c.target_node_id=x.t AND c.connection_type=x.ty)
       ON CONFLICT DO NOTHING`,
      [src, dst, typ, note]
    );
    await sql(
      `UPDATE neural_connections c SET status='idle', updated_at=now()
         FROM unnest($1::text[], $2::text[], $3::text[]) AS x(s, t, ty)
        WHERE c.status='removed' AND x.s=c.source_node_id AND x.t=c.target_node_id AND x.ty=c.connection_type`,
      [src, dst, typ]
    );
  }
  await sql(
    `UPDATE neural_connections c SET status='removed', updated_at=now()
      WHERE origin='data' AND status<>'removed'
        AND NOT EXISTS (SELECT 1 FROM unnest($1::text[], $2::text[], $3::text[]) AS x(s, t, ty) WHERE x.s=c.source_node_id AND x.t=c.target_node_id AND x.ty=c.connection_type)`,
    [src, dst, typ]
  );

  // Saqlangan joylashuv va bog'lanish id'larini qaytaramiz
  const pos = await sql(`SELECT node_id, pos_dist, pos_az, pos_el FROM neural_nodes WHERE node_id = ANY($1)`, [ids]);
  const posBy = new Map(pos.map((p) => [p.node_id, { dist: p.pos_dist, az: p.pos_az, el: p.pos_el }]));
  const pc = await sql(`SELECT connection_id, source_node_id, target_node_id FROM neural_connections WHERE origin='data' AND connection_type='contains' AND status<>'removed' AND target_node_id = ANY($1)`, [ids]);
  const pcBy = new Map(pc.map((c) => [`${c.source_node_id}>${c.target_node_id}`, c.connection_id]));
  for (const n of nodes) {
    n.pos = posBy.get(n.id);
    n.parentConn = n.parent ? pcBy.get(`${n.parent}>${n.id}`) ?? null : null;
    n.ref = REF[n.type] ? { table: REF[n.type], id: n.id.includes(":") ? n.id.slice(n.id.indexOf(":") + 1) : n.id } : null;
  }
}
