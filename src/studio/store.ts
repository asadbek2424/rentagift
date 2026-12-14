/**
 * Studio ma'lumotlari (PostgreSQL). Har bir video — bitta qator; ish navbati ham shu jadvalda
 * (job + job_state), shuning uchun Railway qayta ishga tushsa ham ish yo'qolmaydi.
 */
import { sql } from "../db.js";
import { observe } from "../neural/graph.js";

export type VideoStatus =
  | "receiving" // fayl yuklanmoqda (sayt yoki Telegram)
  | "queued"
  | "analyzing"
  | "editing"
  | "ready" // tayyor, tasdiq kutmoqda
  | "approved"
  | "published"
  | "failed";

export type Job = "ingest_tg" | "process" | "render" | "thumb" | "upload" | "publish";

export type SegKind = "battle" | "idle" | "static" | "hook";
export type SegAction = "keep" | "speed" | "cut";
export type Segment = {
  start: number;
  end: number;
  kind: SegKind;
  action: SegAction;
  speed: number;
  /** 0..1 — jang shiddati */
  intensity: number;
  label?: string;
};

export type Analysis = {
  /** Har 0.5 s dagi faollik (0..1), grafik uchun qisqartirilgan */
  bins: number[];
  binSec: number;
  motion: number[];
  audio: number[] | null;
  battles: { start: number; end: number; intensity: number; peak: number }[];
  staticSec: number;
  idleSec: number;
  battleSec: number;
  frames: { n: number; t: number; file: string; description?: string }[];
  ai?: {
    used: boolean;
    isStickWar: boolean | null;
    note?: string;
    bestFrame?: number;
  };
};

export type Chapter = { t: number; title: string };
export type Meta = {
  title: string;
  description: string;
  tags: string[];
  chapters: Chapter[];
  thumbText: string;
  language: string;
};

export type VideoRow = {
  id: number;
  name: string;
  status: VideoStatus;
  progress: number;
  note: string | null;
  job: Job | null;
  job_state: "queued" | "running" | null;
  source: "web" | "telegram";
  src_name: string;
  src_path: string | null;
  src_size: number;
  tg_chat_id: string | null;
  tg_msg_id: number | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  has_audio: boolean | null;
  analysis: Analysis | null;
  plan: Segment[] | null;
  meta: Meta | null;
  thumb_t: number | null;
  output_duration: number | null;
  output_size: number | null;
  yt_id: string | null;
  yt_status: "none" | "uploading" | "private" | "public" | "locked" | "failed";
  yt_progress: number;
  yt_session: string | null;
  yt_error: string | null;
  approved_at: Date | null;
  published_at: Date | null;
  error: string | null;
  warnings: string[];
  render_sec: number | null;
  created_at: Date;
  updated_at: Date;
};

