/**
 * Ish navbati (bitta ishchi, bazada saqlanadi):
 *   ingest_tg → process (tahlil + reja + metama'lumot) → render (montaj + ovoz + thumbnail + preview)
 *   → [autoUpload] upload (YouTube PRIVATE) → (siz tasdiqlasangiz) publish (PUBLIC)
 * Har bir bosqich: bazada holat, WebSocket (studio progress), koinot hodisasi, kanal bo'limi.
 */
import fs from "node:fs";
import path from "node:path";
import { bus, emitEvent, emitScene } from "../events.js";
import { beginTask, endTask } from "../neural/runtime.js";
import { logError } from "../usage.js";
import { diskInfo, getSettings, UPLOADS_DIR, videoDir } from "./config.js";
import { probe } from "./ffmpeg.js";
import { buildPlan, downsample, extractFrames, extractSignals, segOutDur, segmentSignals } from "./analyze.js";
import { aiDescribe, buildChapters, composeDescription, descriptionBody, fallbackMeta, fmtTs, sanitizeMeta } from "./ai.js";
import { renderPreview, renderVideo } from "./render.js";
import { makeThumbnail } from "./thumbnail.js";
import { crashStopped, finishJob, getVideo, INTERRUPT_MSG, nextJob, queueJob, updateVideo, type Analysis, type Job, type Meta, type VideoRow } from "./store.js";
import { announceReady, downloadFromTelegram, notifyOwner, post } from "./telegram.js";
import { getChannel, makePublic, setThumbnail, uploadVideo, videoStatus, YtError } from "./youtube.js";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(1)} MB`);

// ---------- Jonli progress (bazaga har 3 s da, WebSocket'ga har 0.7 s da) ----------
const lastPush = new Map<number, { ws: number; db: number }>();
export type StudioLive = { id: number; status: string; progress: number; note: string | null; yt_progress?: number };
function live(id: number, status: string, progress: number, note: string | null, force = false) {
  const now = Date.now();
  const l = lastPush.get(id) ?? { ws: 0, db: 0 };
  if (force || now - l.ws > 700) {
    bus.emit("studio", { id, status, progress: Math.round(progress * 1000) / 1000, note } satisfies StudioLive);
    l.ws = now;
  }
  if (force || now - l.db > 3000) {
    void updateVideo(id, { progress, note, status });
    l.db = now;
  }
  lastPush.set(id, l);
}
async function setStatus(id: number, status: VideoRow["status"], note: string | null, progress = 0) {
  await updateVideo(id, { status, note, progress });
  live(id, status, progress, note, true);
}

// ---------- Ishchi ----------
let running = false;
let current: { id: number; ctrl: AbortController } | null = null;
let wake: (() => void) | null = null;
let opTask: number | null = null;
const currentTaskId = () => opTask;
const JOB_UZ: Record<string, string> = { ingest_tg: "Telegram'dan olish", process: "tahlil", render: "montaj", thumb: "thumbnail", upload: "YouTube'ga yuklash", publish: "public qilish" };

export function kick() {
  wake?.();
}

export function cancelCurrent(id: number): boolean {
  if (current?.id !== id) return false;
  current.ctrl.abort();
  return true;
}

export function startWorker() {
  if (running) return;
  running = true;
  // Server qulashi aylanishidan to'xtatilgan ishlar — egasiga va kanalga aniq sabab bilan
  for (const c of crashStopped.splice(0)) {
    void (async () => {
      await notifyOwner(`🎬 Video #${c.id} — ${JOB_UZ[c.job] ?? c.job} to'xtatildi:\n${esc(INTERRUPT_MSG)}`);
      await post("EDITING", `❌ Video #${c.id}: ${esc(INTERRUPT_MSG)}`);
      live(c.id, "failed", 0, INTERRUPT_MSG, true);
    })().catch(() => {});
  }
  void (async () => {
    for (;;) {
      const j = await nextJob().catch(() => null);
      if (!j) {
        await new Promise<void>((r) => {
          wake = r;
          setTimeout(r, 15_000);
        });
        wake = null;
        continue;
      }
      const ctrl = new AbortController();
      current = { id: j.id, ctrl };
      emitScene("ai_thinking", "studio", { active: true });
      // NEURAL: har bir Studio ishi — agent_tasks yozuvi (video oqimi bilan)
      opTask = await beginTask("studio", j.job, `Video #${j.id}: ${JOB_UZ[j.job] ?? j.job}`, { flowId: `video:${j.id}`, ref: `video:${j.id}` }).catch(() => null);
      try {
        const next = await runJob(j.id, j.job, ctrl.signal);
        await finishJob(j.id, next);
        await endTask(opTask, true);
      } catch (e: any) {
        await endTask(opTask, false, String(e?.message ?? e));
        const msg = ctrl.signal.aborted ? "Bekor qilindi" : String(e?.message ?? e).slice(0, 600);
        await finishJob(j.id, null);
        if (j.job === "upload" || j.job === "publish") {
          await updateVideo(j.id, j.job === "upload" ? { yt_status: "failed", yt_error: msg } : { yt_error: msg });
          await notifyOwner(`🎬 Video #${j.id}: YouTube xatosi\n${esc(msg)}`);
        } else {
          await updateVideo(j.id, { error: msg });
          await setStatus(j.id, "failed", msg);
          await post("EDITING", `❌ Video #${j.id}: ${esc(msg)}`);
          await notifyOwner(`🎬 Video #${j.id} — xato:\n${esc(msg)}`);
        }
        if (!ctrl.signal.aborted) {
          void logError("studio", e);
          void emitEvent("error", "studio", "core", `🎬 #${j.id}: ${msg}`, undefined, `video:${j.id}`, { flowId: `video:${j.id}`, taskId: currentTaskId() });
        }
      } finally {
        current = null;
        opTask = null;
        emitScene("ai_thinking", "studio", { active: false });
      }
    }
  })();
}

