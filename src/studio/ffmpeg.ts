import { spawn, spawnSync } from "node:child_process";
import { FFMPEG, FFPROBE } from "./config.js";

/** ffmpeg o'rnatilganmi (Dockerfile: apt-get install ffmpeg). Natija keshlanadi. */
let ffCache: boolean | null = null;
export function ffmpegAvailable(): boolean {
  if (ffCache !== null) return ffCache;
  return (ffCache = checkFf());
}
function checkFf(): boolean {
  try {
    return spawnSync(FFMPEG, ["-version"], { timeout: 5000 }).status === 0 && spawnSync(FFPROBE, ["-version"], { timeout: 5000 }).status === 0;
  } catch {
    return false;
  }
}

export type Probe = { duration: number; width: number; height: number; fps: number; hasAudio: boolean; vcodec: string; rotation: number };

export async function probe(file: string): Promise<Probe> {
  const out = await run(FFPROBE, ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file], { capture: true });
  const j = JSON.parse(out.stdout);
  const v = (j.streams ?? []).find((s: any) => s.codec_type === "video");
  if (!v) throw new Error("Faylda video oqimi yo'q");
  const a = (j.streams ?? []).find((s: any) => s.codec_type === "audio");
  const [n, d] = String(v.avg_frame_rate || v.r_frame_rate || "30/1").split("/").map(Number);
  const fps = d ? n / d : n;
  const rotation = Math.abs(Number(v.tags?.rotate ?? v.side_data_list?.find((x: any) => x.rotation !== undefined)?.rotation ?? 0)) % 360;
  let width = Number(v.width);
  let height = Number(v.height);
  if (rotation === 90 || rotation === 270) [width, height] = [height, width];
  const duration = Number(j.format?.duration ?? v.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Video davomiyligini aniqlab bo'lmadi");
  return { duration, width, height, fps: Number.isFinite(fps) && fps > 0 ? fps : 30, hasAudio: Boolean(a), vcodec: String(v.codec_name), rotation };
}

type RunOpts = {
  capture?: boolean;
  /** -progress pipe:1 bilan: chiqish vaqti (s) */
  onProgress?: (sec: number) => void;
  signal?: AbortSignal;
};

/** Buyruqni argumentlar massivi bilan ishga tushirish (shell yo'q — injection bo'lmaydi). */
export function run(cmd: string, args: string[], o: RunOpts = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    p.stdout.on("data", (b: Buffer) => {
      const s = b.toString();
      if (o.capture) stdout += s;
      if (o.onProgress) {
        for (const m of s.matchAll(/out_time_us=(\d+)/g)) o.onProgress(Number(m[1]) / 1e6);
      }
    });
    p.stderr.on("data", (b: Buffer) => {
      stderr = (stderr + b.toString()).slice(-8000);
    });
    const abort = () => p.kill("SIGKILL");
    o.signal?.addEventListener("abort", abort, { once: true });
    p.on("error", (e) => reject(e));
    p.on("close", (code) => {
      o.signal?.removeEventListener("abort", abort);
      if (code === 0) resolve({ stdout, stderr });
      else {
        const err = new Error(`${cmd.split("/").pop()} xatosi (${code}): ${stderr.split("\n").filter(Boolean).slice(-4).join(" | ").slice(0, 600)}`) as Error & { stderr?: string };
        err.stderr = stderr; // to'liq diagnostika uchun
        reject(err);
      }
    });
  });
}

/**
 * ffmpeg thread soni. Railway konteyneri x264'ga xostning BARCHA yadrolarini ko'rsatadi (ko'pincha 32+) —
 * x264 o'nlab thread ochib, 1080p'da bir necha GB RAM yeydi va konteyner xotira yetmay o'ldiriladi (OOM).
 * Shuning uchun aniq chegara: STUDIO_FFMPEG_THREADS (standart 3). Ko'proq RAM/CPU bo'lsa oshirish mumkin.
 */
export const FF_THREADS = String(Math.min(16, Math.max(1, Number(process.env.STUDIO_FFMPEG_THREADS ?? 3) || 3)));

export const ff = (args: string[], o: RunOpts = {}) => {
  const out = args[args.length - 1];
  return run(
    FFMPEG,
    [
      "-hide_banner", "-nostdin", "-y", "-loglevel", "error",
      ...(o.onProgress ? ["-progress", "pipe:1", "-nostats"] : []),
      // dekodlash va filtrlar uchun chegara (birinchi kirish fayliga va filtr grafigiga)
      "-threads", FF_THREADS, "-filter_threads", FF_THREADS, "-filter_complex_threads", FF_THREADS,
      ...args.slice(0, -1),
      // kodlash uchun chegara (chiqish fayliga)
      "-threads", FF_THREADS,
      out,
    ],
    o
  );
};

/** Filtr ichidagi yo'l uchun ekranlash (':' va '\\' va "'") */
export const filterPath = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

/** Diagnostika: fayl oqimlarining qisqa tavsifi (xato xabariga qo'shiladi). */
export async function streamSummary(file: string): Promise<string> {
  try {
    const out = await run(FFPROBE, ["-v", "error", "-show_entries", "stream=index,codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,sample_rate,channels,start_time,duration:format=duration,format_name", "-of", "json", file], { capture: true });
    const j = JSON.parse(out.stdout);
    const st = (j.streams ?? []).map((x: any) =>
      x.codec_type === "video"
        ? `#${x.index} video ${x.codec_name} ${x.width}x${x.height} r=${x.r_frame_rate} avg=${x.avg_frame_rate} start=${x.start_time} dur=${x.duration}`
        : x.codec_type === "audio"
          ? `#${x.index} audio ${x.codec_name} ${x.sample_rate}Hz ${x.channels}ch start=${x.start_time} dur=${x.duration}`
          : `#${x.index} ${x.codec_type} ${x.codec_name}`
    );
    return `${j.format?.format_name ?? "?"} dur=${j.format?.duration ?? "?"}; ${st.join("; ")}`;
  } catch (e: any) {
    return `ffprobe ishlamadi: ${String(e?.message ?? e).slice(0, 200)}`;
  }
}
