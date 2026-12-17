/**
 * AVTO REJIM — egasi (faqat OWNER_ID) har amalda ruxsat so'ralishini xohlamaydi.
 *  - autonomy = "avto" (standart) | "sora". Bazada (kv: autonomy) saqlanadi — qayta ishga tushganda ham qoladi.
 *  - "avto" rejimda Telegram'ga ruxsat tugmasi kelmaydi: har amal uchun KOD o'zi qaror qiladi — RUXSAT yoki RAD.
 *  - RAD javobi agentga tushunarli: «Avto rejimda taqiqlangan: <sabab>. Xavfsiz yo'l top yoki shu qadamni o'tkazib yubor va hisobotda yoz.»
 *
 * RUXSAT: workspace/loyiha papkalarida o'qish-yozish, oddiy Bash, paket o'rnatish, build/test, python/node, internetdan o'qish va
 *   yuklab olish, ochiq domenlarga WebFetch, brauzerda bosish va forma, git commit, main'dan boshqa branchga push, PR, egasi so'ragan deploy/post.
 * RAD: HARD_DENY (.env, .ssh, tokenlar, /proc…), sudo/mkfs/dd/shutdown, workspace tashqarisida rm -rf, kalit/parolni tashqariga yuborish,
 *   git push --force, main'ga to'g'ridan push, repozitoriyni o'chirish; begona matn o'qilgan (tainted) sessiyada RISKY_BASH buyruqlari
 *   (istisno: oddiy branch push); to'lov va xarid — egasi shu ishda summani va kimga ekanini o'zi yozmagan bo'lsa.
 *
 * Bu fayl "toza": faqat qaror mantig'i va rejim holati. Telegram/ask() bu yerda yo'q.
 */
import path from "node:path";
import fs from "node:fs";

export type Autonomy = "avto" | "sora";
export type AutoDecision = { allow: true; why: string } | { allow: false; reason: string };
export type AutoCtx = { ws: string; tainted: boolean; ownerText?: string };

let mode: Autonomy = "avto";
let store: { get(): Promise<unknown>; set(v: Autonomy): Promise<void> } | null = null;

/** Rejim holati (sinxron — canUseTool har chaqiruvda o'qiydi) */
export const getAutonomy = (): Autonomy => mode;
/** Saqlash joyini ulash (index.ts: kv jadvali). Testlarda ulanmaydi. */
export async function initAutonomy(s: { get(): Promise<unknown>; set(v: Autonomy): Promise<void> }) {
  store = s;
  const v = await s.get().catch(() => null);
  mode = v === "sora" ? "sora" : "avto";
  return mode;
}
export async function setAutonomy(v: Autonomy) {
  mode = v;
  await store?.set(v);
}

export const denyText = (reason: string) => `Avto rejimda taqiqlangan: ${reason}. Xavfsiz yo'l top yoki shu qadamni o'tkazib yubor va hisobotda yoz.`;

