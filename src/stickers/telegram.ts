/**
 * Sticker Studio — Telegram (faqat egasi):
 *   /stiker <tavsif>          → AI animatsiya (.tgs), masalan: /stiker kulayotgan mushuk, yuragi uradi
 *   rasm + izoh "/stiker"     → rasmga harakat (.webm); izohda harakat nomi bo'lsa (sakrash, aylanish…) — darhol
 *   rasm/stikerga javoban /stiker [harakat] — xuddi shunday
 *   Tugmalar: ➕ Paketga qo'shish · 🔁 Yana bitta · 🗑 O'chirish
 */
import { InlineKeyboard, type Bot, type Context } from "grammy";
import { audit } from "../security/audit.js";
import { addToPack, enqueue, getPack, setStickerBot, showToOwner, stickerKb } from "./pipeline.js";
import { createSticker, deleteSticker, getSticker, stickerData, stickerStats } from "./store.js";
import { isPreset, PRESETS, type Preset } from "./webm.js";
import { publicBase } from "../server.js";

const IMG_MAX = 10 * 1024 * 1024;
const PRESET_WORDS: Record<string, Preset> = {
  sakrash: "bounce", sakra: "bounce", bounce: "bounce",
  silkinish: "shake", silkin: "shake", titra: "shake", shake: "shake",
  urish: "pulse", yurak: "pulse", puls: "pulse", pulse: "pulse",
  aylanish: "spin", aylan: "spin", spin: "spin",
  suzish: "float", float: "float",
  paydo: "zoom", zoom: "zoom",
  chayqalish: "wobble", chayqal: "wobble", wobble: "wobble",
};
const findPreset = (text: string): Preset | null => {
  for (const w of text.toLowerCase().split(/[^a-z'ʻ]+/)) if (PRESET_WORDS[w]) return PRESET_WORDS[w];
  return null;
};

type Img = { fileId: string; size: number };
/** Xabardagi rasm: foto (eng kattasi), rasm-fayl (PNG/WEBP — shaffoflik saqlanadi) yoki oddiy stiker */
function imageOf(m: any): Img | null {
  if (!m) return null;
  if (m.photo?.length) {
    const p = m.photo[m.photo.length - 1];
    return { fileId: p.file_id, size: p.file_size ?? 0 };
  }
  if (m.document && /^image\/(png|jpe?g|webp)$/.test(m.document.mime_type ?? "")) return { fileId: m.document.file_id, size: m.document.file_size ?? 0 };
  if (m.sticker && !m.sticker.is_animated && !m.sticker.is_video) return { fileId: m.sticker.file_id, size: m.sticker.file_size ?? 0 };
  return null;
}

const pending = new Map<string, Img>();
const token = () => Math.random().toString(36).slice(2, 10);

function presetKb(t: string) {
  const kb = new InlineKeyboard();
  (Object.keys(PRESETS) as Preset[]).forEach((p, i) => {
    kb.text(`${PRESETS[p].emoji} ${PRESETS[p].label}`, `stk:p:${p}:${t}`);
    if (i % 2 === 1) kb.row();
  });
  return kb;
}

export const stickersLink = () => {
  const b = publicBase();
  return b ? `${b}/#stickers` : null;
};

export function registerStickersOwner(bot: Bot) {
  setStickerBot(bot);

  const fromImage = async (ctx: Context, img: Img, preset: Preset | null, hint: string) => {
    if (img.size > IMG_MAX) return ctx.reply("🎨 Rasm juda katta (10 MB gacha).");
    if (!preset) {
      const t = token();
      pending.set(t, img);
      if (pending.size > 50) pending.delete(pending.keys().next().value!);
      return ctx.reply("🎨 Rasmga qanday harakat beramiz?", { reply_markup: presetKb(t) });
    }
    return startImage(ctx, img, preset, hint);
  };

  const startImage = async (ctx: Context, img: Img, preset: Preset, hint: string) => {
    const f = await bot.api.getFile(img.fileId);
    const r = await fetch(`https://api.telegram.org/file/bot${bot.token}/${f.file_path}`);
    if (!r.ok) return ctx.reply("🎨 Rasmni yuklab bo'lmadi, qayta yuboring.");
    const src = Buffer.from(await r.arrayBuffer());
    const s = await createSticker({ kind: "webm", prompt: hint, preset, emoji: PRESETS[preset].emoji, src, source: "telegram" });
    enqueue(s.id);
    return ctx.reply(`🎨 #${s.id}: rasmga «${PRESETS[preset].label}» harakati qo'shilmoqda… (bir necha soniya)`);
  };

  bot.command(["stiker", "sticker"], async (ctx) => {
    const arg = ctx.match.trim();
    const replied = imageOf(ctx.message?.reply_to_message);
    if (replied) return fromImage(ctx, replied, findPreset(arg), arg);
    if (!arg) {
      const [st, pack] = await Promise.all([stickerStats(), getPack()]);
      const link = stickersLink();
      const kb = new InlineKeyboard();
      if (link) kb.url("🎨 Sticker Studio'ni ochish", link);
      if (pack) kb.url("📦 Paketim", `https://t.me/addstickers/${pack.name}`);
      return ctx.reply(
        "🎨 <b>Sticker Studio</b>\n\n" +
          "• <b>Matndan animatsiya:</b> <code>/stiker kulayotgan mushuk, yuragi uradi</code>\n" +
          "• <b>Rasmdan video stiker:</b> rasmni izohi <code>/stiker</code> bilan yuboring (yoki rasmga javoban /stiker).\n" +
          "   Harakatlar: " + (Object.keys(PRESETS) as Preset[]).map((p) => PRESETS[p].label.toLowerCase()).join(", ") + ".\n" +
          "   Shaffof fon uchun PNG'ni <i>fayl</i> sifatida yuboring.\n\n" +
          `Jami: ${st.total} · tayyor: ${st.ready} · paketda: ${st.in_pack}${st.working ? ` · ishlanmoqda: ${st.working}` : ""}`,
        { parse_mode: "HTML", reply_markup: kb, link_preview_options: { is_disabled: true } }
      );
    }
    const s = await createSticker({ kind: "tgs", prompt: arg, source: "telegram" });
    enqueue(s.id);
    await ctx.reply(`🎨 #${s.id}: AI animatsiyani chizmoqda… (odatda 1-2 daqiqa)`);
  });

  // Rasm + izohda /stiker
  bot.on(["message:photo", "message:document", "message:sticker"], async (ctx: Context, next) => {
    if (ctx.chat?.type !== "private") return next();
    const cap = (ctx.message?.caption ?? "").trim();
    if (!/^\/?(stiker|sticker)\b/i.test(cap)) return next();
    const img = imageOf(ctx.message);
    if (!img) return next();
    const hint = cap.replace(/^\/?(stiker|sticker)(@\w+)?/i, "").trim();
    return fromImage(ctx, img, findPreset(hint), hint);
  });

  bot.callbackQuery(/^stk:p:(\w+):(\w+)$/, async (ctx) => {
    const [, p, t] = ctx.match!;
    const img = pending.get(t);
    if (!img || !isPreset(p)) return ctx.answerCallbackQuery({ text: "Eskirgan — rasmni qayta yuboring" });
    pending.delete(t);
    await ctx.answerCallbackQuery({ text: PRESETS[p].label });
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard().text(`${PRESETS[p].emoji} ${PRESETS[p].label}`, "noop") }).catch(() => {});
    await startImage(ctx, img, p, "");
  });

  bot.callbackQuery(/^stk:(add|redo|del):(\d+)$/, async (ctx) => {
    const [, act, idStr] = ctx.match!;
    const id = Number(idStr);
    const s = await getSticker(id);
    if (!s) return ctx.answerCallbackQuery({ text: "Stiker topilmadi" });
    if (act === "add") {
      const r = await addToPack(id);
      audit("stickers", "Stiker paketga qo'shildi", { target: `sticker #${id}`, decision: "telegram" });
      await ctx.answerCallbackQuery({ text: r.text.slice(0, 190), show_alert: !r.ok });
      if (r.ok) {
        const kb = stickerKb({ id, in_pack: true });
        if (r.url) kb.row().url("📦 Paketni ochish", r.url);
        await ctx.editMessageReplyMarkup({ reply_markup: kb }).catch(() => {});
      }
      return;
    }
    if (act === "redo") {
      const src = s.kind === "webm" ? await stickerData(id, "src") : null;
      const n = await createSticker({ kind: s.kind, prompt: s.prompt, preset: s.preset, emoji: s.kind === "webm" ? s.emoji : undefined, src, source: "telegram" });
      enqueue(n.id);
      return ctx.answerCallbackQuery({ text: `#${n.id} yasalmoqda…` });
    }
    if (s.in_pack) return ctx.answerCallbackQuery({ text: "Paketdagi stiker o'chirilmaydi", show_alert: true });
    await deleteSticker(id);
    await ctx.answerCallbackQuery({ text: "O'chirildi" });
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard().text("🗑 O'chirildi", "noop") }).catch(() => {});
  });
}

export { showToOwner };
