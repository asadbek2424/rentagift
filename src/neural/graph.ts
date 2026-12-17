/**
 * ARES TIRIK TARMOQ (living graph) — koinotdagi har bir tugun va bog'lanish HAQIQIY narsa va HAQIQIY hodisadan.
 *
 * Tugunlar: core, agent:<id>, tool:<agent>:<tool>, contact:<chat_id>, group:<chat_id>, memory:<id>, project:<id>,
 *           task:<id>, video:<id>, file:<yo'l>, domain:<host>.
 * Bog'lanish real hodisada tug'iladi (agent tool'ni ishlatdi, tool shu kontaktni o'qidi, Research shu saytni ochdi…).
 * Har ishlatilganda KUCHAYADI (Hebb qoidasi: w ← w·e^(−Δt/τ) + 1), ishlatilmasa kunlar davomida SO'NADI (τ = 7 kun).
 * Tarmoq faqat o'sadi: yangi tugun otasidan "unib chiqadi" (WS: graph/grow), ish davomida impulslar yuradi (graph/pulse).
 * Hech narsa o'ylab topilmaydi: birinchi ishga tushishda graf bazadagi mavjud tarixdan (born_at = haqiqiy sana) tiklanadi.
 */
import fs from "node:fs";
import path from "node:path";
import { sql, kvGet, kvSet } from "../db.js";
import { bus } from "../events.js";

export const TAU_SEC = 7 * 24 * 3600;
export type GNodeType = "core" | "agent" | "tool" | "contact" | "group" | "memory" | "project" | "task" | "video" | "sticker" | "file" | "domain" | "service" | "skill" | "workflow";
export type GNode = { id: string; type: GNodeType; label: string; parent: string | null; born_at: string; last_at: string; hits: number };
export type GEdge = { src: string; dst: string; kind: string; weight: number; hits: number; born_at: string; last_at: string };
export type NodeDef = { id: string; type: GNodeType; label: string; parent: string | null };

export async function migrateGraph() {
  await sql(`
    CREATE TABLE IF NOT EXISTS graph_nodes (
      id       TEXT PRIMARY KEY,
      type     TEXT NOT NULL,
      label    TEXT NOT NULL,
      parent   TEXT,
      born_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      hits     INT NOT NULL DEFAULT 1,
      gone_at  TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS graph_edges (
      src      TEXT NOT NULL,
      dst      TEXT NOT NULL,
      kind     TEXT NOT NULL,
      weight   REAL NOT NULL DEFAULT 1,   -- last_at paytidagi vazn; hozirgisi = weight·e^(−(now−last_at)/τ)
      hits     INT NOT NULL DEFAULT 1,
      born_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (src, dst)
    );
    CREATE INDEX IF NOT EXISTS graph_edges_dst ON graph_edges (dst);
    CREATE INDEX IF NOT EXISTS graph_nodes_born ON graph_nodes (born_at);
  `);
  if (!(await kvGet<boolean>("graph_backfill_v1", false))) {
    await backfill().catch((e) => console.error("graph backfill:", e));
    await kvSet("graph_backfill_v1", true);
  }
}

const clip = (s: string, n = 48) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t || "—";
};

/** Tugun ota-onasi bo'lmasa (masalan kontakt) — tabiiy ota (agent) */
const DEFAULT_PARENT: Partial<Record<GNodeType, string>> = {
  agent: "core",
  contact: "agent:telegram",
  group: "agent:telegram",
  memory: "agent:memory",
  project: "core",
  task: "agent:secretary",
  video: "agent:studio",
  sticker: "agent:stickers",
  file: "core",
  domain: "agent:research",
};