async function runJob(id: number, job: Job, signal: AbortSignal): Promise<Job | null> {
  const v = await getVideo(id);
  if (!v) return null;
  switch (job) {
    case "ingest_tg":
      return ingestTelegram(v, signal);
    case "process":
      return processVideo(v, signal);
    case "render":
      return renderJob(v, signal);
    case "thumb":
      return thumbJob(v);
    case "upload":
      return uploadJob(v);
    case "publish":
      return publishJob(v);
  }
}

function needDisk(bytes: number) {
  const d = diskInfo();
  if (d && d.freeBytes < bytes) throw new Error(`Diskda joy yetmaydi: kerak ~${mb(bytes)}, bor ${mb(d.freeBytes)}. Archive'dan eski videolarni o'chiring yoki Volume'ni kattalashtiring`);
}

const srcFile = (v: VideoRow) => {
  if (!v.src_path || !fs.existsSync(v.src_path)) throw new Error("Asl gameplay fayli yo'q (o'chirilgan bo'lishi mumkin)");
  return v.src_path;
};

// ---------- 1. Telegram'dan olish ----------
async function ingestTelegram(v: VideoRow, signal: AbortSignal): Promise<Job> {
  needDisk(v.src_size * 3 + 500 * 1024 * 1024);
  const dir = videoDir(v.id);
  fs.mkdirSync(dir, { recursive: true });
  const ext = (path.extname(v.src_name) || ".mp4").toLowerCase().replace(/[^.a-z0-9]/g, "") || ".mp4";
  const dest = path.join(dir, `source${ext}`);
  await setStatus(v.id, "receiving", "Telegram'dan yuklab olinmoqda");
  await downloadFromTelegram(v, dest, (p) => live(v.id, "receiving", p, "Telegram'dan yuklab olinmoqda"));
  if (signal.aborted) throw new Error("Bekor qilindi");
  await updateVideo(v.id, { src_path: dest, src_size: fs.statSync(dest).size });
  await setStatus(v.id, "queued", null);
  return "process";
}

