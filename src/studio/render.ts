/**
 * Montaj: reja (bo'laklar ro'yxati) → har bir bo'lak alohida kodlanadi (bir xil parametrlar) →
 * concat (qayta kodlashsiz) → yakuniy ovoz ishlovi (shovqin, kompressor, loudnorm) → final.mp4.
 * Natija har doim 16:9 (1920×1080 yoki 1280×720), H.264 + AAC, YouTube uchun faststart.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { FF_THREADS, ff, filterPath, probe, run, streamSummary } from "./ffmpeg.js";
import { FFMPEG, FFPROBE } from "./config.js";
import { segOutDur } from "./analyze.js";
import { BOT_SEND_MAX, type StudioSettings } from "./config.js";
import type { Segment } from "./store.js";

const require = createRequire(import.meta.url);
const FONT_BOLD = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf");

export function outSize(s: StudioSettings) {
  return s.resolution === "720p" ? { W: 1280, H: 720 } : { W: 1920, H: 1080 };
}

/** Manbani 16:9 kadrga joylash filtri */
export function fitFilter(srcW: number, srcH: number, W: number, H: number, mode: "blur" | "crop"): string {
  const ar = srcW / srcH;
  if (Math.abs(ar - W / H) < 0.01) return `scale=${W}:${H}:flags=lanczos,setsar=1`;
  if (mode === "crop") return `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},setsar=1`;
  return (
    `split=2[bgsrc][fgsrc];` +
    `[bgsrc]scale=${Math.round(W / 4)}:${Math.round(H / 4)}:force_original_aspect_ratio=increase,crop=${Math.round(W / 4)}:${Math.round(H / 4)},gblur=sigma=12,eq=brightness=-0.12:saturation=0.8,scale=${W}:${H}[bg];` +
    `[fgsrc]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos[fg];` +
    `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1`
  );
}

/** atempo 0.5..2.0 oralig'ida ishlaydi — kattaroq tezlik zanjir bilan */
function atempo(speed: number): string {
  const parts: string[] = [];
  let s = speed;
  while (s > 2.0001) {
    parts.push("atempo=2.0");
    s /= 2;
  }
  if (Math.abs(s - 1) > 0.001) parts.push(`atempo=${s.toFixed(4)}`);
  return parts.join(",");
}

export type RenderInput = {
  src: string;
  dir: string;
  plan: Segment[];
  srcW: number;
  srcH: number;
  srcFps: number;
  hasAudio: boolean;
  settings: StudioSettings;
  onProgress: (p: number, note: string) => void;
  signal?: AbortSignal;
};

/** Video bo'lakdagi kadrlar soni (paketlar bo'yicha — tez) */
async function countFrames(file: string): Promise<number> {
  try {
    const r = await run(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file], { capture: true });
    // MPEG-TS'da ffprobe sonni dastur va oqim uchun ikki marta chiqaradi ("60\n\n60") — eng kattasini olamiz
    const nums = r.stdout.split(/\s+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    return nums.length ? Math.max(...nums) : 0;
  } catch {
    return 0;
  }
}

const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

/** Ikkala urinish ham muvaffaqiyatsiz: xato xabariga fayl oqimlari va ffmpeg xabarini qo'shamiz (keyingi tahlil uchun) */
async function detailed(src: string, i: number, g: Segment, e: any): Promise<Error> {
  const lines = String(e?.stderr ?? e?.message ?? e).split("\n").filter(Boolean).slice(-6).join(" | ").slice(0, 700);
  return new Error(`Montaj: ${i + 1}-bo'lak (${fmt(g.start)}–${fmt(g.end)}) kodlanmadi. ffmpeg: ${lines}. Fayl: ${(await streamSummary(src)).slice(0, 600)}`);
}

