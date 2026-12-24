/**
 * CLAUDE TOKENINI TELEGRAM'DAN ALMASHTIRISH (kompyuter va Railway'siz).
 * Egasi botning SHAXSIY chatiga tokenni (sk-ant-oat…) tashlaydi → xabar darhol o'chiriladi → token Claude'da
 * sinab ko'riladi → ishlasa shifrlanib bazaga yoziladi va keyingi ishlardan boshlab ishlatiladi. Ishlamasa — eskisi qoladi.
 *
 * Bitta token saqlanadi (yangisi eskisini almashtiradi). Tokenli xabar hech qachon AI'ga, jurnal yoki xotiraga o'tmaydi.
 * Railway'dagi CLAUDE_CODE_OAUTH_TOKEN keyin o'zgartirilsa — o'sha yangi qiymat ustun bo'ladi.
 */
import crypto from "node:crypto";
import type { Bot, Context } from "grammy";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { kvGet, kvSet } from "./db.js";
import { agentEnv } from "./security.js";
import { open, seal } from "./security/secretbox.js";
import { audit } from "./security/audit.js";
import { clearFault } from "./life/control.js";
import { refreshAuth } from "./jarvis/brain.js";
import { quietly } from "./chat/context.js";

const ENV = "CLAUDE_CODE_OAUTH_TOKEN";
const KV = "claude_token";
type Saved = { box: string; at: number; env: string };

const railwayToken = process.env[ENV] ?? "";
const finger = (s: string) => crypto.createHash("sha256").update("ares-token:" + s).digest("hex").slice(0, 16);
// STUDIO_SECRET bo'lmasa ham ishlasin: BOT_TOKEN har doim bor va bazada saqlanmaydi
const secret = () => ((process.env.STUDIO_SECRET ?? "").length >= 32 ? process.env.STUDIO_SECRET! : (process.env.BOT_TOKEN ?? ""));
let changedAt = 0;
/** Token shu paytda almashtirilgan (0 — Railway'dagisi). Undan oldingi autentifikatsiya xatolari endi ahamiyatsiz. */
export const tokenChangedAt = () => new Date(changedAt);

function use(token: string, at: number) {
  if (token) process.env[ENV] = token;
  else delete process.env[ENV];
  changedAt = at;
  clearFault();
  refreshAuth();
}

/** Ishga tushganda: saqlangan tokenni o'rnatish. Qaytaradi: egasiga aytiladigan muammo yoki null */
export async function loadClaudeToken(): Promise<string | null> {
  const s = await kvGet<Saved | null>(KV, null);
  if (!s) return null;
  if (s.env !== finger(railwayToken)) {
    await kvSet(KV, null);
    return "Railway'dagi Claude tokeni o'zgargan — endi o'shanisi ishlatiladi, botga yuborilgan eski token o'chirildi.";
  }
  try {
    use(open(s.box, secret()), s.at);
    return null;
  } catch {
    return "Saqlangan Claude tokenini ochib bo'lmadi (shifrlash kaliti o'zgargan). Railway'dagi token ishlatilyapti — yangisini botga qayta yuboring.";
  }
}

export const hasSecret = (t: string) => /sk-ant-[a-z]+\d*-/i.test(t);

/** Xabardan token variantlari. Terminaldan nusxa olinganda qator bo'linib qolishi mumkin — ulangan varianti ham sinaladi. */
export function tokensIn(text: string): { tokens: string[]; problem?: string } {
  const found = [...new Set(text.match(/sk-ant-oat\d*-[\w-]+/g) ?? [])];
  if (!found.length)
    return { tokens: [], problem: "Bu obuna tokeni emas (API key yoki boshqa kalit). Kerakli token sk-ant-oat01- bilan boshlanadi." };
  if (found.length > 1) return { tokens: [], problem: "Xabarda bir nechta token bor. Faqat bittasini yuboring." };
  const rest = text.slice(text.indexOf(found[0])).trim();
  const joined = /^[\w\s-]+$/.test(rest) ? rest.replace(/\s+/g, "") : found[0];
  const tokens = [...new Set([joined, found[0]])].filter((t) => t.length >= 60);
  return tokens.length ? { tokens } : { tokens, problem: "Token to'liq emas — oxirigacha nusxalab, qayta yuboring." };
}

export type Check = "ok" | "limit" | "bad" | "unknown";
export const isAuthError = (s: string) => /\b401\b|authenticat|oauth token|invalid (bearer|api key)|please run \/login|not logged in|unauthorized|token (has )?expired/i.test(s);
export function classify(ok: boolean, text: string): Check {
  if (ok) return "ok";
  if (isAuthError(text) || /\b403\b|disabled|not allowed|revoked/i.test(text)) return "bad";
  return /limit|\b429\b|rate/i.test(text) ? "limit" : "unknown";
}

/** Token yoki modelni bitta juda kichik so'rov bilan haqiqatan sinash (token berilmasa — hozirgisi) */
export async function probe(model?: string, token?: string): Promise<Check> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 60_000);
  let text = "";
  let ok = false;
  try {
    for await (const m of query({
      prompt: "ok",
      options: {
        model: model ?? process.env.DRAFT_MODEL ?? "claude-haiku-5-5",
        systemPrompt: "Faqat «ok» deb javob ber.",
        tools: [],
        settingSources: [],
        maxTurns: 1,
        persistSession: false,
        abortController: abort,
        env: { ...agentEnv(), ...(token ? { [ENV]: token } : {}) },
      },
    }))
      if (m.type === "result") {
        ok = m.subtype === "success" && !m.is_error;
        text += " " + ((m as any).result ?? "") + " " + ((m as any).errors ?? []).join(" ");
      }
  } catch (e: any) {
    text += " " + String(e?.message ?? e);
  } finally {
    clearTimeout(timer);
  }
  return classify(ok, text);
}

