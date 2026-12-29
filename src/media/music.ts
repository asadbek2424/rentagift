/**
 * Musiqani «Ares musiqa» kanali uchun tayyorlash: nomi tozalanadi (nom o'zi o'zgarmaydi, faqat boshqa kanallar reklamasi olinadi),
 * ijrochi maydoniga kanal nomi yoziladi, chiroyli muqova qo'yiladi. Ovoz qayta siqilmaydi (mp3 va m4a — o'z holicha).
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Resvg } from "@resvg/resvg-js";
import { run } from "./download.js";

const require = createRequire(import.meta.url);
const FONT = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf");
const FONT_BOLD = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf");

const DOMAIN = /(?:https?:\/\/)?(?:[\w-]+\.)+(?:com|net|org|uz|ru|me|info|biz|tv|fm|cc|pro|top|online|site|club|io|kz|xyz)\b(?:\/\S*)?/gi;
/** Reklama: @kanal, sayt manzili, «320 kbps» */
function noAds(s: string): string {
  return s
    .replace(/[([{][^)\]}]*(?:@\w|\w\.(?:com|net|org|uz|ru|me|info)\b|\d{2,3} ?kbps)[^)\]}]*[)\]}]/gi, " ")
    .replace(DOMAIN, " ")
    .replace(/@\w{3,}/g, " ")
    .replace(/\b\d{2,3} ?kbps\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—|•·_.,]+|[\s\-–—|•·_,]+$/g, "")
    .trim();
}
const JUNK = /^(?:(?:unknown|noma'?lum|<unknown>|audio|track|trek|music|musiqa|voice|file|aud|vid|video|record|new|untitled|без названия|неизвестен|неизвестный исполнитель|unknown artist)[\s_-]*)?[\d\s_\-.:()]*$/i;
const good = (s: string) => (JUNK.test(s) ? "" : s);

export type Song = { title: string; artist: string };
/** Nom va asl ijrochi. title bo'sh — aniqlab bo'lmadi, egasidan so'raladi */
export function songOf(a: { title?: string; performer?: string; file_name?: string }): Song {
  let title = good(noAds(a.title ?? ""));
  let artist = good(noAds(a.performer ?? ""));
  if (!title) {
    const f = good(noAds((a.file_name ?? "").replace(/\.(mp3|m4a|aac|flac|ogg|opus|wav|wma)$/i, "").replace(/_/g, " ")));
    const m = /^(.{1,80}?)\s+[-–—]\s+(.+)$/.exec(f);
    if (m && good(m[2])) {
      title = m[2].trim();
      artist ||= m[1].trim();
    } else title = f;
  }
  if (artist && title.toLowerCase().includes(artist.toLowerCase())) artist = ""; // nomning o'zida bor, takrorlanmasin
  return { title: title.slice(0, 120), artist: artist.slice(0, 80) };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Shrift chiza oladigan belgilar (lotin, kirill) */
const drawable = (s: string) => s.normalize("NFC").replace(/[^\u0020-\u024F\u02B0-\u02FF\u0400-\u052F\u2010-\u2027]/g, "").replace(/\s+/g, " ").trim();

function lines(s: string, max: number, n: number): string[] {
  const out: string[] = [];
  for (const w of s.split(" ")) {
    const last = out.at(-1);
    if (last !== undefined && (last + " " + w).length <= max) out[out.length - 1] = `${last} ${w}`;
    else out.push(w.length > max ? w.slice(0, max - 1) + "…" : w);
  }
  if (out.length > n) return [...out.slice(0, n - 1), out[n - 1].slice(0, max - 1) + "…"];
  return out;
}

/** Har qo'shiqqa o'z nomi bilan muqova (800×800) */
export function coverSvg(title: string, brand: string): string {
  let h = 2166136261;
  for (const c of title) h = Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0;
  const rnd = () => ((h = (Math.imul(h, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const hue = [168, 190, 32, 265, 340, 145, 210][h % 7];
  const t = drawable(title) || drawable(brand);
  const big = t.length <= 14;
  const size = big ? 78 : t.length <= 34 ? 60 : 46;
  const ls = lines(t, Math.floor(690 / (size * 0.68)), 3);
  const y0 = 560 - (ls.length - 1) * size * 1.15;
  const rings = Array.from({ length: 11 }, (_, i) => `<circle cx="560" cy="250" r="${70 + i * 26}" fill="none" stroke="hsl(${hue},85%,${68 - i * 3}%)" stroke-opacity="${(0.55 - i * 0.043).toFixed(2)}" stroke-width="${i % 3 ? 1.5 : 4}" stroke-dasharray="${Math.round(60 + rnd() * 420)} ${Math.round(14 + rnd() * 70)}" transform="rotate(${Math.round(rnd() * 360)} 560 250)"/>`).join("");
  const bars = Array.from({ length: 58 }, (_, i) => {
    const e = Math.sin((i / 57) * Math.PI) * 0.75 + 0.25;
    const b = Math.max(5, Math.round((0.2 + rnd() * 0.8) * e * 62));
    return `<rect x="${56 + i * 12}" y="${668 - b / 2}" width="6" height="${b}" rx="3" fill="hsl(${hue},90%,66%)" fill-opacity="${i < 22 ? 1 : 0.38}"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" font-family="DejaVu Sans">
<defs><radialGradient id="g" cx="70%" cy="31%" r="85%"><stop offset="0" stop-color="hsl(${hue},75%,24%)"/><stop offset=".5" stop-color="hsl(${hue},60%,9%)"/><stop offset="1" stop-color="#05070a"/></radialGradient>
<linearGradient id="d" x1="0" y1="0" x2="0" y2="1"><stop offset=".35" stop-color="#05070a" stop-opacity="0"/><stop offset=".8" stop-color="#05070a" stop-opacity=".88"/></linearGradient></defs>
<rect width="800" height="800" fill="url(#g)"/>${rings}
<circle cx="560" cy="250" r="46" fill="hsl(${hue},90%,64%)"/><path d="M546 226 L584 250 L546 274 Z" fill="#05070a"/>
<rect width="800" height="800" fill="url(#d)"/>
${ls.map((l, i) => `<text x="56" y="${Math.round(y0 + i * size * 1.15)}" font-size="${size}" font-weight="700" fill="#fff">${esc(l)}</text>`).join("")}
${bars}
<text x="56" y="752" font-size="27" font-weight="700" letter-spacing="7" fill="hsl(${hue},90%,74%)">${esc(drawable(brand).toUpperCase())}</text></svg>`;
}
export const coverPng = (title: string, brand: string) =>
  Buffer.from(new Resvg(coverSvg(title, brand), { font: { fontFiles: [FONT, FONT_BOLD], loadSystemFonts: false, defaultFontFamily: "DejaVu Sans" } }).render().asPng());

const must = async (bin: string, args: string[], ms: number, signal?: AbortSignal) => {
  const r = await run(bin, args, ms, signal);
  if (signal?.aborted) throw new Error("To'xtatildi.");
  if (r.code !== 0) throw new Error(`Musiqa faylini o'qib bo'lmadi: ${r.err.trim().split("\n").pop()?.slice(0, 160) ?? ""}`);
  return r.out;
};

/** Rasm → kvadrat jpg (muqova) */
export const squareJpg = (src: string, out: string, side: number) =>
  must("ffmpeg", ["-y", "-v", "error", "-i", src, "-vf", `scale=${side}:${side}:force_original_aspect_ratio=increase,crop=${side}:${side}`, "-frames:v", "1", "-q:v", "3", out], 30_000);

/** Tayyor fayl: teglar, muqova. own — egasi bergan doimiy muqova */
export async function prepare(src: string, dir: string, s: Song, brand: string, own: string | null, signal?: AbortSignal) {
  const j = JSON.parse(await must("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name:format=duration", "-of", "json", src], 20_000, signal));
  const codec = String(j.streams?.[0]?.codec_name ?? "");
  if (!codec) throw new Error("Faylda ovoz yo'q.");
  const png = path.join(dir, "m.png");
  if (!own) fs.writeFileSync(png, coverPng(s.title, brand));
  const cover = path.join(dir, "cover.jpg"), thumb = path.join(dir, "thumb.jpg");
  await squareJpg(own ?? png, cover, 800);
  await squareJpg(cover, thumb, 320);
  const ext = codec === "aac" ? "m4a" : "mp3";
  const name = `${s.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "musiqa"}.${ext}`;
  const out = path.join(dir, `tayyor.${ext}`);
  await must(
    "ffmpeg",
    ["-y", "-v", "error", "-i", src, "-i", cover, "-map", "0:a:0", "-map", "1:v:0", "-map_metadata", "-1", "-map_chapters", "-1",
      ...(codec === "aac" || codec === "mp3" ? ["-c:a", "copy"] : ["-c:a", "libmp3lame", "-b:a", "320k"]),
      "-c:v", "copy", "-disposition:v:0", "attached_pic", ...(ext === "mp3" ? ["-id3v2_version", "3"] : ["-movflags", "+faststart"]),
      "-metadata", `title=${s.title}`, "-metadata", `artist=${brand}`, "-metadata", `album=${brand}`, out],
    4 * 60_000,
    signal
  );
  return { file: out, name, thumb, duration: Math.round(Number(j.format?.duration) || 0) };
}
