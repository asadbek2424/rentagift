import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk";
import { InlineKeyboard, type Bot } from "grammy";
import path from "node:path";

/**
 * Xavfli amallar (Bash, workspace tashqarisiga yozish) Telegram'da tugma orqali tasdiqlanadi.
 * O'qish, qidirish, xotira, eslatma — avtomatik ruxsat (index.ts dagi allowedTools).
 */

const pending = new Map<string, (ok: boolean) => void>();
const TIMEOUT_MS = 5 * 60_000;

export function registerApprovalHandlers(bot: Bot, ownerId: number) {
  bot.callbackQuery(/^perm:(yes|no):(\w+)$/, async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    const [, answer, id] = ctx.match!;
    const resolve = pending.get(id);
    pending.delete(id);
    resolve?.(answer === "yes");
    await ctx.answerCallbackQuery(answer === "yes" ? "Ruxsat berildi" : "Rad etildi");
    await ctx
      .editMessageReplyMarkup({ reply_markup: undefined })
      .catch(() => {});
    await ctx.reply(answer === "yes" ? "✅ Ruxsat berildi" : "⛔ Rad etildi");
  });
}

export function makeCanUseTool(bot: Bot, chatId: number, workspace: string): CanUseTool {
  return async (toolName, input, { signal }) => {
    // Workspace ichida yozish/tahrirlash — avtomatik ruxsat
    if (toolName === "Write" || toolName === "Edit") {
      const p = path.resolve(workspace, String(input.file_path ?? ""));
      if (p.startsWith(path.resolve(workspace) + path.sep)) {
        return { behavior: "allow" };
      }
    }

    const preview =
      toolName === "Bash"
        ? `$ ${input.command}\n${input.description ? `(${input.description})` : ""}`
        : JSON.stringify(input, null, 2).slice(0, 1500);

    const id = Math.random().toString(36).slice(2, 10);
    const kb = new InlineKeyboard().text("✅ Ruxsat", `perm:yes:${id}`).text("⛔ Rad", `perm:no:${id}`);
    await bot.api.sendMessage(chatId, `🔐 ${toolName} ruxsat so'rayapti:\n\n${preview}`, {
      reply_markup: kb,
    });

    const ok = await new Promise<boolean>((resolve) => {
      pending.set(id, resolve);
      const t = setTimeout(() => {
        pending.delete(id);
        resolve(false);
      }, TIMEOUT_MS);
      signal.addEventListener("abort", () => {
        clearTimeout(t);
        pending.delete(id);
        resolve(false);
      });
    });

    return ok
      ? { behavior: "allow" }
      : { behavior: "deny", message: "Foydalanuvchi bu amalga ruxsat bermadi." };
  };
}
