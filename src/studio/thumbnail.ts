/**
 * Thumbnail v2 — kanal uslubida, faqat O'ZINGIZNING gameplay kadrlaringizdan (hech narsa o'ylab topilmaydi):
 *  1. Nomzod kadrlar: tanlangan vaqt + eng kuchli janglarning eng qizg'in lahzalari (peak)
 *  2. Har biri baholanadi: rang boyligi (colorfulness) + harakat/tafsilot zichligi (gradient). Eng yaxshisi — asosiy kadr
 *  3. Kadrning eng "gavjum" joyiga zoom (stickman'lar yirik ko'rinsin); tepadagi o'yin paneli (HUD) hisobga olinmaydi
 *  4. Rang: to'yinganlik/kontrast/keskinlik kuchaytiriladi, vinyetka
 *  5. Katta 2–3 so'zli matn (qalin, sariq-oq gradient, qalin qora chegara, biroz qiya) — kadrning bo'shroq tomonida
 *  6. Boshqa jangdan ikkinchi haqiqiy lahza — doira ichida, oltin halqa bilan (bo'lsa)
 * resvg bilan chiziladi, 1280×720 JPEG, YouTube chegarasi (2 MB) dan kichik.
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
const FONT_COND = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSansCondensed-Bold.ttf");

const W = 1280;
const H = 720;
// tahlil uchun kichik kadr
const AW = 192;
const AH = 108;
const ZOOM = 1.5;

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clean = (s: string) => s.replace(/\p{Extended_Pictographic}|️|‍/gu, "").trim();

/** Matnni 1–2 qatorga bo'lish (eng ko'pi 4 so'z) */
export function lines(text: string): string[] {
  const words = clean(text).toUpperCase().split(/\s+/).filter(Boolean).slice(0, 4);
  if (!words.length) return [];
  const full = words.join(" ");
  if (full.length <= 10 || words.length === 1) return [full];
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

type Scored = { t: number; score: number; energy: Float32Array; file: string };

/** Kichik RGB kadr → baho (rang boyligi + tafsilot) va har pikselning "energiya" xaritasi */
async function scoreFrame(src: string, dir: string, t: number, fit: string, k: number): Promise<Scored | null> {
  const raw = path.join(dir, `thumb_cand_${k}.rgb`);
  try {
    await ff(["-ss", Math.max(0, t).toFixed(2), "-i", src, "-frames:v", "1", "-vf", `${fit},scale=${AW}:${AH}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", raw]);
    const b = fs.readFileSync(raw);
    fs.rmSync(raw, { force: true });
    if (b.length < AW * AH * 3) return null;
    const lum = new Float32Array(AW * AH);
    const sat = new Float32Array(AW * AH);
    let rgSum = 0, ybSum = 0, rg2 = 0, yb2 = 0, lumSum = 0;
    for (let i = 0; i < AW * AH; i++) {
      const r = b[i * 3], g = b[i * 3 + 1], bl = b[i * 3 + 2];
      lum[i] = 0.299 * r + 0.587 * g + 0.114 * bl;
      lumSum += lum[i];
      const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
      sat[i] = mx ? (mx - mn) / mx : 0;
      const rg = r - g, yb = 0.5 * (r + g) - bl;
      rgSum += rg; ybSum += yb; rg2 += rg * rg; yb2 += yb * yb;
    }
    const n = AW * AH;
    // Hasler–Süsstrunk rang boyligi
    const sdRg = Math.sqrt(Math.max(0, rg2 / n - (rgSum / n) ** 2));
    const sdYb = Math.sqrt(Math.max(0, yb2 / n - (ybSum / n) ** 2));
    const colorful = Math.sqrt(sdRg ** 2 + sdYb ** 2) + 0.3 * Math.sqrt((rgSum / n) ** 2 + (ybSum / n) ** 2);
    // tafsilot (gradient) — HUD (tepa 20%) va pastki chekka hisobga olinmaydi
    const energy = new Float32Array(n);
    const top = Math.round(AH * 0.2), bottom = Math.round(AH * 0.96);
    let detail = 0;
    for (let y = 1; y < AH - 1; y++)
      for (let x = 1; x < AW - 1; x++) {
        const i = y * AW + x;
        const gx = lum[i + 1] - lum[i - 1];
        const gy = lum[i + AW] - lum[i - AW];
        const e = Math.sqrt(gx * gx + gy * gy) * (0.6 + sat[i]);
        if (y >= top && y < bottom) {
          energy[i] = e;
          detail += e;
        }
      }
    const mean = lumSum / n;
    // juda qorong'i yoki juda yorug' (o'tish/menyu) kadrlar jazolanadi
    const exposure = mean < 35 || mean > 225 ? 0.4 : 1;
    const score = (colorful * 1.2 + (detail / n) * 2.2) * exposure;
    return { t, score, energy, file: "" };
  } catch {
    fs.rmSync(raw, { force: true });
    return null;
  }
}

/** Energiyasi eng katta oyna (16:9, 1/ZOOM o'lcham) — integral tasvir bilan */
function busiestWindow(e: Float32Array): { x: number; y: number; w: number; h: number; leftHeavier: boolean } {
  const w = Math.round(AW / ZOOM), h = Math.round(AH / ZOOM);
  const I = new Float64Array((AW + 1) * (AH + 1));
  for (let y = 0; y < AH; y++) {
    let row = 0;
    for (let x = 0; x < AW; x++) {
      row += e[y * AW + x];
      I[(y + 1) * (AW + 1) + x + 1] = I[y * (AW + 1) + x + 1] + row;
    }
  }
  const sum = (x: number, y: number, ww: number, hh: number) =>
    I[(y + hh) * (AW + 1) + x + ww] - I[y * (AW + 1) + x + ww] - I[(y + hh) * (AW + 1) + x] + I[y * (AW + 1) + x];
  let best = { x: Math.round((AW - w) / 2), y: Math.round((AH - h) / 2), s: -1 };
  for (let y = 0; y <= AH - h; y += 2)
    for (let x = 0; x <= AW - w; x += 2) {
      const s = sum(x, y, w, h);
      if (s > best.s) best = { x, y, s };
    }
  const half = Math.floor(w / 2);
  const leftHeavier = sum(best.x, best.y, half, h) > sum(best.x + half, best.y, w - half, h);
  return { x: best.x, y: best.y, w, h, leftHeavier };
}

export async function makeThumbnail(o: {
  src: string;
  dir: string;
  t: number;
  text: string;
  srcW: number;
  srcH: number;
  /** Tahlildagi janglar (bo'lsa) — eng qizg'in lahzalar nomzod bo'ladi */
  battles?: { start: number; end: number; intensity: number; peak: number }[];
  /** Foydalanuvchi kadrni o'zi tanlagan bo'lsa — aynan shu kadr asosiy bo'ladi */
  pinned?: boolean;
}): Promise<string> {
  const fit = fitFilter(o.srcW, o.srcH, 1920, 1080, "crop");
  const peaks = [...(o.battles ?? [])].sort((a, b) => b.intensity - a.intensity).slice(0, 6).map((b) => b.peak);
  const times = [o.t, ...peaks.filter((p) => Math.abs(p - o.t) > 3)];
  const scored = (await Promise.all(times.map((t, k) => scoreFrame(o.src, o.dir, t, fit, k)))).filter((x): x is Scored => !!x);

  // Asosiy kadr: tanlangan (pinned) yoki eng yuqori baho
  const hero = (o.pinned ? scored.find((s) => s.t === o.t) : null) ?? [...scored].sort((a, b) => b.score - a.score)[0];
  const heroT = hero?.t ?? o.t;
  const win = hero ? busiestWindow(hero.energy) : { x: Math.round((AW - AW / ZOOM) / 2), y: Math.round((AH - AH / ZOOM) / 2), w: Math.round(AW / ZOOM), h: Math.round(AH / ZOOM), leftHeavier: false };
  // Ikkinchi lahza: boshqa jangdan (≥ 20 s uzoqda), bahosi yetarli bo'lsa
  const second = scored.filter((s) => Math.abs(s.t - heroT) > 8).sort((a, b) => b.score - a.score)[0];
  const useInset = !!second && !!hero && second.score > hero.score * 0.4;

  // To'liq o'lchamdagi kesim (1920×1080 koordinatalarda) → 1280×720
  const k = 1920 / AW;
  const cx = Math.round(win.x * k), cy = Math.round(win.y * k), cw = Math.round(win.w * k), ch = Math.round(win.h * k);
  const grade = "eq=contrast=1.16:saturation=1.6:brightness=0.03:gamma=1.04,unsharp=7:7:1.1:5:5:0.0";
  const heroFile = path.join(o.dir, "thumb_hero.jpg");
  await ff(["-ss", Math.max(0, heroT).toFixed(2), "-i", o.src, "-frames:v", "1", "-vf", `${fit},crop=${cw}:${ch}:${cx}:${cy},scale=${W}:${H}:flags=lanczos,${grade}`, "-q:v", "2", heroFile]);
  let insetFile: string | null = null;
  if (useInset) {
    const w2 = busiestWindow(second!.energy);
    const s2 = 1920 / AW;
    const side = Math.round(Math.min(w2.w, w2.h) * s2);
    const x2 = Math.min(1920 - side, Math.max(0, Math.round((w2.x + w2.w / 2) * s2 - side / 2)));
    const y2 = Math.min(1080 - side, Math.max(0, Math.round((w2.y + w2.h / 2) * s2 - side / 2)));
    insetFile = path.join(o.dir, "thumb_inset.jpg");
    await ff(["-ss", Math.max(0, second!.t).toFixed(2), "-i", o.src, "-frames:v", "1", "-vf", `${fit},crop=${side}:${side}:${x2}:${y2},scale=360:360:flags=lanczos,${grade}`, "-q:v", "2", insetFile]).catch(() => (insetFile = null));
  }

  const heroB64 = fs.readFileSync(heroFile).toString("base64");
  const insetB64 = insetFile && fs.existsSync(insetFile) ? fs.readFileSync(insetFile).toString("base64") : null;

  // Matn kadrning bo'shroq tomonida; ikkinchi lahza (doira) — matnga qarama-qarshi tepada
  const textRight = win.leftHeavier;
  const ls = lines(o.text);
  const longest = Math.max(1, ...ls.map((l) => l.length));
  // kondensatsiya qilingan shrift: belgi kengligi ≈ 0.56 × o'lcham; matn kengligi ≤ ~700 px
  const size = Math.round(Math.min(190, Math.max(96, 700 / (longest * 0.56))));
  const lineH = size * 0.98;
  const baseY = H - 64 - (ls.length - 1) * lineH;
  const x0 = textRight ? W - 48 : 48;
  const anchor = textRight ? "end" : "start";
  const textSvg = ls
    .map((l, i) => {
      const y = Math.round(baseY + i * lineH);
      const fill = i === ls.length - 1 ? "url(#gold)" : "url(#white)";
      const common = `x="${x0}" y="${y}" text-anchor="${anchor}" font-family="DejaVu Sans" font-stretch="condensed" font-weight="bold" font-size="${size}"`;
      return (
        `<text ${common} fill="#000" opacity="0.55" transform="translate(8 10)">${xml(l)}</text>` +
        `<text ${common} fill="${fill}" stroke="#000" stroke-width="${Math.round(size / 7)}" stroke-linejoin="round" paint-order="stroke">${xml(l)}</text>`
      );
    })
    .join("\n");
  const rot = textRight ? 3 : -3;
  const insetX = textRight ? 70 : W - 70 - 300;
  const insetSvg = insetB64
    ? `<g>
    <circle cx="${insetX + 150}" cy="${200}" r="${158}" fill="#000" opacity="0.45"/>
    <clipPath id="c"><circle cx="${insetX + 150}" cy="200" r="150"/></clipPath>
    <image x="${insetX}" y="50" width="300" height="300" clip-path="url(#c)" preserveAspectRatio="xMidYMid slice" href="data:image/jpeg;base64,${insetB64}" xlink:href="data:image/jpeg;base64,${insetB64}"/>
    <circle cx="${insetX + 150}" cy="200" r="150" fill="none" stroke="url(#gold)" stroke-width="12"/>
    <circle cx="${insetX + 150}" cy="200" r="158" fill="none" stroke="#000" stroke-width="4" opacity="0.6"/>
  </g>`
    : "";
  const tagX = textRight ? 40 : 40;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="vig" cx="0.5" cy="0.45" r="0.75">
      <stop offset="0.55" stop-color="#000" stop-opacity="0"/>
      <stop offset="1" stop-color="#000" stop-opacity="0.62"/>
    </radialGradient>
    <linearGradient id="bottom" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.55" stop-color="#000" stop-opacity="0"/>
      <stop offset="1" stop-color="#000" stop-opacity="0.55"/>
    </linearGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff6a8"/>
      <stop offset="0.45" stop-color="#ffd21f"/>
      <stop offset="1" stop-color="#ff8a00"/>
    </linearGradient>
    <linearGradient id="white" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#dfe9ff"/>
    </linearGradient>
  </defs>
  <image x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice" href="data:image/jpeg;base64,${heroB64}" xlink:href="data:image/jpeg;base64,${heroB64}"/>
  <rect width="${W}" height="${H}" fill="url(#vig)"/>
  <rect width="${W}" height="${H}" fill="url(#bottom)"/>
  ${insetSvg}
  <g transform="rotate(-2 ${tagX} 40)">
    <rect x="${tagX}" y="30" rx="8" width="300" height="50" fill="#e5242b" stroke="#000" stroke-width="3"/>
    <text x="${tagX + 150}" y="66" text-anchor="middle" font-family="DejaVu Sans" font-stretch="condensed" font-weight="bold" font-size="30" fill="#fff">STICK WAR LEGACY</text>
  </g>
  <g transform="rotate(${rot} ${x0} ${baseY})">
  ${textSvg}
  </g>
</svg>`;
  const png = new Resvg(svg, {
    font: { fontFiles: [FONT, FONT_BOLD, FONT_COND], loadSystemFonts: false, defaultFontFamily: "DejaVu Sans" },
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
  for (const f of [pngFile, heroFile, insetFile]) if (f) fs.rmSync(f, { force: true });
  return out;
}
