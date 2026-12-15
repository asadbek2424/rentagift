/**
 * Rasmdan video stiker (.webm): yuborilgan rasmga harakat qo'shiladi (ffmpeg).
 *
 * Telegram video stiker talablari: VP9, tomonlardan biri aynan 512 px (bu yerda 512×512 shaffof kanvas),
 * ≤ 3 s, ≤ 30 kadr/s, ovozsiz, ≤ 256 KB. PNG/WEBP shaffofligi saqlanadi (yuva420p).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { FFMPEG } from "../studio/config.js";
import { run } from "../studio/ffmpeg.js";

export const WEBM_MAX = 256 * 1024;
const DUR = 3;
const FPS = 30;

export const PRESETS = {
  bounce: { label: "Sakrash", emoji: "🤸" },
  shake: { label: "Silkinish", emoji: "😱" },
  pulse: { label: "Urish (yurak)", emoji: "💓" },
  spin: { label: "Aylanish", emoji: "🌀" },
  float: { label: "Suzish", emoji: "🎈" },
  zoom: { label: "Paydo bo'lish", emoji: "✨" },
  wobble: { label: "Chayqalish", emoji: "🥴" },
} as const;
export type Preset = keyof typeof PRESETS;
export const isPreset = (p: unknown): p is Preset => typeof p === "string" && p in PRESETS;

/** Harakat formulalari (t — soniya, 3 s da to'liq aylanadi → choksiz loop) */
function filter(p: Preset): string {
  const W = (s: number) => `[0:v]scale=${s}:${s}:force_original_aspect_ratio=decrease,format=rgba`;
  const bg = `color=c=black@0.0:s=512x512:r=${FPS}:d=${DUR},format=rgba[bg]`;
  const center = (dy = "0", dx = "0") => `overlay=x='(W-w)/2+${dx}':y='(H-h)/2+${dy}':format=auto:shortest=1`;
  switch (p) {
    case "bounce":
      return `${bg};${W(420)}[fg];[bg][fg]${center("-60*abs(sin(PI*t*2/3*1.5))+30")}`;
    case "shake":
      return `${bg};${W(440)}[fg];[bg][fg]${center("6*sin(2*PI*t*7)", "14*sin(2*PI*t*9)")}`;
    case "pulse":
      return `${bg};[0:v]scale=430:430:force_original_aspect_ratio=decrease,format=rgba,scale=w='trunc(iw*(1+0.12*abs(sin(PI*t*4/3)))/2)*2':h=-2:eval=frame[fg];[bg][fg]${center()}`;
    case "spin":
      return `${bg};${W(360)},rotate=a='2*PI*t/${DUR}':c=none:ow='hypot(iw,ih)':oh=ow[fg];[bg][fg]${center()}`;
    case "float":
      return `${bg};${W(420)},rotate=a='0.08*sin(2*PI*t/${DUR})':c=none:ow='hypot(iw,ih)':oh=ow[fg];[bg][fg]${center("22*sin(2*PI*t/" + DUR + ")")}`;
    case "zoom":
      return `${bg};[0:v]scale=470:470:force_original_aspect_ratio=decrease,format=rgba,scale=w='trunc(iw*min(1,0.2+t*1.6)*(1+0.04*sin(2*PI*t*2))/2)*2':h=-2:eval=frame[fg];[bg][fg]${center()}`;
    case "wobble":
      return `${bg};${W(400)},rotate=a='0.22*sin(2*PI*t*2/${DUR}*1.5)':c=none:ow='hypot(iw,ih)':oh=ow[fg];[bg][fg]${center()}`;
  }
}

/** Rasm → .webm video stiker. Hajm 256 KB'dan oshsa sifatni pasaytirib qayta kodlaydi. */
/** side — 512 (stiker) yoki 100 (custom emoji: Telegram talabi 100×100) */
export async function imageToWebm(image: Buffer, preset: Preset, side = 512): Promise<Buffer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stk-"));
  const inp = path.join(dir, `in-${crypto.randomBytes(4).toString("hex")}`);
  const out = path.join(dir, "out.webm");
  fs.writeFileSync(inp, image);
  try {
    for (const [crf, bitrate] of [[34, "220k"], [42, "150k"], [50, "100k"]] as const) {
      await run(FFMPEG, [
        "-hide_banner", "-loglevel", "error", "-y",
        "-loop", "1", "-t", String(DUR), "-i", inp,
        "-filter_complex", `${filter(preset)}${side !== 512 ? `,scale=${side}:${side}:flags=lanczos` : ""},format=yuva420p`,
        "-r", String(FPS), "-t", String(DUR), "-an",
        "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", bitrate, "-crf", String(crf),
        "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", "-auto-alt-ref", "0",
        out,
      ]);
      const buf = fs.readFileSync(out);
      if (buf.length <= WEBM_MAX) return buf;
    }
    throw new Error("Video stiker 256 KB'dan katta chiqdi — soddaroq rasm yuboring");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Seriyada rasmlar bir xil harakat qilmasin: "auto" — navbat bilan tanlanadi */
const AUTO_ORDER: Preset[] = ["bounce", "pulse", "wobble", "float", "shake", "zoom", "spin"];
export const autoPreset = (i: number): Preset => AUTO_ORDER[Math.abs(i) % AUTO_ORDER.length];

/**
 * Tayyor video stiker/emoji'ni boshqa o'lchamga keltirish (masalan 512 px stiker → 100×100 custom emoji).
 * Shaffoflik saqlanadi: VP9 alpha'ni o'qish uchun kirishda libvpx-vp9 dekoderi majburan tanlanadi.
 */
export async function resizeWebm(video: Buffer, side: number): Promise<Buffer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stk-"));
  const inp = path.join(dir, "in.webm");
  const out = path.join(dir, "out.webm");
  fs.writeFileSync(inp, video);
  try {
    for (const [crf, bitrate] of [[34, "200k"], [44, "120k"], [52, "70k"]] as const) {
      await run(FFMPEG, [
        "-hide_banner", "-loglevel", "error", "-y",
        "-c:v", "libvpx-vp9", "-i", inp, "-t", String(DUR),
        "-vf", `fps=${FPS},format=rgba,scale=${side}:${side}:force_original_aspect_ratio=decrease,pad=${side}:${side}:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=yuva420p`,
        "-an", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", bitrate, "-crf", String(crf),
        "-deadline", "good", "-cpu-used", "4", "-auto-alt-ref", "0",
        out,
      ]);
      const buf = fs.readFileSync(out);
      if (buf.length <= WEBM_MAX) return buf;
    }
    throw new Error("Video 256 KB'dan katta chiqdi");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