let busy = false;
async function replace(tokens: string[]): Promise<string> {
  if (busy) return "⏳ Oldingi token hali tekshirilyapti. Birozdan keyin qayta yuboring.";
  busy = true;
  try {
    let res: Check = "bad";
    for (const t of tokens) {
      res = await probe(undefined, t);
      if (res === "bad") continue;
      if (res === "unknown") break;
      const at = Date.now();
      await kvSet(KV, { box: seal(t, secret()), at, env: finger(railwayToken) } satisfies Saved);
      use(t, at);
      audit("control", "Claude tokeni almashtirildi", { decision: "telegram" });
      return (
        "✅ Yangi Claude tokeni ishlayapti. Keyingi buyruqdan boshlab shu ishlatiladi, deploydan keyin ham saqlanadi." +
        (res === "limit" ? "\n\n⚠️ Lekin bu akkauntning limiti hozir tugagan — limit yangilanguncha javob bera olmayman." : "")
      );
    }
    audit("control", "Claude tokeni qabul qilinmadi", { decision: "telegram", detail: res });
    return res === "bad"
      ? "❌ Claude bu tokenni qabul qilmadi (noto'g'ri, eskirgan yoki to'liq nusxalanmagan). Eski token o'z joyida qoldi."
      : "⚠️ Tokenni tekshirib bo'lmadi (Claude javob bermadi). Eski token o'z joyida qoldi. Birozdan keyin qayta yuboring.";
  } finally {
    busy = false;
  }
}

export const TOKEN_HINT = "🔑 Claude tokeni ishlamayapti. Yangi tokenni (sk-ant-oat…) botning shaxsiy chatiga yuboring — o'zim almashtiraman.";

/** ENG BIRINCHI handler: tokenli xabar boshqa hech bir modulga (AI, kanallar, jurnal) yetib bormaydi */
export function registerClaudeTokenEarly(bot: Bot, ownerId: number, isRoom: (chatId: number) => boolean) {
  bot.use(async (ctx: Context, next) => {
    const m = ctx.message ?? ctx.editedMessage ?? ctx.channelPost ?? ctx.editedChannelPost;
    const text = m?.text ?? m?.caption ?? "";
    if (!m || !hasSecret(text)) return next();
    const mine = ctx.from?.id === ownerId;
    if (!mine && !isRoom(m.chat.id)) return next(); // begonalar: odatdagi yo'l, tokenga aloqasi yo'q
    const deleted = await ctx.api.deleteMessage(m.chat.id, m.message_id).then(() => true, () => false);
    const warn = deleted ? "" : "\n\n⚠️ Xabaringizni o'chira olmadim — uni o'zingiz o'chiring.";
    const say = (t: string) => quietly(() => ctx.api.sendMessage(ownerId, t + warn)).catch(() => {});
    if (!mine || m.chat.type !== "private")
      return void (await say("🔑 Kanal yoki guruhga kalit yozildi. Token faqat shu shaxsiy chatda qabul qilinadi. Uni boshqalar ko'rgan bo'lsa, yangisini oling."));
    const { tokens, problem } = tokensIn(text);
    if (problem) return void (await say(`❌ ${problem}`));
    await say("🔑 Tokenni oldim, tekshiryapman…");
    // Fonda: tekshiruv 1 daqiqagacha cho'zilishi mumkin, bot boshqa xabarlarni kutib qolmasin
    void replace(tokens).catch((e) => (console.error("claude token:", e), "⚠️ Tokenni saqlab bo'lmadi. Eski token o'z joyida qoldi.")).then(say);
  });
}

/** /token — holat; /token ochir — Railway'dagi tokenga qaytish (egasi filtridan keyin) */
export function registerClaudeTokenOwner(bot: Bot) {
  bot.command("token", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    if (/^o['`‘’ʻ]?chir$/i.test(ctx.match.trim())) {
      await kvSet(KV, null);
      use(railwayToken, 0);
      audit("control", "Botga yuborilgan Claude tokeni o'chirildi", { decision: "telegram" });
      return void (await quietly(() => ctx.reply(railwayToken ? "↩️ O'chirildi. Railway'dagi token ishlatilyapti." : "🗑 O'chirildi. Endi token yo'q — yangisini yuboring.")));
    }
    const src = changedAt
      ? `botga yuborilgan (${tokenChangedAt().toLocaleString("ru-RU", { timeZone: "Asia/Tashkent", dateStyle: "short", timeStyle: "short" })})`
      : process.env[ENV]
        ? "Railway'dagi"
        : "❌ yo'q";
    await quietly(() =>
      ctx.reply(
        `🔑 Claude tokeni: ${src}\n\nAlmashtirish: yangi tokenni (sk-ant-oat01-…) shu chatga yuboring. Xabarni o'chiraman, tekshiraman, ishlasa almashtiraman.\n` +
          "Botga yuborilganini o'chirish: /token ochir"
      )
    );
  });
}
