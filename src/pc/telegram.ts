/**
 * Kompyuter agenti — Telegram (faqat egasi):
 *   /kompyuter        — holat, yangi kompyuter ulash, ekran, ish stoli, uzish
 *   /ochish <nima>    — kompyuterda ilova/sayt/hujjat ochish (masalan: /ochish powerpoint)
 *   /ekran            — kompyuter ekranining rasmi
 * Erkin gap bilan ham bo'ladi: "kompyuterimda word och" — Core AI pc_* tool'lari bilan bajaradi.
 */
import { InlineKeyboard, InputFile, type Bot, type Context } from "grammy";
import { publicBase } from "../server.js";
import { audit } from "../security/audit.js";
import { dropDevice, pcInfo, pcOnline } from "./hub.js";
import { listDevices, newPairCode, revokeDevice } from "./store.js";
import { BROWSER_MIN_AGENT, pcList, pcOpen, pcScreenshot } from "./actions.js";

const OWNER_ID = Number(process.env.OWNER_ID);
export const AGENT_URL = process.env.PC_AGENT_URL ?? "https://github.com/asadbek2424/rentagift/releases/download/pc-agent/ares-agent.exe";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const host = () => (publicBase() ?? "").replace(/^https?:\/\//, "");

let lastOnlineNote = 0;
export function makeNotifier(bot: Bot) {
  let offlineSince = Date.now();
  return (online: boolean, device: string) => {
    if (!online) return void (offlineSince = Date.now());
    // tez-tez qayta ulanishda xabar yog'dirmaymiz: 5 daqiqadan ko'p uzilib turgan bo'lsa yoki birinchi marta
    if (Date.now() - offlineSince < 5 * 60_000 && lastOnlineNote) return;
    lastOnlineNote = Date.now();
    void bot.api.sendMessage(OWNER_ID, `💻 <b>${esc(device)}</b> ulandi — buyruq berishingiz mumkin.\nMasalan: <code>/ochish powerpoint</code> yoki «kompyuterimda word och».`, { parse_mode: "HTML" }).catch(() => {});
  };
}

function menuKb() {
  const kb = new InlineKeyboard();
  if (pcOnline()) kb.text("📸 Ekran", "pc:shot").text("📂 Ish stoli", "pc:ls").row();
  kb.text("🔗 Yangi kompyuter ulash", "pc:pair").row();
  kb.text("⛔ Kompyuterni uzish", "pc:devs");
  return kb;
}

const verOld = (v: unknown) => {
  const n = (x: string) => x.split(".").reduce((a, p) => a * 1000 + (Number(p) || 0), 0);
  return n(String(v ?? "0")) < n(BROWSER_MIN_AGENT);
};

async function statusText() {
  const devs = await listDevices();
  const info = pcInfo();
  const line = info
    ? `🟢 <b>Onlayn:</b> ${esc(String(info.device))}${info.os ? ` · ${esc(String(info.os))}` : ""}` +
      (verOld(info.agent) ? `\n⬆️ Agent eski (${esc(String(info.agent ?? "?"))}). Chrome'ni boshqarish uchun <a href="${AGENT_URL}">yangi versiyani</a> yuklab oching — ulanish saqlanadi.` : "")
    : devs.length
      ? `⚪ <b>Oflayn</b> — kompyuterda ARES Agent ishlamayapti (yoki kompyuter o'chiq).\n` +
        `Yoqish: kompyuterda <b>ares-agent.exe</b> ni oching (Yuklanmalar papkasida). Eng yangi versiyani yuklasangiz, Windows yonganda o'zi ishga tushadigan bo'ladi.`
      : `⚪ Hali kompyuter ulanmagan.`;
  return (
    `💻 <b>Kompyuter agenti</b>\n${line}\nUlangan qurilmalar: ${devs.length}\n\n` +
    `<b>Buyruqlar:</b>\n<code>/ochish powerpoint</code> · <code>/ochish https://youtube.com</code> · <code>/ekran</code>\n` +
    `Yoki oddiy gap: «kompyuterimda taqdimot yasab och», «Chrome'da olx.uz'dan iPhone 13 narxlarini qidir», «ish stolimda nima bor?»\n\n` +
    `🛡 Xavfsizlik: ARES kompyuterda faqat ilova, sayt va hujjat ochadi — dastur/skript ishga tushirmaydi, fayl o'chirmaydi.`
  );
}

export function registerPcOwner(bot: Bot) {
  bot.command(["kompyuter", "pc", "komp"], async (ctx) => {
    await ctx.reply(await statusText(), { parse_mode: "HTML", reply_markup: menuKb(), link_preview_options: { is_disabled: true } });
  });

  bot.command(["ochish", "och"], async (ctx) => {
    const t = ctx.match.trim();
    if (!t) return ctx.reply("Nimani ochay? Masalan: /ochish powerpoint · /ochish word · /ochish https://google.com");
    try {
      const r = await pcOpen(t);
      await ctx.reply(`💻 Ochildi: ${r.label}`);
    } catch (e: any) {
      await ctx.reply(`💻 ${e?.message ?? e}`);
    }
  });

  const sendShot = async (ctx: Context) => {
    const s = await pcScreenshot();
    await ctx.replyWithPhoto(new InputFile(Buffer.from(s.data, "base64"), "ekran.jpg"), { caption: `💻 Ekran · ${s.width}×${s.height}` });
  };
  bot.command(["ekran", "screen"], async (ctx) => {
    try {
      await ctx.replyWithChatAction("upload_photo");
      await sendShot(ctx);
    } catch (e: any) {
      await ctx.reply(`💻 ${e?.message ?? e}`);
    }
  });

  bot.callbackQuery("pc:shot", async (ctx) => {
    await ctx.answerCallbackQuery({ text: "Skrinshot olinmoqda…" });
    await sendShot(ctx).catch((e) => ctx.reply(`💻 ${e?.message ?? e}`));
  });

  bot.callbackQuery("pc:ls", async (ctx) => {
    await ctx.answerCallbackQuery();
    try {
      const r = await pcList("desktop");
      const lines = r.entries.slice(0, 40).map((e) => `${e.dir ? "📁" : "📄"} ${esc(e.name)}${e.dir ? "" : ` <i>(${Math.max(1, Math.round(e.size / 1024))} KB)</i>`}`);
      await ctx.reply(`📂 <b>${esc(r.path)}</b>\n${lines.join("\n") || "bo'sh"}${r.entries.length > 40 ? `\n… yana ${r.entries.length - 40} ta` : ""}`, { parse_mode: "HTML" });
    } catch (e: any) {
      await ctx.reply(`💻 ${e?.message ?? e}`);
    }
  });

  bot.callbackQuery("pc:pair", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!host()) return ctx.reply("⚠️ Serverning ochiq manzili (PUBLIC_URL / RAILWAY_PUBLIC_DOMAIN) aniqlanmadi.");
    const code = newPairCode();
    const key = `ARES-${code}@${host()}`;
    audit("pc", "Kompyuter ulash kodi berildi", { decision: "telegram" });
    await ctx.reply(
      `🔗 <b>Yangi kompyuter ulash</b> (Windows)\n\n` +
        `1) Kompyuterda yuklab oling: <a href="${AGENT_URL}">ares-agent.exe</a>\n` +
        `2) Ishga tushiring. Windows «himoya qildi» desa: <b>Подробнее / More info → Выполнить / Run anyway</b>\n` +
        `3) So'raganda shu kalitni qo'ying:\n\n<code>${key}</code>\n\n` +
        `⏳ Kalit 10 daqiqa amal qiladi va bir marta ishlaydi. Hech kimga bermang.`,
      { parse_mode: "HTML", link_preview_options: { is_disabled: true } }
    );
  });

  bot.callbackQuery("pc:devs", async (ctx) => {
    await ctx.answerCallbackQuery();
    const devs = await listDevices();
    if (!devs.length) return ctx.reply("Ulangan kompyuter yo'q.");
    const kb = new InlineKeyboard();
    for (const d of devs) kb.text(`⛔ ${d.name} (#${d.id})`, `pc:rv:${d.id}`).row();
    await ctx.reply("Qaysi kompyuterni uzamiz? (u boshqa buyruq ololmaydi; qayta ulash uchun yangi kalit kerak)", { reply_markup: kb });
  });

  bot.callbackQuery(/^pc:rv:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match![1]);
    await revokeDevice(id);
    dropDevice(id);
    audit("pc", "Kompyuter uzildi", { target: `#${id}`, decision: "telegram" });
    await ctx.answerCallbackQuery({ text: "Uzildi" });
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard().text(`⛔ #${id} uzildi`, "noop") }).catch(() => {});
  });
}