const AGENT_LABEL: Record<string, string> = {
  core: "ARES Core",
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
  cs2: "CS2 Highlights AI",
};
export const agentNode = (a: string) => (a === "core" ? "core" : `agent:${a}`);
export const agentDef = (a: string): NodeDef => ({ id: agentNode(a), type: a === "core" ? "core" : "agent", label: AGENT_LABEL[a] ?? a, parent: a === "core" ? null : "core" });
export const toolDef = (agent: string, tool: string): NodeDef => ({ id: `tool:${agent}:${tool}`, type: "tool", label: tool, parent: agentNode(agent) });

// ---------------------------------------------------------------- yozish

type Observation = { nodes?: NodeDef[]; edges?: [string, string, string][]; pulse?: string[]; pulseKind?: string };

/**
 * Real hodisani grafga yozish: tugunlar (yangisi tug'iladi, eskisi "ko'rildi"), bog'lanishlar (Hebb bo'yicha kuchayadi).
 * Natija WS orqali: { op: "grow", nodes, edges, born } va ixtiyoriy impuls.
 */
export async function observe(o: Observation) {
  try {
    const born: string[] = [];
    const outNodes: GNode[] = [];
    const seen = new Set<string>();
    for (const n of o.nodes ?? []) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      const parent = n.parent ?? DEFAULT_PARENT[n.type] ?? null;
      const [r] = await sql(
        `INSERT INTO graph_nodes (id, type, label, parent) VALUES ($1,$2,$3,$4)
         ON CONFLICT (id) DO UPDATE SET last_at=now(), hits=graph_nodes.hits+1, gone_at=NULL,
           label=CASE WHEN EXCLUDED.label <> '—' THEN EXCLUDED.label ELSE graph_nodes.label END
         RETURNING id, type, label, parent, born_at, last_at, hits, (xmax = 0) AS inserted`,
        [n.id, n.type, clip(n.label), parent]
      );
      if (r.inserted) born.push(r.id);
      outNodes.push(row2node(r));
    }
    const outEdges: GEdge[] = [];
    for (const [src, dst, kind] of o.edges ?? []) {
      if (src === dst) continue;
      const [r] = await sql(
        `INSERT INTO graph_edges (src, dst, kind) VALUES ($1,$2,$3)
         ON CONFLICT (src, dst) DO UPDATE SET
           weight = graph_edges.weight * exp(-GREATEST(0, EXTRACT(EPOCH FROM now() - graph_edges.last_at)) / ${TAU_SEC}) + 1,
           hits = graph_edges.hits + 1, last_at = now(), kind = EXCLUDED.kind
         RETURNING src, dst, kind, weight, hits, born_at, last_at`,
        [src, dst, kind]
      );
      outEdges.push(row2edge(r));
    }
    if (outNodes.length || outEdges.length) bus.emit("graph", { op: "grow", nodes: outNodes, edges: outEdges, born });
    if (o.pulse && o.pulse.length) pulse(o.pulse, o.pulseKind ?? "flow");
  } catch (e) {
    console.error("graph observe:", e);
  }
}

/** Impuls: real ish qadami yo'l bo'ylab yuguradi (bazaga yozilmaydi) */
export function pulse(pathIds: string[], kind = "flow") {
  if (!pathIds.length) return;
  bus.emit("graph", { op: "pulse", path: pathIds, kind, at: Date.now() });
}

/** Stream impulslari uchun: bir yo'l bo'ylab ko'pi bilan har `ms` da bitta */
const lastPulse = new Map<string, number>();
export function pulseThrottled(pathIds: string[], kind: string, ms = 280) {
  const k = pathIds.join(">") + kind;
  const now = Date.now();
  if (now - (lastPulse.get(k) ?? 0) < ms) return;
  lastPulse.set(k, now);
  if (lastPulse.size > 500) lastPulse.clear();
  pulse(pathIds, kind);
}

export async function forgetNode(id: string) {
  await sql(`UPDATE graph_nodes SET gone_at=now() WHERE id=$1`, [id]).catch(() => {});
  bus.emit("graph", { op: "gone", id });
}

// ---------------------------------------------------------------- tool chaqiruvidan haqiqiy obyektlarni ajratish

