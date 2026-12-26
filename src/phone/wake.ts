/**
 * «Salom Ares» sozlamalari botdan: /uygotish. Telefonga yuboriladi, holat esa telefonning o'zidan keladi (taxmin emas).
 * Ovozni tanish telefon ichida — serverga uyg'ongandan keyingi buyruqgina keladi.
 */
import { InlineKeyboard, type Bot } from "grammy";
import { kvGet, kvSet } from "../db.js";
import { quietly } from "../chat/context.js";
import { audit } from "../security/audit.js";
import { listVoices, setVoice, synthesize, ttsEnabled, voiceId } from "../jarvis/voice.js";
import { InputFile } from "grammy";

export const PHRASES: Record<string, string> = { salom: "Salom Ares", hey: "Hey Ares", privet: "Privet Ares" };
const SENS = ["juda qattiq", "qattiq", "o'rtacha", "yumshoq", "juda yumshoq"];
export type WakeSet = { rev: number; phrases?: string[]; sens?: number; on?: boolean; locked?: boolean; glow?: boolean; owner?: boolean };
export type WakeState = { phrases: string[]; sens: number; on: boolean; locked: boolean; glow: boolean; owner?: boolean; enrolled: boolean; assistant: boolean; running: boolean; finger: boolean };

type Link = { send(o: unknown): number; wokes?(): { at: number; phrase: string; p: number; heard?: string }[]; states(): { name: string; wake?: WakeState }[] };
let link: Link = { send: () => 0, states: () => [] };
export const linkWake = (l: Link) => void (link = l);
export const wakeSet = () => kvGet<WakeSet | null>("phone_wake", null);

/** O'zgarish: saqlanadi va ulangan telefonlarga darhol boradi; ulanmagani ulanganda oladi */
export async function changeWake(p: Omit<WakeSet, "rev">, via: string) {
  const old = (await wakeSet()) ?? { rev: 0 };
  const v: WakeSet = { ...old, ...p, rev: Math.max(Date.now(), old.rev + 1) };
  if (v.phrases) v.phrases = v.phrases.filter((x) => PHRASES[x]);
  if (!v.phrases?.length) delete v.phrases;
  if (v.sens !== undefined) v.sens = Math.max(0, Math.min(4, Math.round(v.sens)));
  await kvSet("phone_wake", v);
  audit("phone", "Uyg'otish sozlamasi o'zgardi", { decision: via, detail: JSON.stringify(p) });
  return { set: v, sent: link.send({ type: "wake_set", ...v }) };
}

