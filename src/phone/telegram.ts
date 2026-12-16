/**
 * Telegram: /telefon — ARES Android ilovasini yuklash, ulash kaliti, holat, uzish.
 * Faqat egasi (OWNER filtridan keyin ro'yxatdan o'tadi). Kalit faqat shaxsiy chatda beriladi.
 */
import { InlineKeyboard, type Bot } from "grammy";
import { audit } from "../security/audit.js";
import { newPhoneCode, phoneDevices, phoneInfo, revokePhone } from "./hub.js";

export const PHONE_APK_URL = process.env.PHONE_APK_URL ?? "https://github.com/asadbek2424/rentagift/releases/download/phone-app/ares.apk";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function registerPhoneOwner(bot: Bot) {
  const menu = async () => {
    const list = await phoneDevices().catch(() => []);
    const info = phoneInfo();
    const kb = new InlineKeyboard().text("🔗 Ulash kaliti", "ph:pair").row();
    for (const d of list) kb.text(`⛔ Uzish: ${d.name}`, `ph:rq:${d.id}`).row();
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
  bot.callbackQuery("ph:no", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.deleteMessage().catch(() => {});
  });
}
