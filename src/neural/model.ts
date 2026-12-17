/**
 * ARES NEURAL ENGINE — ma'lumotlar modeli.
 *
 * Mavjud jadvallar qayta ishlatiladi:
 *   events  — yagona hodisa quvuri (neural events). Qo'shimcha ustunlar: status, task_id, flow_id, connection_id, size
 *   tasks   — foydalanuvchi vazifalari (o'zgarmadi)
 *   memory  — xotira; qo'shimcha ustun: agent_id (qaysi agent saqlagan)
 * Yangi jadvallar (faqat yetishmaganlari):
 *   agents             — agent holati va hisoblagichlar
 *   agent_tasks        — agent bajarayotgan/bajargan ishlar (operatsiyalar)
 *   neural_nodes       — koinotdagi real obyektlar va ularning DOIMIY joylashuvi
 *   neural_connections — ikki obyekt orasidagi real bog'lanish (connection_id, source, target, type, status, last_event_id)
 *
 * Migratsiyalar faqat qo'shuvchi (CREATE … IF NOT EXISTS, ADD COLUMN IF NOT EXISTS) — mavjud ma'lumot o'chmaydi.
 * Birinchi marta o'zgartirishdan oldin events/tasks/memory jadvallarining zaxira nusxasi olinadi (_bak_neural_v1_*).
 */
import { sql, kvGet, kvSet } from "../db.js";
import type { AgentId } from "../events.js";

export const AGENT_LIST = ["core", "telegram", "developer", "research", "computer", "business", "secretary", "security", "memory", "studio", "stickers", "pc", "planner", "critic", "ops", "social", "data", "browser", "devops", "cs2"] as const;
// events.ts'dagi AGENT_IDS'ga yangi agent qo'shilsa-yu bu yerga qo'shilmasa — tsc xato beradi (yadroga ulanmay qolmasin)
type _MissingAgent = Exclude<AgentId, (typeof AGENT_LIST)[number]>;
const _allAgentsListed: [_MissingAgent] extends [never] ? true : _MissingAgent = true;
void _allAgentsListed;

/** Kod bilan tasdiqlangan bog'lanishlar (agents.ts va tool ruxsatlari): orkestrator → subagentlar, subagentlar → xotira. */
const CODE_LINKS: [string, string, string, string][] = [
  ["core", "agent:developer", "dispatch", "Orkestrator Agent tool orqali topshiradi (agents.ts)"],
  ["core", "agent:research", "dispatch", "Orkestrator Agent tool orqali topshiradi (agents.ts)"],
  ["core", "agent:computer", "dispatch", "Orkestrator Agent tool orqali topshiradi (agents.ts)"],
  ["core", "agent:business", "dispatch", "Orkestrator Agent tool orqali topshiradi (agents.ts)"],
  ["core", "agent:secretary", "dispatch", "Orkestrator Agent tool orqali topshiradi (agents.ts)"],
  ["core", "agent:security", "dispatch", "Orkestrator Agent tool orqali topshiradi (agents.ts)"],
  ["core", "agent:planner", "plan", "ARES BRAIN rejasi Planner AI'ning plan tool'i orqali tuziladi (core.ts)"],
  ["core", "agent:critic", "dispatch", "Natijani tekshirish — Critic/QA AI (agents.ts)"],
  ["core", "agent:ops", "dispatch", "Monitor/Ops AI: xizmatlar, xatolar, xarajat (tools/ops.ts)"],
  ["agent:ops", "core", "alert", "Ops ogohlantirishlari (xizmat ishdan chiqsa, xatolar ko'paysa, xarajat oshsa)"],
  ["core", "agent:social", "dispatch", "Social Media AI: kanallar, statistika, post (tasdiq bilan) (tools/social.ts)"],
  ["core", "agent:data", "dispatch", "Data/Analyst AI: CSV/Excel tahlili, grafiklar (agents.ts)"],
  ["core", "agent:browser", "dispatch", "Browser AI: haqiqiy brauzer (tools/browser.ts)"],
  ["core", "agent:devops", "dispatch", "DevOps AI: zaxira, Railway deploy (tools/devops.ts)"],
  ["agent:developer", "agent:critic", "review", "Kod o'zgarishi Critic/QA tekshiruvidan o'tadi"],
  ["agent:telegram", "core", "message", "Telegram Business / guruh xabarlari yadroga keladi (handlers.ts, groups.ts)"],
  ["core", "agent:telegram", "reply", "Javob va eslatmalar Telegram orqali ketadi"],
  ["agent:studio", "core", "result", "Studio natijalari va hodisalari (studio/pipeline.ts)"],
  ["core", "agent:studio", "dispatch", "Core studio_* tool'lari bilan videolar holatini so'raydi (tools/studio.ts)"],
  ["core", "agent:stickers", "dispatch", "Core sticker_* tool'lari bilan stiker/emoji yasaydi (tools/stickers.ts)"],
  ["agent:stickers", "core", "result", "Stiker natijalari va paketga qo'shilish (stickers/pipeline.ts)"],
  ["core", "agent:pc", "dispatch", "Core pc_* tool'lari bilan egasining kompyuterida ishlaydi: ilova, Chrome, fayl (tools/pc.ts)"],
  ["agent:pc", "core", "result", "Kompyuter ulandi / buyruq bajarildi hodisalari (pc/hub.ts, pc/actions.ts)"],
  ["core", "agent:memory", "memory", "Orkestrator va subagentlar memory_* tool'lari bilan yozadi/o'qiydi (tools/memory.ts)"],
];