/** Saytdan yuklangan fayl tayyor bo'lganda (api.ts chaqiradi). */
export async function acceptUploaded(uploadPath: string, name: string): Promise<number> {
  const { createVideo } = await import("./store.js");
  const size = fs.statSync(uploadPath).size;
  const id = await createVideo({ name: name.replace(/\.[^.]+$/, "").slice(0, 120) || "Gameplay", source: "web", srcName: name, srcSize: size, status: "queued" });
  const dir = videoDir(id);
  fs.mkdirSync(dir, { recursive: true });
  const ext = (path.extname(name) || ".mp4").toLowerCase().replace(/[^.a-z0-9]/g, "") || ".mp4";
  const dest = path.join(dir, `source${ext}`);
  fs.renameSync(uploadPath, dest);
  await updateVideo(id, { src_path: dest });
  await queueJob(id, "process");
  announceNew(id, name, size, "Sayt");
  kick();
  return id;
}

export function announceNew(id: number, name: string, size: number, via: string) {
  void emitEvent("node", "studio", "core", `🎬 Yangi gameplay #${id}: ${name}`, undefined, `video:${id}`, { flowId: `video:${id}`, taskId: currentTaskId() });
  emitScene("message_received", "studio");
  if (via === "Sayt") void post("RAW_GAMEPLAY", `Video #${id} qabul qilindi (${via}): <b>${esc(name)}</b> · ${mb(size)}`);
}

