import { audit } from "./security/audit.js";
import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk";
import { InlineKeyboard, type Bot } from "grammy";
import fs from "node:fs";
import path from "node:path";
import { emitScene } from "./events.js";

/**
 * Shaxsiy agent (faqat egasi buyruq beradi) uchun ruxsatlar:
 *  - Fayl tool'lari (Read/Glob/Grep/Write/Edit): faqat workspace ichida avtomatik.
 *    Tashqarisi — sizdan so'raladi; /proc, /sys, .env, kalitlar — HECH QACHON.
 *  - Bash: har doim sizning tasdig'ingiz bilan.
 *  - WebFetch: agent ishonchsiz ma'lumot (Telegram xabarlari, web sahifa) o'qigandan keyin
 *    har bir yangi domen sizdan so'raladi — "ma'lumotni tashqariga yuborish" zanjirini uzish uchun.
 *  - Begonalar bilan gaplashadigan Telegram AI'da umuman tool yo'q (brain.ts: tools: []).
 */

const pending = new Map<string, (answer: "yes" | "no" | "domain") => void>();
export const pendingApprovals = () => pending.size;
const TIMEOUT_MS = 5 * 60_000;

/** Agent shu tool'larni chaqirsa — sessiya "ifloslangan" hisoblanadi. */
export const TAINT_TOOLS = new Set([
  "WebFetch",
  "WebSearch",
  "mcp__jarvis__telegram_people",
  "mcp__jarvis__contact_profile",
  "mcp__jarvis__group_messages",
  "mcp__jarvis__jarvis_conversation",
  "mcp__jarvis__jarvis_inbox",
]);

export type AgentSession = { tainted: boolean; allowedDomains: Set<string> };

const HARD_DENY = [
  /^\/proc(\/|$)/,
  /^\/sys(\/|$)/,
  /^\/dev(\/|$)/,
  /^\/etc\/(shadow|gshadow|sudoers)/,
  /(^|\/)\.env(\.|$)/,
  /(^|\/)\.claude(\.json)?(\/|$)/,
  /(^|\/)\.ssh(\/|$)/,
  /(^|\/)\.git\/config$/,
  /(^|\/)\.npmrc$/,
];

const FILE_TOOLS = new Set(["Read", "Glob", "Grep", "Write", "Edit", "MultiEdit", "NotebookEdit", "LS"]);

function realish(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    // hali mavjud bo'lmagan fayl — ota papkani tekshiramiz
    try {
      return path.join(fs.realpathSync(path.dirname(p)), path.basename(p));
    } catch {
      return path.resolve(p);
    }
  }
}

function filePaths(toolName: string, input: Record<string, unknown>, workspace: string): string[] {
  const out: string[] = [];
  for (const k of ["file_path", "path", "notebook_path"]) if (typeof input[k] === "string") out.push(input[k] as string);
  // Glob/Grep: pattern yoki glob mutlaq yo'l bo'lishi mumkin
  for (const k of ["pattern", "glob"]) {
    const v = input[k];
    if (typeof v === "string" && (v.startsWith("/") || v.includes(".."))) out.push(v.split("*")[0] || "/");
  }
  if (!out.length && (toolName === "Glob" || toolName === "Grep" || toolName === "LS")) out.push(workspace);
  return out.map((p) => realish(path.isAbsolute(p) ? p : path.join(workspace, p)));
}

export function registerApprovalHandlers(bot: Bot, ownerId: number) {
  bot.callbackQuery(/^perm:(yes|no|domain):(\w+)$/, async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    const [, answer, id] = ctx.match!;
    const resolve = pending.get(id);
    pending.delete(id);
    resolve?.(answer as "yes" | "no" | "domain");
    await ctx.answerCallbackQuery(answer === "no" ? "Rad etildi" : "Ruxsat berildi");
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await ctx.reply(answer === "no" ? "⛔ Rad etildi" : answer === "domain" ? "✅ Shu domenga sessiya davomida ruxsat" : "✅ Ruxsat berildi");
  });
}