const URL_RE = /https?:\/\/([a-z0-9.-]+\.[a-z]{2,})(?::\d+)?[^\s"'<>)\]]*/gi;
const hostOf = (h: string) => h.toLowerCase().replace(/^www\./, "");

/**
 * Tool ishlatildi (muvaffaqiyatli): agent → tool, tool → u tekkan real obyektlar.
 * Obyektlar faqat bazada mavjud bo'lsa (kontakt/guruh/video/xotira) yoki aniq ko'rinsa (URL, workspace fayli) qo'shiladi.
 */
export async function observeTool(o: { actor: string; owner: string; tool: string; toolName: string; input: any; result: string; workspace: string; services?: { id: string; label: string }[] }) {
  const tid = `tool:${o.owner}:${o.tool}`;
  const nodes: NodeDef[] = [agentDef(o.owner), toolDef(o.owner, o.tool)];
  const edges: [string, string, string][] = [[agentNode(o.owner), tid, "use"]];
  // Tool qaysi tashqi xizmat orqali ishladi (Telegram API, PostgreSQL, YouTube…) — haqiqiy bog'liqlik
  for (const s of o.services ?? []) {
    nodes.push({ id: `service:${s.id}`, type: "service", label: s.label, parent: agentNode(o.owner) });
    edges.push([tid, `service:${s.id}`, "via"]);
  }
  if (o.actor !== o.owner) {
    nodes.push(agentDef(o.actor));
    edges.push([agentNode(o.actor), agentNode(o.owner), "delegate"]);
  }
  const inp = JSON.stringify(o.input ?? {});
  const text = `${inp}\n${o.result ?? ""}`;

  // Kontakt va guruhlar: matndagi uzun sonlar orasidan bazadagi haqiqiy chat_id lar
  const nums = [...new Set((text.match(/-?\d{5,15}/g) ?? []).map(Number))].slice(0, 60);
  if (nums.length) {
    const cs = await sql(`SELECT chat_id::text AS id, coalesce(name, username, chat_id::text) AS name FROM contacts WHERE chat_id = ANY($1::bigint[]) AND NOT is_spam LIMIT 12`, [nums]).catch(() => []);
    for (const c of cs) {
      nodes.push({ id: `contact:${c.id}`, type: "contact", label: c.name, parent: "agent:telegram" });
      edges.push([tid, `contact:${c.id}`, "read"]);
    }
    const gs = await sql(`SELECT chat_id::text AS id, coalesce(title, chat_id::text) AS name FROM groups WHERE chat_id = ANY($1::bigint[]) LIMIT 8`, [nums]).catch(() => []);
    for (const g of gs) {
      nodes.push({ id: `group:${g.id}`, type: "group", label: g.name, parent: "agent:telegram" });
      edges.push([tid, `group:${g.id}`, "read"]);
    }
  }
  // Research: ochilgan va topilgan saytlar
  if (o.tool === "WebFetch" || o.tool === "WebSearch") {
    const hosts = new Set<string>();
    for (const m of text.matchAll(URL_RE)) hosts.add(hostOf(m[1]));
    for (const h of [...hosts].slice(0, 8)) {
      nodes.push({ id: `domain:${h}`, type: "domain", label: h, parent: "agent:research" });
      edges.push([tid, `domain:${h}`, o.tool === "WebFetch" ? "fetch" : "found"]);
    }
  }
  // Fayllar: workspace ichida yozilgan/yuborilgan
  const fp = o.input?.file_path ?? o.input?.path;
  if (typeof fp === "string" && /^(Write|Edit|MultiEdit|send_file)$/.test(o.toolName)) {
    const ws = path.resolve(o.workspace);
    const abs = path.resolve(path.isAbsolute(fp) ? fp : path.join(ws, fp));
    if (abs.startsWith(ws + path.sep) && fs.existsSync(abs)) {
      const rel = path.relative(ws, abs);
      // Kod fayllari emas — faqat foydalanuvchiga mo'ljallangan natijalar (output/) tugun bo'ladi
      if (rel.startsWith("output" + path.sep) || o.toolName === "send_file") {
        nodes.push({ id: `file:${rel}`, type: "file", label: path.basename(rel), parent: agentNode(o.owner) });
        edges.push([tid, `file:${rel}`, o.toolName === "send_file" ? "send" : "write"]);
      }
    }
  }
  // Studio videolari
  if (o.owner === "studio") {
    const ids = [...new Set((text.match(/(?:video|"id")\D{0,4}(\d{1,7})/gi) ?? []).map((s) => Number(s.match(/\d+/)![0])))].slice(0, 6);
    if (ids.length) {
      const vs = await sql(`SELECT id::text AS id, name FROM studio_videos WHERE id = ANY($1::int[])`, [ids]).catch(() => []);
      for (const v of vs) {
        nodes.push({ id: `video:${v.id}`, type: "video", label: v.name, parent: "agent:studio" });
        edges.push([tid, `video:${v.id}`, "edit"]);
      }
    }
  }
  // Xotira: memory_save natijasidagi id
  const mid = /(?:id|ID)[:\s"]+([a-z0-9-]{6,40})/.exec(o.result ?? "")?.[1];
  if (o.tool.startsWith("memory") && mid) {
    const [m] = await sql(`SELECT id, title FROM memory WHERE id=$1`, [mid]).catch(() => []);
    if (m) {
      nodes.push({ id: `memory:${m.id}`, type: "memory", label: m.title, parent: "agent:memory" });
      edges.push([tid, `memory:${m.id}`, "save"]);
    }
  }
  const last = edges[edges.length - 1];
  await observe({ nodes, edges, pulse: last && last[0] === tid ? [agentNode(o.owner), tid, last[1]] : [agentNode(o.owner), tid], pulseKind: "tool" });
}

/** Tool xato bilan tugadi: grafga yozilmaydi (bog'lanish kuchaymaydi), lekin qizil impuls yo'l bo'ylab yuradi */
export function observeToolError(o: { actor: string; owner: string; tool: string }) {
  const tid = `tool:${o.owner}:${o.tool}`;
  pulse(o.actor === o.owner ? [agentNode(o.owner), tid] : [agentNode(o.actor), agentNode(o.owner), tid], "tool_error");
}

/** Xotira yozuvi yaratildi/yangilandi: agent → xotira, xotira ↔ loyiha (nomi tilga olingan bo'lsa) */
export async function observeMemory(m: { id: string; title: string; content?: string; tags?: string[]; agent?: string | null }) {
  const agent = m.agent && AGENT_LABEL[m.agent] ? m.agent : "memory";
  const nodes: NodeDef[] = [agentDef(agent), { id: `memory:${m.id}`, type: "memory", label: m.title, parent: agentNode(agent) }];
  const edges: [string, string, string][] = [[agentNode(agent), `memory:${m.id}`, "save"]];
  const hay = `${m.title} ${m.content ?? ""} ${(m.tags ?? []).join(" ")}`.toLowerCase();
  const ps = await sql(`SELECT id::text AS id, name FROM projects`).catch(() => []);
  for (const p of ps) {
    if (p.name.length >= 3 && hay.includes(String(p.name).toLowerCase())) {
      nodes.push({ id: `project:${p.id}`, type: "project", label: p.name, parent: "core" });
      edges.push([`memory:${m.id}`, `project:${p.id}`, "about"]);
    }
  }
  await observe({ nodes, edges, pulse: [agentNode(agent), `memory:${m.id}`], pulseKind: "memory" });
}

// ---------------------------------------------------------------- o'qish

const row2node = (r: any): GNode => ({ id: r.id, type: r.type, label: r.label, parent: r.parent, born_at: new Date(r.born_at).toISOString(), last_at: new Date(r.last_at).toISOString(), hits: r.hits });
const row2edge = (r: any): GEdge => ({ src: r.src, dst: r.dst, kind: r.kind, weight: Number(r.weight), hits: r.hits, born_at: new Date(r.born_at).toISOString(), last_at: new Date(r.last_at).toISOString() });

/** Butun graf (eng kuchli bog'lanishlar birinchi), hozirgi vaqtga so'nish hisoblangan vazn bilan */
export async function getGraph(limit = 4000) {
  const nodes = await sql(`SELECT id, type, label, parent, born_at, last_at, hits FROM graph_nodes WHERE gone_at IS NULL ORDER BY last_at DESC LIMIT $1`, [limit]);
  const ids = new Set(nodes.map((n: any) => n.id));
  const edges = (
    await sql(
      `SELECT src, dst, kind, weight * exp(-GREATEST(0, EXTRACT(EPOCH FROM now() - last_at)) / ${TAU_SEC}) AS weight, hits, born_at, last_at
         FROM graph_edges ORDER BY weight DESC LIMIT $1`,
      [limit * 2]
    )
  ).filter((e: any) => ids.has(e.src) && ids.has(e.dst));
  const [today] = await sql(
    `SELECT (SELECT count(*)::int FROM graph_nodes WHERE born_at > date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent') AS nodes,
            (SELECT count(*)::int FROM graph_edges WHERE born_at > date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent') AS edges`
  );
  return { nodes: nodes.map(row2node), edges: edges.map(row2edge), today, tau_sec: TAU_SEC, ts: new Date().toISOString() };
}

/** O'sish tarixi: kunlar bo'yicha yangi tugun va bog'lanishlar (Toshkent vaqti) */
export async function graphHistory() {
  return sql(
    `WITH n AS (SELECT (born_at AT TIME ZONE 'Asia/Tashkent')::date AS d, count(*)::int AS c FROM graph_nodes GROUP BY 1),
          e AS (SELECT (born_at AT TIME ZONE 'Asia/Tashkent')::date AS d, count(*)::int AS c FROM graph_edges GROUP BY 1)
     SELECT to_char(coalesce(n.d, e.d), 'YYYY-MM-DD') AS day, coalesce(n.c,0) AS nodes, coalesce(e.c,0) AS edges
       FROM n FULL JOIN e ON n.d = e.d ORDER BY 1`
  );
}

/** Kunlik hisobot uchun: bugun tarmoq qancha o'sdi (HTML, Telegram) — faqat bazadagi haqiqiy tugun/bog'lanishlar */
export async function graphDigest(todaySql: string): Promise<string> {
  const [t] = await sql(
    `SELECT (SELECT count(*)::int FROM graph_nodes WHERE gone_at IS NULL) AS nodes,
            (SELECT count(*)::int FROM graph_edges) AS edges,
            (SELECT count(*)::int FROM graph_nodes WHERE born_at > ${todaySql}) AS new_nodes,
            (SELECT count(*)::int FROM graph_edges WHERE born_at > ${todaySql}) AS new_edges,
            (SELECT count(*)::int FROM graph_edges WHERE last_at > ${todaySql} AND born_at <= ${todaySql}) AS stronger`
  );
  if (!t || (!t.new_nodes && !t.new_edges && !t.stronger)) return "";
  const byType = await sql(`SELECT type, count(*)::int AS n FROM graph_nodes WHERE born_at > ${todaySql} AND gone_at IS NULL GROUP BY type ORDER BY n DESC`);
  const top = await sql(
    `SELECT a.label AS a, b.label AS b, e.hits FROM graph_edges e JOIN graph_nodes a ON a.id=e.src JOIN graph_nodes b ON b.id=e.dst
      WHERE e.last_at > ${todaySql} ORDER BY e.weight DESC LIMIT 3`
  );
  const TYPE_UZ: Record<string, string> = { contact: "kontakt", group: "guruh", memory: "xotira", project: "loyiha", task: "vazifa", video: "video", sticker: "stiker", file: "fayl", domain: "sayt", tool: "tool", service: "xizmat", agent: "agent" };
  const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);
  return (
    `\n\n🌌 <b>Neural tarmoq</b>: ${t.nodes} tugun · ${t.edges} bog'lanish\n` +
    `   bugun +${t.new_nodes} tugun, +${t.new_edges} bog'lanish, ${t.stronger} ta bog'lanish kuchaydi` +
    (byType.length ? `\n   yangi: ${byType.map((r: any) => `${r.n} ${TYPE_UZ[r.type] ?? r.type}`).join(", ")}` : "") +
    (top.length ? `\n   eng faol: ${top.map((r: any) => `${esc(r.a)} → ${esc(r.b)} (${r.hits}×)`).join("; ")}` : "")
  );
}

// ---------------------------------------------------------------- tarixdan tiklash (bir marta)

/** Mavjud bazadagi haqiqiy tarix: born_at — haqiqiy sana, vazn — har hodisaning so'nish bilan yig'indisi */
async function backfill() {
  const decaySum = (col: string) => `sum(exp(-GREATEST(0, EXTRACT(EPOCH FROM now() - ${col})) / ${TAU_SEC}))`;
  const node = (id: string, type: string, label: string, parent: string | null, born: any, last: any, hits: number) =>
    sql(
      `INSERT INTO graph_nodes (id, type, label, parent, born_at, last_at, hits) VALUES ($1,$2,$3,$4,coalesce($5, now()),coalesce($6, now()),$7) ON CONFLICT (id) DO NOTHING`,
      [id, type, clip(label), parent, born, last, Math.max(1, hits)]
    );
  // edge: weight = Σ e^(−Δt/τ) — "hozir" holatiga keltirilgan, shuning uchun last_at = now()
  const edge = (src: string, dst: string, kind: string, w: number, hits: number, born: any) =>
    sql(`INSERT INTO graph_edges (src, dst, kind, weight, hits, born_at, last_at) VALUES ($1,$2,$3,$4,$5,coalesce($6, now()),now()) ON CONFLICT (src, dst) DO NOTHING`, [
      src,
      dst,
      kind,
      Math.max(0.01, Number(w) || 0.01),
      Math.max(1, hits),
      born,
    ]);

  await node("core", "core", "ARES Core", null, null, null, 1);
  for (const a of Object.keys(AGENT_LABEL).filter((x) => x !== "core")) await node(`agent:${a}`, "agent", AGENT_LABEL[a], "core", null, null, 1);
  // Core → agent: har topshiriq (agent_tasks)
  for (const r of await sql(`SELECT agent_id, count(*)::int AS n, min(started_at) AS b, max(started_at) AS l, ${decaySum("started_at")} AS w FROM agent_tasks WHERE agent_id <> 'core' GROUP BY 1`).catch(() => [])) {
    if (!AGENT_LABEL[r.agent_id]) continue;
    await edge("core", `agent:${r.agent_id}`, "delegate", r.w, r.n, r.b);
  }
  // Agent → tool (neural_tool_usage — umumiy son va oxirgi vaqt)
  for (const r of await sql(`SELECT agent_id, tool_id, calls, last_at FROM neural_tool_usage WHERE calls > 0`).catch(() => [])) {
    if (!AGENT_LABEL[r.agent_id]) continue;
    const id = `tool:${r.agent_id}:${r.tool_id}`;
    await node(id, "tool", r.tool_id, `agent:${r.agent_id}`, r.last_at, r.last_at, r.calls);
    const w = Math.min(r.calls, 30) * Math.exp(-Math.max(0, Date.now() - new Date(r.last_at ?? Date.now()).getTime()) / 1000 / TAU_SEC);
    await edge(`agent:${r.agent_id}`, id, "use", w, r.calls, r.last_at);
  }
  // Kontaktlar: Telegram xabarlari (spam emas)
  for (const r of await sql(
    `SELECT m.chat_id::text AS id, coalesce(c.name, c.username, m.chat_id::text) AS name, count(*)::int AS n, min(m.created_at) AS b, max(m.created_at) AS l, ${decaySum("m.created_at")} AS w
       FROM messages m JOIN contacts c ON c.chat_id = m.chat_id WHERE NOT c.is_spam GROUP BY 1, 2 ORDER BY max(m.created_at) DESC LIMIT 1500`
  ).catch(() => [])) {
    await node(`contact:${r.id}`, "contact", r.name, "agent:telegram", r.b, r.l, r.n);
    await edge(`contact:${r.id}`, "agent:telegram", "message", r.w, r.n, r.b);
  }
  // Guruhlar
  for (const r of await sql(
    `SELECT g.chat_id::text AS id, coalesce(g.title, g.chat_id::text) AS name, g.added_at AS b, count(gm.id)::int AS n, max(gm.created_at) AS l,
            coalesce(${decaySum("gm.created_at")}, 0.05) AS w
       FROM groups g LEFT JOIN group_messages gm ON gm.chat_id = g.chat_id GROUP BY 1, 2, 3`
  ).catch(() => [])) {
    await node(`group:${r.id}`, "group", r.name, "agent:telegram", r.b, r.l ?? r.b, r.n);
    await edge(`group:${r.id}`, "agent:telegram", "message", r.w, r.n, r.b);
  }
  // Loyihalar
  const projects = await sql(`SELECT id::text AS id, name, created_at, updated_at FROM projects`).catch(() => []);
  for (const p of projects) {
    await node(`project:${p.id}`, "project", p.name, "core", p.created_at, p.updated_at, 1);
    await edge("core", `project:${p.id}`, "project", 0.5, 1, p.created_at);
  }
  // Xotira (+ loyiha bilan bog'lanishi)
  for (const m of await sql(`SELECT id, title, content, tags, agent_id, created_at, updated_at FROM memory`).catch(() => [])) {
    const agent = m.agent_id && AGENT_LABEL[m.agent_id] && m.agent_id !== "core" ? m.agent_id : "memory";
    await node(`memory:${m.id}`, "memory", m.title, `agent:${agent}`, m.created_at, m.updated_at, 1);
    const w = Math.exp(-Math.max(0, Date.now() - new Date(m.updated_at).getTime()) / 1000 / TAU_SEC);
    await edge(`agent:${agent}`, `memory:${m.id}`, "save", w, 1, m.created_at);
    const hay = `${m.title} ${m.content} ${(m.tags ?? []).join(" ")}`.toLowerCase();
    for (const p of projects) if (p.name.length >= 3 && hay.includes(String(p.name).toLowerCase())) await edge(`memory:${m.id}`, `project:${p.id}`, "about", w, 1, m.created_at);
  }
  // Vazifalar (Secretary)
  for (const t of await sql(`SELECT id::text AS id, text, created_at FROM tasks ORDER BY id DESC LIMIT 500`).catch(() => [])) {
    await node(`task:${t.id}`, "task", t.text, "agent:secretary", t.created_at, t.created_at, 1);
    await edge("agent:secretary", `task:${t.id}`, "task", Math.exp(-Math.max(0, Date.now() - new Date(t.created_at).getTime()) / 1000 / TAU_SEC), 1, t.created_at);
  }
  // Studio videolari
  for (const v of await sql(`SELECT id::text AS id, name, created_at, updated_at FROM studio_videos`).catch(() => [])) {
    await node(`video:${v.id}`, "video", v.name, "agent:studio", v.created_at, v.updated_at, 1);
    await edge("agent:studio", `video:${v.id}`, "edit", Math.exp(-Math.max(0, Date.now() - new Date(v.updated_at).getTime()) / 1000 / TAU_SEC), 1, v.created_at);
  }
}