// ---------- 2. Tahlil ----------
async function processVideo(v: VideoRow, signal: AbortSignal): Promise<Job | null> {
  const src = srcFile(v);
  const dir = videoDir(v.id);
  const s = await getSettings();
  await setStatus(v.id, "analyzing", "Video o'qilmoqda");
  const p = await probe(src);
  const warnings: string[] = [];
  if (p.duration < 30) throw new Error(`Video juda qisqa (${Math.round(p.duration)} s) — long-form uchun kamida bir necha daqiqalik gameplay kerak`);
  if (p.width < p.height) warnings.push("Manba vertikal — 16:9 ga xira fon bilan joylandi");
  else if (Math.abs(p.width / p.height - 16 / 9) > 0.02) warnings.push(`Manba ${p.width}×${p.height} — 16:9 ga ${s.fit === "crop" ? "kesib" : "xira fon bilan"} moslandi`);
  if (p.height < 720) warnings.push(`Manba sifati past (${p.height}p)`);
  await updateVideo(v.id, { duration: p.duration, width: p.width, height: p.height, fps: p.fps, has_audio: p.hasAudio, warnings });

  const sig = await extractSignals(src, dir, p.duration, p.hasAudio, (x) => live(v.id, "analyzing", x * 0.6, "Harakat va ovoz tahlili"), signal);
  const seg = segmentSignals(sig.motion, sig.audio, p.duration, s);
  live(v.id, "analyzing", 0.62, "Kadrlar olinmoqda", true);
  const frames = await extractFrames(src, dir, p.duration, seg.battles);
  const plan = buildPlan(seg.segments, seg.battles, s, p.duration);
  const outDur = plan.reduce((t, g) => t + segOutDur(g), 0);

  live(v.id, "analyzing", 0.75, "AI kadrlarni ko'rmoqda", true);
  let ai: Awaited<ReturnType<typeof aiDescribe>> = null;
  let aiNote: string | undefined;
  try {
    ai = await aiDescribe({ dir, frames, battles: seg.battles, outDuration: outDur, srcDuration: p.duration, settings: s, videoNo: v.id });
  } catch (e: any) {
    aiNote = `AI ishlamadi: ${String(e?.message ?? e).slice(0, 160)} — shablon matn ishlatildi`;
    warnings.push(aiNote);
  }
  if (!ai && !aiNote) warnings.push("AI ulanmagan — title/description shablon bilan yozildi");

  const analysis: Analysis = {
    bins: downsample(seg.score),
    binSec: p.duration / Math.max(1, downsample(seg.score).length),
    motion: downsample(sig.motion.map((x) => Math.min(1, x / 40))),
    audio: sig.audio ? downsample(sig.audio.map((x) => Math.min(1, Math.max(0, (x + 60) / 60)))) : null,
    battles: seg.battles,
    battleSec: seg.battleSec,
    idleSec: seg.idleSec,
    staticSec: seg.staticSec,
    frames: frames.map((f, i) => ({ ...f, description: ai?.frame_notes?.[i] })),
    ai: { used: Boolean(ai), isStickWar: ai ? ai.is_stick_war : null, note: ai?.note ?? aiNote, bestFrame: ai?.best_frame },
  };

  // Battle label'lar — reja va boblar uchun
  const labels = ai?.battle_labels ?? [];
  for (const g of plan) {
    if (g.kind !== "battle") continue;
    const idx = seg.battles.findIndex((b) => Math.abs(b.start - g.start) < 0.6);
    if (idx >= 0 && labels[idx]) g.label = labels[idx].slice(0, 60);
  }
  const chapters = buildChapters(plan, labels, seg.battles, s.language);
  const fb = fallbackMeta({ videoNo: v.id, battles: seg.battles.length, outDuration: outDur, settings: s });
  const meta: Meta = sanitizeMeta({
    title: ai?.title || fb.title,
    description: composeDescription(ai?.description || fb.body, chapters, s.descriptionFooter, s.language),
    tags: [...s.defaultTags, ...(ai?.tags ?? [])],
    chapters,
    thumbText: ai?.thumbnail_text || fb.thumbText,
    language: s.language,
  });
  const best = frames[ai?.best_frame ?? -1] ?? frames.find((f) => seg.battles.some((b) => Math.abs(b.peak - f.t) < 0.2)) ?? frames[0];
  await updateVideo(v.id, { analysis, plan, meta, thumb_t: best?.t ?? Math.min(10, p.duration / 2), warnings });

  const top = [...seg.battles].sort((a, b) => b.intensity - a.intensity)[0];
  await post(
    "ANALYSIS",
    `Video #${v.id} · ${esc(v.name)}\n` +
      `⚔️ Janglar: ${seg.battles.length} (${fmtTs(seg.battleSec)})` +
      (top ? ` · eng kuchlisi ${fmtTs(top.start)}–${fmtTs(top.end)}` : "") +
      `\n⏳ Kutish: ${fmtTs(seg.idleSec)} → ${s.idleMode === "speed" ? `x${s.idleSpeed} tezlashtiriladi` : "qisqartiriladi"}` +
      `\n⏸ Statik (menyu/pauza): ${fmtTs(seg.staticSec)} → kesiladi` +
      `\n🎞 ${fmtTs(p.duration)} → ~${fmtTs(outDur)}` +
      (ai ? `\n🤖 ${esc(ai.note)}` : "")
  );
  void emitEvent("agent_done", "studio", "core", `🔍 #${v.id}: ${seg.battles.length} jang, ${fmtTs(p.duration)} → ${fmtTs(outDur)}`, undefined, `video:${v.id}`, { flowId: `video:${v.id}`, taskId: currentTaskId() });

  if (ai && ai.is_stick_war === false) {
    const msg = `Bu Stick War: Legacy gameplay'iga o'xshamaydi (${ai.note}). Studio faqat Stick War: Legacy uchun — baribir montaj qilish uchun Studio → Video Editor'da "Montajni boshlash" ni bosing.`;
    await updateVideo(v.id, { error: msg });
    await setStatus(v.id, "failed", "Stick War emas");
    await notifyOwner(`🎬 Video #${v.id}: ${esc(msg)}`);
    return null;
  }
  if (outDur < 60) warnings.push(`Montajdan keyin ${fmtTs(outDur)} qoldi — long-form uchun qisqa`);
  await updateVideo(v.id, { warnings });
  await setStatus(v.id, "queued", "Montaj navbatda", 0);
  return "render";
}