async function ask(
  hooks: PermissionHooks,
  bot: Bot,
  chatId: number,
  title: string,
  preview: string,
  signal: AbortSignal,
  allowDomain: boolean
): Promise<"yes" | "no" | "domain"> {
  const id = Math.random().toString(36).slice(2, 10);
  const kb = new InlineKeyboard().text("✅ Ruxsat", `perm:yes:${id}`);
  if (allowDomain) kb.text("✅ Shu domen", `perm:domain:${id}`);
  kb.text("⛔ Rad", `perm:no:${id}`);
  await bot.api.sendMessage(chatId, `${title}\n\n${preview}`.slice(0, 3900), { reply_markup: kb });
  hooks.onAsk?.(title);
  audit("permission", title, { decision: "so'raldi", detail: preview.slice(0, 300) });
  return new Promise((resolve) => {
    let t: NodeJS.Timeout;
    const done = (v: "yes" | "no" | "domain") => {
      clearTimeout(t);
      if (pending.delete(id)) emitScene("approval_resolved", "core");
      hooks.onAnswer?.(title, v !== "no");
      audit("permission", title, { decision: v === "no" ? "rad etildi" : v === "domain" ? "domen ruxsati" : "ruxsat berildi" });
      resolve(v);
    };
    pending.set(id, done);
    emitScene("pending_approval", "core");
    t = setTimeout(() => done("no"), TIMEOUT_MS);
    signal.addEventListener("abort", () => done("no"), { once: true });
  });
}

/** Ruxsat so'rovi kuzatuvchisi (dashboard chat'i holatni ko'rsatadi; tasdiq baribir Telegram tugmasi orqali) */
export type PermissionHooks = { onAsk?(title: string): void; onAnswer?(title: string, ok: boolean): void };

export function makeCanUseTool(bot: Bot, chatId: number, workspace: string, session: AgentSession, hooks: PermissionHooks = {}): CanUseTool {
  const ws = realish(workspace);
  const taintNote = () =>
    session.tainted
      ? "\n\n⚠️ Bu sessiyada agent boshqalar yozgan matnni yoki web sahifani o'qigan. Agar so'rov kutilmagan bo'lsa — rad eting."
      : "";

  return async (toolName, input, { signal }) => {
    // ---- Fayl tool'lari ----
    if (FILE_TOOLS.has(toolName)) {
      const paths = filePaths(toolName, input, ws);
      const bad = paths.find((p) => HARD_DENY.some((re) => re.test(p)));
      if (bad) return { behavior: "deny", message: `Bu yo'l taqiqlangan: ${bad}` };
      if (paths.every((p) => p === ws || p.startsWith(ws + path.sep))) return { behavior: "allow" };
      const a = await ask(hooks, bot, chatId, `📂 ${toolName} workspace tashqarisiga murojaat qilyapti:`, paths.join("\n") + taintNote(), signal, false);
      return a === "no" ? { behavior: "deny", message: "Foydalanuvchi ruxsat bermadi." } : { behavior: "allow" };
    }

    // ---- WebFetch: ifloslangan sessiyada — domen bo'yicha tasdiq ----
    if (toolName === "WebFetch") {
      let host = "";
      try {
        host = new URL(String(input.url ?? "")).host;
      } catch {
        return { behavior: "deny", message: "Noto'g'ri URL" };
      }
      if (!session.tainted || session.allowedDomains.has(host)) return { behavior: "allow" };
      const a = await ask(hooks, bot, chatId, `🌐 WebFetch ruxsat so'rayapti:`, `${input.url}` + taintNote(), signal, true);
      if (a === "domain") session.allowedDomains.add(host);
      return a === "no" ? { behavior: "deny", message: "Foydalanuvchi ruxsat bermadi." } : { behavior: "allow" };
    }

    // ---- Bash va boshqa hamma narsa — har doim tasdiq ----
    const preview =
      toolName === "Bash"
        ? `$ ${input.command}\n${input.description ? `(${input.description})` : ""}`
        : JSON.stringify(input, null, 2).slice(0, 1500);
    const a = await ask(hooks, bot, chatId, `🔐 ${toolName} ruxsat so'rayapti:`, preview + taintNote(), signal, false);
    return a === "no" ? { behavior: "deny", message: "Foydalanuvchi bu amalga ruxsat bermadi." } : { behavior: "allow" };
  };
}
