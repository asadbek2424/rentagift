/**
 * IKKI KANAL:
 *   🎬 «Yuklash» — egasi TikTok/YouTube/Instagram havolasini tashlaydi, bot videoni shu yerga yuboradi;
 *                  musiqa tashlasa (yoki uzatsa) — tayyorlab, «Ares musiqa» kanaliga joylaydi; rasm tashlasa — muqova bo'ladi.
 *   🎵 «Ares musiqa» — faqat tayyor postlar chiqadi, bu yerdagi yozuvlar buyruq emas.
 * AI ishlatilmaydi: tez va kunlik limitni sarflamaydi. Postdagi matn hech qachon buyruq deb o'qilmaydi.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GrammyError, InlineKeyboard, InputFile, type Bot } from "grammy";
import { kvGet, kvSet } from "../db.js";
import { getRooms, roomChatId, setRoomIntro, setRoomPost } from "../rooms.js";
import { downloadTelegramFile } from "../jarvis/files.js";
import { isPaused } from "../life/control.js";
import { audit } from "../security/audit.js";
import { logError } from "../usage.js";
import { download, mediaLinks, tooBig } from "./download.js";
import { prepare, songOf, squareJpg, type Song } from "./music.js";

const COVER = path.join(process.env.DATA_DIR ?? path.resolve("data"), "musiqa-muqova.jpg");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
type Track = { file_id: string; uid: string; size: number; title?: string; performer?: string; file_name?: string; msg: number };

let bot: Bot;
let ctl = new AbortController();
let jobs = 0;
/** /stop: yuklash va joylash darhol to'xtaydi */
export function stopMedia(): number {
  const n = jobs;
  ctl.abort();
  ctl = new AbortController();
  return n;
}

// uchta video bir vaqtda; musiqalar esa tashlangan tartibda, bittalab
let free = 3;
const waiting: (() => void)[] = [];
async function slot<T>(f: () => Promise<T>): Promise<T> {
  if (free > 0) free--;
  else await new Promise<void>((r) => waiting.push(r));
  try {
    return await f();
  } finally {
    const n = waiting.shift();
    if (n) n();
    else free++;
  }
}
let line: Promise<unknown> = Promise.resolve();
const inLine = (f: () => Promise<void>) => (line = line.then(f, f));

/** Telegram «sekinroq» desa — aytgan vaqticha kutib, qayta yuboriladi */
async function send<T>(f: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let i = 0; ; i++) {
    if (signal.aborted) throw new Error("To'xtatildi.");
    try {
      return await f();
    } catch (e) {
      const w = e instanceof GrammyError ? e.parameters.retry_after : undefined;
      if (!w || w > 120 || i > 4) throw e;
      await new Promise((r) => setTimeout(r, (w + 1) * 1000));
    }
  }
}
const react = (chat: number, msg: number, e: "👀" | "👌" | "🤷") => bot.api.setMessageReaction(chat, msg, [{ type: "emoji", emoji: e }]).then(() => true, () => false);
const reply = (chat: number, msg: number, html: string, kb?: InlineKeyboard) =>
  bot.api.sendMessage(chat, html, { parse_mode: "HTML", reply_parameters: { message_id: msg, allow_sending_without_reply: true }, reply_markup: kb, link_preview_options: { is_disabled: true } });

