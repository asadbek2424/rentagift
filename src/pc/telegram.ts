/**
 * Kompyuter agenti — Telegram (faqat egasi):
 *   /kompyuter        — holat, yangi kompyuter ulash, ekran, ish stoli, uzish
 *   /ochish <nima>    — kompyuterda ilova/sayt/hujjat ochish (masalan: /ochish powerpoint)
 *   /ekran            — kompyuter ekranining rasmi
 *   /seyf sayt login parol — parolni KOMPYUTERDAGI seyfga (xabar darhol o'chiriladi); /seyflar; /seyf_ochir sayt
 *   (/parol — bu boshqa: dashboard paroli, index.ts'da)
 * Erkin gap bilan ham bo'ladi: "kompyuterimda word och" — Core AI pc_* tool'lari bilan bajaradi.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InlineKeyboard, InputFile, type Bot, type Context } from "grammy";
import { publicBase } from "../server.js";
import { postToRoom, roomIsPrivate, roomOf, setRoomIntro } from "../rooms.js";
import { downloadTelegramFile } from "../jarvis/files.js";
import { kvGet, kvSet } from "../db.js";
import { audit } from "../security/audit.js";
import { deviceFromText, dropDevice, findDevice, pcCommand, pcDevices, pcOnline, pcTargetName, refreshDevices, renamedDevice, setDefaultDevice, AGENT_LATEST } from "./hub.js";
import { newPairCode, renameDevice, revokeDevice, newFleetCode, clearFleetCode, fleetCodeInfo } from "./store.js";
import { pcList, pcOpen, pcScreenshot, pcVaultDel, pcVaultList, pcVaultSet, pcLock, pcPower, pcAdminStatus, pcAdminEnable, pcAdminDisable, pcSetWallpaper, type PowerAction } from "./actions.js";
import { FIX_KINDS, pcAnalyze, pcFix, pcFixAll, summaryText, type FixKind } from "./diag.js";

const OWNER_ID = Number(process.env.OWNER_ID);
export const AGENT_URL = process.env.PC_AGENT_URL ?? "https://github.com/asadbek2424/rentagift/releases/download/pc-agent/ares-agent.exe";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const host = () => (publicBase() ?? "").replace(/^https?:\/\//, "");

// ---------------------------------------------------------------- yoqish/o'chish xabarlari
// Egaga xabar: kompyuter yondi 🟢 / o'chdi ⚪. Qisqa uzilish (yangilanish, tarmoq) spam bermasligi uchun:
//  - o'chish xabari 90 soniya kutadi; shu vaqtda qayta ulansa — yuborilmaydi.
//  - online bo'lsa kutayotgan "o'chdi" bekor qilinadi.
const OFFLINE_DELAY = 90_000;
const shownOnline = new Map<string, boolean>(); // egaga oxirgi ko'rsatilgan holat
const offTimer = new Map<string, ReturnType<typeof setTimeout>>();
let powerNotify = true;
void kvGet<boolean>("pc:notify_power", true).then((v) => (powerNotify = v !== false)).catch(() => {}); // birinchi ishga tushishda jadval hali yo'q
export function pcPowerNotify() {
  return powerNotify;
}
export async function setPcPowerNotify(on: boolean) {
  powerNotify = on;
  await kvSet("pc:notify_power", on);
}
export function makeNotifier(bot: Bot) {
  const send = (html: string) => void postToRoom("pc", html).then((ok) => (ok ? undefined : bot.api.sendMessage(OWNER_ID, html, { parse_mode: "HTML" }).catch(() => {})));
  return (online: boolean, device: string) => {
    const t = offTimer.get(device);
    if (t) {
      clearTimeout(t);
      offTimer.delete(device);
    }
    if (online) {
      if (shownOnline.get(device) === true) return; // allaqachon yoniq deb ko'rsatilgan
      const first = !shownOnline.has(device);
      shownOnline.set(device, true);
      if (first)
        send(`💻 <b>${esc(device)}</b> ulandi — buyruq berishingiz mumkin.\nMasalan: «${esc(device)}da word och» yoki <code>/ochish ${esc(device.toLowerCase())} powerpoint</code>`);
      else if (powerNotify) send(`🟢 <b>${esc(device)}</b> yondi.`);
    } else {
      if (shownOnline.get(device) === false) return; // allaqachon o'chiq deb ko'rsatilgan
      offTimer.set(
        device,
        setTimeout(() => {
          offTimer.delete(device);
          shownOnline.set(device, false);
          if (powerNotify) send(`⚪ <b>${esc(device)}</b> o'chdi (oflayn).`);
        }, OFFLINE_DELAY)
      );
    }
  };
}
/** Yangi kompyuter ulanganda — darhol nom berish */
export function makePairedNotifier(bot: Bot) {
  return (id: number, host: string) => {
    const html = `🆕 Yangi kompyuter ulandi: <b>${esc(host)}</b>\nUnga nom bering — keyin «Noutbukda word och» deb buyruq berasiz:`;
    void postToRoom("pc", html, nameKb(id)).then((ok) =>
      ok ? undefined : bot.api.sendMessage(OWNER_ID, html, { parse_mode: "HTML", reply_markup: nameKb(id) }).catch(() => {})
    );
  };
}
const nameKb = (id: number) =>
  new InlineKeyboard()
    .text("🏠 Uy", `pc:qn:${id}:Uy`)
    .text("💻 Noutbuk", `pc:qn:${id}:Noutbuk`)
    .row()
    .text("🏢 Ish", `pc:qn:${id}:Ish`)
    .text("✏️ Boshqa nom", `pc:nm:${id}`);

