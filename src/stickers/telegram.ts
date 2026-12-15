/**
 * Sticker Studio — Telegram (faqat egasi):
 *   /stiker <tavsif>           → AI animatsiyali stiker (.tgs)
 *   /emoji <tavsif>            → AI animatsiyali custom emoji — o'zi emoji paketga qo'shiladi
 *   /seriya [soni] <mavzu>     → AVTO: AI N ta element o'ylab topadi, hammasini bir uslubda yasab emoji paketga qo'shadi
 *   /seriya stiker 20 <mavzu>  → xuddi shunday, lekin oddiy stiker paketiga
 *   /uslub <tavsif>            → yagona brend uslubi (rasmga javoban yozilsa — rasm uslub namunasi bo'ladi)
 *   rasm(lar) + izoh /emoji    → rasmlarga harakat beriladi va emoji paketga qo'shiladi (albom ham bo'ladi)
 *   rasm + izoh /stiker        → rasmga harakat (.webm video stiker)
 *   TAYYOR animatsiyali stiker / custom emoji / .tgs / .webm tashlansa → darhol emoji paketga qo'shiladi
 *     (forward qilingan postdagi emoji'lar — tugma bilan so'raladi)
 */
import { InlineKeyboard, type Bot, type Context } from "grammy";
import { audit } from "../security/audit.js";
import { kvGet, kvSet, sql } from "../db.js";
import { roomOf, setRoomIntro } from "../rooms.js";
import { addToPack, enqueue, getPack, getStyle, importSticker, packUrl, reopenBatch, setStickerBot, setStyle, showToOwner, stickerKb, type ImportResult } from "./pipeline.js";
import { createSticker, deleteSticker, findByUid, getSticker, stickerData, stickerStats, type StickerTarget } from "./store.js";
import { isPreset, PRESETS, type Preset } from "./webm.js";
import { BATCH_MAX, startImageBatch, startThemeBatch } from "./batch.js";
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

const pending = new Map<string, { img: Img; target: StickerTarget }>();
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

const mimeOf = (b: Buffer) =>
  b[0] === 0x89 && b[1] === 0x50 ? "image/png" : b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b.subarray(8, 12).toString() === "WEBP" ? "image/webp" : b.subarray(0, 3).toString() === "GIF" ? "image/gif" : null;

/** Albom (bir nechta rasm bitta xabar guruhida): izoh faqat birinchisida bo'ladi — 2.5 s yig'ib, bitta seriya qilamiz */
type Album = { imgs: Img[]; target: StickerTarget | null; preset: Preset | "auto"; hint: string; timer?: NodeJS.Timeout; ctx: Context };
const albums = new Map<string, Album>();

/** Bu chat stiker bilan ishlash joyimi: shaxsiy chat yoki 🎨 Stiker kanali */
const mine = (ctx: Context) => ctx.chat?.type === "private" || roomOf(ctx.chat?.id) === "stickers";
/** Stiker kanalida buyruqsiz matn/rasm qayerga: emoji paket (standart) yoki stiker paket */
const roomMode = async (): Promise<StickerTarget> => ((await kvGet<string>("stickers_room_mode", "emoji")) === "sticker" ? "sticker" : "emoji");
async function roomKb() {
  const mode = await roomMode();
  const [sp, ep] = await Promise.all([getPack("sticker"), getPack("emoji")]);
  const kb = new InlineKeyboard()
    .text(`${mode === "emoji" ? "✅ " : ""}😀 Emoji rejimi`, "stk:rm:emoji")
    .text(`${mode === "sticker" ? "✅ " : ""}📦 Stiker rejimi`, "stk:rm:sticker")
    .row();
  if (ep) kb.url(`😀 Emoji paket (${ep.count})`, packUrl("emoji", ep.name));
  if (sp) kb.url(`📦 Stiker paket (${sp.count})`, packUrl("sticker", sp.name));
  return kb.row().text("ℹ️ Barcha imkoniyatlar", "stk:help");
}
setRoomIntro("stickers", async () => ({
  html:
    `🎨 <b>ARES · Stiker kanali</b>\n\n` +
    `• <b>Matn yozing</b> — AI shu narsani animatsiyali qilib chizadi: «quvnoq toj», «yonayotgan yurak»\n` +
    `• <b>Rasm tashlang</b> (izohsiz ham) — harakat beriladi; albom — hammasi birdan\n` +
    `• <b>Tayyor animatsiyali stiker / emoji / .tgs / .webm</b> tashlang — paketingizga qo'shiladi\n` +
    `• <code>/seriya 30 sovg'a, toj, soat…</code> — butun paket avtomatik\n` +
    `• <code>/uslub …</code> — hamma element bir xil uslubda\n\n` +
    `Natija qaysi paketga — pastdagi rejimni tanlang (standart: 😀 emoji).`,
  kb: await roomKb(),
}));

