/**
 * VIDEO YUKLAB OLISH (TikTok, Instagram, YouTube va boshqalar) — ruxsat so'ramasdan ishlaydi:
 *  - faqat ochiq havoladagi videoni O'QIYDI (yt-dlp), hech narsa tashqariga yuborilmaydi;
 *  - faqat ro'yxatdagi rasmiy saytlar (ichki tarmoq / ixtiyoriy sayt — yo'q), yt-dlp'ning "generic" qismi o'chiq;
 *  - shell yo'q (execFile), login/cookie ishlatilmaydi — yopiq akkaunt videosini olmaydi;
 *  - natija workspace/output/media/ ga tushadi → Core uni mcp__files__send_file bilan yuboradi.
 * yt-dlp — rasmiy GitHub reliz (github.com/yt-dlp/yt-dlp), Dockerfile'da o'rnatiladi; kuniga bir marta o'zini yangilaydi.
 */
import path from "node:path";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { download } from "../media/download.js";

const ok = (o: unknown) => ({ content: [{ type: "text" as const, text: typeof o === "string" ? o : JSON.stringify(o, null, 1) }] });
const fail = (m: string) => ({ content: [{ type: "text" as const, text: `❌ ${m}` }], isError: true });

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
          try {
            const g = await download(url, path.join(workspace, "output", "media"), { audio: audio_only });
            return ok({ path: path.relative(workspace, g.file), title: g.title || undefined, size_mb: +(g.size / 1024 / 1024).toFixed(1), note: g.note || undefined, next: "mcp__files__send_file bilan egasiga yubor" });
          } catch (e: any) {
            return fail(String(e?.message ?? e));
          }
        }
      ),
    ],
  });
}