/** Egasining gapidagi iboralar: «salom ares, hey ares va provet ares» → kalitlar; tanilmagani alohida */
export function parsePhrases(t: string) {
  const ids = new Set<string>(), bad: string[] = [];
  for (const raw of t.toLowerCase().replace(/[«»"“”.!?]/g, " ").split(/,|;|\n|\bva\b|\bi\b|(?<=ar[ei]s)\s+/)) {
    const x = raw.replace(/\s+/g, " ").trim();
    if (!x) continue;
    if (/^(salom|salam|salyam|assalom)\w* ar[ei]s$/.test(x)) ids.add("salom");
    else if (/^(h?ey|xey|hay) ar[ei]s$/.test(x)) ids.add("hey");
    else if (/^pr[ioy]vy?[ei]t ar[ei]s$/.test(x)) ids.add("privet");
    else bad.push(x.slice(0, 40));
  }
  return { ids: [...ids], bad };
}

const cur = async () => {
  const st = link.states().find((s) => s.wake);
  const v = await wakeSet();
  const w = st?.wake;
  return { name: st?.name, w, phrases: w?.phrases ?? v?.phrases ?? Object.keys(PHRASES), sens: w?.sens ?? v?.sens ?? 2, on: w?.on ?? v?.on ?? true, locked: w?.locked ?? v?.locked ?? true, glow: w?.glow ?? v?.glow ?? true };
};

async function view() {
  const c = await cur();
  const kb = new InlineKeyboard();
  for (const [k, n] of Object.entries(PHRASES)) kb.text(`${c.phrases.includes(k) ? "✅" : "▫️"} ${n}`, `wk:p:${k}`).row();
  kb.text("➖ Qattiqroq", "wk:s:-1").text("➕ Yumshoqroq", "wk:s:1").row();
  if (c.w?.enrolled) kb.text(`${c.w.owner ? "✅" : "▫️"} Faqat mening ovozim`, "wk:owner").row();
  kb.text(`${c.locked ? "✅" : "▫️"} Qulfda ham`, "wk:locked").text(`${c.glow ? "✅" : "▫️"} Ekran nuri`, "wk:glow").row();
  kb.text(c.on ? "⏸ Tinglashni to'xtatish" : "▶️ Tinglashni yoqish", "wk:on").text("🔊 Ovozi", "wk:v");
  const l = !c.w
    ? ["⚪ Telefon hozir ulanmagan. O'zgartirsangiz, ulanganda qo'llanadi."]
    : [
        `📱 ${c.name}: ${c.w.running ? "tinglayapti" : !c.on ? "to'xtatilgan" : "hozir tinglamayapti"}`,
        c.w.owner ? "Faqat sizning ovozingizga yonadi." : "Kim aytsa ham yonadi.",
        ...(!c.w.assistant ? ["Ilova → Ruxsatlar → «Asosiy yordamchi» ni yoqing: shunda telefon qayta yonganda ham tinglaydi."] : []),
        ...(!c.w.finger ? ["Telefonda barmoq izi yoki PIN yo'q: xavfli amallar bajarilmaydi."] : []),
      ];
  const w = (link.wokes?.() ?? []).map((x) => `${new Date(x.at).toLocaleTimeString("ru-RU", { timeZone: "Asia/Tashkent", hour: "2-digit", minute: "2-digit" })} ${PHRASES[x.phrase] ? `«${PHRASES[x.phrase]}» ${Math.round(x.p * 100)}%` : x.phrase}${x.heard ? `: ${x.heard}` : ""}`);
  if (w.length) l.push("", "Oxirgi yonishlar:", ...w);
  return { text: `🎙 Uyg'otish iborasi\n\n${l.join("\n")}\n\nYonadigan iboralar: ${c.phrases.map((p) => PHRASES[p]).join(", ")}\nSezgirlik: ${SENS[c.sens]}`, kb };
}

export function registerWake(bot: Bot, ownerId: number) {
  bot.command("uygotish", async (ctx) => {
    const t = String(ctx.match ?? "").trim();
    if (t) {
      const { ids, bad } = parsePhrases(t);
      if (bad.length || !ids.length) return void ctx.reply(`Hozircha uchta iborani taniydi: ${Object.values(PHRASES).join(", ")}.${bad.length ? `\nTanilmadi: ${bad.join(", ")}` : ""}`);
      await changeWake({ phrases: ids }, "bot");
    }
    const v = await view();
    await ctx.reply(v.text, { reply_markup: v.kb });
  });
  bot.callbackQuery(/^wk:(p|s|locked|glow|on|owner|v)(?::(.+))?$/, async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    const [, k, a] = ctx.match!;
    if (k === "v") {
      await ctx.answerCallbackQuery();
      const [l, now] = [await listVoices(), await voiceId()];
      if (!l.length) return void ctx.reply("ElevenLabs ulanmagan. Telefon o'z ovozida javob beradi.");
      const kb = new InlineKeyboard();
      l.forEach((x, i) => (kb.text(`${x.id === now ? "✅ " : ""}${x.name}`, `wv:${x.id}`), i % 2 && kb.row()));
      return void ctx.reply("🔊 Qaysi ovozda gapirsin? Bossangiz, namunasini yuboraman.", { reply_markup: kb });
    }
    const c = await cur();
    if (k === "p") {
      const l = c.phrases.includes(a) ? c.phrases.filter((x) => x !== a) : [...c.phrases, a];
      if (!l.length) return ctx.answerCallbackQuery("Kamida bitta ibora qolishi kerak");
      await changeWake({ phrases: l }, "bot");
    } else if (k === "s") {
      const s = Math.max(0, Math.min(4, c.sens + Number(a)));
      if (s === c.sens) return ctx.answerCallbackQuery("Bu eng chekkasi");
      await changeWake({ sens: s }, "bot");
    } else await changeWake({ [k]: k === "owner" ? !c.w?.owner : !c[k as "locked" | "glow" | "on"] }, "bot");
    await ctx.answerCallbackQuery(link.states().length ? "O'zgardi" : "Saqlandi, telefon ulanganda qo'llanadi");
    await new Promise((r) => setTimeout(r, 1600)); // telefon haqiqiy holatini qaytarsin
    const v = await view();
    await quietly(() => ctx.editMessageText(v.text, { reply_markup: v.kb })).catch(() => {});
  });
  bot.callbackQuery(/^wv:([\w-]{8,40})$/, async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    if (!ttsEnabled()) return ctx.answerCallbackQuery("ElevenLabs hozir ishlamayapti (kredit yoki kalit)");
    await ctx.answerCallbackQuery("Namuna tayyorlanyapti");
    try {
      const mp3 = await synthesize("Salom Yusufbek, men Aresman. Endi shu ovozda gapiraman.", { voice: ctx.match![1] });
      await setVoice(ctx.match![1]);
      await ctx.replyWithAudio(new InputFile(mp3, "ares.mp3"), { caption: "Tanlandi." });
    } catch (e: any) {
      await ctx.reply(`Bu ovoz ishlamadi, eskisi qoldi.\n${String(e?.message ?? e).slice(0, 200)}`);
    }
  });
}
