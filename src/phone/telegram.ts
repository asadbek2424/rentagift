/**
 * Telegram: /telefon — ARES Android ilovasini yuklash, ulash kaliti, holat, uzish.
 * Faqat egasi (OWNER filtridan keyin ro'yxatdan o'tadi). Kalit faqat shaxsiy chatda beriladi.
 */
import { InlineKeyboard, type Bot } from "grammy";
import { audit } from "../security/audit.js";
import { InputFile } from "grammy";
import { newPhoneCode, phoneDevices, phoneInfo, revokePhone } from "./hub.js";
import { elevenKeyHint, pauseTts, speechText, synthesize } from "../jarvis/voice.js";

export const PHONE_APK_URL = process.env.PHONE_APK_URL ?? "https://github.com/asadbek2424/rentagift/releases/download/phone-app/ares.apk";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function registerPhoneOwner(bot: Bot) {
  const menu = async () => {
    const list = await phoneDevices().catch(() => []);
    const info = phoneInfo();
    const kb = new InlineKeyboard().text("🔗 Ulash kaliti", "ph:pair").row();
    for (const d of list) kb.text(`⛔ Uzish: ${d.name}`, `ph:rq:${d.id}`).row();
    kb.text("🔊 ElevenLabs'ni tekshirish", "ph:tts").row();
    const lines = list.length
      ? list.map((d) => `${d.online ? "🟢" : "⚪"} <b>${esc(d.name)}</b>${d.online && info?.app ? ` · ilova ${esc(String(info.app))}` : ""}${d.online && info?.battery != null ? ` · 🔋${info.battery}%` : ""}`).join("\n")
      : "Hali telefon ulanmagan.";
    return {
      html:
        `📱 <b>ARES telefonda</b>\n\n${lines}\n\n` +
        `<b>O'rnatish:</b>\n1) Telefonda yuklab oling: <a href="${PHONE_APK_URL}">ares.apk</a>\n` +
        `2) O'rnating (Android «noma'lum manba» deb so'rasa — ruxsat bering)\n` +
        `3) «🔗 Ulash kaliti» tugmasini bosing va kalitni ilovaga qo'ying\n` +
        `4) Ilova so'ragan ruxsatlarni bering (mikrofon, bildirishnomalar, maxsus imkoniyatlar, fayllar, joylashuv)`,
      kb,
    };
  };

  bot.command("telefon", async (ctx) => {
    const m = await menu();
    await ctx.reply(m.html, { parse_mode: "HTML", reply_markup: m.kb, link_preview_options: { is_disabled: true } });
  });

  bot.callbackQuery("ph:pair", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.chat?.type !== "private") return ctx.reply("🔐 Ulash kaliti faqat bot bilan shaxsiy chatda beriladi — u yerda /telefon yozing.");
    const key = newPhoneCode();
    if (!key) return ctx.reply("⚠️ Serverning ochiq manzili (PUBLIC_URL / RAILWAY_PUBLIC_DOMAIN) aniqlanmadi.");
    audit("phone", "Telefon ulash kaliti berildi", { decision: "telegram" });
    await ctx.reply(`🔗 <b>Telefon ulash kaliti</b>\n\n<code>${key}</code>\n\nARES ilovasini oching va shu kalitni qo'ying (nusxa olish uchun ustiga bosing).\n⏳ 10 daqiqa amal qiladi, bir marta ishlaydi. Hech kimga bermang.`, {
      parse_mode: "HTML",
    });
  });

  bot.callbackQuery(/^ph:rq:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply("Bu telefonni ARES'dan uzaymi? Ilova boshqa buyruq olmaydi.", { reply_markup: new InlineKeyboard().text("⛔ Ha, uzish", `ph:rv:${ctx.match[1]}`).text("Bekor", "ph:no") });
  });
  bot.callbackQuery(/^ph:rv:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await revokePhone(Number(ctx.match[1]));
    audit("phone", "Telefon uzildi", { decision: "egasi" });
    await ctx.editMessageText("⛔ Telefon uzildi. Qayta ulash uchun /telefon.");
  });
  // ElevenLabs kalitini sinash: qisqa ovoz yasab yuboradi (~25 kredit)
  bot.callbackQuery("ph:tts", async (ctx) => {
    await ctx.answerCallbackQuery();
    const hint = elevenKeyHint();
    if (!hint) return ctx.reply("🔊 Serverda ELEVENLABS_API_KEY yo'q. Railway → Variables'ga qo'shing (saqlangach server o'zi qayta ishga tushadi).");
    try {
      const mp3 = await synthesize(speechText("Salom! Men ARES. Ovoz ishlayapti."));
      pauseTts(0);
      await ctx.replyWithAudio(new InputFile(mp3, "ares-ovoz.mp3"), { caption: `✅ ElevenLabs ishlayapti (serverdagi kalit: ${hint}).` });
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      const why = /quota|credits/i.test(msg)
        ? "Bu kalitning hisobida kredit tugagan. Agar yangi kalit qo'ygan bo'lsangiz — yuqoridagi oxirgi 4 belgi yangi kalitniki ekanini tekshiring: bo'lmasa Railway hali eski kalit bilan ishlayapti."
        : /401|invalid_api_key|unauthorized/i.test(msg)
          ? "Kalit noto'g'ri yoki o'chirilgan. Yoki kalitda «Text to Speech» ruxsati yo'q (elevenlabs.io → API Keys → tahrirlash)."
          : /voice/i.test(msg)
            ? "Ovoz topilmadi: yangi akkauntda bu ovoz yo'q bo'lishi mumkin — ELEVENLABS_VOICE_ID'ni o'zgartiring yoki o'chiring."
            : "Xatoni o'qib ko'ring.";
      await ctx.reply(`❌ ElevenLabs ishlamadi (serverdagi kalit: ${hint}).\n\nXato: ${msg.slice(0, 300)}\n\n${why}`);
    }
  });

  bot.callbackQuery("ph:no", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.deleteMessage().catch(() => {});
  });
}
