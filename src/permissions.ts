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
 *  - Bash: faqat o'qiydigan xavfsiz buyruqlar (ls, which, cat workspace ichida, --version …) — avtomatik.
 *    Qolganlari — tasdiq bilan. "Shu ish oxirigacha" tugmasi bosilsa, joriy ish tugaguncha qayta so'ralmaydi,
 *    lekin XAVFLI buyruqlar (tarmoqqa yuborish, git push, sudo, rm -r, maxfiy fayllar) baribir har safar so'raladi.
 *  - WebFetch: agent ishonchsiz ma'lumot (Telegram xabarlari, web sahifa) o'qigandan keyin
 *    har bir yangi domen sizdan so'raladi — "ma'lumotni tashqariga yuborish" zanjirini uzish uchun.
 *  - Begonalar bilan gaplashadigan Telegram AI'da umuman tool yo'q (brain.ts: tools: []).
 */

type Answer = "yes" | "no" | "domain" | "all";
const pending = new Map<string, (answer: Answer) => void>();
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

/** grantAll: egasi "Shu ish oxirigacha" bosgan — sessiya (bitta ish, qayta urinish bilan) tugaguncha amal qiladi */
export type AgentSession = { tainted: boolean; allowedDomains: Set<string>; grantAll?: boolean };