export async function migrateStudio() {
  await sql(`
    CREATE TABLE IF NOT EXISTS studio_videos (
      id              SERIAL PRIMARY KEY,
      name            TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'receiving',
      progress        REAL NOT NULL DEFAULT 0,
      note            TEXT,
      job             TEXT,
      job_state       TEXT,
      source          TEXT NOT NULL,
      src_name        TEXT NOT NULL,
      src_path        TEXT,
      src_size        BIGINT NOT NULL DEFAULT 0,
      tg_chat_id      TEXT,
      tg_msg_id       BIGINT,
      duration        REAL,
      width           INT,
      height          INT,
      fps             REAL,
      has_audio       BOOLEAN,
      analysis        JSONB,
      plan            JSONB,
      meta            JSONB,
      thumb_t         REAL,
      output_duration REAL,
      output_size     BIGINT,
      yt_id           TEXT,
      yt_status       TEXT NOT NULL DEFAULT 'none',
      yt_progress     REAL NOT NULL DEFAULT 0,
      yt_session      TEXT,
      yt_error        TEXT,
      approved_at     TIMESTAMPTZ,
      published_at    TIMESTAMPTZ,
      error           TEXT,
      warnings        TEXT[] NOT NULL DEFAULT '{}',
      render_sec      REAL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS studio_videos_job_idx ON studio_videos (job_state, id);

    -- Saytdan bo'lib-bo'lib yuklash (katta fayllar)
    CREATE TABLE IF NOT EXISTS studio_uploads (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      size       BIGINT NOT NULL,
      received   BIGINT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  await sql(`ALTER TABLE studio_videos ADD COLUMN IF NOT EXISTS interrupts INT NOT NULL DEFAULT 0`);
  // Qayta ishga tushganda: yarim qolgan ishlar navbatga qaytadi. Lekin bitta ish server qulashi bilan
  // 2 marta uzilgan bo'lsa (ko'pincha montajda xotira yetmay qolishi — OOM), cheksiz qulash aylanishiga tushmaslik
  // uchun uni xato deb to'xtatamiz va sababini yozamiz.
  await sql(`UPDATE studio_videos SET interrupts = interrupts + 1 WHERE job_state='running'`);
  const stuck = await sql(
    `UPDATE studio_videos v SET job_state=NULL, job=NULL, updated_at=now(),
            status = CASE WHEN o.job IN ('upload','publish') THEN v.status ELSE 'failed' END,
            error  = CASE WHEN o.job IN ('upload','publish') THEN v.error ELSE $1 END,
            yt_status = CASE WHEN o.job='upload' THEN 'failed' ELSE v.yt_status END,
            yt_error  = CASE WHEN o.job IN ('upload','publish') THEN $1 ELSE v.yt_error END
       FROM (SELECT id, job FROM studio_videos WHERE job_state='running' AND interrupts >= 2) o
      WHERE v.id = o.id
      RETURNING v.id, o.job`,
    [INTERRUPT_MSG]
  );
  crashStopped.push(...stuck.map((r: any) => ({ id: r.id as number, job: r.job as Job })));
  await sql(`UPDATE studio_videos SET job_state='queued' WHERE job_state='running'`);
}

const JSON_COLS = new Set(["analysis", "plan", "meta"]);

export async function getVideo(id: number): Promise<VideoRow | null> {
  const [r] = await sql<VideoRow>(`SELECT * FROM studio_videos WHERE id=$1`, [id]);
  return r ? norm(r) : null;
}

function norm(r: any): VideoRow {
  r.src_size = Number(r.src_size ?? 0);
  r.output_size = r.output_size === null ? null : Number(r.output_size);
  r.tg_msg_id = r.tg_msg_id === null ? null : Number(r.tg_msg_id);
  return r as VideoRow;
}

export async function updateVideo(id: number, patch: Partial<Record<keyof VideoRow, unknown>>) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const sets = keys.map((k, i) => `${k}=$${i + 2}${JSON_COLS.has(k) ? "::jsonb" : ""}`);
  const vals = keys.map((k) => {
    const v = (patch as any)[k];
    return JSON_COLS.has(k) && v !== null && v !== undefined ? JSON.stringify(v) : v;
  });
  await sql(`UPDATE studio_videos SET ${sets.join(", ")}, updated_at=now() WHERE id=$1`, [id, ...vals]);
}

export async function createVideo(o: {
  name: string;
  source: "web" | "telegram";
  srcName: string;
  srcSize: number;
  tgChatId?: string;
  tgMsgId?: number;
  status?: VideoStatus;
}): Promise<number> {
  const [r] = await sql(
    `INSERT INTO studio_videos (name, source, src_name, src_size, tg_chat_id, tg_msg_id, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [o.name.slice(0, 200), o.source, o.srcName.slice(0, 200), o.srcSize, o.tgChatId ?? null, o.tgMsgId ?? null, o.status ?? "receiving"]
  );
  void observe({ nodes: [{ id: `video:${r.id}`, type: "video", label: o.name, parent: "agent:studio" }], edges: [["agent:studio", `video:${r.id}`, "edit"]], pulse: ["agent:studio", `video:${r.id}`], pulseKind: "create" });
  return r.id as number;
}

export const INTERRUPT_MSG =
  "Ish davomida server 2 marta to'xtab qoldi — ehtimol xotira (RAM) yetmadi. Railway → servis → Metrics → Memory'ni tekshiring. " +
  "Yechim: Settings'da sifatni 1080p qiling yoki Railway'da xotirani oshiring (STUDIO_FFMPEG_THREADS ni 2 qilish ham xotirani kamaytiradi), keyin \"Qayta render\" bosing.";
/** Server qulashi tufayli to'xtatilgan ishlar (ishga tushganda egasiga xabar beriladi) */
export const crashStopped: { id: number; job: Job }[] = [];

export async function queueJob(id: number, job: Job) {
  await sql(`UPDATE studio_videos SET job=$2, job_state='queued', error=NULL, interrupts=0, updated_at=now() WHERE id=$1`, [id, job]);
}

/** Navbatdagi ish (eng eskisi). */
export async function nextJob(): Promise<{ id: number; job: Job } | null> {
  const [r] = await sql(
    `UPDATE studio_videos SET job_state='running', updated_at=now()
      WHERE id = (SELECT id FROM studio_videos WHERE job_state='queued' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, job`
  );
  return r ? { id: r.id, job: r.job } : null;
}

export async function finishJob(id: number, next: Job | null = null) {
  await sql(`UPDATE studio_videos SET job=$2, job_state=$3, interrupts=0, updated_at=now() WHERE id=$1`, [id, next, next ? "queued" : null]);
}

/** Dashboard, Telegram va koinot uchun yagona statistika manbai. */
export async function studioStats() {
  const [s] = await sql(`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE status IN ('queued','analyzing','editing') OR job_state IS NOT NULL)::int AS working,
           count(*) FILTER (WHERE status='ready')::int AS awaiting,
           count(*) FILTER (WHERE status='published')::int AS published,
           count(*) FILTER (WHERE status='failed')::int AS failed,
           count(*) FILTER (WHERE created_at > date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent')::int AS today,
           coalesce(sum(duration),0)::float AS src_sec,
           coalesce(sum(output_duration),0)::float AS out_sec,
           count(*) FILTER (WHERE yt_id IS NOT NULL)::int AS on_youtube
      FROM studio_videos`);
  return s as {
    total: number;
    working: number;
    awaiting: number;
    published: number;
    failed: number;
    today: number;
    src_sec: number;
    out_sec: number;
    on_youtube: number;
  };
}