function menuKb() {
  const kb = new InlineKeyboard();
  if (pcOnline()) kb.text("📸 Ekran", "pc:shot").text("📂 Ish stoli", "pc:ls").row();
  kb.text("🔗 Yangi kompyuter ulash", "pc:pair").row();
  kb.text("👥 Umumiy kod (ko'p kompyuter)", "pc:fleet").row();
  kb.text("⚙️ Kompyuterlar (nom, asosiy, uzish)", "pc:devs").row();
  kb.text("🔄 Holat", "pc:st");
  return kb;
}

const verOld = (v: unknown) => {
  const n = (x: string) => x.split(".").reduce((a, p) => a * 1000 + (Number(p) || 0), 0);
  return n(String(v ?? "0")) < n("1.3.0"); // 1.3.0 dan oldingilar o'zi yangilana olmaydi
};
const ago = (d: Date | string | null) => {
  if (!d) return "hech qachon";
  const m = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  return m < 1 ? "hozirgina" : m < 60 ? `${m} daqiqa oldin` : m < 48 * 60 ? `${Math.round(m / 60)} soat oldin` : `${Math.round(m / 1440)} kun oldin`;
};

async function statusText() {
  await refreshDevices();
  const devs = pcDevices();
  const lines = devs.map((d) => {
    const head = `${d.online ? "🟢" : "⚪"} <b>${esc(d.name)}</b>${d.default ? " ⭐" : ""}${d.info?.os ? ` · ${esc(String(d.info.os))}` : ""}`;
    const tail = d.online
      ? verOld(d.info?.agent)
        ? `\n   ⬆️ Agent eski (${esc(String(d.info?.agent ?? "?"))}) — <a href="${AGENT_URL}">yangisini</a> bir marta yuklab oching (1.3.0 dan boshlab o'zi yangilanadi)`
        : ""
      : ` — oflayn, oxirgi marta: ${ago(d.last_seen)}`;
    return head + tail;
  });
  const body = devs.length
    ? lines.join("\n") +
      (devs.some((d) => !d.online)
        ? `\n\n<i>Oflayn kompyuter: o'chiq, uyqu rejimida yoki ARES Agent to'xtagan. Qayta yoqish: kompyuterda <b>ares-agent.exe</b> ni oching — 1.3.1 dan boshlab o'zi orqa fonga o'tadi, oynani yopsangiz ham ishlaydi.</i>`
        : "") +
      (devs.length > 1 ? `\n⭐ — asosiy: nom aytilmagan buyruqlar shunga boradi.` : "") +
      `\n🔔 Yoqish/o'chish xabarlari: <b>${powerNotify ? "yoniq" : "o'chiq"}</b> — /xabar`
    : `⚪ Hali kompyuter ulanmagan.`;
  return (
    `💻 <b>Kompyuterlar</b>\n${body}\n\n` +
    `<b>Buyruqlar:</b>\n<code>/ochish powerpoint</code> · <code>/ochish noutbuk word</code> · <code>/ekran</code> · <code>/ekran uy</code>\n` +
    `Yoki oddiy gap: «Noutbukda taqdimot yasab och», «Uydagi kompyuterda Chrome'da olx.uz'dan iPhone 13 qidir», «ish stolimda nima bor?»\n\n` +
    `🛡 Xavfsizlik: ARES faqat ilova, sayt va hujjat ochadi — dastur/skript ishga tushirmaydi, fayl o'chirmaydi.`
  );
}

/** "/ochish noutbuk word" → { device: "Noutbuk", rest: "word" } (birinchi so'z kompyuter nomi bo'lsa) */
function splitDevice(t: string): { device: string | null; rest: string } {
  const m = t.trim().match(/^(\S+)\s+([\s\S]+)$/);
  if (m) {
    const d = deviceFromText(m[1]);
    if (d) return { device: d.name, rest: m[2].trim() };
  }
  const only = t.trim() ? deviceFromText(t.trim()) : null;
  if (only && only.name.toLowerCase().length >= t.trim().length - 6) return { device: only.name, rest: "" };
  return { device: null, rest: t.trim() };
}

const renaming = new Map<number, { id: number; exp: number }>(); // chat → qaysi kompyuterga nom kutilyapti

/** Kompyuter kanali ochilganda tepaga qadab qo'yiladigan panel */
setRoomIntro("pc", async () => ({
  html:
    `💻 <b>ARES · Kompyuter kanali</b>\n\n` +
    `Shu yerga oddiy gap yozing — kompyuteringizda bajaraman:\n` +
    `• «Noutbukda word och» · «Uyda Chrome'da olx.uz'dan iPhone 13 qidir»\n• «Taqdimot yasab kompyuterimda och» · «Ish stolimda nima bor?»\n\n` +
    `<b>Buyruqlar:</b> <code>/ochish noutbuk powerpoint</code> · <code>/ekran uy</code> · <code>/kompyuter</code>\n` +
    `Ovozli xabar ham bo'ladi.\n\n` +
    `Pastdagi tugmalar: holat, ekran, yangi kompyuter ulash, nom berish, asosiy qilish, uzish.`,
  kb: menuKb(),
}));