// ---------------------------------------------------------------- umumiy qoidalar
/** HARD_DENY — o'zgarishsiz (permissions.ts bilan bir xil ro'yxat) */
export const HARD_DENY = [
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
const READ_TOOLS = new Set(["Read", "Glob", "Grep", "LS"]);
const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
export const PRIVATE_HOST = /^(localhost|.*\.(internal|local)|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[(::1|f[cd]|fe80))/i;
/** Kalit/token ko'rinishidagi qiymatlar (Anthropic, Telegram bot, GitHub, AWS, Google, Slack, JWT) */
const SECRET_VALUE = /(sk-ant-[\w-]{10,}|\b\d{8,10}:[\w-]{30,}\b|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|xox[baprs]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,})/;
const SECRET_PARAM = /[?&](password|passwd|pass|token|api[_-]?key|secret|session|auth)=/i;

/** Tashqariga yuborish / xavfli buyruqlar (permissions.ts RISKY_BASH bilan bir xil) */
export const RISKY_BASH: [RegExp, string][] = [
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

export function realish(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    try {
      return path.join(fs.realpathSync(path.dirname(p)), path.basename(p));
    } catch {
      return path.resolve(p);
    }
  }
}
const inside = (p: string, ws: string) => p === ws || p.startsWith(ws + path.sep);

function filePaths(toolName: string, input: Record<string, unknown>, ws: string): string[] {
  const out: string[] = [];
  for (const k of ["file_path", "path", "notebook_path"]) if (typeof input[k] === "string") out.push(input[k] as string);
  for (const k of ["pattern", "glob"]) {
    const v = input[k];
    if (typeof v === "string" && (v.startsWith("/") || v.includes(".."))) out.push(v.split("*")[0] || "/");
  }
  if (!out.length && (toolName === "Glob" || toolName === "Grep" || toolName === "LS")) out.push(ws);
  return out.map((p) => realish(path.isAbsolute(p) ? p : path.join(ws, p)));
}

/** Buyruqni bo'laklarga (&&, ||, ;, |) ajratib, har bo'lak argumentlari */
function segments(cmd: string): string[][] {
  return cmd
    .split(/\|\||&&|;|\||\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((a) => a.replace(/^['"]|['"]$/g, "")));
}

// ---------------------------------------------------------------- to'lov
const AMOUNT = /(\d[\d\s.,']*\s*(so'?m|сум|sum\b|uzs|usd|\$|dollar|долл|rubl|руб|eur|€|евро|tenge|тенге))|((\$|€)\s*\d)/i;
const RECIPIENT = /([\p{L}\d@._-]+(ga|га))(\s|$|[.,!])|\b(uchun|kimga|for|to|для|на\s+сч[её]т|recipient|qabul\s*qiluvchi|karta(si|ga))\b/iu;
/** Egasi shu ishda summani VA kimga ekanini o'zi yozganmi */
export function paymentAllowed(ownerText?: string): boolean {
  const t = String(ownerText ?? "");
  return AMOUNT.test(t) && RECIPIENT.test(t);
}
/** Sahifadagi element / URL to'lov yoki xaridga o'xshaydimi */
export const PAY_WORDS =
  /(to'?la(sh|moq|ng)?\b|to['‘’`]?lov|оплат|заплат|pay\b|pay\s*now|payment|checkout|buy\s*now|place\s*order|purchase|sotib\s*ol|xarid\s*qil|купить|оформить\s*заказ|подтвердить\s*(платеж|оплату)|perevod|o'tkaz(ish|ma)\b|перевод)/i;
export const CARD_NUMBER = /\b(?:\d[ -]?){13,19}\b/;
/** Brauzer harakati uchun: to'lovga o'xshasa va egasi summa+kimga yozmagan bo'lsa — rad sababi */
export function paymentGuard(label: string, url: string, ownerText?: string, value?: string): string | null {
  if (mode !== "avto") return null; // "sora" rejimda canUseTool egasidan so'raydi
  const payish = PAY_WORDS.test(label) || /(checkout|payment|\/pay\b|\/oplata|\/cart\/confirm)/i.test(url) || (value ? CARD_NUMBER.test(value.replace(/\s+/g, " ")) : false);
  if (!payish) return null;
  if (paymentAllowed(ownerText)) return null;
  return denyText("to'lov yoki xarid — egasi shu ishda summani va kimga ekanini o'zi yozmagan");
}

// ---------------------------------------------------------------- git
const PROTECTED_BRANCH = /^(main|master|production|prod)$/i;
/** git push buyrug'i: null — ruxsat, string — rad sababi */
function gitPushProblem(args: string[]): string | null {
  const i = args.indexOf("push");
  const rest = args.slice(i + 1);
  if (rest.some((a) => /^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror|--all|--prune)$/.test(a) || /^-\w*f\w*$/.test(a) && !a.startsWith("--")))
    return "git push --force (tarixni o'chiradi)";
  if (rest.some((a) => a === "--delete" || a === "-d" || /^:/.test(a))) return "remote branchni o'chirish";
  const refs = rest.filter((a) => !a.startsWith("-"));
  // refs[0] — remote, qolganlari — refspec
  const specs = refs.slice(1);
  if (!specs.length) return "push qaysi branchga ekani aniq emas — `git push origin <branch>` deb branch nomini yoz (main emas)";
  for (const s of specs) {
    if (s.startsWith("+")) return "git push --force (+refspec)";
    const dst = s.includes(":") ? s.split(":").pop()! : s;
    const name = dst.replace(/^refs\/heads\//, "");
    if (PROTECTED_BRANCH.test(name) || name === "HEAD") return `«${name}» ga to'g'ridan push (main himoyalangan) — boshqa branchga push qilib PR och`;
  }
  return null;
}
const isGitPush = (a: string[]) => a[0] === "git" && a.includes("push");

// ---------------------------------------------------------------- Bash
function bashDecision(cmd: string, ctx: AutoCtx): AutoDecision {
  const ws = realish(ctx.ws);
  if (/(^|[\s'"=\/<>])(\/proc|\/sys\b|\/etc\/(shadow|gshadow|sudoers)|\.env\b|\.ssh|\.claude|\.npmrc|\.git\/config|id_rsa|id_ed25519)/.test(cmd))
    return { allow: false, reason: "maxfiy yoki tizim fayllari (.env, .ssh, /proc, kalitlar)" };
  if (/\$\{?[A-Z_]*(TOKEN|KEY|SECRET|SESSION|PASSWORD|PASSWD)[A-Z_]*\}?|process\.env\.[A-Z_]*(TOKEN|KEY|SECRET|PASSWORD)|os\.environ\[?['"][A-Z_]*(TOKEN|KEY|SECRET|PASSWORD)/.test(cmd))
    return { allow: false, reason: "kalit yoki parol (maxfiy o'zgaruvchi) ishlatilmoqda — ular tashqariga yuborilmaydi" };
  if (SECRET_VALUE.test(cmd)) return { allow: false, reason: "buyruq ichida kalit/token bor — tashqariga yuborilmaydi" };
  if (/\b(sudo|doas|mkfs(\.\w+)?|shutdown|reboot|halt|poweroff)\b|(^|[\s;&|])su(\s|$)|(^|[\s;&|])dd\s|\binit\s+[06]\b/.test(cmd))
    return { allow: false, reason: "sudo / mkfs / dd / shutdown — tizim darajasidagi xavfli amal" };
  if (/\bgh\s+repo\s+delete\b|\bgh\s+api\b.*(-X|--method)\s*DELETE\b.*\brepos\/[^/\s]+\/[^/\s]+\/?(\s|$)/i.test(cmd) || /\bgh\s+api\b.*\brepos\/[^/\s]+\/[^/\s]+\/?\s.*(-X|--method)\s*DELETE\b/i.test(cmd))
    return { allow: false, reason: "repozitoriyni o'chirish" };

  const segs = segments(cmd);
  let cwdOutside = false;
  let onlyBranchPush = segs.length > 0;
  for (const a of segs) {
    const bin = a[0] ?? "";
    if (bin === "cd" && a[1]) {
      const t = a[1];
      cwdOutside = t.startsWith("~") || t.includes("..") || (path.isAbsolute(t) && !inside(realish(t), ws));
    }
    if (bin === "rm") {
      const recursive = a.slice(1).some((x) => /^-\w*[rR]\w*$/.test(x) || x === "--recursive");
      const targets = a.slice(1).filter((x) => !x.startsWith("-"));
      const outside = targets.some((t) => t === "/" || t === "*" || t.startsWith("~") || t.startsWith("$") || t.includes("..") || (path.isAbsolute(t) ? !inside(realish(t), ws) : cwdOutside));
      if (recursive && (outside || !targets.length)) return { allow: false, reason: "workspace tashqarisida rm -rf" };
      if (outside) return { allow: false, reason: "workspace tashqarisidagi faylni o'chirish" };
    }
    if (isGitPush(a)) {
      const p = gitPushProblem(a);
      if (p) return { allow: false, reason: p };
    } else if (bin !== "cd") onlyBranchPush = false;
  }

  if (ctx.tainted) {
    const risky = riskyReason(cmd);
    if (risky && !onlyBranchPush)
      return { allow: false, reason: `begona xabar/sayt o'qilgan sessiyada xavfli buyruq (${risky})` };
  }
  return { allow: true, why: "oddiy buyruq" };
}

// ---------------------------------------------------------------- asosiy qaror
/** Avto rejimda bitta tool chaqiruvi uchun qaror. HECH QACHON egasidan so'ramaydi. */
export function decideAuto(toolName: string, input: Record<string, unknown>, ctx: AutoCtx): AutoDecision {
  const ws = realish(ctx.ws);

  if (READ_TOOLS.has(toolName) || WRITE_TOOLS.has(toolName)) {
    const paths = filePaths(toolName, input, ws);
    const bad = paths.find((p) => HARD_DENY.some((re) => re.test(p)));
    if (bad) return { allow: false, reason: `maxfiy yoki tizim fayli (${bad})` };
    if (WRITE_TOOLS.has(toolName) && !paths.every((p) => inside(p, ws))) return { allow: false, reason: "workspace (loyiha papkasi) tashqarisiga yozish" };
    return { allow: true, why: READ_TOOLS.has(toolName) ? "o'qish" : "workspace ichida yozish" };
  }

  if (toolName === "WebFetch") {
    const raw = String(input.url ?? "");
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      return { allow: false, reason: "noto'g'ri URL" };
    }
    if (!/^https?:$/.test(u.protocol)) return { allow: false, reason: "faqat http/https" };
    if (PRIVATE_HOST.test(u.hostname) || /^\d+$/.test(u.hostname)) return { allow: false, reason: "ichki tarmoq manzili" };
    if (SECRET_VALUE.test(raw) || SECRET_PARAM.test(raw)) return { allow: false, reason: "URL ichida kalit yoki parol — tashqariga yuborilmaydi" };
    if (ctx.tainted && raw.length > 600) return { allow: false, reason: "begona matn o'qilgan sessiyada juda uzun URL (ma'lumot chiqib ketishi mumkin)" };
    return { allow: true, why: "ochiq sahifani o'qish" };
  }

  if (toolName === "Bash") return bashDecision(String(input.command ?? ""), ctx);

  if (toolName === "mcp__devops__devops_redeploy" && ctx.tainted)
    return { allow: false, reason: "begona matn o'qilgan sessiyada deploy — deployni egasi o'zi so'raganda qil" };

  // Brauzer harakatlari (bosish, forma): ruxsat; to'lov tugmalarini browser.ts paymentGuard tekshiradi.
  if (/^mcp__browser__browser_fill$/.test(toolName) && CARD_NUMBER.test(String(input.value ?? "")) && !paymentAllowed(ctx.ownerText))
    return { allow: false, reason: "karta raqami — to'lov uchun egasi summani va kimga ekanini yozmagan" };

  return { allow: true, why: "avto rejim" };
}
