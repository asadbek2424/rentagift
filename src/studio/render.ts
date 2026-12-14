/**
 * Montaj: reja (bo'laklar ro'yxati) → har bir bo'lak alohida kodlanadi (bir xil parametrlar) →
 * concat (qayta kodlashsiz) → yakuniy ovoz ishlovi (shovqin, kompressor, loudnorm) → final.mp4.
 * Natija har doim 16:9 (1920×1080 yoki 1280×720), H.264 + AAC, YouTube uchun faststart.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ff, filterPath, probe } from "./ffmpeg.js";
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

export async function renderVideo(o: RenderInput): Promise<{ file: string; duration: number; size: number }> {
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
  const list: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const g = parts[i];
    const speed = g.action === "speed" ? g.speed : 1;
    const srcDur = g.end - g.start;
    const out = srcDur / speed;
    const prev = parts[i - 1];
    // oldingi bo'lak bilan uzluksiz (manbada ketma-ket) bo'lsa — o'tish effekti kerak emas
    const contiguous = prev && Math.abs(prev.end - g.start) < 0.05 && prev.kind !== "hook";
    const fadeIn = !contiguous && i > 0 ? 0.25 : 0;
    const next = parts[i + 1];
    const fadeOut = g.kind === "hook" || (next && Math.abs(g.end - next.start) > 0.05) ? 0.2 : 0;

    let v = `[0:v:0]setpts=(PTS-STARTPTS)/${speed},${fit},fps=${fps}`;
    if (fadeIn) v += `,fade=t=in:st=0:d=${fadeIn}`;
    if (fadeOut && out > 1) v += `,fade=t=out:st=${(out - fadeOut).toFixed(3)}:d=${fadeOut}`;
    if (speed > 1 && o.settings.speedBadge)
      v += `,drawtext=fontfile='${filterPath(FONT_BOLD)}':text='▶▶ x${speed}':fontcolor=white@0.92:fontsize=${Math.round(H / 22)}:borderw=3:bordercolor=black@0.6:x=w-tw-${Math.round(W / 40)}:y=${Math.round(H / 24)}`;
    v += "[v]";

    const inputs = ["-ss", g.start.toFixed(3), "-t", srcDur.toFixed(3), "-i", o.src];
    let a: string;
    if (o.hasAudio) {
      a = `[0:a:0]asetpts=PTS-STARTPTS${speed > 1 ? "," + atempo(speed) : ""}${speed > 1 ? ",volume=0.55" : ""},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo`;
    } else {
      inputs.push("-f", "lavfi", "-t", out.toFixed(3), "-i", "anullsrc=r=48000:cl=stereo");
      a = `[1:a]anull`;
    }
    a += `,afade=t=in:st=0:d=0.04,afade=t=out:st=${Math.max(0, out - 0.06).toFixed(3)}:d=0.05,atrim=0:${out.toFixed(3)}[a]`;

    const file = path.join(segDir, `s${String(i).padStart(4, "0")}.ts`);
    const base = done;
    o.onProgress(total ? done / total : 0, `Bo'lak ${i + 1}/${parts.length}`);
    await ff(
      [
        ...inputs,
        "-filter_complex", `${v};${a}`,
        "-map", "[v]", "-map", "[a]",
        "-c:v", "libx264", "-preset", o.settings.preset, "-crf", String(o.settings.crf), "-pix_fmt", "yuv420p",
        "-profile:v", "high", "-g", String(fps * 2), "-r", String(fps),
        // x264 kelajak kadrlar buferi: standart 40–60 kadr × thread — xotirani tejash uchun cheklangan
        "-x264-params", "rc-lookahead=20",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-t", out.toFixed(3),
        "-f", "mpegts", file,
      ],
      { onProgress: (s) => o.onProgress(Math.min(0.999, (base + Math.min(s, out)) / total), `Bo'lak ${i + 1}/${parts.length}`), signal: o.signal }
    );
    list.push(`file '${file.replace(/'/g, "'\\''")}'`);
    done += out;
  }

  // Birlashtirish (qayta kodlashsiz)
  o.onProgress(0.97, "Birlashtirish");
  const listFile = path.join(segDir, "list.txt");
  fs.writeFileSync(listFile, list.join("\n"));
  const joined = path.join(o.dir, "joined.mp4");
  await ff(["-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-bsf:a", "aac_adtstoasc", joined], { signal: o.signal });

  // Ovoz ishlovi: past chastotali g'uvillash, shovqin, dinamik siqish, YouTube balandligi
  o.onProgress(0.985, "Ovoz ishlovi");
  const af = [
    "highpass=f=40",
    ...(o.settings.denoise ? ["afftdn=nf=-25"] : []),
    "acompressor=threshold=-20dB:ratio=3:attack=15:release=250:makeup=2",
    `loudnorm=I=${o.settings.loudness}:TP=-1.5:LRA=11`,
    "aresample=48000",
  ].join(",");
  const final = path.join(o.dir, "final.mp4");
  const tmp = path.join(o.dir, "final.tmp.mp4");
  await ff(["-i", joined, "-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy", "-af", af, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", tmp], { signal: o.signal });
  fs.renameSync(tmp, final);
  fs.rmSync(joined, { force: true });
  fs.rmSync(segDir, { recursive: true, force: true });
  const p = await probe(final);
  if (Math.abs(p.width / p.height - 16 / 9) > 0.01) throw new Error(`Natija 16:9 emas (${p.width}×${p.height})`);
  return { file: final, duration: p.duration, size: fs.statSync(final).size };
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
