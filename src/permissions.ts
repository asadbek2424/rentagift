import { audit } from "./security/audit.js";
import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk";
import { InlineKeyboard, type Bot } from "grammy";
import fs from "node:fs";
import path from "node:path";
import { bus, emitScene } from "./events.js";
import { decideAuto, denyText, getAutonomy } from "./autonomy.js";
import { quietly } from "./chat/context.js";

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
const asked = new Map<string, { title: string; preview: string }>();
/** Miyadagi ruxsat oynasi uchun */
export const listPending = () => [...pending.keys()].map((id) => ({ id, title: asked.get(id)?.title ?? "Ruxsat kerak", preview: asked.get(id)?.preview ?? "" }));
export function answerPending(id: string, ok: boolean): boolean {
  const f = pending.get(id);
  f?.(ok ? "yes" : "no");
  return !!f;
}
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
  "mcp__jarvis__tg_group_history",
  "mcp__jarvis__tg_account_chats",
  "mcp__jarvis__tg_account_read",
  "mcp__jarvis__tg_account_search",
]);

/** grantAll: egasi "Shu ish oxirigacha" bosgan — sessiya (bitta ish, qayta urinish bilan) tugaguncha amal qiladi */
export type AgentSession = { tainted: boolean; /** shu ishda boshqalar yozgan matn vosita bilan o'qildi (ruxsat oynasida ogohlantirish) */ readOthers?: boolean; allowedDomains: Set<string>; grantAll?: boolean; /** ruxsat darvozasida egasi tasdiqlagan chaqiruvlar — ikkinchi marta so'ralmaydi */ passed?: Set<string>; /** egasining shu ishdagi buyrug'i (to'lov qoidasi uchun) */ ownerText?: string };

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

/**
 * Ochiq internetdan FAQAT YUKLAB OLISH (curl/wget GET → workspace ichidagi faylga) — ruxsat so'ralmaydi.
 * Tashqariga hech narsa yuborilmaydi: -d/--data/-F/-T/upload/-X/-u/cookie/config/sarlavha bayroqlari, o'zgaruvchilar,
 * ichki tarmoq manzillari va workspace'dan tashqariga yozish — taqiqlangan (bunday buyruqlar avvalgidek so'raladi).
 * Ruxsat etilgan qo'shimcha bo'laklar: mkdir -p <ws ichida>, va faqat o'qiydigan buyruqlar (ls, file, stat…).
 */