async function job(source: string, chat: number, msg: number, signal: AbortSignal, f: (dir: string, signal: AbortSignal) => Promise<void>) {
  if (signal.aborted) return; // navbatda turganda /stop bosilgan
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ares-media-"));
  jobs++;
  try {
    await f(dir, signal);
  } catch (e: any) {
    if (!signal.aborted) {
      const why = e instanceof GrammyError ? e.description : String(e?.message ?? e);
      void react(chat, msg, "🤷");
      await reply(chat, msg, `⚠️ ${esc(why.slice(0, 400))}`).catch(() => {});
      void logError(source, new Error(e?.raw ? `${why} | ${e.raw}` : why));
    }
  } finally {
    jobs--;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- 1) havola → video
async function video(chat: number, msg: number, url: string, signal = ctl.signal) {
  void react(chat, msg, "👀");
  await slot(() =>
    job("yuklash", chat, msg, signal, async (dir) => {
      const beat = () => void bot.api.sendChatAction(chat, "upload_video").catch(() => {});
      beat();
      const t = setInterval(beat, 4500);
      const t0 = Date.now();
      try {
        const g = await download(url, dir, { signal });
        if (tooBig(g.size)) throw new Error(`Video juda katta (${Math.round(g.size / 1048576)} MB): Telegram botga 50 MB gacha ruxsat beradi.`);
        await send(
          () =>
            bot.api.sendVideo(chat, new InputFile(g.file, "video.mp4"), {
              caption: g.title.slice(0, 300) || undefined,
              supports_streaming: true,
              ...(g.width ? { width: g.width, height: g.height } : {}),
              ...(g.duration ? { duration: g.duration } : {}),
              reply_parameters: { message_id: msg, allow_sending_without_reply: true },
            }),
          signal
        );
        void react(chat, msg, "👌");
        audit("task", "Video yuklandi", { target: new URL(url).hostname, detail: `${(g.size / 1048576).toFixed(1)} MB, ${((Date.now() - t0) / 1000).toFixed(1)} s` });
      } finally {
        clearInterval(t);
      }
    })
  );
}

// ---------------------------------------------------------------- 2) musiqa → «Ares musiqa»
async function music(chat: number, t: Track, signal: AbortSignal, given?: Song) {
  if (signal.aborted) return;
  void react(chat, t.msg, "👀");
  await job("musiqa", chat, t.msg, signal, async (dir) => {
    const target = roomChatId("music");
    if (!target) return void (await reply(chat, t.msg, "🎵 Avval «Ares musiqa» kanalini ulang: botda /kanal → «Ares musiqa kanalini ulash». Keyin shu musiqani qayta tashlang."));
    const done = await kvGet<string[]>("music_done", []);
    if (done.includes(t.uid)) return void (await reply(chat, t.msg, "Bu musiqa kanalga oldin joylangan, takrorlamadim."));
    if (t.size > 20 * 1024 * 1024) throw new Error("Musiqa 20 MB dan katta: Telegram botga bunday faylni o'qishga ruxsat bermaydi.");
    const s = given ?? songOf(t);
    if (!s.title) {
      const m = await reply(chat, t.msg, "🎵 Bu musiqaning nomi yozilmagan. Shu xabarga <b>javob qilib</b> nomini yozing, keyin joylayman.");
      const ask = await kvGet<Record<string, Track>>("music_ask", {});
      await kvSet("music_ask", Object.fromEntries([...Object.entries(ask).slice(-49), [String(m.message_id), t]]));
      return;
    }
    const ch = await bot.api.getChat(target);
    const brand = (ch.title ?? "Ares musiqa").trim();
    const src = path.join(dir, "asl");
    fs.writeFileSync(src, await downloadTelegramFile(bot, t.file_id, 20 * 1024 * 1024));
    const p = await prepare(src, dir, s, brand, fs.existsSync(COVER) ? COVER : undefined, signal);
    const link = ch.username ? `<a href="https://t.me/${ch.username}">${esc(brand)}</a>` : esc(brand);
    await send(
      () =>
        bot.api.sendAudio(target, new InputFile(p.file, p.name), {
          title: s.title,
          performer: brand,
          duration: p.duration || undefined,
          thumbnail: new InputFile(p.thumb, "muqova.jpg"),
          caption: `🎧 <b>${esc(s.title)}</b>${s.artist ? `\n🎤 ${esc(s.artist)}` : ""}\n\n🎵 ${link}`,
          parse_mode: "HTML",
        }),
      signal
    );
    await kvSet("music_done", [...done.slice(-1999), t.uid]);
    audit("task", "Musiqa kanalga joylandi", { target: brand, detail: s.title });
    if (!(await react(chat, t.msg, "👌"))) await reply(chat, t.msg, `✅ Joylandi: ${esc(s.title)}`).catch(() => {});
  });
}

const AUDIO_NAME = /\.(mp3|m4a|aac|flac|ogg|opus|wav)$/i;
function trackOf(p: any): Track | null {
  const a = p.audio ?? (p.document && (/^audio\//.test(p.document.mime_type ?? "") || AUDIO_NAME.test(p.document.file_name ?? "")) ? p.document : null);
  return a ? { file_id: a.file_id, uid: a.file_unique_id, size: a.file_size ?? 0, title: a.title, performer: a.performer, file_name: a.file_name, msg: p.message_id } : null;
}

/** «Yuklash» kanaliga tushgan post. Kutmaydi: og'ir ish orqa fonda ketadi */
async function onPost(p: any): Promise<void> {
  const chat = p.chat.id as number;
  if (isPaused()) return void (await reply(chat, p.message_id, "⏸ ARES to'xtatib turilgan. Davom ettirish: botda /davom").catch(() => {}));
  const { signal } = ctl;
  const t = trackOf(p);
  if (t) return void inLine(() => music(chat, t, signal));
  const text = String(p.text ?? p.caption ?? "");
  const hidden = (p.entities ?? p.caption_entities ?? []).filter((e: any) => e.type === "text_link").map((e: any) => e.url);
  const links = mediaLinks([text, ...hidden].join(" ")).slice(0, 10);
  if (links.length) return void links.forEach((u) => void video(chat, p.message_id, u));
  if (p.photo?.length && !p.forward_origin) {
    return void job("muqova", chat, p.message_id, signal, async (dir) => {
      const src = path.join(dir, "r");
      fs.writeFileSync(src, await downloadTelegramFile(bot, p.photo.at(-1).file_id));
      await squareJpg(src, path.join(dir, "k.jpg"), 800);
      fs.copyFileSync(path.join(dir, "k.jpg"), COVER);
      await reply(chat, p.message_id, "🖼 Saqladim: endi hamma musiqa shu muqova bilan chiqadi.", new InlineKeyboard().text("ARES MUSIC muqovasiga qaytarish", "mus:cover"));
    });
  }
  const q = p.reply_to_message?.message_id;
  if (q && text.trim()) {
    const ask = await kvGet<Record<string, Track>>("music_ask", {});
    const w = ask[q];
    if (w) {
      const s = songOf({ file_name: text.trim().split("\n")[0] });
      if (!s.title) return void (await reply(chat, p.message_id, "Nomini harflar bilan yozing.").catch(() => {}));
      delete ask[q];
      await kvSet("music_ask", ask);
      return void inLine(() => music(chat, w, signal, s));
    }
  }
  if (text || p.video || p.voice) await reply(chat, p.message_id, "Bu yerga TikTok, YouTube yoki Instagram <b>havolasini</b> yoki <b>musiqa</b> tashlang.").catch(() => {});
}

export function registerMediaChannels(b: Bot) {
  bot = b;
  setRoomPost("media", onPost);
  setRoomIntro("media", async () => ({
    html:
      `🎬 <b>Yuklash kanali</b>\n\n` +
      `🔗 TikTok, YouTube, Instagram havolasini tashlang: videoni shu yerga yuboraman.\n` +
      `🎵 Musiqa tashlang yoki uzating: tayyorlab, «Ares musiqa» kanaliga joylayman.\n` +
      `🖼 Muqova: «ARES MUSIC» rasmi. Boshqa rasm tashlasangiz, o'shanga almashadi.` +
      ((await getRooms()).music ? "" : `\n\n⚠️ «Ares musiqa» kanali hali ulanmagan: botda /kanal`),
  }));
}
/** OWNER filtridan keyin */
export function registerMediaOwner(b: Bot) {
  b.callbackQuery("mus:cover", async (ctx) => {
    fs.rmSync(COVER, { force: true });
    await ctx.answerCallbackQuery({ text: "ARES MUSIC muqovasi qaytdi" });
    await ctx.editMessageText("🖼 ARES MUSIC muqovasi qaytdi: hamma musiqa shu bilan chiqadi.").catch(() => {});
  });
}
