/**
 * Musiqani «Ares musiqa» kanali uchun tayyorlash: nomi tozalanadi (nom o'zi o'zgarmaydi, faqat boshqa kanallar reklamasi olinadi),
 * ijrochi maydoniga kanal nomi yoziladi, chiroyli muqova qo'yiladi. Ovoz qayta siqilmaydi (mp3 va m4a — o'z holicha).
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./download.js";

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

/** Standart muqova: egasi bergan «ARES MUSIC» rasmi (dist va src'dan bir xil topiladi) */
export const BRAND_COVER = fileURLToPath(new URL("../../src/media/muqova.jpg", import.meta.url));

const must = async (bin: string, args: string[], ms: number, signal?: AbortSignal) => {
  const r = await run(bin, args, ms, signal);
  if (signal?.aborted) throw new Error("To'xtatildi.");
  if (r.code !== 0) throw new Error(`Musiqa faylini o'qib bo'lmadi: ${r.err.trim().split("\n").pop()?.slice(0, 160) ?? ""}`);
  return r.out;
};

/** Rasm → kvadrat jpg (muqova) */
export const squareJpg = (src: string, out: string, side: number) =>
  must("ffmpeg", ["-y", "-v", "error", "-i", src, "-vf", `scale=${side}:${side}:force_original_aspect_ratio=increase,crop=${side}:${side}`, "-frames:v", "1", "-q:v", "3", out], 30_000);

/** Tayyor fayl: teglar, muqova. own — egasi kanalga tashlagan boshqa muqova */
export async function prepare(src: string, dir: string, s: Song, brand: string, own: string = BRAND_COVER, signal?: AbortSignal) {
  const j = JSON.parse(await must("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name:format=duration", "-of", "json", src], 20_000, signal));
  const codec = String(j.streams?.[0]?.codec_name ?? "");
  if (!codec) throw new Error("Faylda ovoz yo'q.");
  const cover = path.join(dir, "cover.jpg"), thumb = path.join(dir, "thumb.jpg");
  await squareJpg(own, cover, 800);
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