export async function migrateNeural() {
  // ---- Zaxira (bir marta) ----
  if (!(await kvGet<boolean>("neural_backup_v1", false))) {
    for (const t of ["events", "tasks", "memory"]) {
      await sql(`CREATE TABLE IF NOT EXISTS _bak_neural_v1_${t} AS TABLE ${t}`);
    }
    await kvSet("neural_backup_v1", true);
  }

  await sql(`
    ALTER TABLE events ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ok';
    ALTER TABLE events ADD COLUMN IF NOT EXISTS task_id INT;
    ALTER TABLE events ADD COLUMN IF NOT EXISTS flow_id TEXT;
    ALTER TABLE events ADD COLUMN IF NOT EXISTS connection_id INT;
    ALTER TABLE events ADD COLUMN IF NOT EXISTS size INT;
    CREATE INDEX IF NOT EXISTS events_conn_idx ON events (connection_id, id DESC);
    CREATE INDEX IF NOT EXISTS events_flow_idx ON events (flow_id);
    ALTER TABLE memory ADD COLUMN IF NOT EXISTS agent_id TEXT;

    CREATE TABLE IF NOT EXISTS agents (
      agent_id        TEXT PRIMARY KEY,
      current_task    INT,
      completed_tasks INT NOT NULL DEFAULT 0,
      failed_tasks    INT NOT NULL DEFAULT 0,
      last_activity   TIMESTAMPTZ,
      last_error      TEXT,
      last_error_at   TIMESTAMPTZ,
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS agent_tasks (
      id          SERIAL PRIMARY KEY,
      agent_id    TEXT NOT NULL,
      kind        TEXT NOT NULL,
      title       TEXT NOT NULL,
      status      TEXT NOT NULL DEFAULT 'running',   -- running | done | failed
      flow_id     TEXT,
      ref         TEXT,                              -- bog'liq obyekt: "task:12", "video:3", "chat:123"
      error       TEXT,
      started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      finished_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS agent_tasks_agent_idx ON agent_tasks (agent_id, id DESC);
    -- TASK ENGINE: topshiriq matni, natija, urinish raqami
    ALTER TABLE agent_tasks ADD COLUMN IF NOT EXISTS input TEXT;
    ALTER TABLE agent_tasks ADD COLUMN IF NOT EXISTS result TEXT;
    ALTER TABLE agent_tasks ADD COLUMN IF NOT EXISTS attempt INT NOT NULL DEFAULT 1;
    -- LIVE INTELLIGENCE: subagent sarfi (Agent SDK <usage>: subagent_tokens, tool_uses)
    ALTER TABLE agent_tasks ADD COLUMN IF NOT EXISTS tokens INT;
    ALTER TABLE agent_tasks ADD COLUMN IF NOT EXISTS tool_uses INT;
    CREATE INDEX IF NOT EXISTS agent_tasks_running_idx ON agent_tasks (status) WHERE status='running';

    CREATE TABLE IF NOT EXISTS neural_nodes (
      node_id    TEXT PRIMARY KEY,                 -- "core", "agent:telegram", "task:12", "memory:abc", "video:3", "int:hq"
      node_type  TEXT NOT NULL,
      label      TEXT NOT NULL,
      parent_id  TEXT,
      ref_table  TEXT,
      ref_id     TEXT,
      -- doimiy joylashuv: ota yulduzga nisbatan (masofa, azimut, balandlik) — yangilanganda o'zgarmaydi
      pos_dist   REAL NOT NULL DEFAULT 0,
      pos_az     REAL NOT NULL DEFAULT 0,
      pos_el     REAL NOT NULL DEFAULT 0,
      status     TEXT NOT NULL DEFAULT 'ok',
      detail     TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      removed_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS neural_connections (
      connection_id   SERIAL PRIMARY KEY,
      source_node_id  TEXT NOT NULL,
      target_node_id  TEXT NOT NULL,
      connection_type TEXT NOT NULL,
      origin          TEXT NOT NULL DEFAULT 'event',  -- code | event | data
      status          TEXT NOT NULL DEFAULT 'idle',   -- idle | active | error | removed
      last_event_id   INT,
      event_count     INT NOT NULL DEFAULT 0,
      last_error_at   TIMESTAMPTZ,
      note            TEXT,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (source_node_id, target_node_id, connection_type)
    );
  `);
  for (const a of AGENT_LIST) await sql(`INSERT INTO agents (agent_id) VALUES ($1) ON CONFLICT DO NOTHING`, [a]);
  for (const [s, t, type, note] of CODE_LINKS)
    await sql(
      `INSERT INTO neural_connections (source_node_id, target_node_id, connection_type, origin, note) VALUES ($1,$2,$3,'code',$4)
       ON CONFLICT (source_node_id, target_node_id, connection_type) DO UPDATE SET note=EXCLUDED.note, origin='code'`,
      [s, t, type, note]
    );
  // Qayta ishga tushganda tugamay qolgan ishlar — xato bilan yopiladi (yolg'on "ishlayapti" ko'rinmasin)
  await sql(`UPDATE agent_tasks SET status='failed', error='Server qayta ishga tushdi', finished_at=now() WHERE status='running'`);
  await sql(`UPDATE agents SET current_task=NULL`);
}

/** Agent id → koinotdagi tugun id */
export const nodeOf = (agent: string) => (agent === "core" ? "core" : `agent:${agent}`);