// ---------- 3. Montaj ----------
async function renderJob(v: VideoRow, signal: AbortSignal): Promise<Job | null> {
  const src = srcFile(v);
  const dir = videoDir(v.id);
  const s = await getSettings();
  if (!v.plan || !v.analysis || !v.meta) return "process";
  if (v.status === "published") throw new Error("Video allaqachon YouTube'da public — qayta montaj qilinmaydi");
  needDisk(Math.max(v.src_size, 300 * 1024 * 1024) * 2);
  if (v.yt_id) {
    // eski (private) yuklama yangi montajga mos emas — yangisi alohida yuklanadi
    await updateVideo(v.id, { yt_id: null, yt_status: "none", yt_session: null, yt_progress: 0, yt_error: `Oldingi versiya YouTube'da private qoldi (https://youtu.be/${v.yt_id}) — kerak bo'lmasa YouTube Studio'da o'chiring` });
  }
  await setStatus(v.id, "editing", "Montaj boshlandi");
  await post("EDITING", `Video #${v.id}: montaj boshlandi — ${v.plan.filter((g) => g.action !== "cut").length} bo'lak, ~${fmtTs(v.plan.reduce((t, g) => t + segOutDur(g), 0))}`);
  const t0 = Date.now();
  const out = await renderVideo({
    src,
    dir,
    plan: v.plan,
    srcW: v.width!,
    srcH: v.height!,
    srcFps: v.fps ?? 30,
    hasAudio: Boolean(v.has_audio),
    settings: s,
    onProgress: (p, note) => live(v.id, "editing", p * 0.9, note),
    signal,
  });
  const renderSec = (Date.now() - t0) / 1000;

  // Boblar yangi reja bo'yicha qayta hisoblanadi (Editor'da o'zgartirilgan bo'lishi mumkin)
  const labels = v.analysis.battles.map((b) => v.plan!.find((g) => g.kind === "battle" && Math.abs(g.start - b.start) < 0.6)?.label ?? "");
  const chapters = buildChapters(v.plan, labels, v.analysis.battles, v.meta.language);
  const body = descriptionBody(v.meta.description, s.descriptionFooter);
  const meta = sanitizeMeta({ ...v.meta, chapters, description: composeDescription(body, chapters, s.descriptionFooter, v.meta.language) });

  live(v.id, "editing", 0.92, "Thumbnail", true);
  await makeThumbnail({ src, dir, t: v.thumb_t ?? 5, text: meta.thumbText, srcW: v.width!, srcH: v.height!, battles: v.analysis.battles });
  live(v.id, "editing", 0.96, "Telegram uchun ko'rinish", true);
  const top = [...v.analysis.battles].sort((a, b) => b.intensity - a.intensity)[0];
  const previewAt = top ? outTimeOf(v.plan, top.start) : 0;
  const preview = await renderPreview(out.file, dir, Math.max(0, previewAt - 2), out.duration).catch(() => null);

  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ id: v.id, name: v.name, meta, plan: v.plan, battles: v.analysis.battles, source: { name: v.src_name, size: v.src_size, duration: v.duration }, output: { duration: out.duration, size: out.size }, renderedAt: new Date().toISOString() }, null, 2));
  // montajdagi ogohlantirishlar (masalan, buzuq ovozli bo'lak jimlik bilan almashtirildi) — videoda ko'rinadi
  const warnings = [...(v.warnings ?? []).filter((w) => !/^\d+-bo'lak .*jimlik bilan/.test(w)), ...out.warnings];
  await updateVideo(v.id, { meta, output_duration: out.duration, output_size: out.size, render_sec: renderSec, approved_at: null, warnings });
  if (out.warnings.length) await post("EDITING", `⚠️ Video #${v.id}:\n${esc(out.warnings.join("\n"))}`);
  await setStatus(v.id, "ready", "Tasdiq kutmoqda", 1);
  await post("EDITING", `Video #${v.id}: montaj tugadi ✅ ${fmtTs(out.duration)} · ${mb(out.size)} · ${Math.round(renderSec / 60)} daq`);
  emitScene("pending_approval", "studio");
  void emitEvent("result", "studio", "core", `🎬 #${v.id} tayyor: ${meta.title}`, undefined, `video:${v.id}`, { flowId: `video:${v.id}`, taskId: currentTaskId() });

  const autoUpload = s.autoUpload && Boolean(await getChannel());
  if (autoUpload) await updateVideo(v.id, { yt_status: "uploading", yt_progress: 0 });
  await announceReady((await getVideo(v.id))!, preview);
  return autoUpload ? "upload" : null;
}

function outTimeOf(plan: VideoRow["plan"], srcT: number): number {
  let t = 0;
  for (const g of plan ?? []) {
    if (g.kind === "hook") {
      t += segOutDur(g);
      continue;
    }
    if (srcT >= g.start && srcT < g.end) return t + (g.action === "cut" ? 0 : (srcT - g.start) / (g.action === "speed" ? g.speed : 1));
    t += segOutDur(g);
  }
  return 0;
}

async function thumbJob(v: VideoRow): Promise<Job | null> {
  const src = srcFile(v);
  const dir = videoDir(v.id);
  // Thumbnail Generator'dan: siz tanlagan kadr asosiy bo'ladi (pinned)
  await makeThumbnail({ src, dir, t: v.thumb_t ?? 5, text: v.meta?.thumbText ?? "", srcW: v.width!, srcH: v.height!, battles: v.analysis?.battles, pinned: true });
  live(v.id, v.status, v.progress, "Thumbnail yangilandi", true);
  if (v.yt_id && (await getChannel())) {
    try {
      await setThumbnail(v.yt_id, path.join(dir, "thumb.jpg"));
    } catch (e: any) {
      await updateVideo(v.id, { yt_error: `Thumbnail YouTube'ga qo'yilmadi: ${e.message}` });
    }
  }
  return null;
}

// ---------- 4. YouTube ----------
async function uploadJob(v: VideoRow): Promise<Job | null> {
  const dir = videoDir(v.id);
  const final = path.join(dir, "final.mp4");
  if (!fs.existsSync(final)) throw new Error("final.mp4 yo'q — avval montaj qiling");
  if (!(await getChannel())) throw new Error("YouTube ulanmagan (Studio → YouTube Manager)");
  if (!v.meta) throw new Error("Metama'lumot yo'q");
  await updateVideo(v.id, { yt_status: "uploading", yt_error: null, yt_progress: 0 });
  bus.emit("studio", { id: v.id, status: v.status, progress: v.progress, note: "YouTube'ga yuklanmoqda", yt_progress: 0 } satisfies StudioLive);
  let last = 0;
  const ytId = await uploadVideo({
    videoId: v.id,
    file: final,
    meta: { title: v.meta.title, description: v.meta.description, tags: v.meta.tags, language: v.meta.language },
    session: v.yt_session,
    onProgress: (p) => {
      if (Date.now() - last < 1500 && p < 1) return;
      last = Date.now();
      void updateVideo(v.id, { yt_progress: p });
      bus.emit("studio", { id: v.id, status: v.status, progress: v.progress, note: "YouTube'ga yuklanmoqda", yt_progress: p } satisfies StudioLive);
    },
  });
  await updateVideo(v.id, { yt_id: ytId, yt_status: "private", yt_progress: 1, yt_session: null });
  let thumbWarn = "";
  try {
    await setThumbnail(ytId, path.join(dir, "thumb.jpg"));
  } catch (e: any) {
    thumbWarn = e instanceof YtError && e.status === 403 ? "Maxsus thumbnail qo'yilmadi: kanal telefon raqam bilan tasdiqlanmagan (youtube.com/verify)" : `Thumbnail: ${e.message}`;
    await updateVideo(v.id, { yt_error: thumbWarn });
  }
  emitScene("reply_sent", "studio");
  void emitEvent("reply", "studio", "core", `📺 #${v.id} YouTube'ga PRIVATE yuklandi`, undefined, `video:${v.id}`, { flowId: `video:${v.id}`, taskId: currentTaskId() });
  const fresh = (await getVideo(v.id))!;
  await notifyOwner(`📺 Video #${v.id} YouTube'ga PRIVATE yuklandi: https://youtu.be/${ytId}${thumbWarn ? `\n⚠️ ${esc(thumbWarn)}` : ""}`);
  return fresh.approved_at ? "publish" : null;
}

async function publishJob(v: VideoRow): Promise<Job | null> {
  // XAVFSIZLIK: tasdiqsiz hech qachon public qilinmaydi
  if (!v.approved_at) throw new Error("Tasdiqlanmagan video public qilinmaydi");
  if (!v.yt_id) return "upload";
  const r = await makePublic(v.yt_id);
  if (r === "locked") {
    const st = await videoStatus(v.yt_id).catch(() => null);
    const msg =
      "YouTube videoni PRIVATE holatda qulfladi. Sabab: Google Cloud loyihangiz YouTube API audit'idan o'tmagan — bunday loyihadan yuklangan videolarni ommaga chiqarib bo'lmaydi. " +
      "Yechim: 1) audit so'rovi (YouTube API Services — Audit and Quota Extension Form); 2) hozircha Studio → Video Archive'dan final.mp4 ni yuklab olib, YouTube Studio orqali qo'lda yuklang.";
    await updateVideo(v.id, { yt_status: "locked", yt_error: msg + (st ? ` (holat: ${st.privacy}/${st.upload})` : "") });
    await notifyOwner(`🔒 Video #${v.id}: ${esc(msg)}`);
    return null;
  }
  await updateVideo(v.id, { yt_status: "public", published_at: new Date() });
  await setStatus(v.id, "published", "YouTube'da", 1);
  const url = `https://youtu.be/${v.yt_id}`;
  await post("PUBLISHED", `Video #${v.id}: <b>${esc(v.meta?.title ?? v.name)}</b>\n${url}`);
  await post(
    "ARCHIVE",
    `Video #${v.id} · ${esc(v.name)}\n📥 Asl: ${esc(v.src_name)} (${fmtTs(v.duration ?? 0)}, ${mb(v.src_size)})\n🎞 Tayyor: ${fmtTs(v.output_duration ?? 0)}, ${mb(v.output_size ?? 0)}\n📺 ${url}\n🗂 Fayllar: Studio → Video Archive`
  );
  await notifyOwner(`✅ Video #${v.id} ommaga chiqdi: ${url}`);
  void emitEvent("task_done", "studio", "core", `✅ #${v.id} YouTube'da: ${v.meta?.title ?? v.name}`, undefined, `video:${v.id}`, { flowId: `video:${v.id}`, taskId: currentTaskId() });
  const s = await getSettings();
  if (!s.keepSource && v.src_path) {
    fs.rmSync(v.src_path, { force: true });
    await updateVideo(v.id, { src_path: null });
  }
  return null;
}

// ---------- Egasining qarorlari (Telegram va sayt uchun umumiy) ----------
export async function approve(id: number): Promise<string> {
  const v = await getVideo(id);
  if (!v) return "Video topilmadi";
  if (!["ready", "approved"].includes(v.status)) return `Video hali tayyor emas (${v.status})`;
  await updateVideo(id, { approved_at: new Date() });
  await setStatus(id, "approved", "Tasdiqlandi", 1);
  emitScene("approval_resolved", "studio");
  const yt = await getChannel();
  if (!yt) return "Tasdiqlandi. YouTube ulanmagan — final.mp4 ni Archive'dan yuklab oling yoki YouTube'ni ulang.";
  if (v.yt_status === "uploading") return "Tasdiqlandi — YouTube'ga yuklanyapti, tugashi bilan public bo'ladi.";
  await queueJob(id, v.yt_id ? "publish" : "upload");
  kick();
  return v.yt_id ? "Tasdiqlandi — public qilinmoqda" : "Tasdiqlandi — YouTube'ga yuklanib, keyin public qilinadi";
}

export async function keepPrivate(id: number): Promise<string> {
  const v = await getVideo(id);
  if (!v) return "Video topilmadi";
  if (v.status === "approved" && v.job === null) await setStatus(id, "ready", "Private qoldirildi", 1);
  else await updateVideo(id, { note: "Private qoldirildi" });
  emitScene("approval_resolved", "studio");
  return "Private qoldi. Istalgan payt Studio'dan tasdiqlashingiz mumkin.";
}

/** Saytdan yuklashda vaqtinchalik fayllarni tozalash (24 soatdan eski) */
export function cleanupUploads() {
  for (const f of fs.readdirSync(UPLOADS_DIR)) {
    const p = path.join(UPLOADS_DIR, f);
    try {
      if (Date.now() - fs.statSync(p).mtimeMs > 24 * 3600_000) fs.rmSync(p, { force: true });
    } catch {
      /* */
    }
  }
}
