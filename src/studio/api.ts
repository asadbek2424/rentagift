/**
 * Studio API (ARES sayti). Hammasi server.ts'dagi sessiya + Origin tekshiruvidan o'tadi.
 *   GET  /api/studio/overview                — holat, ulanishlar, statistika
 *   GET  /api/studio/videos                  — ro'yxat
 *   GET  /api/studio/videos/:id              — to'liq: tahlil, reja, meta, YouTube
 *   POST /api/studio/videos/:id/plan         — { segments: [{ action, speed }], hook } → qayta montaj
 *   POST /api/studio/videos/:id/meta         — { title, description, tags, thumbText }
 *   POST /api/studio/videos/:id/thumbnail    — { t?, text? } → thumbnail qayta
 *   POST /api/studio/videos/:id/(reanalyze|render|approve|private|upload|cancel|yt-refresh|yt-sync|delete)
 *   POST /api/studio/upload/init             — { name, size } → { id, chunk }
 *   POST /api/studio/upload/:id?offset=N     — application/octet-stream (≤ 64 MB bo'lak)
 *   POST /api/studio/upload/:id/complete
 *   GET  /api/studio/videos/:id/file/:kind   — final | preview | thumb | source (Range bilan)
 *   GET  /api/studio/videos/:id/frame/:n
 *   GET/POST /api/studio/settings
 *   GET  /api/studio/youtube · POST /api/studio/youtube/connect · POST /api/studio/youtube/disconnect
 *   POST /api/studio/telegram/claim
 *   GET  /studio/oauth/callback              — Google qaytaradi (state bilan himoyalangan)
 */
import { audit } from "../security/audit.js";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type http from "node:http";
import { api, apiRaw, page, HttpError } from "../server.js";
import { sql } from "../db.js";
import { diskInfo, dirSize, getSettings, saveSettings, UPLOADS_DIR, videoDir } from "./config.js";
import { ffmpegAvailable } from "./ffmpeg.js";
import { getVideo, queueJob, studioStats, updateVideo, type SegAction, type Segment } from "./store.js";
import { acceptUploaded, approve, cancelCurrent, keepPrivate, kick } from "./pipeline.js";
import { authUrl, disconnect, getChannel, handleCallback, redirectUri, updateSnippet, videoStatus, ytConfigured, ytMissing } from "./youtube.js";
import { claimOpenUntil, getStudioChannel, openClaim } from "./telegram.js";
import { userbotClient } from "../userbot/userbot.js";
import { jarvisEnabled } from "../jarvis/brain.js";
import { composeDescription, descriptionBody, sanitizeMeta } from "./ai.js";
import { segOutDur } from "./analyze.js";
import { emitEvent } from "../events.js";

const MAX_UPLOAD = Number(process.env.STUDIO_MAX_UPLOAD_GB ?? 8) * 1024 ** 3;
const CHUNK = 32 * 1024 * 1024;
const ffOk = ffmpegAvailable();
export const studioFfmpegOk = () => ffOk;

const vid = (s: string) => {
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, "id");
  return n;
};
async function must(id: number) {
  const v = await getVideo(id);
  if (!v) throw new HttpError(404, "Video topilmadi");
  return v;
}
const busy = (v: { job_state: string | null }) => {
  if (v.job_state) throw new HttpError(409, "Bu video ustida hozir ish ketyapti — tugashini kuting yoki bekor qiling");
};

const LITE = `id, name, status, progress, note, job, job_state, source, src_name, src_size, duration, output_duration, output_size,
  yt_id, yt_status, yt_progress, approved_at, published_at, error, warnings, created_at, updated_at,
  meta->>'title' AS title, (analysis->'battles') IS NOT NULL AS analyzed, jsonb_array_length(coalesce(analysis->'battles','[]'::jsonb)) AS battles`;

function files(id: number) {
  const d = videoDir(id);
  const has = (f: string) => fs.existsSync(path.join(d, f));
  const size = (f: string) => (has(f) ? fs.statSync(path.join(d, f)).size : 0);
  return { final: size("final.mp4"), preview: size("preview.mp4"), thumb: size("thumb.jpg"), meta: has("meta.json"), dirBytes: dirSize(d) };
}

