/**
 * Havoladan video/ovoz yuklab olish (yt-dlp) — bitta joyda: AI tool'i (tools/media.ts) va «Yuklash» kanali (media/channels.ts).
 *  - faqat ro'yxatdagi saytlar, "generic" o'chiq, shell yo'q, login/cookie yo'q;
 *  - Telegram'da darhol ochiladigan h264 mp4 tanlanadi, sig'maydiganining kichikrog'i olinadi.
 */
import fs from "node:fs";
import path from "node:path";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

export const YTDLP = process.env.YTDLP_PATH || "yt-dlp";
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

/** yt-dlp o'z muhitida (Dockerfile): ishga tushishi tez va isitib qo'yish mumkin */
const VENV = process.env.YTDLP_PATH || !fs.existsSync("/opt/topish/bin/python") ? null : "/opt/topish/bin";
const WARM = fileURLToPath(new URL("../../src/media/yt_kut.py", import.meta.url));
const ENV = () => ({ PATH: `${process.env.PATH ?? ""}`, HOME: process.env.HOME ?? "/tmp", LANG: "C.UTF-8" });
const spares: ChildProcess[] = [];
let active = 0;

/** Ikkita tayyor jarayon doim kutib turadi: havola kelganda ishga tushishga vaqt ketmaydi */
export function warm() {
  if (!VENV) return;
  while (spares.length < 2) {
    const p = spawn(`${VENV}/python`, [WARM], { env: ENV(), stdio: ["pipe", "pipe", "pipe"] });
    p.on("error", () => {});
    p.stdin!.on("error", () => {});
    p.on("exit", () => {
      const k = spares.indexOf(p);
      if (k >= 0) spares.splice(k, 1);
    });
    spares.push(p);
  }
}

/** yt-dlp'ni ishga tushiradi. firstMs — birinchi javobgacha (videoni topish) ketgan vaqt */
export async function ytdlp(args: string[], timeout: number, signal?: AbortSignal): Promise<{ code: number; out: string; err: string; firstMs: number }> {
  const t0 = Date.now();
  active++;
  try {
    if (!VENV) return { ...(await run(YTDLP, args, timeout, signal)), firstMs: 0 };
    warm();
    const p = spares.shift()!;
    setTimeout(warm, 3000).unref(); // yangisi hozirgi ishga xalaqit bermasin
    return await new Promise((resolve) => {
      let out = "", err = "", firstMs = 0, over = false;
      const kill = () => p.kill("SIGKILL");
      const timer = setTimeout(kill, timeout);
      const end = (code: number) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", kill);
        resolve({ code, out, err, firstMs });
      };
      p.stdout!.setEncoding("utf8").on("data", (d: string) => {
        firstMs ||= Date.now() - t0;
        out += d;
      });
      p.stderr!.setEncoding("utf8").on("data", (d: string) => void (err = (err + d).slice(-100_000)));
      p.on("error", (e) => ((err += String(e)), end(1)));
      p.on("close", (c) => end(c ?? 1));
      if (signal?.aborted) kill();
      else signal?.addEventListener("abort", kill, { once: true });
      if (p.exitCode !== null || p.signalCode !== null) end(1);
      else p.stdin!.end(JSON.stringify(args) + "\n");
    });
  } finally {
    active--;
  }
}

let lastSelfUpdate = 0;
/** Kuniga bir marta (yoki sayt o'zgarib xato chiqsa — 6 soatda bir). Yuklash ketayotganda tegmaydi */
export async function selfUpdate(force = false) {
  if (Date.now() - lastSelfUpdate < (force ? 6 : 24) * 3600_000 || active > 0) return false;
  lastSelfUpdate = Date.now();
  if (!VENV) return (await run(YTDLP, ["-U"], 90_000)).code === 0;
  const r = await run(`${VENV}/pip`, ["install", "-q", "-U", "--no-cache-dir", "yt-dlp[default,curl-cffi]"], 90_000);
  for (const p of spares.splice(0)) p.kill();
  warm();
  return r.code === 0;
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

export type Got = { file: string; title: string; size: number; note: string; width: number; height: number; duration: number; track: string; artist: string; ms: { find: number; load: number } };

export async function download(url: string, dir: string, o: { audio?: boolean | "best"; client?: string; signal?: AbortSignal } = {}): Promise<Got> {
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
    "--print", "before_dl:topildi",
    "--print", "after_move:%(.{filepath,title,track,artist,artists,width,height,duration})j",
  ];
  if (o.audio === "best") args.push("-f", "ba[ext=m4a]/ba[acodec^=mp3]/ba/b"); // qayta siqilmaydi: tez
  else if (o.audio) args.push("-x", "--audio-format", "mp3", "--audio-quality", "0");
  else
    args.push(
      "-f", `bv*[vcodec~='^(avc|h264)'][height<=1920][width<=1920]${fit}+ba[ext=m4a]/b[vcodec~='^(avc|h264)']${fit}/bv*[height<=1920]${fit}+ba/b/bv*+ba`,
      "-S", "res:720", "--merge-output-format", "mp4"
    );
  if (o.client && /youtu/.test(host)) args.push("--extractor-args", `youtube:player_client=${o.client}`);
  args.push("--", u.toString());

  const t0 = Date.now();
  const go = () => ytdlp(args, 6 * 60_000, o.signal);
  let r = await go();
  if (o.signal?.aborted) throw new Error("To'xtatildi.");
  // sayt o'zgargan bo'lishi mumkin: yangilab, yana bir marta
  if (r.code !== 0 && /unable to extract|http error 403|no such option|please report this issue/i.test(r.err) && (await selfUpdate(true))) r = await go();
  if (o.signal?.aborted) throw new Error("To'xtatildi.");
  if (r.code !== 0) throw Object.assign(new Error(explain(r.err || r.out)), { raw: r.err.slice(-600) });
  let info: { filepath?: string; title?: string; track?: string; artist?: string; artists?: string[]; width?: number; height?: number; duration?: number } = {};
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
  const ms = { find: r.firstMs, load: Date.now() - t0 - r.firstMs };
  const base = { file, title: String(info.title ?? "").trim(), size: fs.statSync(file).size, note, ms, track: String(info.track ?? ""), artist: String(info.artist ?? info.artists?.join(", ") ?? "") };
  if (!note && info.width && info.height && info.duration) return { ...base, width: info.width, height: info.height, duration: Math.round(info.duration) };
  const p = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", file], 20_000);
  let j: any = {};
  try {
    j = JSON.parse(p.out);
  } catch {}
  return { ...base, width: j.streams?.[0]?.width ?? 0, height: j.streams?.[0]?.height ?? 0, duration: Math.round(Number(j.format?.duration) || 0) };
}
export const tooBig = (size: number) => size > SEND_LIMIT;