const PRIVATE_HOST = /^(localhost|.*\.(internal|local)|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[(::1|f[cd]|fe80))/i;
export function isSafeDownload(cmd: string, ws: string): boolean {
  if (/[`<>|]|\$|\\\n/.test(cmd.replace(/2>&1|2>\/dev\/null|>\s*\/dev\/null/g, ""))) return false;
  let downloads = 0;
  for (const seg of cmd.split(/&&|;/).map((x) => x.trim()).filter(Boolean)) {
    const parts = seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
    const args = parts.map((a) => a.replace(/^['"]|['"]$/g, ""));
    const bin = args[0];
    const inWs = (p: string) => {
      const rp = realish(path.isAbsolute(p) ? p : path.join(ws, p));
      return (rp === ws || rp.startsWith(ws + path.sep)) && !p.includes("..");
    };
    if (bin === "mkdir") {
      if (!args.slice(1).every((a) => a === "-p" || inWs(a))) return false;
      continue;
    }
    if (bin === "cd") {
      if (args.length !== 2 || !inWs(args[1])) return false;
      continue;
    }
    if (bin === "curl" || bin === "wget") {
      const urls = args.filter((a) => /^https?:\/\//i.test(a));
      if (urls.length !== 1) return false;
      let host = "";
      try {
        host = new URL(urls[0]).hostname;
      } catch {
        return false;
      }
      if (PRIVATE_HOST.test(host) || /^\d+$/.test(host)) return false;
      let out = "";
      for (let i = 1; i < args.length; i++) {
        const a = args[i];
        if (a === urls[0]) continue;
        if (bin === "curl") {
          if (a === "-o" || a === "--output") { out = args[++i] ?? ""; continue; }
          if (a === "-A" || a === "--user-agent" || a === "--max-time" || a === "-m" || a === "--retry") { i++; continue; }
          if (/^-[sSLfI]+$/.test(a) || ["--silent", "--location", "--fail", "--compressed", "--show-error"].includes(a)) continue;
          return false; // boshqa har qanday bayroq (-d, -F, -T, -X, -H, -u, -b, -K, …) — so'raladi
        } else {
          if (a === "-O" || a === "--output-document") { out = args[++i] ?? ""; continue; }
          if (a.startsWith("--output-document=")) { out = a.slice(18); continue; }
          if (a === "-U" || a === "--user-agent" || a === "-T" || a === "--timeout" || a === "-t" || a === "--tries") { i++; continue; }
          if (/^-[qnc]+$/.test(a) || ["--quiet", "--no-verbose", "--continue"].includes(a)) continue;
          return false;
        }
      }
      if (!out || !inWs(out)) return false;
      downloads++;
      continue;
    }
    if (!isReadOnly(seg, ws)) return false;
  }
  return downloads > 0;
}

/**
 * Egasining doimiy ruxsati (2026-12-18): qidirish, sayt o'qish, slayd/hujjat/jadval/matn tayyorlash, rasm yuklab qo'yish,
 * yangi fayllarni saqlab yuborish — SO'RAMASDAN. Shuning uchun workspace ichidagi "ish" buyruqlari (python/node skripti,
 * LibreOffice konvertatsiya, ffmpeg, papka yaratish, nusxalash) avtomatik bajariladi.
 * So'raladigan (bu yerga kirmaydi): o'chirish (rm), dastur o'rnatish (pip/npm/apt), tarmoqqa yuborish, maxfiy fayllar, workspace tashqarisi.
 */
const WORK_CMDS = new Set(["python3", "python", "node", "soffice", "libreoffice", "ffmpeg", "ffprobe", "pdftoppm", "mkdir", "cp", "touch", "cd", "zip", "unzip"]);
const DANGEROUS_CODE =
  /\b(os\.(remove|unlink|rmdir|removedirs|system|popen|exec\w*|spawn\w*|environ|getenv)|shutil\.(rmtree|move)|subprocess|socket|requests|urllib|http\.client|httpx|aiohttp|smtplib|ftplib|paramiko|ctypes|child_process|unlinkSync|rmSync|rmdirSync|fs\.rm\b|process\.env|require\(["']https?["']\)|fetch\(|pip\b|\.unlink\(|\.rmdir\(|send2trash)/;
export function isWorkspaceWork(cmd: string, ws: string): boolean {
  if (riskyReason(cmd)) return false;
  if (/[`<>]|\$\(|\$\{/.test(cmd.replace(/2>&1|2>\/dev\/null|>\s*\/dev\/null/g, ""))) return false;
  let work = 0;
  for (const seg of cmd.split(/\|\||&&|;|\|/).map((x) => x.trim()).filter(Boolean)) {
    const parts = seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
    const args = parts.map((a) => a.replace(/^['"]|['"]$/g, ""));
    const bin = args[0] ?? "";
    if (!WORK_CMDS.has(bin)) {
      if (isReadOnly(seg, ws)) continue;
      return false;
    }
    // dastur o'rnatish — so'raladi
    if ((bin === "python3" || bin === "python") && args.some((a) => a === "pip" || a === "ensurepip")) return false;
    if (bin === "node" && args.some((a) => /^(-e|--eval|-p|--print)$/.test(a))) return false; // ichki kod — tekshirib bo'lmaydi
    // python/node: ichki kod (-c) yoki skript fayli o'qib tekshiriladi — o'chirish, tarmoq, boshqa dastur chaqirish bo'lsa so'raladi
    if (bin === "python3" || bin === "python" || bin === "node") {
      const ci = args.indexOf("-c");
      let code = ci > 0 ? args.slice(ci + 1).join(" ") : "";
      const script = ci > 0 ? undefined : args.slice(1).find((a) => /\.(py|m?js|cjs)$/i.test(a));
      if (script) {
        try {
          code = fs.readFileSync(realish(path.isAbsolute(script) ? script : path.join(ws, script)), "utf8");
        } catch {
          return false;
        }
      } else if (ci < 0) return false; // skriptsiz (interaktiv / stdin) — so'raladi
      if (DANGEROUS_CODE.test(code)) return false;
      // kod ichidagi mutlaq yo'llar faqat workspace (yoki tizim kutubxonalari / shriftlar) bo'lishi kerak
      for (const m of code.matchAll(/["'](\/[^"'\n]*)["']/g)) {
        const p = m[1];
        if (/^\/(usr|tmp)\//.test(p) && !p.includes("..")) continue;
        const rp = realish(p);
        if (!(rp === ws || rp.startsWith(ws + path.sep))) return false;
      }
    }
    for (const a of args.slice(1)) {
      if (a.includes("..")) return false;
      if (a.startsWith("/")) {
        const rp = realish(a);
        if (!(rp === ws || rp.startsWith(ws + path.sep)) && !/^\/usr\/(bin|lib|share)\//.test(a)) return false;
      }
    }
    work++;
  }
  return work > 0;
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
    if (!resolve) {
      await ctx.answerCallbackQuery("Bu so'rovning vaqti o'tgan");
      return void (await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {}));
    }
    resolve(answer as Answer);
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
  const kb = new InlineKeyboard().text("✅ Ruxsat", `perm:yes:${id}`);
  if (allowDomain) kb.text("✅ Shu domen", `perm:domain:${id}`);
  kb.text("⛔ Rad etish", `perm:no:${id}`);
  if (allowAll) kb.row().text("✅✅ Shu ish oxirigacha ruxsat", `perm:all:${id}`);
  const m = await quietly(() => bot.api.sendMessage(chatId, `${title}\n\n${preview}`.slice(0, 3900), { reply_markup: kb }));
  hooks.onAsk?.(title);
  audit("permission", title, { decision: "so'raldi", detail: preview.slice(0, 300) });
  return new Promise((resolve) => {
    let t: NodeJS.Timeout;
    const done = (v: Answer) => {
      clearTimeout(t);
      pending.delete(id);
      if (asked.delete(id)) emitScene("approval_resolved", "core"), bus.emit("approval");
      // miyada javob berilgan yoki vaqti o'tgan bo'lsa ham botdagi tugmalar qolib ketmasin
      void bot.api.editMessageReplyMarkup(chatId, m.message_id, { reply_markup: undefined }).catch(() => {});
      hooks.onAnswer?.(title, v !== "no");
      audit("permission", title, { decision: v === "no" ? "rad etildi" : v === "domain" ? "domen ruxsati" : v === "all" ? "shu ish oxirigacha ruxsat" : "ruxsat berildi" });
      resolve(v);
    };
    pending.set(id, done);
    asked.set(id, { title: title.slice(0, 200), preview: preview.slice(0, 600) });
    bus.emit("approval");
    emitScene("pending_approval", "core");
    t = setTimeout(() => done("no"), TIMEOUT_MS);
    if (signal.aborted) return done("no"); // allaqachon bekor qilingan — 5 daqiqa kutmaymiz
    signal.addEventListener("abort", () => done("no"), { once: true });
  });
}

/** RUXSAT DARVOZASI (life/gate.ts): yuborish, o'chirish, o'rnatish, to'lov. null — ruxsat; matn — modelga rad sababi */
export async function confirmAct(bot: Bot, chatId: number, a: { title: string; detail: string }, signal: AbortSignal, hooks: PermissionHooks = {}, tainted = false): Promise<string | null> {
  const t0 = Date.now();
  const note = tainted ? "\n\n⚠️ Bu ishda ARES boshqalar yozgan matnni o'qigan. So'rov kutilmagan bo'lsa, rad eting." : "";
  const v = await ask(hooks, bot, chatId, `🔐 ${a.title}`, a.detail + note, signal, false);
  if (v !== "no") return null;
  if (signal.aborted) return "Ish to'xtatildi.";
  return Date.now() - t0 >= TIMEOUT_MS - 500
    ? "Egasi 5 daqiqada javob bermadi, amal BAJARILMADI. Qayta urinma va boshqa yo'l qidirma: javobda nima qolganini va qaytadan so'rash mumkinligini ayt."
    : "Egasi RAD ETDI, amal bajarilmadi. Boshqa yo'l bilan qilishga urinma: javobda bajarilmaganini ayt.";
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

  return async (toolName, input, { signal, toolUseID }) => {
    // ---- AVTO REJIM: egasidan HECH QACHON so'ralmaydi — kod o'zi qaror qiladi (autonomy.ts) ----
    if (getAutonomy() === "avto") {
      // Ochiq havoladan workspace'ga yuklab olish (GET, 600 belgigacha) — WebFetch bilan bir xil: begona matn o'qilgandan keyin ham mumkin
      const cmd = toolName === "Bash" ? String(input.command ?? "") : "";
      const tainted = session.tainted && !(cmd && cmd.length <= 600 && isSafeDownload(cmd, ws));
      const d = decideAuto(toolName, input, { ws, tainted, ownerText: session.ownerText });
      const what =
        toolName === "Bash" ? String(input.command ?? "") : toolName === "WebFetch" ? String(input.url ?? "") : String(input.file_path ?? input.path ?? JSON.stringify(input)).slice(0, 300);
      // faqat o'qish (workspace ichida) jurnalni to'ldirib yubormasin
      if (!(d.allow && ["Read", "Glob", "Grep", "LS"].includes(toolName)))
        audit("permission", `AVTO: ${toolName}`, { decision: d.allow ? "ruxsat" : "rad", detail: `${d.allow ? d.why : d.reason} | ${what}`.slice(0, 480) });
      return d.allow ? { behavior: "allow" } : { behavior: "deny", message: denyText(d.reason) };
    }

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
      // Ochiq internet sahifasini o'qish — ruxsat so'ralmaydi; faqat ichki tarmoq manzili bo'lsa so'raladi
      if (!session.tainted || session.allowedDomains.has(host) || !PRIVATE_HOST.test(host.replace(/:\d+$/, ""))) return { behavior: "allow" };
      if (session.grantAll) return autoAllow(toolName, host);
      const a = await ask(hooks, bot, chatId, `🌐 WebFetch ruxsat so'rayapti:`, `${input.url}` + taintNote(), signal, true);
      if (a === "domain") session.allowedDomains.add(host);
      return a === "no" ? { behavior: "deny", message: "Foydalanuvchi ruxsat bermadi." } : { behavior: "allow" };
    }

    if (session.passed?.delete(toolUseID)) return { behavior: "allow" };
    // ---- Bash va boshqa hamma narsa ----
    const cmd = toolName === "Bash" ? String(input.command ?? "") : "";
    const risky = toolName === "Bash" ? riskyReason(cmd) : null;
    if (toolName === "Bash" && isReadOnly(cmd, ws)) return { behavior: "allow" }; // faqat o'qiydi — so'ralmaydi
    if (toolName === "Bash" && isSafeDownload(cmd, ws)) {
      audit("permission", "Bash — internetdan yuklab olish (avtomatik)", { decision: "avto", detail: cmd.slice(0, 300) });
      return { behavior: "allow" }; // faqat GET → workspace fayliga; tashqariga hech narsa yuborilmaydi
    }
    if (toolName === "Bash" && isWorkspaceWork(cmd, ws)) {
      audit("permission", "Bash — workspace ichidagi ish (egasining doimiy ruxsati)", { decision: "avto", detail: cmd.slice(0, 300) });
      return { behavior: "allow" };
    }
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
