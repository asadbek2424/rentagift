/**
 * Dynamic Neural Universe: ARES'ning "miyasi".
 * Har bir HAQIQIY yulduz (Real Node) bazadagi haqiqiy narsadan quriladi: agent, loyiha, xotira, vazifa, integratsiya.
 * Graf har safar bazadan qayta yig'iladi, shuning uchun o'chirilgan narsa koinotdan ham yo'qoladi.
 * Dekorativ yulduzlar (Ambient Stars) faqat frontendda, ular bazada yo'q.
 */
import { sql, kvGet } from "./db.js";
import { AGENT_IDS, type AgentId } from "./events.js";

export type NodeType = "core" | "agent" | "project" | "memory" | "task" | "integration";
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
  const a = AGENT_IDS.find((id) => s.includes(id));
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
  security: "Security AI",
  memory: "Memory AI",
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
  const groups = await sql(`SELECT chat_id, title FROM groups ORDER BY added_at LIMIT 20`);
  for (const g of groups) {
    nodes.push({ id: `int:group:${g.chat_id}`, type: "integration", name: g.title ?? "Guruh", status: "ok", parent: "agent:telegram", links: [], detail: "Bot qo'shilgan guruh" });
  }

  return { nodes, ts: new Date().toISOString() };
}
