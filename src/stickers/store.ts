/**
 * STICKER STUDIO ma'lumotlari (PostgreSQL). Stiker fayli kichik (TGS ≤ 64 KB, WEBM ≤ 256 KB) — shuning uchun
 * to'g'ridan-to'g'ri bazada (bytea) saqlanadi: Railway qayta ishga tushsa ham hech narsa yo'qolmaydi.
 */
import { sql } from "../db.js";

export type StickerKind = "tgs" | "webm";
export type StickerStatus = "queued" | "working" | "ready" | "failed";
/** sticker — oddiy stiker (512 px) · emoji — custom emoji (100 px, Telegram emoji paketi) */
export type StickerTarget = "sticker" | "emoji";

export type StickerRow = {
  id: number;
  kind: StickerKind;
  prompt: string;
  preset: string | null;
  emoji: string;
  title: string;
  status: StickerStatus;
  error: string | null;
  size: number | null;
  in_pack: boolean;
  file_id: string | null;
  source: string;
  target: StickerTarget;
  /** Seriya (avto rejim) identifikatori — bir uslubdagi to'plam */
  batch: string | null;
  /** Tayyor bo'lishi bilan paketga o'zi qo'shilsinmi */
  auto_pack: boolean;
  /** Uslub (hamma elementlar uchun bir xil: rang, logotip, chiziq…) */
  style: string | null;
  /** Telegram file_unique_id — tashlangan stikerni ikki marta qo'shmaslik uchun */
  uid: string | null;
  created_at: Date;
  updated_at: Date;
};

export const LITE = `id, kind, prompt, preset, emoji, title, status, error, size, in_pack, file_id, source, target, batch, auto_pack, style, uid, created_at, updated_at`;

export async function migrateStickers() {
  await sql(`
    CREATE TABLE IF NOT EXISTS stickers (
      id          SERIAL PRIMARY KEY,
      kind        TEXT NOT NULL,
      prompt      TEXT NOT NULL DEFAULT '',
      preset      TEXT,
      emoji       TEXT NOT NULL DEFAULT '✨',
      title       TEXT NOT NULL DEFAULT '',
      status      TEXT NOT NULL DEFAULT 'queued',
      error       TEXT,
      data        BYTEA,
      src         BYTEA,
      size        INT,
      in_pack     BOOLEAN NOT NULL DEFAULT false,
      file_id     TEXT,
      source      TEXT NOT NULL DEFAULT 'site',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS stickers_created ON stickers (created_at DESC);
    ALTER TABLE stickers ADD COLUMN IF NOT EXISTS target TEXT NOT NULL DEFAULT 'sticker';
    ALTER TABLE stickers ADD COLUMN IF NOT EXISTS batch TEXT;
    ALTER TABLE stickers ADD COLUMN IF NOT EXISTS auto_pack BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE stickers ADD COLUMN IF NOT EXISTS style TEXT;
    ALTER TABLE stickers ADD COLUMN IF NOT EXISTS uid TEXT;
    CREATE INDEX IF NOT EXISTS stickers_uid ON stickers (uid) WHERE uid IS NOT NULL;
    -- Paketdagi nusxa (Telegram file_unique_id) — egasi paketdan o'chirsa bilib olish uchun
    ALTER TABLE stickers ADD COLUMN IF NOT EXISTS pack_uid TEXT;
    ALTER TABLE stickers ADD COLUMN IF NOT EXISTS pack_name TEXT;
    ALTER TABLE stickers ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS stickers_batch ON stickers (batch) WHERE batch IS NOT NULL;
  `);
}

export type NewSticker = {
  kind: StickerKind;
  prompt: string;
  preset?: string | null;
  emoji?: string;
  src?: Buffer | null;
  source: string;
  target?: StickerTarget;
  batch?: string | null;
  auto_pack?: boolean;
  style?: string | null;
  /** Tayyor fayl (tashlangan stiker) — AI/ffmpeg navbatisiz, darhol "ready" */
  data?: Buffer | null;
  uid?: string | null;
  title?: string;
};