export async function renderVideo(o: RenderInput): Promise<{ file: string; duration: number; size: number; warnings: string[] }> {
  const warnings: string[] = [];
  const { W, H } = outSize(o.settings);
  const fps = o.srcFps > 50 ? 60 : o.srcFps > 26 ? 30 : Math.max(24, Math.round(o.srcFps));
  const segDir = path.join(o.dir, "segs");
  fs.rmSync(segDir, { recursive: true, force: true });
  fs.mkdirSync(segDir, { recursive: true });

  const parts = o.plan.filter((g) => g.action !== "cut" && g.end - g.start >= 0.3);
  if (!parts.length) throw new Error("Montaj rejasida birorta ham saqlanadigan qism yo'q");
  const total = parts.reduce((t, g) => t + segOutDur(g), 0);
  let done = 0;
  const fit = fitFilter(o.srcW, o.srcH, W, H, o.settings.fit);
  const list: string[] = []; // video bo'laklari (.ts, ovozsiz)
  const wavs: string[] = []; // ovoz bo'laklari (.wav: 48 kHz, stereo, PCM — hammasi bir xil format)

  for (let i = 0; i < parts.length; i++) {
    const g = parts[i];
    const speed = g.action === "speed" ? g.speed : 1;
    const srcDur = g.end - g.start;
    // davomiylik kadrga karrali: video va ovoz bo'laklari aynan bir xil uzunlikda (ko'p bo'lakda sinxron siljimasin)
    const out = Math.max(1, Math.round((srcDur / speed) * fps)) / fps;
    const prev = parts[i - 1];
    // oldingi bo'lak bilan uzluksiz (manbada ketma-ket) bo'lsa — o'tish effekti kerak emas
    const contiguous = prev && Math.abs(prev.end - g.start) < 0.05 && prev.kind !== "hook";
    const fadeIn = !contiguous && i > 0 ? 0.25 : 0;
    const next = parts[i + 1];
    const fadeOut = g.kind === "hook" || (next && Math.abs(g.end - next.start) > 0.05) ? 0.2 : 0;

    // Video zanjiri. bg=true (zaxira): manba bo'lakdan kadr kam chiqsa — aniq uzunlikdagi qora fon ustiga joylanadi,
    // shunda bo'lak baribir aynan `out` soniya bo'ladi va keyingi bo'laklarda ovoz bilan sinxronlik buzilmaydi
    const buildV = (bg: boolean) => {
      let v = bg
        ? `[0:v:0]setpts=(PTS-STARTPTS)/${speed},${fit},fps=${fps}[fg];[2:v][fg]overlay=eof_action=repeat:shortest=0:format=auto,setsar=1`
        : `[0:v:0]setpts=(PTS-STARTPTS)/${speed},${fit},fps=${fps},tpad=stop_mode=clone:stop_duration=${out.toFixed(3)}`;
      if (fadeIn) v += `,fade=t=in:st=0:d=${fadeIn}`;
      if (fadeOut && out > 1) v += `,fade=t=out:st=${(out - fadeOut).toFixed(3)}:d=${fadeOut}`;
      if (speed > 1 && o.settings.speedBadge)
        v += `,drawtext=fontfile='${filterPath(FONT_BOLD)}':text='▶▶ x${speed}':fontcolor=white@0.92:fontsize=${Math.round(H / 22)}:borderw=3:bordercolor=black@0.6:x=w-tw-${Math.round(W / 40)}:y=${Math.round(H / 24)}`;
      return v + "[v]";
    };
    const frames = Math.round(out * fps);

    const file = path.join(segDir, `s${String(i).padStart(4, "0")}.ts`);
    const wav = path.join(segDir, `s${String(i).padStart(4, "0")}.wav`);
    const base = done;
    o.onProgress(total ? done / total : 0, `Bo'lak ${i + 1}/${parts.length}`);

    // Bo'lakni kodlash. mode "src" — asl ovoz; "silent" — zaxira: jimlik (asl audio buzuq/yo'q bo'lsa montaj to'xtamasin)
    const encode = async (mode: "src" | "silent", bg = false) => {
      // buzuq paketlarni tashlab o'tish, vaqt belgilarini tiklash (Android ekran yozuvlari)
      const inputs = ["-fflags", "+genpts+discardcorrupt", "-err_detect", "ignore_err", "-ss", g.start.toFixed(3), "-t", srcDur.toFixed(3), "-i", o.src];
      inputs.push("-f", "lavfi", "-t", (out + 0.5).toFixed(3), "-i", "anullsrc=r=48000:cl=stereo");
      if (bg) inputs.push("-f", "lavfi", "-i", `color=c=black:s=${W}x${H}:r=${fps}:d=${(out + 0.5).toFixed(3)}`);
      let a: string;
      if (o.hasAudio && mode === "src") {
        // aresample async: audio kechikib boshlansa yoki uzilsa — jimlik bilan to'ldiriladi (sinxron saqlanadi);
        // jimlik bilan aralashtirish: audio bo'lak oxirigacha yetmasa ham (yoki umuman kadr bo'lmasa) chiqish bo'sh qolmaydi
        a =
          `[0:a:0]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo` +
          `${speed > 1 ? "," + atempo(speed) + ",volume=0.55" : ""}[sa];` +
          `[1:a]aformat=sample_fmts=fltp:channel_layouts=stereo[sil];` +
          `[sa][sil]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0`;
      } else {
        a = `[1:a]aformat=sample_fmts=fltp:channel_layouts=stereo`;
      }
      a += `,afade=t=in:st=0:d=0.04,afade=t=out:st=${Math.max(0, out - 0.06).toFixed(3)}:d=0.05,atrim=end_sample=${Math.round(out * 48000)},asetpts=N/SR/TB[a]`;
      await ff(
        [
          ...inputs,
          "-filter_complex", `${buildV(bg)};${a}`,
          // 1-chiqish: video (ovozsiz)
          "-map", "[v]",
          "-c:v", "libx264", "-preset", o.settings.preset, "-crf", String(o.settings.crf), "-pix_fmt", "yuv420p",
          "-profile:v", "high", "-g", String(fps * 2), "-r", String(fps),
          // x264 kelajak kadrlar buferi: standart 40–60 kadr × thread — xotirani tejash uchun cheklangan
          "-x264-params", "rc-lookahead=20",
          "-frames:v", String(frames),
          "-threads", FF_THREADS,
          "-f", "mpegts", file,
          // 2-chiqish: ovoz — toza PCM (AAC emas): oxirgi ishlovda qayta dekodlash va parametr o'zgarishi bo'lmaydi
          "-map", "[a]",
          "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2",
          "-f", "wav", wav,
        ],
        { onProgress: (s) => o.onProgress(Math.min(0.999, (base + Math.min(s, out)) / total), `Bo'lak ${i + 1}/${parts.length}`), signal: o.signal }
      );
    };

    let audioMode: "src" | "silent" = "src";
    try {
      await encode("src");
    } catch (e1: any) {
      if (o.signal?.aborted) throw e1;
      console.error(`Studio: bo'lak ${i + 1} (${g.start.toFixed(1)}–${g.end.toFixed(1)}s) xato:`, e1?.stderr ?? e1);
      if (!o.hasAudio) throw await detailed(o.src, i, g, e1);
      try {
        audioMode = "silent";
        await encode("silent");
        warnings.push(`${i + 1}-bo'lak (${fmt(g.start)}–${fmt(g.end)}): asl ovozni o'qib bo'lmadi — jimlik bilan montaj qilindi`);
      } catch (e2: any) {
        if (o.signal?.aborted) throw e2;
        console.error(`Studio: bo'lak ${i + 1} zaxira (jimlik) ham xato:`, e2?.stderr ?? e2);
        throw await detailed(o.src, i, g, e2);
      }
    }
    // video bo'lak aynan kerakli uzunlikdami (manbada vaqt belgilari buzuq bo'lsa kadr kam chiqishi mumkin)
    const got = await countFrames(file);
    if (got < frames - 1) {
      console.warn(`Studio: ${i + 1}-bo'lak videoda ${got}/${frames} kadr — qora fon bilan qayta kodlanadi`);
      await encode(audioMode, true);
      warnings.push(`${i + 1}-bo'lak (${fmt(g.start)}–${fmt(g.end)}): manbada kadrlar yetishmadi — bo'sh joy qora fon bilan to'ldirildi`);
    }
    list.push(`file '${file.replace(/'/g, "'\\''")}'`);
    wavs.push(`file '${wav.replace(/'/g, "'\\''")}'`);
    done += out;
  }

  // Birlashtirish (qayta kodlashsiz)
  o.onProgress(0.97, "Birlashtirish");
  const listFile = path.join(segDir, "list.txt");
  fs.writeFileSync(listFile, list.join("\n"));
  const joined = path.join(o.dir, "joined.mp4");
  await ff(["-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", joined], { signal: o.signal });
  // ovoz bo'laklari — hammasi bir xil PCM formatda, shuning uchun qayta kodlashsiz ulanadi
  const wavList = path.join(segDir, "audio.txt");
  fs.writeFileSync(wavList, wavs.join("\n"));
  const joinedWav = path.join(segDir, "joined.wav");
  await ff(["-f", "concat", "-safe", "0", "-i", wavList, "-c", "copy", joinedWav], { signal: o.signal });

  // Ovoz ishlovi: past chastotali g'uvillash, shovqin, dinamik siqish, YouTube balandligi
  o.onProgress(0.985, "Ovoz ishlovi");
  const af = [
    "highpass=f=40",
    ...(o.settings.denoise ? ["afftdn=nf=-25"] : []),
    "acompressor=threshold=-20dB:ratio=3:attack=15:release=250:makeup=2",
    `loudnorm=I=${o.settings.loudness}:TP=-1.5:LRA=11`,
    "aresample=48000",
    "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo",
  ].join(",");
  const final = path.join(o.dir, "final.mp4");
  const tmp = path.join(o.dir, "final.tmp.mp4");
  await ff(
    ["-i", joined, "-i", joinedWav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-af", af, "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-shortest", "-movflags", "+faststart", tmp],
    { signal: o.signal }
  );
  fs.renameSync(tmp, final);
  fs.rmSync(joined, { force: true });
  fs.rmSync(segDir, { recursive: true, force: true });
  const p = await probe(final);
  if (Math.abs(p.width / p.height - 16 / 9) > 0.01) throw new Error(`Natija 16:9 emas (${p.width}×${p.height})`);
  // Yakuniy sifat nazorati: butun video dekodlanadimi, qora ekran, ovoz/video sinxronligi
  o.onProgress(0.995, "Sifat nazorati");
  warnings.push(...(await qualityCheck(final, o.signal)));
  return { file: final, duration: p.duration, size: fs.statSync(final).size, warnings };
}

/**
 * Yakuniy sifat nazorati (eksportdan oldin):
 *  - butun video oxirigacha dekodlanadimi (buzuq kadrlar) — xato bo'lsa montaj to'xtaydi
 *  - 1,5 s dan uzun qora ekran (o'tish effektlari qisqa — hisobga olinmaydi) — ogohlantirish
 *  - video va ovoz uzunligi farqi (> 0,25 s — sinxronlik shubhali) — ogohlantirish
 */
export async function qualityCheck(file: string, signal?: AbortSignal): Promise<string[]> {
  const out: string[] = [];
  const r = await run(
    FFMPEG,
    ["-hide_banner", "-nostats", "-threads", FF_THREADS, "-i", file, "-map", "0:v:0", "-vf", "scale=320:-2,blackdetect=d=1.5:pix_th=0.08", "-map", "0:a:0?", "-f", "null", "-"],
    { signal }
  );
  const log = r.stderr;
  const bad = log.split("\n").filter((l) => /error while decoding|corrupt|invalid nal|concealing/i.test(l));
  if (bad.length > 3) throw new Error(`Sifat nazorati: tayyor videoda buzuq kadrlar bor (${bad.length} ta xato): ${bad.slice(0, 2).join(" | ").slice(0, 300)}`);
  for (const m of log.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)/g)) {
    out.push(`Sifat nazorati: ${fmt(Number(m[1]))}–${fmt(Number(m[2]))} qora ekran (${Number(m[3]).toFixed(1)} s) — Editor'da tekshiring`);
  }
  const pr = await run(FFPROBE, ["-v", "error", "-show_entries", "stream=codec_type,duration", "-of", "csv=p=0", file], { capture: true });
  const dur: Record<string, number> = {};
  for (const line of pr.stdout.split("\n")) {
    const [type, d] = line.split(",");
    if (type && d && !dur[type]) dur[type] = Number(d);
  }
  if (dur.video && dur.audio && Math.abs(dur.video - dur.audio) > 0.25)
    out.push(`Sifat nazorati: video ${dur.video.toFixed(2)} s, ovoz ${dur.audio.toFixed(2)} s — sinxronlikni tekshiring`);
  return out;
}

/** Telegram uchun qisqa ko'rinish: eng shiddatli joydan ≤ 60 s, 480p, ≤ 50 MB. */
export async function renderPreview(final: string, dir: string, startAt: number, duration: number): Promise<string | null> {
  const out = path.join(dir, "preview.mp4");
  const len = Math.min(60, duration);
  const ss = Math.max(0, Math.min(startAt, duration - len));
  for (const crf of [28, 33]) {
    await ff(["-ss", ss.toFixed(2), "-t", len.toFixed(2), "-i", final, "-vf", "scale=-2:480", "-c:v", "libx264", "-preset", "veryfast", "-crf", String(crf), "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", out]);
    if (fs.statSync(out).size < BOT_SEND_MAX - 1024 * 1024) return out;
  }
  fs.rmSync(out, { force: true });
  return null;
}
