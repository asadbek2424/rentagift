/**
 * TO'LIQ REJIM va MODEL TANLASH — /model, /rejim
 *  - "toliq" (standart): tanlangan model Claude Code'ning to'liq imkoniyati bilan ishni O'ZI bajaradi — internet, terminal, kod,
 *    fayllar, brauzer, Telegram, telefon, kompyuter. Majburiy reja va majburiy topshirish yo'q; subagentlar — faqat foydali bo'lsa.
 *  - "jamoa": eski tartib (reja → mutaxassis agentlar → tekshiruv).
 * Faqat egasining suhbatlariga (Telegram, dashboard chat, telefon) tegishli. Kod kanali, workflow va ONG o'z tartibida qoladi.
 * Ruxsatlar (permissions.ts, autonomy.ts) ikkala rejimda bir xil.
 */
import { InlineKeyboard, type Bot } from "grammy";
import { kvGet, kvSet } from "./db.js";
import { audit } from "./security/audit.js";
import { probe } from "./claude-token.js";
import { quietly } from "./chat/context.js";

export const MODELS = [
  { id: "claude-opus-5-6", name: "Opus 5.6", note: "kuchli: kod va katta ishlar" },
  { id: "claude-sonnet-5-6", name: "Sonnet 5.6", note: "tez va aqlli, limitni kamroq yeydi" },
  { id: "claude-haiku-5-5", name: "Haiku 5.5", note: "eng tez, eng tejamkor" },
  { id: "claude-fable-5-2", name: "Fable 5.2", note: "eng kuchli, limitni eng ko'p yeydi" },
  { id: "claude-opus-5-5", name: "Opus 5.5", note: "oldingi Opus" },
  { id: "claude-sonnet-5-5", name: "Sonnet 5.5", note: "oldingi Sonnet" },
] as const;
export const EFFORTS = [
  { id: "low", name: "Tez" },
  { id: "medium", name: "O'rta" },
  { id: "high", name: "Chuqur" },
  { id: "max", name: "Maksimal" },
] as const;
type Effort = (typeof EFFORTS)[number]["id"];
type Mode = "toliq" | "jamoa";
type State = { mode: Mode; model: string | null; effort: Effort | null };

const KV = "core_mode";
let state: State = { mode: "toliq", model: null, effort: null };
export async function initCoreMode() {
  const s = await kvGet<Partial<State> | null>(KV, null);
  state = {
    mode: s?.mode === "jamoa" ? "jamoa" : "toliq",
    model: MODELS.some((m) => m.id === s?.model) ? s!.model! : null,
    effort: EFFORTS.some((e) => e.id === s?.effort) ? s!.effort! : null,
  };
}
const save = (p: Partial<State>) => kvSet(KV, (state = { ...state, ...p }));

export const fullMode = () => state.mode === "toliq";
export const pickedModel = () => state.model;
/** query() uchun model va fikrlash chuqurligi: egasi tanlagani → Railway'dagi → standart */
/** voice: telefonda ovozda kutib turibdi — egasi chuqurlikni tanlamagan bo'lsa, tez javob */
export function modelOptions(voice = false): { model?: string; effort: any } {
  const model = state.model || process.env.ARES_MODEL;
  return { ...(model ? { model } : {}), effort: state.effort || process.env.ARES_EFFORT || (voice ? "low" : state.mode === "toliq" ? "medium" : "high") };
}

const nameOf = (id: string | null) => MODELS.find((m) => m.id === id)?.name ?? (process.env.ARES_MODEL || "standart (Claude o'zi tanlaydi)");
function panel() {
  const kb = new InlineKeyboard();
  MODELS.forEach((m, i) => {
    kb.text(`${state.model === m.id ? "✅ " : ""}${m.name}`, `cm:m:${m.id}`);
    if (i % 2) kb.row();
  });
  for (const e of EFFORTS) kb.text(`${modelOptions().effort === e.id ? "✅ " : ""}${e.name}`, `cm:e:${e.id}`);
  kb.row();
  kb.text(`${fullMode() ? "✅ " : ""}To'liq rejim`, "cm:r:toliq").text(`${fullMode() ? "" : "✅ "}Jamoa rejimi`, "cm:r:jamoa");
  const text =
    `🧠 Model: ${nameOf(state.model)}\n💭 Fikrlash: ${EFFORTS.find((e) => e.id === modelOptions().effort)?.name ?? modelOptions().effort}\n` +
    `⚙️ Rejim: ${fullMode() ? "To'liq — tanlangan model hammasini o'zi qiladi" : "Jamoa — reja va mutaxassis agentlar"}\n\n` +
    MODELS.map((m) => `• ${m.name} — ${m.note}`).join("\n") +
    "\n\nKuchli model va chuqur fikrlash obuna limitini tezroq tugatadi.";
  return { text, kb };
}

export function registerCoreMode(bot: Bot, ownerId: number) {
  bot.command(["model", "rejim"], async (ctx) => {
    const p = panel();
    await quietly(() => ctx.reply(p.text, { reply_markup: p.kb }));
  });
  bot.callbackQuery(/^cm:([mer]):([\w-]+)$/, async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    const [, kind, v] = ctx.match!;
    const redraw = async () => {
      const p = panel();
      await ctx.editMessageText(p.text, { reply_markup: p.kb }).catch(() => {});
    };
    if (kind === "e" && EFFORTS.some((e) => e.id === v)) await save({ effort: v as Effort });
    else if (kind === "r" && (v === "toliq" || v === "jamoa")) await save({ mode: v });
    else if (kind === "m" && MODELS.some((m) => m.id === v)) {
      if (v === state.model) return ctx.answerCallbackQuery("Shu model tanlangan");
      await ctx.answerCallbackQuery(`${nameOf(v)} tekshirilyapti…`);
      // Obunada yo'q model tanlanib, bot javobsiz qolmasin: avval bitta kichik so'rov. Fonda — bot boshqa xabarlarni kutib qolmasin
      void (async () => {
        const r = await probe(v);
        if (r === "ok" || r === "limit") {
          await save({ model: v });
          audit("control", `Model tanlandi: ${v}`, { decision: "telegram" });
          await redraw();
          if (r === "limit") await quietly(() => ctx.reply(`⚠️ ${nameOf(v)} tanlandi, lekin uning limiti hozir tugagan. Boshqasini tanlashingiz mumkin: /model`));
        } else
          await quietly(() =>
            ctx.reply(`❌ ${nameOf(v)} hozir ishlamadi${r === "bad" ? " (obunangizda ochiq emas yoki token eskirgan — /token)" : ""}. Eski model qoldi: ${nameOf(state.model)}.`)
          );
      })().catch((e) => console.error("model:", e));
      return;
    }
    await ctx.answerCallbackQuery("Saqlandi");
    await redraw();
  });
}