export async function createSticker(o: NewSticker) {
  const [r] = await sql<StickerRow>(
    `INSERT INTO stickers (kind, prompt, preset, emoji, src, source, target, batch, auto_pack, style, data, size, status, uid, title)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING ${LITE}`,
    [
      o.kind, o.prompt.slice(0, 1000), o.preset ?? null, o.emoji || "✨", o.src ?? null, o.source, o.target ?? "sticker", o.batch ?? null,
      Boolean(o.auto_pack), o.style?.slice(0, 600) || null, o.data ?? null, o.data?.length ?? null, o.data ? "ready" : "queued", o.uid ?? null, (o.title ?? "").slice(0, 80),
    ]
  );
  return r;
}

export async function getSticker(id: number): Promise<StickerRow | null> {
  const [r] = await sql<StickerRow>(`SELECT ${LITE} FROM stickers WHERE id=$1`, [id]);
  return r ?? null;
}

export async function stickerData(id: number, col: "data" | "src" = "data"): Promise<Buffer | null> {
  const [r] = await sql(`SELECT ${col} AS b FROM stickers WHERE id=$1`, [id]);
  return r?.b ?? null;
}

type Patch = Partial<Pick<StickerRow, "status" | "error" | "size" | "in_pack" | "file_id" | "emoji" | "title">> & { data?: Buffer | null };

export async function updateSticker(id: number, v: Patch) {
  const keys = Object.keys(v).filter((k) => (v as any)[k] !== undefined);
  if (!keys.length) return;
  const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(", ");
  await sql(`UPDATE stickers SET ${sets}, updated_at=now() WHERE id=$1`, [id, ...keys.map((k) => (v as any)[k])]);
}

export async function deleteSticker(id: number) {
  await sql(`DELETE FROM stickers WHERE id=$1`, [id]);
}

export async function listStickers(limit = 60): Promise<StickerRow[]> {
  return sql<StickerRow>(`SELECT ${LITE} FROM stickers ORDER BY id DESC LIMIT $1`, [limit]);
}

export type StickerStats = { total: number; working: number; ready: number; failed: number; in_pack: number; today: number };

export async function stickerStats(): Promise<StickerStats> {
  const [r] = await sql(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status IN ('queued','working'))::int AS working,
            count(*) FILTER (WHERE status='ready')::int AS ready,
            count(*) FILTER (WHERE status='failed')::int AS failed,
            count(*) FILTER (WHERE in_pack)::int AS in_pack,
            count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS today
       FROM stickers`
  );
  return r as StickerStats;
}

/** Qayta ishga tushganda yarim qolgan ishlar navbatga qaytadi */
export async function pendingStickers(): Promise<number[]> {
  await sql(`UPDATE stickers SET status='queued' WHERE status='working'`);
  return (await sql<{ id: number }>(`SELECT id FROM stickers WHERE status='queued' ORDER BY id`)).map((r) => r.id);
}

/** Seriya holati: nechta tayyor / xato / hali ishlanmoqda */
export async function batchProgress(batch: string) {
  const [r] = await sql(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status='ready')::int AS ready,
            count(*) FILTER (WHERE status='failed')::int AS failed,
            count(*) FILTER (WHERE status IN ('queued','working'))::int AS left,
            count(*) FILTER (WHERE in_pack)::int AS in_pack,
            max(target) AS target
       FROM stickers WHERE batch=$1`,
    [batch]
  );
  return r as { total: number; ready: number; failed: number; left: number; in_pack: number; target: StickerTarget | null };
}

/** Shu fayl (file_unique_id) shu turdagi paket uchun oldin olinganmi */
export async function findByUid(uid: string, target: StickerTarget): Promise<StickerRow | null> {
  const [r] = await sql<StickerRow>(`SELECT ${LITE} FROM stickers WHERE uid=$1 AND target=$2 ORDER BY in_pack DESC, id DESC LIMIT 1`, [uid, target]);
  return r ?? null;
}
