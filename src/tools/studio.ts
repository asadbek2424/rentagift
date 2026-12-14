/**
 * Core uchun Stick War Video Studio tool'i — FAQAT O'QISH (holat va videolar ro'yxati).
 * Videoni public qilish (tasdiq) chat yoki AI orqali EMAS — faqat egasi Studio/Telegram tugmasi bilan qiladi.
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { sql } from "../db.js";
import { studioStats } from "../studio/store.js";
import { getStudioChannel } from "../studio/telegram.js";

const ok = (o: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(o, null, 1) }] });

export const studioServer = createSdkMcpServer({
  name: "studio",
  version: "1.0.0",
  tools: [
    tool(
      "studio_overview",
      "Stick War Video Studio holati: statistika, ulangan kanal va oxirgi videolar (holati, progress, YouTube holati, xato). Faqat o'qish.",
      { limit: z.number().int().min(1).max(30).optional() },
      async ({ limit }) => {
        const rows = await sql(
          `SELECT id, name, status, progress, job, job_state, source, duration, output_duration, yt_status, yt_id, error,
                  meta->>'title' AS title, created_at, approved_at, published_at
             FROM studio_videos ORDER BY id DESC LIMIT $1`,
          [limit ?? 10]
        );
        const ch = await getStudioChannel();
        return ok({ stats: await studioStats(), channel: ch ? ch.title : null, videos: rows });
      }
    ),
  ],
});
