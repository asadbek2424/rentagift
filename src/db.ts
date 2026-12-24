import pg from "pg";

/**
 * PostgreSQL (Railway Postgres). DATABASE_URL ni Railway avtomatik beradi:
 * Variables → DATABASE_URL = ${{Postgres.DATABASE_URL}}
 */

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL yo'q — Railway'da Postgres qo'shing va o'zgaruvchini ulang");

export const pool = new pg.Pool({
  connectionString: url,
  max: 5,
  // Railway ichki tarmog'ida (postgres.railway.internal) SSL kerak emas; tashqi URL uchun PGSSL=true
  ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: false } : undefined,
});

export const sql = <T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []) =>
  pool.query<T>(text, params).then((r) => r.rows);

export async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS kv (
      key   TEXT PRIMARY KEY,
      value JSONB NOT NULL
    );

    -- Shared Memory
    CREATE TABLE IF NOT EXISTS memory (
      id         TEXT PRIMARY KEY,
      category   TEXT NOT NULL,
      title      TEXT NOT NULL,
      content    TEXT NOT NULL,
      tags       TEXT[] NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- Secretary eslatmalari
    CREATE TABLE IF NOT EXISTS reminders (
      id     TEXT PRIMARY KEY,
      text   TEXT NOT NULL,
      at     TIMESTAMPTZ NOT NULL,
      repeat TEXT
    );
    ALTER TABLE reminders ADD COLUMN IF NOT EXISTS run BOOLEAN NOT NULL DEFAULT false;

    -- ARES: sen belgilagan qoidalar (rule) va tasdiqlangan ma'lumotlar (fact)
    CREATE TABLE IF NOT EXISTS jarvis_rules (
      id         SERIAL PRIMARY KEY,
      kind       TEXT NOT NULL CHECK (kind IN ('rule','fact')),
      content    TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- ARES: yozgan odamlar
    CREATE TABLE IF NOT EXISTS contacts (
      chat_id      BIGINT PRIMARY KEY,
      name         TEXT,
      username     TEXT,
      language     TEXT,
      is_spam      BOOLEAN NOT NULL DEFAULT false,
      introduced   BOOLEAN NOT NULL DEFAULT false,
      paused_until TIMESTAMPTZ,
      last_seen    TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- ARES: yozishmalar tarixi
    CREATE TABLE IF NOT EXISTS messages (
      id         SERIAL PRIMARY KEY,
      chat_id    BIGINT NOT NULL,
      direction  TEXT NOT NULL CHECK (direction IN ('in','ai','owner')),
      text       TEXT NOT NULL,
      category   TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS messages_chat_idx ON messages (chat_id, created_at DESC);

    -- Qoralamalar: ARES taklif qilgan javob, siz tasdiqlasangiz yuboriladi
    CREATE TABLE IF NOT EXISTS drafts (
      id         SERIAL PRIMARY KEY,
      chat_id    BIGINT NOT NULL,
      text       TEXT NOT NULL,
      category   TEXT,
      language   TEXT,
      esc_id     INT,
      status     TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS drafts_chat_idx ON drafts (chat_id, status);
    -- Qoralama qaysi xabarga reply bo'lib ketadi
    ALTER TABLE drafts ADD COLUMN IF NOT EXISTS reply_to BIGINT;

    -- Contact Intelligence: kim u (tanish/mijoz), ARES xulosasi, shu odam uchun alohida qoida
    ALTER TABLE contacts ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'unknown';
    ALTER TABLE contacts ADD COLUMN IF NOT EXISTS notes TEXT;
    ALTER TABLE contacts ADD COLUMN IF NOT EXISTS custom_rule TEXT;

    -- Xabarlardan ajratilgan vazifalar
    CREATE TABLE IF NOT EXISTS tasks (
      id         SERIAL PRIMARY KEY,
      source     TEXT NOT NULL,          -- 'chat' | 'group' | 'agent'
      chat_id    BIGINT,
      who        TEXT,
      text       TEXT NOT NULL,
      due_at     TIMESTAMPTZ,
      status     TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- Kontakt rejimi: NULL — umumiy sozlama, 'auto' — oq ro'yxat, 'draft' — tasdiq bilan, 'never' — qora ro'yxat
    ALTER TABLE contacts ADD COLUMN IF NOT EXISTS reply_mode TEXT;
    -- Siz bu chatga oxirgi marta qachon yozgansiz (suhbat davom etyaptimi)
    ALTER TABLE contacts ADD COLUMN IF NOT EXISTS owner_last_at TIMESTAMPTZ;
    -- Eslatma ("Men ARES...") oxirgi marta qachon yuborilgan
    ALTER TABLE contacts ADD COLUMN IF NOT EXISTS notice_at TIMESTAMPTZ;

    -- AI sarfi (token va taxminiy $)
    CREATE TABLE IF NOT EXISTS ai_usage (
      id            SERIAL PRIMARY KEY,
      source        TEXT NOT NULL,      -- telegram | group | digest | report | agent
      via           TEXT NOT NULL,      -- api | pro
      model         TEXT,
      input_tokens  INT NOT NULL DEFAULT 0,
      output_tokens INT NOT NULL DEFAULT 0,
      cost_usd      NUMERIC(12,6),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ai_usage_created_idx ON ai_usage (created_at);

    -- Xatolar logi (secretlarsiz)
    CREATE TABLE IF NOT EXISTS error_log (
      id         SERIAL PRIMARY KEY,
      source     TEXT NOT NULL,
      message    TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- Guruhlar: ARES boti qo'shilgan guruhlar va ularning rejimi
    CREATE TABLE IF NOT EXISTS groups (
      chat_id     BIGINT PRIMARY KEY,
      title       TEXT,
      username    TEXT,
      mode        TEXT NOT NULL DEFAULT 'notify',   -- notify | reply | off
      last_digest INT NOT NULL DEFAULT 0,           -- oxirgi xulosadagi group_messages.id
      added_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS group_messages (
      id         SERIAL PRIMARY KEY,
      chat_id    BIGINT NOT NULL,
      msg_id     BIGINT NOT NULL,
      from_id    BIGINT,
      from_name  TEXT,
      text       TEXT NOT NULL,
      is_owner   BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS group_messages_chat_idx ON group_messages (chat_id, id);

    -- ARES hodisalari (3D dashboard va Live Activity)
    CREATE TABLE IF NOT EXISTS events (
      id         SERIAL PRIMARY KEY,
      kind       TEXT NOT NULL,
      src        TEXT NOT NULL,
      dst        TEXT NOT NULL,
      text       TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS events_created_idx ON events (created_at DESC);
    ALTER TABLE events ADD COLUMN IF NOT EXISTS chat_id BIGINT;

    -- ARES: senga yetkazilgan muhim/tushunarsiz xabarlar
    CREATE TABLE IF NOT EXISTS escalations (
      id         SERIAL PRIMARY KEY,
      chat_id    BIGINT NOT NULL,
      category   TEXT NOT NULL,
      summary    TEXT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

export async function kvGet<T>(key: string, fallback: T): Promise<T> {
  const rows = await sql(`SELECT value FROM kv WHERE key = $1`, [key]);
  return rows.length ? (rows[0].value as T) : fallback;
}

export async function kvSet(key: string, value: unknown) {
  await sql(
    `INSERT INTO kv (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)]
  );
}