export function registerPcOwner(bot: Bot) {
  bot.command(["kompyuter", "pc", "komp"], async (ctx) => {
    await ctx.reply(await statusText(), { parse_mode: "HTML", reply_markup: menuKb(), link_preview_options: { is_disabled: true } });
  });

  // --- Fon rasmini o'zgartirish ---
  const wpWait = new Map<number, { device: string | null; exp: number }>();
  async function applyWallpaper(ctx: any, fileId: string, device: string | null) {
    const name = pcTargetName(device);
    if (!name) return ctx.reply("🖼 Kompyuter oflayn yoki ulanmagan.");
    const wait = await ctx.reply(`🖼 «${esc(name)}» fon rasmi o'rnatilmoqda…`);
    try {
      const buf = await downloadTelegramFile(bot as any, fileId);
      const tmp = path.join(os.tmpdir(), `ares-wp-${Date.now()}.jpg`);
      fs.writeFileSync(tmp, buf);
      try {
        const r = await pcSetWallpaper(tmp, device);
        audit("pc", "Fon rasmi o'zgartirildi", { target: r.device, decision: "telegram" });
        await ctx.api.deleteMessage(wait.chat.id, wait.message_id).catch(() => {});
        await ctx.reply(`🖼 Fon rasmi o'rnatildi${r.device ? ` («${esc(r.device)}»)` : ""}.`);
      } finally {
        try { fs.unlinkSync(tmp); } catch {}
      }
    } catch (e: any) {
      await ctx.api.deleteMessage(wait.chat.id, wait.message_id).catch(() => {});
      await ctx.reply(`🖼 ${esc(String(e?.message ?? e))}`);
    }
  }
  bot.command(["fon", "wallpaper", "oboy"], async (ctx) => {
    const { device } = splitDevice(String(ctx.match ?? ""));
    const name = pcTargetName(device);
    if (!name) return ctx.reply("🖼 Kompyuter oflayn yoki ulanmagan.");
    // rasm shu xabarга javob bo'lsa — darhol; aks holda rasm so'raymiz
    const photo = (ctx.message as any)?.reply_to_message?.photo;
    if (photo && photo.length) return applyWallpaper(ctx, photo[photo.length - 1].file_id, device);
    wpWait.set(ctx.chat!.id, { device, exp: Date.now() + 5 * 60_000 });
    await ctx.reply(`🖼 «${esc(name)}» uchun fon rasmini yuboring (5 daqiqa ichida).`);
  });
  // Oddiy gap: «fonni o'zgartir», «noutbukda fon rasmini almashtir» — rasm so'raydi
  bot.hears(/\bfon\b.{0,20}(o'zgartir|almashtir|qo'?y|yangila|rasm)|\brasm.{0,12}\bfon\b|wallpaper/i, async (ctx) => {
    const dev = deviceFromText(ctx.message?.text ?? "")?.name ?? null;
    const nm = pcTargetName(dev);
    if (!nm) return ctx.reply("🖼 Kompyuter oflayn yoki ulanmagan.");
    wpWait.set(ctx.chat!.id, { device: dev, exp: Date.now() + 5 * 60_000 });
    await ctx.reply(`🖼 «${esc(nm)}» uchun fon rasmini yuboring (5 daqiqa ichida).`);
  });
  bot.on("message:photo", async (ctx, next) => {
    if (ctx.chat.type !== "private" && !roomOf(ctx.chat.id)) return;
    const w = wpWait.get(ctx.chat.id);
    const cap = String(ctx.message.caption ?? "").toLowerCase();
    let device: string | null = null;
    if (w && w.exp > Date.now()) {
      device = w.device;
      wpWait.delete(ctx.chat.id);
    } else if (/\bfon\b|wallpaper|oboy|workstol|рабочий стол|обои/.test(cap)) {
      device = splitDevice(cap).device;
    } else return next(); // fon niyati yo'q — boshqa rasmlarга tegmaymiz
    const photo = ctx.message.photo[ctx.message.photo.length - 1];
    await applyWallpaper(ctx, photo.file_id, device);
  });

  // Kompyuter yoqildi/o'chirildi xabarlarini yoqish/o'chirish
  bot.command(["xabar", "xabarlar", "notify"], async (ctx) => {
    const arg = String(ctx.match ?? "").trim().toLowerCase();
    const on = arg ? ["yoq", "on", "ha", "yoniq", "1"].includes(arg) : !pcPowerNotify();
    await setPcPowerNotify(on);
    await ctx.reply(
      on
        ? "🔔 Yoqildi. Endi kompyuter yonsa «🟢 … yondi», o'chsa «⚪ … o'chdi» deb xabar beraman (qisqa uzilishlarda emas)."
        : "🔕 O'chirildi. Kompyuter yonib-o'chganida endi xabar bermayman. Qayta yoqish: /xabar yoq"
    );
  });

  // 🔐 Parollar seyfi: parol serverda saqlanmaydi va AI'ga berilmaydi — to'g'ridan-to'g'ri kompyuterdagi agentga
  bot.command(["seyf", "safe"], async (ctx) => {
    const m = ctx.message ?? (ctx as any).channelPost;
    const raw = String(ctx.match ?? "");
    // avval xabarni o'chiramiz — parol chatda qolmasin
    const deleted = await ctx.api.deleteMessage(ctx.chat!.id, m.message_id).then(() => true, () => false);
    const warnDel = deleted ? "" : "\n⚠️ Xabaringizni o'chira olmadim — uni o'zingiz o'chiring.";
    const { device, rest } = splitDevice(raw);
    const p = rest.match(/^(\S+)\s+(\S+)\s+(.+)$/s) ?? rest.match(/^(\S+)\s+(\S+)$/);
    if (!p)
      return ctx.reply(
        "🔐 Yozilishi: <code>/seyf sayt login parol</code>\nMasalan: <code>/seyf repoly.pro yusufbe MeningParolim</code>\nLogin kerak bo'lmasa: <code>/seyf repoly.pro parol</code>\n" +
          "Bir nechta kompyuter bo'lsa: <code>/seyf noutbuk sayt login parol</code>\n\n" +
          "Parol faqat kompyuteringizda shifrlanib saqlanadi (serverda ham, AI'da ham bo'lmaydi). Xabar darhol o'chiriladi." + warnDel,
        { parse_mode: "HTML" }
      );
    const [site, user, pass] = p[3] ? [p[1], p[2], p[3].trim()] : [p[1], "", p[2]];
    try {
      const r = await pcVaultSet(site, user, pass, device);
      audit("pc", "Parol kompyuter seyfiga saqlandi", { target: r.site, decision: "telegram" });
      await ctx.reply(
        `🔐 <b>${esc(r.site)}</b> saqlandi${r.device ? ` — «${esc(r.device)}» kompyuterida` : ""} (login: ${esc(r.user || "—")}).\n` +
          `Endi: «chrome'da ${esc(r.site)} ga kir» desangiz — ARES o'zi kiradi.` + warnDel,
        { parse_mode: "HTML" }
      );
    } catch (e: any) {
      await ctx.reply(`🔐 Saqlanmadi: ${esc(String(e?.message ?? e))}${warnDel}`, { parse_mode: "HTML" });
    }
  });
  bot.command(["seyflar", "parollar"], async (ctx) => {
    const { device } = splitDevice(String(ctx.match ?? ""));
    try {
      const r = await pcVaultList(device);
      await ctx.reply(
        r.sites.length
          ? `🔐 Seyfdagi saytlar (${esc(pcTargetName(device) ?? "")}):\n` + r.sites.map((x) => `• ${esc(x.site)} — ${esc(x.user || "—")}`).join("\n") + "\n\nO'chirish: /seyf_ochir sayt"
          : "🔐 Seyf bo'sh. Qo'shish: /seyf sayt login parol",
        { parse_mode: "HTML" }
      );
    } catch (e: any) {
      await ctx.reply(`🔐 ${esc(String(e?.message ?? e))}`, { parse_mode: "HTML" });
    }
  });
  bot.command(["seyf_ochir", "parol_ochir"], async (ctx) => {
    const { device, rest } = splitDevice(String(ctx.match ?? ""));
    if (!rest) return ctx.reply("Qaysi sayt? Masalan: /seyf_ochir repoly.pro");
    try {
      const r = await pcVaultDel(rest.split(/\s+/)[0], device);
      audit("pc", "Parol kompyuter seyfidan o'chirildi", { target: r.site, decision: "telegram" });
      await ctx.reply(`🔐 ${r.site} seyfdan o'chirildi.`);
    } catch (e: any) {
      await ctx.reply(`🔐 ${e?.message ?? e}`);
    }
  });

  // /tahlil [kompyuter] — kompyuterni to'liq tekshirish (faqat o'qiydi) + tuzatish tugmalari
  bot.command(["tahlil", "diagnostika", "tekshir"], async (ctx) => {
    const { device } = splitDevice(String(ctx.match ?? ""));
    const name = pcTargetName(device);
    if (!name) return ctx.reply("🔍 Kompyuter oflayn yoki ulanmagan. /kompyuter → holat.");
    const wait = await ctx.reply(`🔍 «${name}» tahlil qilinmoqda (1–3 daqiqa)… Faqat o'qiladi, fayllarga tegilmaydi.`);
    try {
      const a = await pcAnalyze(device);
      audit("pc", "Kompyuter tahlil qilindi", { target: a.device, decision: "telegram" });
      const id = findDevice(a.device)?.id ?? 0;
      const kinds = [...new Set(a.issues.map((i) => i.fix).filter(Boolean))] as FixKind[];
      const kb = new InlineKeyboard();
      if (kinds.length) kb.text("🛠 Hammasini tuzat", `pc:fixall:${id}`).row();
      kinds.slice(0, 8).forEach((k, i) => {
        kb.text(`🛠 ${FIX_KINDS[k].split(" (")[0].split(" — ")[0]}`, `pc:fix:${k}:${id}`);
        if (i % 2 === 1) kb.row();
      });
      await ctx.api.deleteMessage(wait.chat.id, wait.message_id).catch(() => {});
      await ctx.reply(summaryText(a).slice(0, 3900) + (kinds.length ? "\n\nTugmani bossangiz — o'sha tuzatish bajariladi:" : "\n\nBatafsil tahlil: Chat'da «kompyuterni tahlil qil» deb yozing."), {
        reply_markup: kinds.length ? kb : undefined,
      });
    } catch (e: any) {
      await ctx.api.deleteMessage(wait.chat.id, wait.message_id).catch(() => {});
      await ctx.reply(`🔍 Tahlil bo'lmadi: ${e?.message ?? e}`);
    }
  });
  bot.callbackQuery(/^pc:fix:([a-z_]+):(\d+)$/, async (ctx) => {
    const kind = ctx.match[1] as FixKind;
    const dev = Number(ctx.match[2]) ? String(ctx.match[2]) : null;
    if (!(kind in FIX_KINDS)) return ctx.answerCallbackQuery({ text: "Noma'lum tuzatish" });
    await ctx.answerCallbackQuery({ text: "🛠 Bajarilmoqda…" });
    try {
      const r = await pcFix(kind, dev);
      audit("pc", `Tuzatish: ${r.title}`, { target: r.device, decision: "telegram" });
      await ctx.reply(`🛠 ${r.title}${r.device ? ` («${r.device}»)` : ""}: ${r.result}`);
    } catch (e: any) {
      await ctx.reply(`🛠 ${FIX_KINDS[kind].split(" (")[0]}: ${e?.message ?? e}`);
    }
  });

  bot.callbackQuery(/^pc:fixall:(\d+)$/, async (ctx) => {
    const dev = Number(ctx.match[1]) ? String(ctx.match[1]) : null;
    await ctx.answerCallbackQuery({ text: "🛠 To'liq tuzatish boshlandi…" });
    const wait = await ctx.reply("🛠 Tahlil qilib, muammolarni tuzatyapman… (bir necha daqiqa)");
    try {
      const r = await pcFixAll(dev);
      audit("pc", "To'liq tuzatish", { target: r.device, decision: "telegram" });
      const L = [`🛠 To'liq tuzatish — «${esc(r.device)}»: ${r.analyzed} ta topilma.`];
      if (r.done.length) L.push(`\n✅ Bajarildi:\n${r.done.map((x) => `• ${esc(x)}`).join("\n")}`);
      if (r.failed.length) L.push(`\n⚠️ Bajarilmadi:\n${r.failed.map((x) => `• ${esc(x)}`).join("\n")}`);
      if (r.manual.length) L.push(`\n🔧 Qo'lda hal qilinadi:\n${r.manual.map((x) => `• ${esc(x)}`).join("\n")}`);
      await ctx.api.deleteMessage(wait.chat.id, wait.message_id).catch(() => {});
      await ctx.reply(L.join("\n").slice(0, 3900), { parse_mode: "HTML" });
    } catch (e: any) {
      await ctx.api.deleteMessage(wait.chat.id, wait.message_id).catch(() => {});
      await ctx.reply(`🛠 Tuzatib bo'lmadi: ${esc(String(e?.message ?? e))}`);
    }
  });
  bot.command(["tuzat", "fixall"], async (ctx) => {
    const { device } = splitDevice(String(ctx.match ?? ""));
    const name = pcTargetName(device);
    if (!name) return ctx.reply("🛠 Kompyuter oflayn yoki ulanmagan.");
    const wait = await ctx.reply(`🛠 «${esc(name)}» tahlil qilinib, tuzatilmoqda…`);
    try {
      const r = await pcFixAll(device);
      audit("pc", "To'liq tuzatish", { target: r.device, decision: "telegram" });
      const L = [`🛠 To'liq tuzatish — «${esc(r.device)}»: ${r.analyzed} ta topilma.`];
      if (r.done.length) L.push(`\n✅ Bajarildi:\n${r.done.map((x) => `• ${esc(x)}`).join("\n")}`);
      if (r.failed.length) L.push(`\n⚠️ Bajarilmadi:\n${r.failed.map((x) => `• ${esc(x)}`).join("\n")}`);
      if (r.manual.length) L.push(`\n🔧 Qo'lda hal qilinadi:\n${r.manual.map((x) => `• ${esc(x)}`).join("\n")}`);
      await ctx.api.deleteMessage(wait.chat.id, wait.message_id).catch(() => {});
      await ctx.reply(L.join("\n").slice(0, 3900), { parse_mode: "HTML" });
    } catch (e: any) {
      await ctx.api.deleteMessage(wait.chat.id, wait.message_id).catch(() => {});
      await ctx.reply(`🛠 ${esc(String(e?.message ?? e))}`);
    }
  });
  bot.command(["admin"], async (ctx) => {
    const { device, rest } = splitDevice(String(ctx.match ?? ""));
    const arg = rest.trim().toLowerCase();
    try {
      if (["yoq", "on", "enable", "ha"].includes(arg)) {
        const r = await pcAdminEnable(device);
        audit("pc", "Admin rejim yoqildi", { target: r.device, decision: "telegram" });
        return ctx.reply(r.prompted ? `🛡 ${esc(String(r.note))}` : `🛡 Admin rejim yoqildi${r.device ? ` («${esc(r.device)}»)` : ""}.`);
      }
      if (["och", "off", "disable", "yoq'q"].includes(arg)) {
        const r = await pcAdminDisable(device);
        return ctx.reply(`🛡 Admin rejim o'chirildi${r.device ? ` («${esc(r.device)}»)` : ""}.`);
      }
      const r = await pcAdminStatus(device);
      return ctx.reply(
        `🛡 Admin rejim: ${r.admin ? "✅ hozir admin huquqida" : "oddiy huquqda"}${r.task ? " · avtoyuklash admin task orqali" : ""}.
` +
          "Yoqish: /admin yoq — tuzatishlar har safar UAC so'ramaydi (bir marta kompyuterda «Ha», keyin qayta ishga tushirish). O'chirish: /admin och"
      );
    } catch (e: any) {
      await ctx.reply(`🛡 ${esc(String(e?.message ?? e))}`);
    }
  });

  // /ochir [kompyuter] — o'chirish; /qaytayoq — qayta yoqish; /uxlat — uyqu; /ochirbekor — bekor  // /ochir [kompyuter] — o'chirish; /qaytayoq — qayta yoqish; /uxlat — uyqu; /ochirbekor — bekor
  const powerCmd = (names: string[], action: PowerAction, verb: string) =>
    bot.command(names, async (ctx) => {
      const { device } = splitDevice(String(ctx.match ?? ""));
      try {
        const r = await pcPower(action, 0, device);
        audit("pc", `Kompyuter: ${verb}`, { target: r.device, decision: "telegram" });
        await ctx.reply(`⏻ ${esc(r.device || "Kompyuter")}: ${verb}.`);
      } catch (e: any) {
        await ctx.reply(`⏻ ${esc(String(e?.message ?? e))}`);
      }
    });
  powerCmd(["ochir", "shutdown"], "shutdown", "o'chirilmoqda");
  powerCmd(["qaytayoq", "restart"], "restart", "qayta yoqilmoqda");
  powerCmd(["uxlat", "sleep"], "sleep", "uyqu rejimiga o'tmoqda");
  powerCmd(["ochirbekor", "cancel"], "cancel", "o'chirish bekor qilindi");

  bot.command(["qulfla", "lock"], async (ctx) => {
    const { device } = splitDevice(String(ctx.match ?? ""));
    try {
      const r = await pcLock(device);
      audit("pc", "Ekran qulflandi", { target: r.device, decision: "telegram" });
      await ctx.reply(`🔒 Ekran qulflandi${r.device ? ` («${esc(r.device)}»)` : ""}. Qaytadan kirish uchun Windows paroli kerak.`);
    } catch (e: any) {
      await ctx.reply(`🔒 ${esc(String(e?.message ?? e))}`);
    }
  });

  bot.command(["ochish", "och"], async (ctx) => {
    await refreshDevices();
    const { device, rest } = splitDevice(ctx.match);
    if (!rest) return ctx.reply("Nimani ochay? Masalan: /ochish powerpoint · /ochish noutbuk word · /ochish https://google.com");
    try {
      const r = await pcOpen(rest, device);
      await ctx.reply(`💻 ${r.device ? `${r.device}: ` : ""}ochildi — ${r.label}`);
    } catch (e: any) {
      await ctx.reply(`💻 ${e?.message ?? e}`);
    }
  });

  const sendShot = async (ctx: Context, device?: string | null) => {
    const name = pcTargetName(device);
    const s = await pcScreenshot(device);
    if (ctx.chat?.type !== "private" && !(await roomIsPrivate(ctx.chat!.id)))
      return bot.api.sendPhoto(OWNER_ID, new InputFile(Buffer.from(s.data, "base64"), "ekran.jpg"), { caption: `💻 ${name ?? "Ekran"} (kanalda boshqa a'zolar bor — shaxsiy chatga)` });
    await ctx.replyWithPhoto(new InputFile(Buffer.from(s.data, "base64"), "ekran.jpg"), { caption: `💻 ${name ?? "Ekran"} · ${s.width}×${s.height}` });
  };
  bot.command(["ekran", "screen"], async (ctx) => {
    try {
      await refreshDevices();
      const { device } = splitDevice(ctx.match);
      await ctx.replyWithChatAction("upload_photo");
      await sendShot(ctx, device);
    } catch (e: any) {
      await ctx.reply(`💻 ${e?.message ?? e}`);
    }
  });

  bot.callbackQuery("pc:st", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply(await statusText(), { parse_mode: "HTML", reply_markup: menuKb(), link_preview_options: { is_disabled: true } });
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
    // kalitni faqat maxfiy joyga: shaxsiy chat yoki faqat egasi turgan kanal
    const here = ctx.chat?.type === "private" || (await roomIsPrivate(ctx.chat!.id));
    if (!here) await ctx.reply("🔐 Kanalda boshqa a'zolar bor — ulash kaliti shaxsiy chatingizga yuborildi.");
    const say = (html: string, o: any) => (here ? ctx.reply(html, o) : bot.api.sendMessage(OWNER_ID, html, o));
    await say(
      `🔗 <b>Yangi kompyuter ulash</b> (Windows)\n\n` +
        `1) Kompyuterda yuklab oling: <a href="${AGENT_URL}">ares-agent.exe</a>\n` +
        `2) Ishga tushiring. Windows «himoya qildi» desa: <b>Подробнее / More info → Выполнить / Run anyway</b>\n` +
        `3) So'raganda shu kalitni qo'ying:\n\n<code>${key}</code>\n\n` +
        `⏳ Kalit 10 daqiqa amal qiladi va bir marta ishlaydi. Hech kimga bermang.\n` +
        `Ikkinchi kompyuter (masalan noutbuk) uchun — o'sha kompyuterda yana shu tugmani bosib, yangi kalit oling. Ikkalasi ham ulanib turadi.`,
      { parse_mode: "HTML", link_preview_options: { is_disabled: true } }
    );
  });

  // ---------------------------------------------------- kompyuterlarni boshqarish
  const devsKb = () => {
    const kb = new InlineKeyboard();
    for (const d of pcDevices()) {
      kb.text(`${d.online ? "🟢" : "⚪"} ${d.name}${d.default ? " ⭐" : ""}`, "noop").row();
      kb.text("✏️ Nom", `pc:nm:${d.id}`);
      if (!d.default) kb.text("⭐ Asosiy", `pc:df:${d.id}`);
      kb.text("⛔ Uzish", `pc:rq:${d.id}`).row();
    }
    if (pcDevices().some((d) => d.online)) kb.text("⬆️ Agentni yangilash (onlayn kompyuterlar)", "pc:up");
    return kb;
  };
  // Umumiy kod — ko'p kompyuter bitta kod bilan ulanadi (har biri alohida qurilma)
  async function showFleet(ctx: any, code: string) {
    const key = `ARES-${code}@${host()}`;
    const here = ctx.chat?.type === "private" || (await roomIsPrivate(ctx.chat!.id));
    if (!here) await ctx.reply("🔐 Kanalda boshqa a'zolar bor — umumiy kod shaxsiy chatingizga yuborildi.");
    const say = (html: string, o: any) => (here ? ctx.reply(html, o) : bot.api.sendMessage(OWNER_ID, html, o));
    await say(
      `👥 <b>Umumiy ulash kodi</b> (ko'p kompyuter uchun)

` +
        `Har kim quyidagini qiladi:
` +
        `1) Yuklab oladi: <a href="${AGENT_URL}">ares-agent.exe</a>
` +
        `2) Ishga tushiradi. Windows «himoya qildi» desa: <b>Подробнее → Выполнить</b>
` +
        `3) So'raganda shu BITTA kodni qo'yadi:

<code>${key}</code>

` +
        `✅ Bir xil kodni istagancha kompyuterga bera olasiz — har biri alohida kompyuter bo'lib ulanadi (nomi avtomatik).
` +
        `⏳ Kod 7 kun amal qiladi. ⚠️ Begonaga bermang — kodi bor har kim kompyuterini sizning ARES'ingizga ulashi mumkin.
` +
        `O'chirish (kodni bekor qilish): /guruhkod ochir`,
      { parse_mode: "HTML", link_preview_options: { is_disabled: true } }
    );
  }
  bot.callbackQuery("pc:fleet", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!host()) return ctx.reply("⚠️ Serverning ochiq manzili aniqlanmadi.");
    const existing = await fleetCodeInfo();
    const code = existing?.code ?? (await newFleetCode());
    audit("pc", "Umumiy ulash kodi", { decision: "telegram" });
    await showFleet(ctx, code);
  });
  bot.command(["guruhkod", "umumiykod"], async (ctx) => {
    const arg = String(ctx.match ?? "").trim().toLowerCase();
    if (["ochir", "o'chir", "bekor", "off"].includes(arg)) {
      await clearFleetCode();
      return ctx.reply("👥 Umumiy kod o'chirildi. Endi u bilan yangi kompyuter ulanmaydi (ulangànlar ishlayveradi).");
    }
    if (!host()) return ctx.reply("⚠️ Serverning ochiq manzili aniqlanmadi.");
    const existing = await fleetCodeInfo();
    const code = existing?.code ?? (await newFleetCode());
    audit("pc", "Umumiy ulash kodi", { decision: "telegram" });
    await showFleet(ctx, code);
  });

  bot.callbackQuery("pc:devs", async (ctx) => {
    await ctx.answerCallbackQuery();
    await refreshDevices();
    if (!pcDevices().length) return ctx.reply("Ulangan kompyuter yo'q.");
    await ctx.reply(
      "⚙️ <b>Kompyuterlar</b>\n✏️ Nom — «Uy», «Noutbuk» kabi (buyruqda shu nom bilan aytasiz)\n⭐ Asosiy — nom aytilmagan buyruqlar shunga boradi\n⛔ Uzish — butunlay o'chirish (qayta ulash uchun yangi kalit kerak)\n\n<i>O'chirib qo'yilgan kompyuter ro'yxatda qoladi va yoqilganda o'zi ulanadi.</i>",
      { parse_mode: "HTML", reply_markup: devsKb() }
    );
  });

  // Agentlar o'zi har 6 soatda yangilanadi; bu — darhol yangilash
  bot.callbackQuery("pc:up", async (ctx) => {
    await ctx.answerCallbackQuery({ text: "Yangilanish tekshirilmoqda…" });
    const on = pcDevices().filter((d) => d.online);
    if (!on.length) return ctx.reply("Onlayn kompyuter yo'q.");
    const lines = await Promise.all(
      on.map(async (d) => {
        try {
          const r = await pcCommand<{ current: string; latest?: string; status: string }>("update", {}, 10 * 60_000, d.name);
          const target = r.latest || AGENT_LATEST;
          if (/yangilanmoqda|yuklan/i.test(r.status))
            return `💻 <b>${esc(d.name)}</b>: ${esc(r.current)} → ${esc(target)} yuklanmoqda (~87 MB) — tugashini kuting, oʻzi qayta ishga tushadi.`;
          if (/eng yangi/i.test(r.status)) return `💻 <b>${esc(d.name)}</b>: ✅ eng yangi versiya (${esc(r.current)})`;
          return `💻 <b>${esc(d.name)}</b>: ${esc(r.status)}${target && target !== r.current ? ` (${esc(r.current)} → ${esc(target)})` : ` (${esc(r.current)})`}`;
        } catch (e: any) {
          const msg = String(e?.message ?? e);
          return /Noma'lum buyruq/.test(msg)
            ? `💻 <b>${esc(d.name)}</b>: eski agent (${esc(String(d.info?.agent ?? "?"))}) o'zi yangilana olmaydi — <a href="${AGENT_URL}">yangisini</a> bir marta qo'lda yuklab oching, keyin o'zi yangilanadi.`
            : `💻 <b>${esc(d.name)}</b>: ${esc(msg)}`;
        }
      })
    );
    await ctx.reply(`⬆️ <b>Yangilanish</b>\n${lines.join("\n")}`, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
  });

  bot.callbackQuery(/^pc:df:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match![1]);
    await setDefaultDevice(id);
    await ctx.answerCallbackQuery({ text: "⭐ Asosiy kompyuter tanlandi" });
    await ctx.editMessageReplyMarkup({ reply_markup: devsKb() }).catch(() => {});
  });

  bot.callbackQuery(/^pc:qn:(\d+):(.{2,30})$/, async (ctx) => {
    const id = Number(ctx.match![1]);
    try {
      const n = await renameDevice(id, ctx.match![2]);
      await renamedDevice(id, n);
      await ctx.answerCallbackQuery({ text: `Nom: ${n}` });
      await ctx.editMessageText(`✅ Bu kompyuter endi: <b>${esc(n)}</b>\nMasalan: «${esc(n)}da word och», <code>/ekran ${esc(n.toLowerCase())}</code>`, { parse_mode: "HTML" }).catch(() => {});
    } catch (e: any) {
      await ctx.answerCallbackQuery({ text: e?.message ?? String(e), show_alert: true });
    }
  });

  bot.callbackQuery(/^pc:nm:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    renaming.set(ctx.chat!.id, { id: Number(ctx.match![1]), exp: Date.now() + 5 * 60_000 });
    await ctx.reply("✏️ Kompyuter uchun nom yozing (masalan: Uy, Noutbuk, Ofis). Bekor qilish: /bekor", { reply_markup: { force_reply: true, input_field_placeholder: "Noutbuk" } });
  });

  bot.on("message:text", async (ctx, next) => {
    const w = renaming.get(ctx.chat.id);
    if (!w) return next();
    renaming.delete(ctx.chat.id);
    const t = ctx.message.text.trim();
    if (w.exp < Date.now() || t.startsWith("/")) return t === "/bekor" ? ctx.reply("Bekor qilindi.") : next();
    try {
      const n = await renameDevice(w.id, t);
      await renamedDevice(w.id, n);
      await ctx.reply(`✅ Kompyuter nomi: <b>${esc(n)}</b>\nEndi: «${esc(n)}da word och» yoki <code>/ekran ${esc(n.toLowerCase())}</code>`, { parse_mode: "HTML" });
    } catch (e: any) {
      await ctx.reply(`⚠️ ${e?.message ?? e}`);
    }
  });

  bot.callbackQuery(/^pc:rq:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const d = pcDevices().find((x) => x.id === Number(ctx.match![1]));
    await ctx.reply(`⛔ «${esc(d?.name ?? "#" + ctx.match![1])}» butunlay uzilsinmi? U boshqa buyruq ololmaydi, qayta ulash uchun yangi kalit kerak.\n(Shunchaki o'chirib qo'ysangiz — uzish shart emas.)`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("⛔ Ha, uzish", `pc:rv:${ctx.match![1]}`).text("Yo'q", "pc:cancel"),
    });
  });
  bot.callbackQuery("pc:cancel", async (ctx) => {
    await ctx.answerCallbackQuery({ text: "Bekor qilindi" });
    await ctx.deleteMessage().catch(() => {});
  });

  bot.callbackQuery(/^pc:rv:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match![1]);
    await revokeDevice(id);
    dropDevice(id);
    audit("pc", "Kompyuter uzildi", { target: `#${id}`, decision: "telegram" });
    await ctx.answerCallbackQuery({ text: "Uzildi" });
    await ctx.editMessageText(`⛔ Kompyuter #${id} uzildi.`).catch(() => {});
  });
}
