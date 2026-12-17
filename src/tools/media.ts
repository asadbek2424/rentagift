/**
 * VIDEO YUKLAB OLISH (TikTok, Instagram, YouTube va boshqalar) — ruxsat so'ramasdan ishlaydi:
 *  - faqat ochiq havoladagi videoni O'QIYDI (yt-dlp), hech narsa tashqariga yuborilmaydi;
 *  - faqat ro'yxatdagi rasmiy saytlar (ichki tarmoq / ixtiyoriy sayt — yo'q), yt-dlp'ning "generic" qismi o'chiq;
 *  - shell yo'q (execFile), login/cookie ishlatilmaydi — yopiq akkaunt videosini olmaydi;
 *  - natija workspace/output/media/ ga tushadi → Core uni mcp__files__send_file bilan yuboradi.
 * yt-dlp — rasmiy GitHub reliz (github.com/yt-dlp/yt-dlp), Dockerfile'da o'rnatiladi; kuniga bir marta o'zini yangilaydi.
 */
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

const YTDLP = process.env.YTDLP_PATH || "yt-dlp";
/** Telegram bot 50 MB gacha fayl yubora oladi — zaxira bilan */
const SEND_LIMIT = 48 * 1024 * 1024;
const HOSTS = [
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
const allowedHost = (h: string) => HOSTS.some((d) => h === d || h.endsWith("." + d));

const ok = (o: unknown) => ({ content: [{ type: "text" as const, text: typeof o === "string" ? o : JSON.stringify(o, null, 1) }] });
const fail = (m: string) => ({ content: [{ type: "text" as const, text: `❌ ${m}` }], isError: true });

function run(bin: string, args: string[], timeout: number): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 8 * 1024 * 1024, env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp", LANG: "C.UTF-8" } }, (e, out, err) =>
      resolve({ code: e ? (typeof (e as any).code === "number" ? (e as any).code : 1) : 0, out: String(out), err: String(err) })
    );
  });
}

let lastSelfUpdate = 0;
async function selfUpdate() {
  if (Date.now() - lastSelfUpdate < 24 * 3600_000) return;
  lastSelfUpdate = Date.now();
  await run(YTDLP, ["-U"], 90_000).catch(() => {});
}

/** yt-dlp xatosini oddiy tilga o'giradi */
function explain(err: string): string {
  const e = err.toLowerCase();
  if (/login|log in|sign in|cookies|rate-limit|private|requested content is not available/.test(e))
    return "Sayt bu videoni login'siz bermadi (yopiq akkaunt yoki sayt cheklovi). Ochiq videoning havolasini yuboring.";
  if (/unsupported url|no suitable extractor/.test(e)) return "Bu havola qo'llab-quvvatlanmaydi — video sahifasining to'g'ridan-to'g'ri havolasini yuboring.";
  if (/not available|removed|deleted|404/.test(e)) return "Video topilmadi yoki o'chirilgan.";
  if (/enoent|not found: yt-dlp|spawn/.test(e)) return "Serverda yt-dlp o'rnatilmagan (keyingi deploy'da o'rnatiladi).";
  const line = err.split("\n").find((l) => l.includes("ERROR")) ?? err.split("\n").filter(Boolean).pop() ?? "";
  return line.replace(/^ERROR:\s*/, "").slice(0, 300) || "Noma'lum xato";
}

async function shrink(file: string): Promise<string | null> {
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
    10 * 60_000
  );
  if (r.code !== 0 || !fs.existsSync(out) || fs.statSync(out).size > SEND_LIMIT) return null;
  return out;
}

export function createMediaServer(workspace: string) {
  return createSdkMcpServer({
    name: "media",
    version: "1.0.0",
    tools: [
      tool(
        "media_download",
        "Ijtimoiy tarmoq havolasidagi videoni (yoki audio_only=true bo'lsa — faqat ovozni mp3) yuklab oladi: TikTok, Instagram (reels/post), YouTube (shorts ham), Facebook, X/Twitter, Pinterest, VK, Likee va boshqalar. " +
          "Ruxsat so'ramaydi. Natija workspace/output/media/ ga tushadi — keyin DARHOL mcp__files__send_file bilan egasiga yubor. Telegram uchun 48 MB dan katta video avtomatik siqiladi.",
        { url: z.string().describe("Video havolasi (https://...)"), audio_only: z.boolean().optional() },
        async ({ url, audio_only }) => {
          let u: URL;
          try {
            u = new URL(url.trim());
          } catch {
            return fail("Havola noto'g'ri.");
          }
          if (!/^https?:$/.test(u.protocol)) return fail("Faqat http/https havola.");
          const host = u.hostname.toLowerCase();
          if (!allowedHost(host)) return fail(`«${host}» ro'yxatda yo'q. Qo'llab-quvvatlanadi: ${HOSTS.join(", ")}.`);

          const dir = path.join(workspace, "output", "media");
          fs.mkdirSync(dir, { recursive: true });
          const stamp = Date.now().toString(36);
          const tpl = path.join(dir, `${stamp}_%(extractor)s_%(id).40s.%(ext)s`);
          const args = [
            "--no-playlist",
            "--no-progress",
            "--no-warnings",
            "--restrict-filenames",
            "--no-mtime",
            "--ies", "default,-generic",
            "--max-filesize", "500M",
            "--socket-timeout", "30",
            "--retries", "3",
            "-o", tpl,
            "--print", "after_move:filepath",
          ];
          if (audio_only) args.push("-x", "--audio-format", "mp3", "--audio-quality", "0");
          else args.push("-S", "res:1080,ext:mp4:m4a", "--merge-output-format", "mp4");
          args.push("--", u.toString());

          await selfUpdate();
          let r = await run(YTDLP, args, 8 * 60_000);
          if (r.code !== 0 && /unable to extract|extractor|http error 403|update/i.test(r.err)) {
            // saytlar tez-tez o'zgaradi — yt-dlp'ni yangilab bir marta qayta urinamiz
            lastSelfUpdate = 0;
            await selfUpdate();
            r = await run(YTDLP, args, 8 * 60_000);
          }
          if (r.code !== 0) return fail(explain(r.err || r.out));
          let file = r.out.trim().split("\n").filter(Boolean).pop() ?? "";
          if (!file || !fs.existsSync(file)) return fail("Yuklab olindi, lekin fayl topilmadi.");
          // faqat output/media ichida bo'lishi shart
          if (!path.resolve(file).startsWith(path.resolve(dir) + path.sep)) return fail("Fayl kutilmagan joyga tushdi.");
          let size = fs.statSync(file).size;
          let note = "";
          if (size > SEND_LIMIT && !audio_only) {
            const small = await shrink(file);
            if (small) {
              fs.unlinkSync(file);
              file = small;
              size = fs.statSync(file).size;
              note = "Telegram'ga sig'ishi uchun siqildi (720p atrofida).";
            } else note = "Fayl 48 MB dan katta va siqib bo'lmadi — Telegram bot yubora olmasligi mumkin.";
          }
          return ok({ path: path.relative(workspace, file), size_mb: +(size / 1024 / 1024).toFixed(1), note: note || undefined, next: "mcp__files__send_file bilan egasiga yubor" });
        }
      ),
    ],
  });
}
