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
