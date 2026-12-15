/**
 * Core uchun Sticker Studio tool'i: holatni ko'rish va matndan animatsiyali stiker yasashni navbatga qo'yish.
 * Tayyor stiker egasining (OWNER_ID) Telegram'iga yuboriladi; paketga qo'shish — faqat egasi tugmasi bilan.
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { enqueue, getPack, getStyle, packUrl } from "../stickers/pipeline.js";
import { BATCH_MAX, startThemeBatch } from "../stickers/batch.js";
import { createSticker, listStickers, stickerStats } from "../stickers/store.js";
import { firstEmoji } from "../stickers/lottie.js";

const ok = (o: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(o, null, 1) }] });

export const stickersServer = createSdkMcpServer({
  name: "stickers",
  version: "1.0.0",
  tools: [
    tool(
      "sticker_overview",
      "Sticker Studio holati: statistika, egasining stiker paketi (havola) va oxirgi stikerlar (turi, holati, xato).",
      { limit: z.number().int().min(1).max(30).optional() },
      async ({ limit }) => {
        const [pack, epack, style] = await Promise.all([getPack("sticker"), getPack("emoji"), getStyle()]);
        const items = (await listStickers(limit ?? 10)).map((s) => ({
          id: s.id, kind: s.kind, title: s.title, prompt: s.prompt, preset: s.preset, emoji: s.emoji,
          target: s.target, batch: s.batch, status: s.status, error: s.error, in_pack: s.in_pack, created_at: s.created_at,
        }));
        return ok({ stats: await stickerStats(), pack: pack ? { ...pack, url: packUrl("sticker", pack.name) } : null, emoji_pack: epack ? { ...epack, url: packUrl("emoji", epack.name) } : null, style: style?.text ?? null, items });
      }
    ),
    tool(
      "sticker_create",
      "Matn tavsifidan animatsiyali Telegram stikeri (.tgs, vektor Lottie) yasashni navbatga qo'yadi. Tayyor bo'lgach egasiga Telegram'da yuboriladi, u paketga qo'shishni o'zi tugma bilan tanlaydi. Rasmdan stiker uchun egasi botga rasm yuborib /stiker yozadi.",
      { prompt: z.string().min(3).max(500), emoji: z.string().max(16).optional(), target: z.enum(["sticker", "emoji"]).optional() },
      async ({ prompt, emoji, target }) => {
        const style = await getStyle();
        const t = target ?? "sticker";
        const s = await createSticker({ kind: "tgs", prompt, emoji: emoji ? firstEmoji(emoji) : undefined, source: "core", target: t, auto_pack: t === "emoji", style: style?.text || null });
        enqueue(s.id);
        return ok({ queued: true, id: s.id, note: "Stiker navbatda; tayyor bo'lgach Telegram'ga yuboriladi." });
      }
    ),
    tool(
      "sticker_batch",
      `AVTO SERIYA: mavzu bo'yicha AI N ta (≤ ${BATCH_MAX}) element o'ylab topadi, hammasini egasining yagona uslubida animatsiya qiladi va paketga (odatda custom emoji paketi) o'zi qo'shadi. Egasi aniq so'raganda ishlat — ko'p AI token sarflaydi.`,
      { theme: z.string().min(3).max(400), count: z.number().int().min(1).max(BATCH_MAX), target: z.enum(["sticker", "emoji"]).optional(), style: z.string().max(600).optional() },
      async ({ theme, count, target, style }) => {
        const r = await startThemeBatch({ theme, count, target: target ?? "emoji", style: style ?? null, source: "core" });
        return ok({ started: true, batch: r.batch, count: r.count, items: r.items });
      }
    ),
  ],
});