export function registerStickersOwner(bot: Bot) {
  setStickerBot(bot);

  const download = async (img: Img): Promise<Buffer | null> => {
    const f = await bot.api.getFile(img.fileId);
    const r = await fetch(`https://api.telegram.org/file/bot${bot.token}/${f.file_path}`);
    return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
  };

  const startImage = async (ctx: Context, img: Img, preset: Preset, hint: string, target: StickerTarget) => {
    if (img.size > IMG_MAX) return ctx.reply("🎨 Rasm juda katta (10 MB gacha).");
    const src = await download(img);
    if (!src) return ctx.reply("🎨 Rasmni yuklab bo'lmadi, qayta yuboring.");
    const s = await createSticker({ kind: "webm", prompt: hint, preset, emoji: PRESETS[preset].emoji, src, source: "telegram", target, auto_pack: target === "emoji" });
    enqueue(s.id);
    return ctx.reply(`🎨 #${s.id}: rasmga «${PRESETS[preset].label}» harakati qo'shilmoqda…${target === "emoji" ? " Tayyor bo'lgach emoji paketga o'zi qo'shiladi." : ""}`);
  };

  const fromImage = async (ctx: Context, img: Img, preset: Preset | null, hint: string, target: StickerTarget) => {
    if (!preset && target === "sticker") {
      const t = token();
      pending.set(t, { img, target });
      if (pending.size > 50) pending.delete(pending.keys().next().value!);
      return ctx.reply("🎨 Rasmga qanday harakat beramiz?", { reply_markup: presetKb(t) });
    }
    return startImage(ctx, img, preset ?? "bounce", hint, target);
  };

  const flushAlbum = async (id: string) => {
    const a = albums.get(id);
    albums.delete(id);
    if (!a || !a.target) return;
    const bufs: Buffer[] = [];
    for (const img of a.imgs.slice(0, BATCH_MAX)) {
      if (img.size > IMG_MAX) continue;
      const b = await download(img).catch(() => null);
      if (b) bufs.push(b);
    }
    if (!bufs.length) return a.ctx.reply("🎨 Rasmlarni yuklab bo'lmadi.");
    const r = await startImageBatch({ images: bufs, target: a.target, preset: a.preset, source: "telegram", hint: a.hint });
    await a.ctx.reply(
      `📦 Seriya: ${r.count} ta rasm harakatlantirilmoqda (${a.preset === "auto" ? "harakatlar aralash" : PRESETS[a.preset].label}).\n` +
        `Hammasi ${a.target === "emoji" ? "emoji" : "stiker"} paketga o'zi qo'shiladi, oxirida xulosa yuboraman.`
    );
  };

  // ------------------------------------------------------------ /stiker, /emoji
  const help = async (ctx: Context) => {
    const [st, sp, ep, style] = await Promise.all([stickerStats(), getPack("sticker"), getPack("emoji"), getStyle()]);
    const link = stickersLink();
    const kb = new InlineKeyboard();
    if (link) kb.url("🎨 Sticker Studio'ni ochish", link).row();
    if (ep) kb.url(`😀 Emoji paketim (${ep.count})`, packUrl("emoji", ep.name));
    if (sp) kb.url(`📦 Stiker paketim (${sp.count})`, packUrl("sticker", sp.name));
    return ctx.reply(
      "🎨 <b>Sticker Studio</b>\n\n" +
        "<b>⚡ Avto rejim (butun paket):</b>\n" +
        "• <code>/seriya 30 sovg'a, toj, soat, yurak, olov…</code> — AI 30 ta element o'ylab topadi, bitta uslubda animatsiya qiladi va emoji paketga o'zi qo'shadi.\n" +
        "• <code>/seriya stiker 20 mushuk emotsiyalari</code> — oddiy stiker paketiga.\n" +
        "• Tayyor rasmlaringizni <b>albom</b> qilib yuboring, izohiga <code>/emoji</code> yozing — har biri harakatlanadi va paketga qo'shiladi. Fon shaffof bo'lishi uchun PNG'larni <b>fayl</b> sifatida yuboring.\n\n" +
        "<b>🎯 Uslub (hamma element bir xil ko'rinsin):</b>\n" +
        "• <code>/uslub faqat yashil (#18e000), oq yuzli logotip belgisi, qalin kontur</code>\n" +
        "• Namuna rasmni izohi <code>/uslub</code> bilan yuboring (yoki rasmga javoban /uslub) — AI shu rasm uslubida chizadi. <code>/uslub o'chir</code> — tozalash.\n" +
        `Hozirgi uslub: ${style ? `<i>${esc(style.text || "namuna rasm")}</i>${style.ref ? " 🖼" : ""}` : "yo'q"}\n\n` +
        "<b>📥 Tayyorini qo'shish:</b> animatsiyali stiker yoki emoji'larni shunchaki tashlang (yoki .tgs/.webm fayl) — emoji paketingizga o'zi qo'shiladi.\n\n" +
        "<b>Bittadan:</b> <code>/emoji quvnoq toj</code> · <code>/stiker kulayotgan mushuk</code> · rasm + izoh <code>/stiker sakrash</code>\n\n" +
        `Jami: ${st.total} · tayyor: ${st.ready} · paketda: ${st.in_pack}${st.working ? ` · ishlanmoqda: ${st.working}` : ""}`,
      { parse_mode: "HTML", reply_markup: kb, link_preview_options: { is_disabled: true } }
    );
  };

  const fromText = async (ctx: Context, arg: string, target: StickerTarget) => {
    const style = await getStyle();
    const s = await createSticker({ kind: "tgs", prompt: arg, source: "telegram", target, auto_pack: target === "emoji", style: style?.text || (style?.ref ? "Ilova qilingan namuna uslubida" : null) });
    enqueue(s.id);
    await ctx.reply(`🎨 #${s.id}: AI ${target === "emoji" ? "emoji" : "stiker"} chizmoqda… (odatda 1-2 daqiqa)${style ? "\n🎯 Uslub qo'llanadi." : ""}`);
  };
  const single = (target: StickerTarget) => async (ctx: Context) => {
    const arg = String(ctx.match ?? "").trim();
    const replied = imageOf(ctx.message?.reply_to_message);
    if (replied) return fromImage(ctx, replied, findPreset(arg), arg, target);
    if (!arg) return help(ctx);
    return fromText(ctx, arg, target);
  };
  bot.command(["stiker", "sticker"], single("sticker"));
  bot.command("emoji", single("emoji"));

  // ------------------------------------------------------------ /seriya
  bot.command(["seriya", "pak", "paket"], async (ctx) => {
    let arg = ctx.match.trim();
    let target: StickerTarget = "emoji";
    const t = arg.match(/^(stiker|sticker|emoji)\b\s*/i);
    if (t) {
      target = /emoji/i.test(t[1]) ? "emoji" : "sticker";
      arg = arg.slice(t[0].length);
    }
    let count = 20;
    const n = arg.match(/^(\d{1,3})\b\s*(ta\b)?\s*/i);
    if (n) {
      count = Number(n[1]);
      arg = arg.slice(n[0].length);
    }
    if (arg.length < 3)
      return ctx.reply(
        "📦 Mavzuni yozing:\n<code>/seriya 30 sovg'a, toj, soat, yurak, olov, pul</code>\n<code>/seriya stiker 15 mushuk emotsiyalari</code>\n\nAvval <code>/uslub …</code> bilan rang va belgini belgilab qo'ysangiz, hammasi bir xil chiqadi.",
        { parse_mode: "HTML" }
      );
    if (count > BATCH_MAX) count = BATCH_MAX;
    const wait = await ctx.reply(`📦 AI ${count} ta element ro'yxatini tuzmoqda…`);
    try {
      const r = await startThemeBatch({ theme: arg, count, target, source: "telegram" });
      audit("stickers", "Seriya boshlandi", { target: `${r.count} ta ${target}`, decision: "telegram" });
      const list = r.items.map((i, k) => `${k + 1}. ${i.emoji} ${esc(i.name)}`).join("\n");
      await bot.api.editMessageText(
        ctx.chat.id,
        wait.message_id,
        `📦 <b>Seriya boshlandi: ${r.count} ta ${target === "emoji" ? "emoji" : "stiker"}</b>\n\n${list.slice(0, 3300)}\n\n` +
          `Har biri tayyor bo'lishi bilan paketga o'zi qo'shiladi. Oxirida xulosa yuboraman.`,
        { parse_mode: "HTML" }
      );
    } catch (e: any) {
      await bot.api.editMessageText(ctx.chat.id, wait.message_id, `📦 Seriya boshlanmadi: ${e?.message ?? e}`).catch(() => {});
    }
  });

  // ------------------------------------------------------------ /uslub
  const applyStyle = async (ctx: Context, arg: string, img: Img | null) => {
    if (/^(o'?chir|ochir|off|yo'q|tozala)$/i.test(arg)) {
      await setStyle(null);
      return ctx.reply("🎯 Uslub tozalandi.");
    }
    if (!arg && !img) {
      const st = await getStyle();
      return ctx.reply(
        st ? `🎯 Hozirgi uslub:\n${st.text || "—"}${st.ref ? "\n🖼 Namuna rasm bor" : ""}\n\nO'zgartirish: /uslub <tavsif> · tozalash: /uslub o'chir` : "🎯 Uslub yo'q. Masalan:\n/uslub faqat yashil, oq logotip belgisi, qalin kontur\nYoki namuna rasmga javoban /uslub yozing."
      );
    }
    let ref: { media_type: string; data: string } | null = (await getStyle())?.ref ?? null;
    if (img) {
      if (img.size > 4 * 1024 * 1024) return ctx.reply("🎯 Namuna rasm 4 MB dan kichik bo'lsin.");
      const b = await download(img);
      const mt = b && mimeOf(b);
      if (!b || !mt || mt === "image/gif") return ctx.reply("🎯 Namuna PNG/JPG/WEBP rasm bo'lsin.");
      ref = { media_type: mt, data: b.toString("base64") };
    }
    await setStyle({ text: arg, ref });
    await ctx.reply(`🎯 Uslub saqlandi${ref ? " (namuna rasm bilan)" : ""}. Endi /emoji, /stiker va /seriya shu uslubda chizadi.`);
  };
  bot.command(["uslub", "style"], (ctx) => applyStyle(ctx, ctx.match.trim(), imageOf(ctx.message?.reply_to_message)));

  // ------------------------------------------------------------ rasm + izoh (yoki albom)
  bot.on(["message:photo", "message:document", "message:sticker"], async (ctx: Context, next) => {
    if (!mine(ctx)) return next();
    const m = ctx.message!;
    const img = imageOf(m);
    const cap = (m.caption ?? "").trim();
    // izohida /uslub — shu rasm uslub namunasi bo'ladi (Telegram izohdagi buyruqni bot.command'ga bermaydi)
    const st = cap.match(/^\/(uslub|style)(@\w+)?\b/i);
    if (st && img && !m.media_group_id) return applyStyle(ctx, cap.slice(st[0].length).trim(), img);
    const cmd = cap.match(/^\/?(stiker|sticker|emoji)(@\w+)?\b/i);
    // Stiker kanalida buyruqsiz rasm ham — kanal rejimi (emoji/stiker) bo'yicha
    const roomTarget: StickerTarget | null = !cmd && roomOf(ctx.chat?.id) === "stickers" && !st ? await roomMode() : null;
    const target: StickerTarget | null = cmd ? (/emoji/i.test(cmd[1]) ? "emoji" : "sticker") : roomTarget;
    const hintOf = () => (cmd ? cap.slice(cmd[0].length).trim() : cap);
    const group = m.media_group_id;
    if (group && img) {
      const a = albums.get(group) ?? { imgs: [], target: null, preset: "auto" as const, hint: "", ctx };
      a.imgs.push(img);
      if (target && (cmd || !a.target || cap)) {
        a.target = target;
        const hint = hintOf();
        a.preset = findPreset(hint) ?? "auto";
        a.hint = hint;
        a.ctx = ctx;
      }
      clearTimeout(a.timer);
      a.timer = setTimeout(() => void flushAlbum(group).catch((e) => console.error("[stickers] albom:", e)), 2500);
      albums.set(group, a);
      if (target || a.target) return; // albomdagi qolgan rasmlar ham shu seriyaga
      return next();
    }
    if (!target || !img) return next();
    const hint = hintOf();
    return fromImage(ctx, img, findPreset(hint), hint, target);
  });

  // ------------------------------------------------------------ TASHLANGAN tayyor animatsiyali stiker / emoji → paketga
  type TgSticker = { file_id: string; file_unique_id: string; is_animated: boolean; is_video: boolean; emoji?: string; width: number; height: number; file_size?: number; set_name?: string };
  const importOne = async (st: TgSticker, target: StickerTarget): Promise<ImportResult> => {
    if (!st.is_animated && !st.is_video) return { ok: false, text: "Statik (animatsiyasiz)" };
    const old = await findByUid(st.file_unique_id, target);
    if (old?.in_pack) return { ok: true, dup: true, id: old.id, text: "Bu allaqachon paketingizda", url: await getPack(target).then((p) => (p ? packUrl(target, p.name) : undefined)) };
    const buf = await download({ fileId: st.file_id, size: st.file_size ?? 0 }).catch(() => null);
    if (!buf) return { ok: false, text: "Faylni yuklab bo'lmadi" };
    try {
      return await importSticker({ data: buf, kind: st.is_animated ? "tgs" : "webm", emoji: st.emoji, uid: st.file_unique_id, target, side: st.width === st.height ? st.width : undefined });
    } catch (e: any) {
      return { ok: false, text: String(e?.message ?? e).slice(0, 200) };
    }
  };
  const resultKb = (r: ImportResult, target: StickerTarget) => {
    const kb = new InlineKeyboard();
    if (r.url) kb.url(target === "emoji" ? "😀 Emoji paketni ochish" : "📦 Paketni ochish", r.url).row();
    if (r.ok && r.id) kb.text(target === "emoji" ? "📦 Stiker paketga ham" : "😀 Emoji paketga ham", `stk:cp:${r.id}`);
    return kb;
  };

  // 1) Animatsiyali / video stiker tashlansa — darhol emoji paketga
  bot.on("message:sticker", async (ctx, next) => {
    if (!mine(ctx)) return next();
    const st = ctx.message.sticker as TgSticker;
    if (!st.is_animated && !st.is_video) return next();
    const ep = await getPack("emoji");
    if (ep && st.set_name === ep.name) return ctx.reply("✅ Bu emoji allaqachon paketingizda.");
    const r = await importOne(st, "emoji");
    await ctx.reply(r.ok ? `✅ ${r.dup ? r.text : "Emoji paketga qo'shildi"}${r.id ? ` (#${r.id})` : ""}` : `⚠️ ${r.text}`, {
      reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true },
      reply_markup: resultKb(r, "emoji"),
    });
  });

  // 2) Xabardagi premium custom emoji'lar → emoji paketga
  //    Faqat emoji'lardan iborat xabar — darhol. Forward qilingan post — tugma bilan so'raymiz (post ARES'ga odatdagidek ham boradi).
  const emojiAsk = new Map<string, string[]>();
  const importIds = async (chatId: number, ids: string[]) => {
    const list = (await bot.api.getCustomEmojiStickers(ids)) as unknown as TgSticker[];
    const anim = list.filter((s) => s.is_animated || s.is_video);
    if (!anim.length) return bot.api.sendMessage(chatId, "😀 Bu emoji'lar animatsiyasiz (statik) — faqat animatsiyalilarini qo'shaman.");
    const wait = await bot.api.sendMessage(chatId, `😀 ${anim.length} ta animatsiyali emoji paketga qo'shilmoqda…`);
    let ok = 0, dup = 0, fail = 0;
    let url: string | undefined;
    let lastErr = "";
    for (const [i, st] of anim.entries()) {
      const r = await importOne(st, "emoji");
      if (r.dup) dup++;
      else if (r.ok) ok++;
      else (fail++, (lastErr = r.text));
      url = r.url ?? url;
      if (i % 5 === 4) await bot.api.editMessageText(chatId, wait.message_id, `😀 Qo'shilmoqda… ${i + 1}/${anim.length}`).catch(() => {});
    }
    if (!url) {
      const ep = await getPack("emoji");
      if (ep) url = packUrl("emoji", ep.name);
    }
    await bot.api
      .editMessageText(
        chatId,
        wait.message_id,
        `😀 Emoji paket: ✅ qo'shildi ${ok}${dup ? ` · oldin bor edi ${dup}` : ""}${fail ? ` · ⚠️ xato ${fail} (${lastErr})` : ""}` +
          (list.length > anim.length ? `\nStatik (animatsiyasiz): ${list.length - anim.length} — o'tkazib yuborildi` : ""),
        { reply_markup: url ? new InlineKeyboard().url("😀 Emoji paketni ochish", url) : undefined }
      )
      .catch(() => {});
  };

  bot.on(["message:entities:custom_emoji", "message:caption_entities:custom_emoji"], async (ctx, next) => {
    if (!mine(ctx)) return next();
    const m = ctx.message;
    const text = m.text ?? m.caption ?? "";
    const ents = (m.entities ?? m.caption_entities ?? []).filter((e) => e.type === "custom_emoji") as { offset: number; length: number; custom_emoji_id: string }[];
    const ids = [...new Set(ents.map((e) => e.custom_emoji_id))].slice(0, 200);
    let rest = text;
    for (const e of [...ents].sort((a, b) => b.offset - a.offset)) rest = rest.slice(0, e.offset) + rest.slice(e.offset + e.length);
    const onlyEmoji = !rest.replace(/[\s\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").length;
    if (onlyEmoji && !m.photo && !m.document) return importIds(ctx.chat.id, ids);
    if (m.forward_origin) {
      const t = token();
      emojiAsk.set(t, ids);
      if (emojiAsk.size > 50) emojiAsk.delete(emojiAsk.keys().next().value!);
      await ctx.reply(`😀 Bu postda ${ids.length} ta custom emoji bor. Animatsiyalilarini emoji paketingizga qo'shaymi?`, {
        reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true },
        reply_markup: new InlineKeyboard().text("➕ Ha, qo'sh", `stk:fe:${t}`),
      });
    }
    return next();
  });
  bot.callbackQuery(/^stk:fe:(\w+)$/, async (ctx) => {
    const ids = emojiAsk.get(ctx.match![1]);
    if (!ids) return ctx.answerCallbackQuery({ text: "Eskirgan — postni qayta yuboring" });
    emojiAsk.delete(ctx.match![1]);
    await ctx.answerCallbackQuery({ text: "Qo'shilmoqda…" });
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await importIds(ctx.chat!.id, ids);
  });

  // 3) Tayyor .tgs / .webm fayl tashlansa (fayl, video yoki GIF sifatida) — paketga.
  //    Stiker kanalida kanal rejimi bo'yicha; shaxsiy chatda izohda "stiker" bo'lsa stiker paketga, aks holda emoji.
  bot.on(["message:document", "message:video", "message:animation"], async (ctx, next) => {
    if (!mine(ctx)) return next();
    const m = ctx.message;
    const d: { file_id: string; file_unique_id: string; file_name?: string; mime_type?: string; file_size?: number } | undefined = (m as any).document ?? (m as any).video ?? (m as any).animation;
    if (!d) return next();
    const name = (d.file_name ?? "").toLowerCase();
    const mime = (d.mime_type ?? "").toLowerCase();
    const kind = name.endsWith(".tgs") || mime === "application/x-tgsticker" ? "tgs" : name.endsWith(".webm") || mime === "video/webm" ? "webm" : null;
    if (!kind) return next();
    if ((d.file_size ?? 0) > 2 * 1024 * 1024) return ctx.reply("⚠️ Fayl juda katta — 2 MB gacha bo'lsin (keyin o'zim 256 KB ga siqaman).");
    const cap = (m.caption ?? "").trim();
    const target: StickerTarget =
      roomOf(ctx.chat.id) === "stickers" && !/(stiker|sticker|emoji)/i.test(cap)
        ? await roomMode()
        : /stiker|sticker/i.test(cap) && !/emoji/i.test(cap)
          ? "sticker"
          : "emoji";
    const buf = await download({ fileId: d.file_id, size: d.file_size ?? 0 }).catch(() => null);
    if (!buf) return ctx.reply("⚠️ Faylni yuklab bo'lmadi.");
    let r: ImportResult;
    try {
      r = await importSticker({ data: buf, kind, uid: d.file_unique_id, target, title: d.file_name ?? "" });
    } catch (e: any) {
      r = { ok: false, text: String(e?.message ?? e).slice(0, 200) };
    }
    const where = target === "emoji" ? "Emoji paketga" : "Stiker paketga";
    await ctx.reply(r.ok ? `✅ ${r.dup ? r.text : `${where} qo'shildi`}${r.id ? ` (#${r.id})` : ""}` : `⚠️ ${r.text}`, {
      reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true },
      reply_markup: resultKb(r, target),
    });
  });

  // ------------------------------------------------------------ 🎨 STIKER KANALI: oddiy matn → animatsiya (kanal rejimi bo'yicha)
  bot.on("message:text", async (ctx, next) => {
    if (roomOf(ctx.chat.id) !== "stickers") return next();
    const t = ctx.message.text.trim();
    if (!t || t.startsWith("/")) return next();
    if (t.length > 300) return ctx.reply("🎨 Qisqaroq yozing (300 belgigacha): nima chizilsin?");
    return fromText(ctx, t, await roomMode());
  });
  bot.callbackQuery(/^stk:rm:(emoji|sticker)$/, async (ctx) => {
    await kvSet("stickers_room_mode", ctx.match![1]);
    await ctx.answerCallbackQuery({ text: ctx.match![1] === "emoji" ? "Rejim: 😀 emoji" : "Rejim: 📦 stiker" });
    await ctx.editMessageReplyMarkup({ reply_markup: await roomKb() }).catch(() => {});
  });
  bot.callbackQuery("stk:help", async (ctx) => {
    await ctx.answerCallbackQuery();
    await help(ctx);
  });

  // Tashlangan stikerni ikkinchi paketga ham (emoji ↔ stiker)
  bot.callbackQuery(/^stk:cp:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match![1]);
    const s = await getSticker(id);
    const src = s ? ((await stickerData(id, "src")) ?? (await stickerData(id))) : null;
    if (!s || !src) return ctx.answerCallbackQuery({ text: "Topilmadi" });
    const target: StickerTarget = s.target === "emoji" ? "sticker" : "emoji";
    await ctx.answerCallbackQuery({ text: "Qo'shilmoqda…" });
    let r: ImportResult;
    try {
      r = await importSticker({ data: src, kind: s.kind, emoji: s.emoji, uid: s.uid, target });
    } catch (e: any) {
      r = { ok: false, text: String(e?.message ?? e).slice(0, 200) };
    }
    const kb = new InlineKeyboard();
    if (r.url) kb.url(target === "emoji" ? "😀 Emoji paket" : "📦 Stiker paket", r.url);
    await ctx.reply(r.ok ? `✅ ${target === "emoji" ? "Emoji" : "Stiker"} paketga ham qo'shildi` : `⚠️ ${r.text}`, { reply_markup: kb });
  });

  bot.callbackQuery(/^stk:p:(\w+):(\w+)$/, async (ctx) => {
    const [, p, t] = ctx.match!;
    const pend = pending.get(t);
    if (!pend || !isPreset(p)) return ctx.answerCallbackQuery({ text: "Eskirgan — rasmni qayta yuboring" });
    pending.delete(t);
    await ctx.answerCallbackQuery({ text: PRESETS[p].label });
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard().text(`${PRESETS[p].emoji} ${PRESETS[p].label}`, "noop") }).catch(() => {});
    await startImage(ctx, pend.img, p, "", pend.target);
  });

  bot.callbackQuery(/^stk:retry:(\w+)$/, async (ctx) => {
    const batch = ctx.match![1];
    const rows = await sql<{ id: number }>(`UPDATE stickers SET status='queued', error=NULL WHERE batch=$1 AND status='failed' RETURNING id`, [batch]);
    if (!rows.length) return ctx.answerCallbackQuery({ text: "Qayta yasaladigan xato yo'q" });
    await reopenBatch(batch);
    rows.forEach((r) => enqueue(r.id));
    await ctx.answerCallbackQuery({ text: `${rows.length} ta qayta yasalmoqda…` });
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard().text(`🔁 ${rows.length} ta qayta yasalmoqda`, "noop") }).catch(() => {});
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
      if (s.source === "import") return ctx.answerCallbackQuery({ text: "Tashlangan stikerni qayta yasab bo'lmaydi", show_alert: true });
      const src = s.kind === "webm" ? await stickerData(id, "src") : null;
      const n = await createSticker({ kind: s.kind, prompt: s.prompt, preset: s.preset, emoji: s.kind === "webm" ? s.emoji : undefined, src, source: "telegram", target: s.target, auto_pack: s.auto_pack, style: s.style });
      enqueue(n.id);
      return ctx.answerCallbackQuery({ text: `#${n.id} yasalmoqda…` });
    }
    if (s.in_pack) return ctx.answerCallbackQuery({ text: "Paketdagi stiker o'chirilmaydi", show_alert: true });
    await deleteSticker(id);
    await ctx.answerCallbackQuery({ text: "O'chirildi" });
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard().text("🗑 O'chirildi", "noop") }).catch(() => {});
  });
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export { showToOwner };
