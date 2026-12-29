/**
 * Havoladan video/ovoz yuklab olish (yt-dlp) — bitta joyda: AI tool'i (tools/media.ts) va «Yuklash» kanali (media/channels.ts).
 *  - faqat ro'yxatdagi saytlar, "generic" o'chiq, shell yo'q, login/cookie yo'q;
 *  - Telegram'da darhol ochiladigan h264 mp4 tanlanadi, sig'maydiganining kichikrog'i olinadi.
 */
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";

const YTDLP = process.env.YTDLP_PATH || "yt-dlp";
/** Telegram bot 50 MB gacha fayl yubora oladi — zaxira bilan */
const SEND_LIMIT = 48 * 1024 * 1024;
export const HOSTS = [
  "tiktok.com",
  "instagram.com",
  "youtube.com",
  "youtu.be",
  "facebook.com",
  "fb.watch",
  "x.com",
  "twitter.com",
  "threads.net",
  "pinterest.com",
  "pin.it",
  "vk.com",
  "vkvideo.ru",
  "ok.ru",
  "likee.video",
  "reddit.com",
  "redd.it",
  "vimeo.com",
  "dailymotion.com",
  "snapchat.com",
  "twitch.tv",
  "soundcloud.com",
];
export const allowedHost = (h: string) => HOSTS.some((d) => h === d || h.endsWith("." + d));

export function run(bin: string, args: string[], timeout: number, signal?: AbortSignal): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, signal, maxBuffer: 8 * 1024 * 1024, env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp", LANG: "C.UTF-8" } }, (e, out, err) =>
      resolve({ code: e ? (typeof (e as any).code === "number" ? (e as any).code : 1) : 0, out: String(out), err: String(err) })
    );
  });
}

let lastSelfUpdate = 0;
export async function selfUpdate() {
  if (Date.now() - lastSelfUpdate < 24 * 3600_000) return;
  lastSelfUpdate = Date.now();
  await run(YTDLP, ["-U"], 90_000).catch(() => {});
}

/** yt-dlp xatosini oddiy tilga o'giradi */
function explain(err: string): string {
  const e = err.toLowerCase();
  if (/not a bot|confirm you.re/.test(e)) return "Sayt server so'rovini robot deb rad etdi. Birozdan keyin qayta tashlab ko'ring.";
  if (/there is no video|no video formats|no media found/.test(e)) return "Bu postda video yo'q (rasm bo'lishi mumkin).";
  if (/login|log in|sign in|cookies|rate-limit|private|requested content is not available/.test(e))
    return "Sayt bu videoni login'siz bermadi (yopiq akkaunt yoki sayt cheklovi). Ochiq videoning havolasini yuboring.";
  if (/unsupported url|no suitable extractor/.test(e)) return "Bu havola qo'llab-quvvatlanmaydi — video sahifasining to'g'ridan-to'g'ri havolasini yuboring.";
  if (/not available|removed|deleted|404/.test(e)) return "Video topilmadi yoki o'chirilgan.";
  if (/enoent|not found: yt-dlp|spawn/.test(e)) return "Serverda yt-dlp o'rnatilmagan (keyingi deploy'da o'rnatiladi).";
  const line = err.split("\n").find((l) => l.includes("ERROR")) ?? err.split("\n").filter(Boolean).pop() ?? "";
  return line.replace(/^ERROR:\s*/, "").slice(0, 300) || "Noma'lum xato";
}

async function shrink(file: string, signal?: AbortSignal): Promise<string | null> {
  // davomiylikka qarab bitreyt: ~45 MB ga sig'dirish (720p gacha)
  const pr = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], 30_000);
  const dur = Number(pr.out.trim());
  if (!dur || dur <= 0) return null;
  const totalKbps = Math.floor((44 * 8 * 1024) / dur);
  const vKbps = totalKbps - 128;
  if (vKbps < 250) return null; // juda uzun — sifat yaroqsiz bo'lib qoladi
  const out = file.replace(/\.[^.]+$/, "") + "_tg.mp4";
  const r = await run(
    "ffmpeg",
    ["-y", "-v", "error", "-i", file, "-vf", "scale='min(1280,iw)':-2", "-c:v", "libx264", "-preset", "veryfast", "-b:v", `${vKbps}k`, "-maxrate", `${vKbps}k`, "-bufsize", `${vKbps * 2}k`, "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out],
    10 * 60_000,
    signal
  );
  if (r.code !== 0 || !fs.existsSync(out) || fs.statSync(out).size > SEND_LIMIT) return null;
  return out;
}

