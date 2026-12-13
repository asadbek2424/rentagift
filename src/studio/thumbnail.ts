/**
 * Thumbnail: o'z gameplay'ingizdagi eng kuchli kadr (1280×720) + rang kuchaytirish + katta matn.
 * resvg bilan chiziladi (brauzer kerak emas), JPEG, YouTube chegarasi 2 MB dan kichik.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Resvg } from "@resvg/resvg-js";
import { ff } from "./ffmpeg.js";
import { fitFilter } from "./render.js";
import { THUMB_MAX } from "./config.js";

const require = createRequire(import.meta.url);
const FONT_BOLD = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf");
const FONT = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf");

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clean = (s: string) => s.replace(/\p{Extended_Pictographic}|️|‍/gu, "").trim();

/** Matnni 1-2 qatorga bo'lish (har qator ≤ ~14 belgi) */
function lines(text: string): string[] {
  const words = clean(text).toUpperCase().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return [];
  const full = words.join(" ");
  if (full.length <= 14 || words.length === 1) return [full];
  let best = [full];
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    const d = Math.abs(a.length - b.length);
    if (d < bestDiff) (bestDiff = d), (best = [a, b]);
  }
  return best;
}

export async function makeThumbnail(o: { src: string; dir: string; t: number; text: string; srcW: number; srcH: number }): Promise<string> {
  const W = 1280;
  const H = 720;
  const frame = path.join(o.dir, "thumb_frame.jpg");
  // Kadr: 16:9 ga joylash + kontrast/to'yinganlik (thumbnail kichik o'lchamda ham "o'qilsin")
  await ff([
    "-ss", Math.max(0, o.t).toFixed(2), "-i", o.src, "-frames:v", "1",
    "-vf", `${fitFilter(o.srcW, o.srcH, W, H, "crop")},eq=contrast=1.12:saturation=1.3:brightness=0.02,unsharp=5:5:0.8`,
    "-q:v", "2", frame,
  ]);
  const bg = fs.readFileSync(frame).toString("base64");
  const ls = lines(o.text);
  const longest = Math.max(1, ...ls.map((l) => l.length));
  const size = Math.round(Math.min(150, Math.max(82, 1050 / (longest * 0.62))));
  const lineH = size * 1.05;
  const baseY = H - 70 - (ls.length - 1) * lineH;
  const textSvg = ls
    .map((l, i) => {
      const y = Math.round(baseY + i * lineH);
      const fill = i === ls.length - 1 ? "#ffd23f" : "#ffffff";
      return `<text x="56" y="${y}" font-family="DejaVu Sans" font-weight="bold" font-size="${size}" fill="${fill}" stroke="#000" stroke-width="${Math.round(size / 9)}" stroke-linejoin="round" paint-order="stroke">${xml(l)}</text>`;
    })
    .join("\n");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.45" stop-color="#000" stop-opacity="0"/>
      <stop offset="1" stop-color="#000" stop-opacity="0.78"/>
    </linearGradient>
    <linearGradient id="side" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#000" stop-opacity="0.45"/>
      <stop offset="0.55" stop-color="#000" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <image x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice" xlink:href="data:image/jpeg;base64,${bg}" href="data:image/jpeg;base64,${bg}"/>
  <rect width="${W}" height="${H}" fill="url(#g)"/>
  <rect width="${W}" height="${H}" fill="url(#side)"/>
  <rect x="40" y="36" rx="10" width="330" height="54" fill="#e5484d"/>
  <text x="205" y="73" text-anchor="middle" font-family="DejaVu Sans" font-weight="bold" font-size="28" fill="#fff">STICK WAR: LEGACY</text>
  ${textSvg}
</svg>`;
  const png = new Resvg(svg, {
    font: { fontFiles: [FONT, FONT_BOLD], loadSystemFonts: false, defaultFontFamily: "DejaVu Sans" },
    fitTo: { mode: "width", value: W },
  })
    .render()
    .asPng();
  const pngFile = path.join(o.dir, "thumb.png");
  fs.writeFileSync(pngFile, png);
  const out = path.join(o.dir, "thumb.jpg");
  for (const q of [2, 4, 7]) {
    await ff(["-i", pngFile, "-q:v", String(q), out]);
    if (fs.statSync(out).size < THUMB_MAX) break;
  }
  fs.rmSync(pngFile, { force: true });
  fs.rmSync(frame, { force: true });
  return out;
}