export function registerStudioApi() {
  api("GET", /^\/api\/studio\/overview$/, async () => {
    const [stats, ch, yt, settings, recent] = await Promise.all([
      studioStats(),
      getStudioChannel(),
      getChannel(),
      getSettings(),
      sql(`SELECT ${LITE} FROM studio_videos ORDER BY id DESC LIMIT 8`),
    ]);
    return {
      stats,
      telegram: { channel: ch, claimUntil: claimOpenUntil(), userbot: Boolean(userbotClient()) },
      youtube: { configured: ytConfigured(), missing: ytMissing(), channel: yt, redirectUri: ytConfigured() ? redirectUri() : null },
      ai: jarvisEnabled,
      ffmpeg: ffOk,
      disk: diskInfo(),
      settings,
      recent,
    };
  });

  api("GET", /^\/api\/studio\/videos$/, async ({ query }) => {
    const st = query.get("status");
    return sql(`SELECT ${LITE} FROM studio_videos WHERE ($1::text IS NULL OR status=$1) ORDER BY id DESC LIMIT 300`, [st || null]);
  });

  api("GET", /^\/api\/studio\/videos\/(\d+)$/, async ({ params }) => {
    const v = await must(vid(params[0]));
    const { src_path, yt_session, ...rest } = v;
    return { ...rest, hasSource: Boolean(src_path && fs.existsSync(src_path)), files: files(v.id), outEstimate: (v.plan ?? []).reduce((t, g) => t + segOutDur(g), 0) };
  });

  // ---------- Video Editor: reja ----------
  api("POST", /^\/api\/studio\/videos\/(\d+)\/plan$/, async ({ params, body }) => {
    const v = await must(vid(params[0]));
    busy(v);
    if (!v.plan) throw new HttpError(409, "Avval tahlil kerak");
    if (v.status === "published") throw new HttpError(409, "Video allaqachon public");
    const segs = Array.isArray(body.segments) ? body.segments : [];
    if (segs.length !== v.plan.length) throw new HttpError(400, "Reja eskirgan — sahifani yangilang");
    const plan: Segment[] = v.plan.map((g, i) => {
      const s = segs[i] ?? {};
      const action: SegAction = ["keep", "speed", "cut"].includes(s.action) ? s.action : g.action;
      const speed = [1.5, 2, 4, 8].includes(Number(s.speed)) ? Number(s.speed) : g.speed > 1 ? g.speed : 4;
      const label = typeof s.label === "string" ? s.label.slice(0, 60) : g.label;
      return { ...g, action, speed: action === "speed" ? speed : 1, label };
    });
    if (!plan.some((g) => g.action !== "cut")) throw new HttpError(400, "Hech bo'lmasa bitta qism qolishi kerak");
    await updateVideo(v.id, { plan });
    if (body.render) {
      await queueJob(v.id, "render");
      await updateVideo(v.id, { status: "queued", note: "Qayta montaj navbatda", error: null });
      kick();
    }
    return { ok: true, outEstimate: plan.reduce((t, g) => t + segOutDur(g), 0) };
  });

  api("POST", /^\/api\/studio\/videos\/(\d+)\/meta$/, async ({ params, body }) => {
    const v = await must(vid(params[0]));
    if (!v.meta) throw new HttpError(409, "Avval tahlil kerak");
    const s = await getSettings();
    const bodyText = typeof body.description === "string" ? body.description : null;
    const meta = sanitizeMeta({
      ...v.meta,
      title: typeof body.title === "string" ? body.title : v.meta.title,
      tags: Array.isArray(body.tags) ? body.tags.filter((t: unknown) => typeof t === "string") : v.meta.tags,
      thumbText: typeof body.thumbText === "string" ? body.thumbText : v.meta.thumbText,
      description: bodyText !== null ? composeDescription(descriptionBody(bodyText, s.descriptionFooter), v.meta.chapters, s.descriptionFooter, v.meta.language) : v.meta.description,
    });
    await updateVideo(v.id, { meta });
    return { meta };
  });

  api("POST", /^\/api\/studio\/videos\/(\d+)\/thumbnail$/, async ({ params, body }) => {
    const v = await must(vid(params[0]));
    busy(v);
    if (!v.meta || !v.duration) throw new HttpError(409, "Avval tahlil kerak");
    const patch: Record<string, unknown> = {};
    if (typeof body.t === "number" && body.t >= 0 && body.t < v.duration) patch.thumb_t = body.t;
    if (typeof body.text === "string") patch.meta = sanitizeMeta({ ...v.meta, thumbText: body.text });
    await updateVideo(v.id, patch);
    await queueJob(v.id, "thumb");
    kick();
    return { ok: true };
  });

  const action = (name: string, fn: (id: number) => Promise<unknown>) =>
    api("POST", new RegExp(`^\\/api\\/studio\\/videos\\/(\\d+)\\/${name}$`), async ({ params }) => fn(vid(params[0])));

  action("reanalyze", async (id) => {
    const v = await must(id);
    busy(v);
    if (v.status === "published") throw new HttpError(409, "Video allaqachon public");
    await updateVideo(id, { status: "queued", note: "Qayta tahlil navbatda", error: null });
    await queueJob(id, "process");
    kick();
    return { ok: true };
  });
  action("render", async (id) => {
    const v = await must(id);
    busy(v);
    if (!v.plan) throw new HttpError(409, "Avval tahlil kerak");
    if (v.status === "published") throw new HttpError(409, "Video allaqachon public");
    await updateVideo(id, { status: "queued", note: "Montaj navbatda", error: null });
    await queueJob(id, "render");
    kick();
    return { ok: true };
  });
  action("approve", async (id) => (audit("studio", "Video public qilishga tasdiqlandi", { target: `video #${id}`, decision: "dashboard" }), { message: await approve(id) }));
  action("private", async (id) => ({ message: await keepPrivate(id) }));
  action("upload", async (id) => {
    const v = await must(id);
    busy(v);
    if (!(await getChannel())) throw new HttpError(409, "YouTube ulanmagan");
    if (!files(id).final) throw new HttpError(409, "Tayyor video yo'q");
    if (v.yt_id) throw new HttpError(409, "Allaqachon yuklangan");
    await updateVideo(id, { yt_status: "uploading", yt_progress: 0, yt_error: null });
    await queueJob(id, "upload");
    kick();
    return { ok: true };
  });
  action("cancel", async (id) => {
    const v = await must(id);
    if (cancelCurrent(id)) return { ok: true };
    if (v.job_state === "queued") {
      await sql(`UPDATE studio_videos SET job=NULL, job_state=NULL, status=CASE WHEN status IN ('queued','analyzing','editing','receiving') THEN 'failed' ELSE status END, error='Bekor qilindi', note='Bekor qilindi', updated_at=now() WHERE id=$1`, [id]);
      return { ok: true };
    }
    throw new HttpError(409, "Bekor qiladigan ish yo'q");
  });
  action("yt-refresh", async (id) => {
    const v = await must(id);
    if (!v.yt_id) throw new HttpError(409, "YouTube'da yo'q");
    const st = await videoStatus(v.yt_id);
    if (!st) {
      await updateVideo(id, { yt_error: "YouTube'da topilmadi (o'chirilgan bo'lishi mumkin)" });
      return { status: null };
    }
    if (st.privacy === "public" && v.yt_status !== "public") await updateVideo(id, { yt_status: "public" });
    return { status: st };
  });
  action("yt-sync", async (id) => {
    const v = await must(id);
    if (!v.yt_id || !v.meta) throw new HttpError(409, "YouTube'da yo'q");
    await updateSnippet(v.yt_id, { title: v.meta.title, description: v.meta.description, tags: v.meta.tags, language: v.meta.language });
    return { ok: true };
  });
  api("POST", /^\/api\/studio\/videos\/(\d+)\/delete$/, async ({ params, body }) => {
    const id = vid(params[0]);
    const v = await must(id);
    busy(v);
    if (body.what === "source") {
      if (v.src_path) fs.rmSync(v.src_path, { force: true });
      await updateVideo(id, { src_path: null });
      return { ok: true };
    }
    if (body.what === "all") {
      fs.rmSync(videoDir(id), { recursive: true, force: true });
      await sql(`DELETE FROM studio_videos WHERE id=$1`, [id]);
      void emitEvent("node", "studio", "core", `🗑 Video #${id} arxivdan o'chirildi`, undefined, `video:${id}`);
      return { ok: true, note: v.yt_id ? "YouTube'dagi video o'chirilmadi — kerak bo'lsa YouTube Studio'da o'chiring" : undefined };
    }
    throw new HttpError(400, "what: source | all");
  });

  // ---------- Saytdan yuklash (bo'lib-bo'lib) ----------
  api("POST", /^\/api\/studio\/upload\/init$/, async ({ body }) => {
    const name = String(body.name ?? "").replace(/[\\/\0]/g, "_").slice(0, 200);
    const size = Number(body.size);
    if (!name || !Number.isSafeInteger(size) || size <= 0) throw new HttpError(400, "name/size");
    if (size > MAX_UPLOAD) throw new HttpError(413, `Maksimal hajm ${MAX_UPLOAD / 1024 ** 3} GB`);
    if (!/\.(mp4|mov|mkv|webm|avi|m4v|3gp)$/i.test(name)) throw new HttpError(415, "Faqat video fayl (mp4, mov, mkv, webm…)");
    const d = diskInfo();
    if (d && d.freeBytes < size * 3) throw new HttpError(507, `Diskda joy yetmaydi: kerak ~${(size * 3 / 1024 ** 3).toFixed(1)} GB`);
    if (!ffOk) throw new HttpError(503, "Serverda ffmpeg yo'q — Dockerfile'ni yangilang");
    const id = crypto.randomBytes(12).toString("hex");
    fs.writeFileSync(path.join(UPLOADS_DIR, `${id}.part`), "");
    await sql(`INSERT INTO studio_uploads (id, name, size) VALUES ($1,$2,$3)`, [id, name, size]);
    return { id, chunk: CHUNK };
  });

  apiRaw("POST", /^\/api\/studio\/upload\/([a-f0-9]{24})$/, async ({ req, res, params, query }) => {
    const [u] = await sql(`SELECT * FROM studio_uploads WHERE id=$1`, [params[0]]);
    if (!u) throw new HttpError(404, "Yuklash topilmadi");
    const offset = Number(query.get("offset"));
    if (offset !== Number(u.received)) {
      res.writeHead(409, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: "offset", received: Number(u.received) }));
    }
    const file = path.join(UPLOADS_DIR, `${u.id}.part`);
    const got = await appendBody(req, file, offset, Math.min(CHUNK + 1024, Number(u.size) - offset));
    const received = offset + got;
    await sql(`UPDATE studio_uploads SET received=$2 WHERE id=$1`, [u.id, received]);
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ received }));
  });

  api("POST", /^\/api\/studio\/upload\/([a-f0-9]{24})\/complete$/, async ({ params }) => {
    const [u] = await sql(`SELECT * FROM studio_uploads WHERE id=$1`, [params[0]]);
    if (!u) throw new HttpError(404, "Yuklash topilmadi");
    if (Number(u.received) !== Number(u.size)) throw new HttpError(409, `To'liq emas: ${u.received}/${u.size}`);
    await sql(`DELETE FROM studio_uploads WHERE id=$1`, [u.id]);
    const id = await acceptUploaded(path.join(UPLOADS_DIR, `${u.id}.part`), u.name);
    return { id };
  });

  // ---------- Fayllar ----------
  apiRaw("GET", /^\/api\/studio\/videos\/(\d+)\/file\/(final|preview|thumb|source)$/, async ({ req, res, params, query }) => {
    const v = await must(vid(params[0]));
    const kind = params[1];
    const file =
      kind === "source" ? v.src_path : path.join(videoDir(v.id), kind === "thumb" ? "thumb.jpg" : `${kind}.mp4`);
    if (!file || !fs.existsSync(file)) throw new HttpError(404, "Fayl yo'q");
    const dl = query.get("dl") === "1";
    const nice = `stickwar-${v.id}-${kind}${path.extname(file)}`;
    sendFile(req, res, file, dl ? nice : null);
  });
  apiRaw("GET", /^\/api\/studio\/videos\/(\d+)\/frame\/(\d{1,2})$/, async ({ req, res, params }) => {
    const v = await must(vid(params[0]));
    const f = v.analysis?.frames.find((x) => x.n === Number(params[1]));
    const file = f ? path.join(videoDir(v.id), "frames", path.basename(f.file)) : null;
    if (!file || !fs.existsSync(file)) throw new HttpError(404, "Kadr yo'q");
    sendFile(req, res, file, null);
  });

  // ---------- Sozlamalar ----------
  api("GET", /^\/api\/studio\/settings$/, async () => getSettings());
  api("POST", /^\/api\/studio\/settings$/, async ({ body }) => saveSettings(body ?? {}));

  // ---------- YouTube ----------
  api("GET", /^\/api\/studio\/youtube$/, async () => ({ configured: ytConfigured(), missing: ytMissing(), channel: await getChannel(), redirectUri: ytConfigured() ? redirectUri() : null }));
  api("POST", /^\/api\/studio\/youtube\/connect$/, async () => {
    try {
      return { url: await authUrl() };
    } catch (e: any) {
      throw new HttpError(409, e.message);
    }
  });
  api("POST", /^\/api\/studio\/youtube\/disconnect$/, async () => {
    await disconnect();
    return { ok: true };
  });

  // ---------- Telegram kanal ----------
  api("POST", /^\/api\/studio\/telegram\/claim$/, async () => ({ until: openClaim() }));

  // Google OAuth qaytishi: sessiya cookie (SameSite=Strict) bu yerga kelmaydi — himoya bir martalik state'da
  page("GET", "/studio/oauth/callback", async ({ query, res }) => {
    const back = (msg: string) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(
        `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2;url=/#studio/youtube"><title>ARES Studio</title>` +
          `<body style="background:#02030a;color:#e8f1ff;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0"><p>${msg.replace(/[<>&]/g, "")}</p>`
      );
    };
    if (query.get("error")) return back(`Google ruxsat bermadi: ${query.get("error")}`);
    try {
      const ch = await handleCallback(query.get("code") ?? "", query.get("state") ?? "");
      void emitEvent("node", "studio", "core", `📺 YouTube ulandi: ${ch.title}`, undefined, "int:youtube");
      back(`✅ YouTube kanal ulandi: ${ch.title}. Studio'ga qaytilmoqda…`);
    } catch (e: any) {
      back(`❌ ${e.message}`);
    }
  });
}