/** Matndagi qo'llab-quvvatlanadigan havolalar */
export function mediaLinks(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:https?:\/\/|(?<![\w@.\/])(?:www\.|vm\.|vt\.|m\.)?(?:tiktok\.com|instagram\.com|youtube\.com|youtu\.be)\/)[^\s<>"']+/gi)) {
    try {
      const u = new URL((/^https?:/i.test(m[0]) ? m[0] : `https://${m[0]}`).replace(/[),.;!?»]+$/, ""));
      if (allowedHost(u.hostname.toLowerCase())) out.add(u.toString());
    } catch {}
  }
  return [...out];
}

export type Got = { file: string; title: string; size: number; note: string; width: number; height: number; duration: number };

export async function download(url: string, dir: string, o: { audio?: boolean; signal?: AbortSignal } = {}): Promise<Got> {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    throw new Error("Havola noto'g'ri.");
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Faqat http/https havola.");
  const host = u.hostname.toLowerCase();
  if (!allowedHost(host)) throw new Error(`«${host}» ro'yxatda yo'q. Qo'llab-quvvatlanadi: ${HOSTS.join(", ")}.`);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const fit = "[filesize<?38M][filesize_approx<?38M]";
  const args = [
    "--no-playlist", "--no-progress", "--no-warnings", "--restrict-filenames", "--no-mtime",
    "--ies", "default,-generic",
    "--js-runtimes", "node", // YouTube uchun kerak; node konteynerda bor
    "--match-filters", "!is_live",
    "--max-filesize", "500M", "--socket-timeout", "20", "--retries", "3",
    "-N", "8",
    "-o", path.join(dir, `${stamp}_%(extractor)s_%(id).40s.%(ext)s`),
    "--print", "after_move:%(.{filepath,title})j",
  ];
  if (o.audio) args.push("-x", "--audio-format", "mp3", "--audio-quality", "0");
  else
    args.push(
      "-f", `bv*[vcodec~='^(avc|h264)'][height<=1920][width<=1920]${fit}+ba[ext=m4a]/b[vcodec~='^(avc|h264)']${fit}/bv*[height<=1920]${fit}+ba/b/bv*+ba`,
      "-S", "res:1080", "--merge-output-format", "mp4"
    );
  args.push("--", u.toString());

  // haftalik eskirgan yt-dlp ishlamay qoladi: kuniga bir marta yangilanadi, lekin yuklashni kuttirmaydi
  const go = () => run(YTDLP, args, 6 * 60_000, o.signal);
  let r = await go();
  if (o.signal?.aborted) throw new Error("To'xtatildi.");
  if (r.code !== 0 && /unable to extract|extractor|http error 403|update|no such option/i.test(r.err)) {
    lastSelfUpdate = 0;
    await selfUpdate();
    r = await go();
  } else void selfUpdate();
  if (o.signal?.aborted) throw new Error("To'xtatildi.");
  if (r.code !== 0) throw Object.assign(new Error(explain(r.err || r.out)), { raw: r.err.slice(-600) });
  let info: { filepath?: string; title?: string } = {};
  try {
    info = JSON.parse(r.out.trim().split("\n").filter(Boolean).pop() ?? "{}");
  } catch {}
  let file = info.filepath ?? "";
  if (!file || !fs.existsSync(file)) throw new Error("Bu havolada yuklanadigan video topilmadi (jonli efir yoki juda katta bo'lishi mumkin).");
  if (!path.resolve(file).startsWith(path.resolve(dir) + path.sep)) throw new Error("Fayl kutilmagan joyga tushdi.");
  let note = "";
  if (fs.statSync(file).size > SEND_LIMIT && !o.audio) {
    const small = await shrink(file, o.signal);
    if (small) {
      fs.unlinkSync(file);
      file = small;
      note = "Telegram'ga sig'ishi uchun siqildi (720p atrofida).";
    } else note = "Fayl 48 MB dan katta va siqib bo'lmadi — Telegram bot yubora olmasligi mumkin.";
  }
  const p = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", file], 20_000);
  let j: any = {};
  try {
    j = JSON.parse(p.out);
  } catch {}
  return { file, title: String(info.title ?? "").trim(), size: fs.statSync(file).size, note, width: j.streams?.[0]?.width ?? 0, height: j.streams?.[0]?.height ?? 0, duration: Math.round(Number(j.format?.duration) || 0) };
}
export const tooBig = (size: number) => size > SEND_LIMIT;