/** "Shu ish oxirigacha" ruxsati bo'lsa ham har safar so'raladigan buyruqlar */
const RISKY_BASH: [RegExp, string][] = [
  [/\b(curl|wget|nc|ncat|netcat|telnet|ssh|scp|sftp|rsync|ftp)\b/, "tarmoqqa ulanadi (ma'lumot tashqariga ketishi mumkin)"],
  [/\bgit\s+(push|remote|config)\b/, "git push / remote o'zgartiradi"],
  [/\b(sudo|su|chown|chmod\s+-R|mkfs|dd|shutdown|reboot|kill|pkill|killall)\b/, "tizim darajasidagi amal"],
  [/\brm\s+(-\w*[rf]\w*\s+)+/, "fayllarni ommaviy o'chiradi"],
  [/\b(npm|pnpm|yarn)\s+publish\b/, "paketni internetga chiqaradi"],
  [/\b(env|printenv|export)\b(\s|$)|(^|[;&|]\s*)set\s*($|[;&|])|\$\{?[A-Z_]*(TOKEN|KEY|SECRET|SESSION|PASSWORD)[A-Z_]*\}?|process\.env|os\.environ/, "maxfiy kalitlarga (env) murojaat"],
  [/(^|[\s'"=\/])(\/proc|\/sys|\/etc\/(shadow|sudoers)|\.env\b|\.ssh|\.claude|\.npmrc|\.git\/config)/, "maxfiy/tizim fayllari"],
  [/\b(python3?|node|bash|sh)\b[^|;&]*\b(socket|http\.client|urllib|requests|fetch\(|https?\.request|smtplib)/, "kod ichidan tarmoqqa ulanadi"],
];
export function riskyReason(cmd: string): string | null {
  for (const [re, why] of RISKY_BASH) if (re.test(cmd)) return why;
  return null;
}

/** Faqat o'qiydigan xavfsiz buyruq: har bir bo'lagi ro'yxatdagi dasturdan boshlanadi, yozish/almashtirish yo'q, yo'llar workspace ichida */
const SAFE_CMDS = new Set(["ls", "pwd", "which", "whoami", "echo", "date", "cat", "head", "tail", "wc", "file", "stat", "du", "df", "tree", "uname", "nproc", "free", "sort", "uniq", "grep", "find"]);
const VERSION_CMDS = /^(node|npm|python3?|ffmpeg|ffprobe|soffice|libreoffice|git|pip3?)\s+(-v|--version|-version|version)$/;
export function isReadOnly(cmd: string, ws: string): boolean {
  if (/[`<>]|\$\(|\$\{/.test(cmd.replace(/2>&1|2>\/dev\/null|>\s*\/dev\/null/g, ""))) return false;
  if (riskyReason(cmd)) return false;
  for (const seg of cmd.split(/\|\||&&|;|\|/).map((x) => x.trim()).filter(Boolean)) {
    if (VERSION_CMDS.test(seg)) continue;
    const [bin, ...args] = seg.split(/\s+/);
    if (!SAFE_CMDS.has(bin)) return false;
    if (bin === "find" && args.some((a) => /^-(exec|execdir|delete|ok|fprint)/.test(a))) return false;
    for (const a of args) {
      const v = a.replace(/^['"]|['"]$/g, "");
      if (v.startsWith("/") && bin !== "which") {
        const rp = realish(v.split("*")[0] || "/");
        if (!(rp === ws || rp.startsWith(ws + path.sep))) return false;
      }
      if (v.includes("..")) return false;
    }
  }
  return true;
}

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
  bot.callbackQuery(/^perm:(yes|no|domain|all):(\w+)$/, async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    const [, answer, id] = ctx.match!;
    const resolve = pending.get(id);
    pending.delete(id);
    resolve?.(answer as Answer);
    await ctx.answerCallbackQuery(answer === "no" ? "Rad etildi" : "Ruxsat berildi");
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await ctx.reply(
      answer === "no"
        ? "⛔ Rad etildi"
        : answer === "domain"
          ? "✅ Shu domenga sessiya davomida ruxsat"
          : answer === "all"
            ? "✅ Shu ish tugaguncha qayta so'ralmaydi.\n🛡 Xavfli buyruqlar (tarmoqqa yuborish, git push, ommaviy o'chirish, maxfiy kalitlar) baribir alohida so'raladi."
            : "✅ Ruxsat berildi"
    );
  });
}

async function ask(
  hooks: PermissionHooks,
  bot: Bot,
  chatId: number,
  title: string,
  preview: string,
  signal: AbortSignal,
  allowDomain: boolean,
  allowAll = false
): Promise<Answer> {
  const id = Math.random().toString(36).slice(2, 10);
  const kb = new InlineKeyboard().text("✅ Bir marta", `perm:yes:${id}`);
  if (allowDomain) kb.text("✅ Shu domen", `perm:domain:${id}`);
  kb.text("⛔ Rad", `perm:no:${id}`);
  if (allowAll) kb.row().text("✅✅ Shu ish oxirigacha ruxsat", `perm:all:${id}`);
  await bot.api.sendMessage(chatId, `${title}\n\n${preview}`.slice(0, 3900), { reply_markup: kb });
  hooks.onAsk?.(title);
  audit("permission", title, { decision: "so'raldi", detail: preview.slice(0, 300) });
  return new Promise((resolve) => {
    let t: NodeJS.Timeout;
    const done = (v: Answer) => {
      clearTimeout(t);
      if (pending.delete(id)) emitScene("approval_resolved", "core");
      hooks.onAnswer?.(title, v !== "no");
      audit("permission", title, { decision: v === "no" ? "rad etildi" : v === "domain" ? "domen ruxsati" : v === "all" ? "shu ish oxirigacha ruxsat" : "ruxsat berildi" });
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

  const autoAllow = (toolName: string, what: string) => {
    audit("permission", `${toolName} — avtomatik ruxsat (shu ish oxirigacha)`, { decision: "avto", detail: what.slice(0, 300) });
    return { behavior: "allow" as const };
  };

  return async (toolName, input, { signal }) => {
    // ---- Fayl tool'lari ----
    if (FILE_TOOLS.has(toolName)) {
      const paths = filePaths(toolName, input, ws);
      const bad = paths.find((p) => HARD_DENY.some((re) => re.test(p)));
      if (bad) return { behavior: "deny", message: `Bu yo'l taqiqlangan: ${bad}` };
      if (paths.every((p) => p === ws || p.startsWith(ws + path.sep))) return { behavior: "allow" };
      if (session.grantAll) return autoAllow(toolName, paths.join(", "));
      const a = await ask(hooks, bot, chatId, `📂 ${toolName} workspace tashqarisiga murojaat qilyapti:`, paths.join("\n") + taintNote(), signal, false, true);
      if (a === "all") session.grantAll = true;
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
      if (session.grantAll) return autoAllow(toolName, host);
      const a = await ask(hooks, bot, chatId, `🌐 WebFetch ruxsat so'rayapti:`, `${input.url}` + taintNote(), signal, true);
      if (a === "domain") session.allowedDomains.add(host);
      return a === "no" ? { behavior: "deny", message: "Foydalanuvchi ruxsat bermadi." } : { behavior: "allow" };
    }

    // ---- Bash va boshqa hamma narsa ----
    const cmd = toolName === "Bash" ? String(input.command ?? "") : "";
    const risky = toolName === "Bash" ? riskyReason(cmd) : null;
    if (toolName === "Bash" && isReadOnly(cmd, ws)) return { behavior: "allow" }; // faqat o'qiydi — so'ralmaydi
    if (session.grantAll && !risky) return autoAllow(toolName, cmd || JSON.stringify(input).slice(0, 200));
    const preview =
      toolName === "Bash"
        ? `$ ${input.command}\n${input.description ? `(${input.description})` : ""}`
        : JSON.stringify(input, null, 2).slice(0, 1500);
    const riskNote = risky ? `\n\n🛡 Xavfli buyruq: ${risky} — shuning uchun alohida so'ralyapti.` : "";
    const a = await ask(hooks, bot, chatId, `🔐 ${toolName} ruxsat so'rayapti:`, preview + riskNote + taintNote(), signal, false, !risky);
    if (a === "all") session.grantAll = true;
    return a === "no" ? { behavior: "deny", message: "Foydalanuvchi bu amalga ruxsat bermadi." } : { behavior: "allow" };
  };
}