/** So'rov tanasini faylga offset'dan yozish (hajm chegarasi bilan). */
function appendBody(req: http.IncomingMessage, file: string, offset: number, max: number): Promise<number> {
  return new Promise((resolve, reject) => {
    if (!String(req.headers["content-type"] ?? "").startsWith("application/octet-stream")) return reject(new HttpError(415, "octet-stream kerak"));
    let got = 0;
    const ws = fs.createWriteStream(file, { flags: "r+", start: offset });
    req.on("data", (c: Buffer) => {
      got += c.length;
      if (got > max) {
        req.destroy();
        ws.destroy();
        reject(new HttpError(413, "Bo'lak juda katta"));
      }
    });
    req.pipe(ws);
    ws.on("finish", () => resolve(got));
    ws.on("error", reject);
    req.on("error", reject);
  });
}

/** Range qo'llab-quvvatlaydigan fayl yuborish (video ko'rish va yuklab olish). */
function sendFile(req: http.IncomingMessage, res: http.ServerResponse, file: string, downloadName: string | null) {
  const size = fs.statSync(file).size;
  const ext = path.extname(file).toLowerCase();
  const type = ext === ".mp4" || ext === ".m4v" ? "video/mp4" : ext === ".jpg" ? "image/jpeg" : ext === ".mov" ? "video/quicktime" : ext === ".webm" ? "video/webm" : "application/octet-stream";
  const head: Record<string, string> = {
    "content-type": type,
    "accept-ranges": "bytes",
    "cache-control": "private, no-cache",
    "x-content-type-options": "nosniff",
    ...(downloadName ? { "content-disposition": `attachment; filename="${downloadName}"` } : {}),
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
  if (m) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    if (!m[1] && !m[2]) (start = 0), (end = size - 1);
    if (start >= size || start < 0 || end < start) {
      res.writeHead(416, { "content-range": `bytes */${size}` });
      return res.end();
    }
    end = Math.min(end, size - 1);
    res.writeHead(206, { ...head, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...head, "content-length": String(size) });
  fs.createReadStream(file).pipe(res);
}
