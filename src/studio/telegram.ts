/**
 * STICK WAR VIDEO STUDIO — Telegram qismi.
 *
 * Kanal: Bot API kanal YARATA OLMAYDI — kanalni o'zingiz ochasiz (private), keyin:
 *   botga /studio connect → 10 daqiqa ichida ARES'ni kanalga ADMIN qilib qo'shasiz
 *   (yoki kanal allaqachon bor bo'lsa: /studio connect @kanal_username yoki -100… id).
 * Bo'limlar (hashtag bilan, pin qilingan ro'yxat): #RAW_GAMEPLAY #ANALYSIS #EDITING #APPROVAL #PUBLISHED #ARCHIVE
 *
 * Gameplay qabul qilish:
 *   - kanalga video tashlaysiz (≤ 20 MB — bot o'zi yuklaydi; kattasi — userbot (TG_SESSION) orqali)
 *   - yoki botga shaxsiy chatda video yuborasiz (≤ 20 MB) va "🎬 Studio'ga" tugmasini bosasiz
 *   - katta fayllar uchun eng ishonchli yo'l — sayt (Studio → Video Upload, 8 GB gacha)
 */
import { audit } from "../security/audit.js";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { InlineKeyboard, InputFile, type Bot, type Context } from "grammy";
import { kvGet, kvSet } from "../db.js";
import { BOT_API_MAX, BOT_SEND_MAX, videoDir } from "./config.js";
import { createVideo, queueJob, studioStats, type VideoRow } from "./store.js";
import { userbotClient } from "../userbot/userbot.js";
import { fmtTs } from "./ai.js";
import { publicBase } from "./youtube.js";

const OWNER_ID = Number(process.env.OWNER_ID);

export const SECTIONS = {
  RAW_GAMEPLAY: { icon: "🎮", desc: "Qabul qilingan asl gameplay videolar" },
  ANALYSIS: { icon: "🔍", desc: "Tahlil: janglar, kutishlar, shiddat" },
  EDITING: { icon: "✂️", desc: "Montaj jarayoni va natijasi" },
  APPROVAL: { icon: "🟡", desc: "Tasdiq kutayotgan tayyor videolar" },
  PUBLISHED: { icon: "✅", desc: "YouTube'da ommaga chiqqanlar" },
  ARCHIVE: { icon: "🗄", desc: "Har bir videoning arxiv yozuvi" },
} as const;
export type Section = keyof typeof SECTIONS;

type ChannelConf = { id: number; title: string; connectedAt: string; missing?: string[] };
let bot: Bot | null = null;
let claimUntil = 0;

export const getStudioChannel = () => kvGet<ChannelConf | null>("studio_channel", null);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(1)} MB`);
export const dashLink = (tab = "dashboard", id?: number) => {
  const b = publicBase();
  return b ? `${b}/#studio/${tab}${id ? `/${id}` : ""}` : null;
};

// ---------- Kanalga va egasiga yozish ----------
export async function post(section: Section, html: string, extra: { photo?: string; video?: string; kb?: InlineKeyboard; replyTo?: number } = {}): Promise<number | null> {
  const ch = await getStudioChannel();
  if (!bot || !ch) return null;
  const s = SECTIONS[section];
  const text = `${s.icon} #${section}\n${html}`;
  try {
    if (extra.photo && fs.existsSync(extra.photo)) {
      const m = await bot.api.sendPhoto(ch.id, new InputFile(extra.photo), { caption: text.slice(0, 1024), parse_mode: "HTML", reply_markup: extra.kb });
      return m.message_id;
    }
    if (extra.video && fs.existsSync(extra.video) && fs.statSync(extra.video).size < BOT_SEND_MAX) {
      const m = await bot.api.sendVideo(ch.id, new InputFile(extra.video), { caption: text.slice(0, 1024), parse_mode: "HTML", supports_streaming: true, reply_markup: extra.kb });
      return m.message_id;
    }
    const m = await bot.api.sendMessage(ch.id, text.slice(0, 4096), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: extra.kb,
      ...(extra.replyTo ? { reply_parameters: { message_id: extra.replyTo, allow_sending_without_reply: true } } : {}),
    });
    return m.message_id;
  } catch (e: any) {
    console.error("[studio] kanalga yozilmadi:", e?.description ?? e?.message);
    return null;
  }
}

export async function notifyOwner(html: string, kb?: InlineKeyboard, photo?: string) {
  if (!bot) return;
  try {
    if (photo && fs.existsSync(photo)) await bot.api.sendPhoto(OWNER_ID, new InputFile(photo), { caption: html.slice(0, 1024), parse_mode: "HTML", reply_markup: kb });
    else await bot.api.sendMessage(OWNER_ID, html.slice(0, 4096), { parse_mode: "HTML", reply_markup: kb, link_preview_options: { is_disabled: true } });
  } catch (e: any) {
    console.error("[studio] egasiga yozilmadi:", e?.description ?? e?.message);
  }
}

export function approvalKb(id: number) {
  const kb = new InlineKeyboard().text("✅ Tasdiqlash — Public", `sw:ok:${id}`).text("🔒 Private qolsin", `sw:priv:${id}`);
  const link = dashLink("youtube", id);
  if (link) kb.row().url("🎬 Studio'da ko'rish", link);
  return kb;
}

/** Tayyor video: kanalga #APPROVAL (thumbnail + qisqa ko'rinish) va egasiga tasdiq kartasi. */
export async function announceReady(v: VideoRow, preview: string | null) {
  const dir = videoDir(v.id);
  const thumb = path.join(dir, "thumb.jpg");
  const m = v.meta!;
  const body =
    `<b>Video #${v.id}: ${esc(m.title)}</b>\n` +
    `⏱ ${fmtTs(v.output_duration ?? 0)} (asl ${fmtTs(v.duration ?? 0)}) · 📦 ${mb(v.output_size ?? 0)}\n` +
    `📺 YouTube: ${v.yt_id ? `yuklandi (PRIVATE)` : v.yt_status === "uploading" ? "PRIVATE yuklanmoqda…" : v.yt_status === "failed" ? "yuklanmadi" : "ulanmagan / yuklanmagan"}\n` +
    (v.warnings.length ? `⚠️ ${esc(v.warnings.join("; "))}\n` : "") +
    `\nTasdiqlamaguningizcha video ommaga chiqmaydi.`;
  await post("APPROVAL", body, { photo: thumb, kb: approvalKb(v.id) });
  if (preview) await post("APPROVAL", `▶️ Video #${v.id} — eng shiddatli 60 soniya (480p ko'rinish)`, { video: preview });
  await notifyOwner(`🎬 <b>STICK WAR STUDIO</b> — tasdiq kutilmoqda\n\n${body}`, approvalKb(v.id), thumb);
}

// ---------- Telegram'dan fayl olish ----------
/** ≤ 20 MB: Bot API; kattasi: userbot (MTProto) orqali kanal xabaridan. */
export async function downloadFromTelegram(v: VideoRow, dest: string, onProgress: (p: number) => void): Promise<void> {
  if (!bot) throw new Error("Bot tayyor emas");
  const meta = await kvGet<{ fileId: string } | null>(`studio_tgfile:${v.id}`, null);
  if (v.src_size <= BOT_API_MAX && meta?.fileId) {
    const f = await bot.api.getFile(meta.fileId);
    if (!f.file_path) throw new Error("Telegram fayl yo'lini bermadi");
    const r = await fetch(`https://api.telegram.org/file/bot${bot.token}/${f.file_path}`);
    if (!r.ok || !r.body) throw new Error(`Telegram'dan yuklab bo'lmadi (${r.status})`);
    await pipeline(Readable.fromWeb(r.body as any), fs.createWriteStream(dest));
    onProgress(1);
    return;
  }
  const client = userbotClient();
  if (!client || !v.tg_chat_id || !v.tg_msg_id || Number(v.tg_chat_id) === OWNER_ID)
    throw new Error(
      `Fayl ${mb(v.src_size)} — Bot API faqat 20 MB gacha beradi. Katta videoni Studio saytidagi "Video Upload" orqali yuklang` +
        (client ? "" : " yoki userbot'ni ulang (TG_SESSION) va videoni studio kanaliga tashlang") +
        "."
    );
  let msgs = await client.getMessages(v.tg_chat_id, { ids: [v.tg_msg_id] }).catch(() => [] as any[]);
  if (!msgs?.[0]) {
    await client.getDialogs({ limit: 400 }); // kanal entity keshga tushsin
    msgs = await client.getMessages(v.tg_chat_id, { ids: [v.tg_msg_id] });
  }
  const msg = msgs?.[0];
  if (!msg?.media) throw new Error("Userbot kanal xabarini topa olmadi (akkauntingiz kanal a'zosimi?)");
  await client.downloadMedia(msg, {
    outputFile: dest,
    progressCallback: (got: any, total: any) => onProgress(Number(total) ? Number(got) / Number(total) : 0),
  } as any);
  if (!fs.existsSync(dest) || fs.statSync(dest).size === 0) throw new Error("Userbot faylni yuklay olmadi");
}

function videoInfo(m: any): { fileId: string; name: string; size: number; mime: string } | null {
  if (m.video) return { fileId: m.video.file_id, name: m.video.file_name ?? "gameplay.mp4", size: m.video.file_size ?? 0, mime: m.video.mime_type ?? "video/mp4" };
  if (m.document && String(m.document.mime_type ?? "").startsWith("video/"))
    return { fileId: m.document.file_id, name: m.document.file_name ?? "gameplay.mp4", size: m.document.file_size ?? 0, mime: m.document.mime_type };
  return null;
}

async function acceptTelegram(info: { fileId: string; name: string; size: number }, chatId: number, msgId: number, caption: string) {
  const name = caption.replace(/#\w+/g, "").trim().slice(0, 120) || info.name.replace(/\.[^.]+$/, "");
  const id = await createVideo({ name, source: "telegram", srcName: info.name, srcSize: info.size, tgChatId: String(chatId), tgMsgId: msgId, status: "receiving" });
  await kvSet(`studio_tgfile:${id}`, { fileId: info.fileId });
  await queueJob(id, "ingest_tg");
  return id;
}

// ---------- Ro'yxatdan o'tkazish ----------

/** OWNER middleware'dan OLDIN: kanal ulanishi va kanal postlari (channel_post'da ctx.from yo'q). */
export function registerStudioEarly(b: Bot, onNew: (id: number) => void) {
  bot = b;

  bot.on("my_chat_member", async (ctx, next) => {
    const chat = ctx.myChatMember.chat;
    if (chat.type !== "channel") return next();
    const ch = await getStudioChannel();
    const st = ctx.myChatMember.new_chat_member;
    if (ch && ch.id === chat.id) {
      if (st.status === "left" || st.status === "kicked") {
        await kvSet("studio_channel", null);
        await notifyOwner("🎬 ARES Studio kanalidan chiqarildi — kanal uzildi. Qayta ulash: /studio connect");
      } else await checkRights(chat.id, chat.title ?? "", st);
      return;
    }
    // Ulash oynasi ochiq va egasi qo'shdi → bu kanal STUDIO kanali (HQ'ga tushmaydi)
    if (Date.now() < claimUntil && ctx.myChatMember.from.id === OWNER_ID && st.status === "administrator") {
      claimUntil = 0;
      await connectChannel(chat.id, chat.title ?? "Stick War Studio", st);
      return;
    }
    return next();
  });

  bot.on("channel_post", async (ctx, next) => {
    const ch = await getStudioChannel();
    if (!ch || ctx.chat.id !== ch.id) return next();
    const m = ctx.channelPost;
    const info = videoInfo(m);
    if (!info) return; // studio kanalidagi boshqa postlar e'tiborsiz
    const id = await acceptTelegram(info, ch.id, m.message_id, m.caption ?? "");
    await post("RAW_GAMEPLAY", `Video #${id} qabul qilindi: <b>${esc(info.name)}</b> · ${mb(info.size)}\nYuklab olinmoqda…`, { replyTo: m.message_id });
    onNew(id);
  });
}

async function checkRights(chatId: number, title: string, st: any) {
  const missing: string[] = [];
  if (st.status !== "administrator") missing.push("admin");
  else {
    if (!st.can_post_messages) missing.push("Post messages");
    if (!st.can_edit_messages) missing.push("Edit messages");
    if (!st.can_delete_messages) missing.push("Delete messages");
  }
  const cur = await getStudioChannel();
  await kvSet("studio_channel", { id: chatId, title, connectedAt: cur?.connectedAt ?? new Date().toISOString(), missing });
  return missing;
}

async function connectChannel(chatId: number, title: string, member: any) {
  const missing = await checkRights(chatId, title, member);
  const lines = (Object.keys(SECTIONS) as Section[]).map((k) => `${SECTIONS[k].icon} #${k} — ${SECTIONS[k].desc}`).join("\n");
  try {
    const m = await bot!.api.sendMessage(
      chatId,
      `🎬 <b>STICK WAR VIDEO STUDIO</b>\nStick War: Legacy uchun YouTube long-form videolar.\n\n<b>Bo'limlar</b> (hashtagni bosing):\n${lines}\n\n` +
        `Gameplay yuborish: shu kanalga video tashlang (katta fayllar uchun userbot kerak) yoki ARES saytidagi Studio → Video Upload.`,
      { parse_mode: "HTML" }
    );
    await bot!.api.pinChatMessage(chatId, m.message_id, { disable_notification: true }).catch(() => {});
  } catch {
    /* huquq yetmasa — pastda aytamiz */
  }
  await notifyOwner(
    `🎬 Studio kanali ulandi: <b>${esc(title)}</b>` +
      (missing.length ? `\n⚠️ Yetishmayotgan admin huquqlari: ${missing.join(", ")}. Kanal → Administrators → ARES → shularni yoqing.` : "\n✅ Admin huquqlari yetarli.") +
      (userbotClient() ? "" : "\nℹ️ 20 MB dan katta videolarni kanal orqali olish uchun userbot (TG_SESSION) kerak. Usiz katta videolarni saytdan yuklang.")
  );
}

/** Sayt yoki /studio connect: 10 daqiqalik ulash oynasi */
export function openClaim() {
  claimUntil = Date.now() + 10 * 60_000;
  return claimUntil;
}
export const claimOpenUntil = () => (Date.now() < claimUntil ? claimUntil : null);

/** Mavjud kanalni @username yoki id bilan ulash: bot admin, siz esa egasi/admin bo'lishingiz shart. */
async function connectExisting(ref: string): Promise<string> {
  const chat = await bot!.api.getChat(/^-?\d+$/.test(ref) ? Number(ref) : ref.startsWith("@") ? ref : `@${ref}`);
  if (chat.type !== "channel") return "Bu kanal emas.";
  const me = await bot!.api.getMe();
  const [botMember, ownerMember] = await Promise.all([bot!.api.getChatMember(chat.id, me.id), bot!.api.getChatMember(chat.id, OWNER_ID).catch(() => null)]);
  if (!ownerMember || !["creator", "administrator"].includes(ownerMember.status)) return "Siz bu kanalning egasi/admini emassiz.";
  if (botMember.status !== "administrator") return "ARES bu kanalda admin emas. Avval uni admin qiling.";
  await connectChannel(chat.id, (chat as any).title ?? "", botMember);
  return "ok";
}

const STATUS_UZ: Record<string, string> = {
  receiving: "📥 qabul qilinmoqda",
  queued: "⏳ navbatda",
  analyzing: "🔍 tahlil",
  editing: "✂️ montaj",
  ready: "🟡 tasdiq kutmoqda",
  approved: "🟢 tasdiqlandi",
  published: "✅ chiqdi",
  failed: "❌ xato",
};
export const statusUz = (s: string) => STATUS_UZ[s] ?? s;

/** OWNER middleware'dan KEYIN: buyruqlar, tugmalar, botga yuborilgan video. */
export function registerStudioOwner(b: Bot, actions: { approve: (id: number) => Promise<string>; keepPrivate: (id: number) => Promise<string>; onNew: (id: number) => void; overview: () => Promise<string> }) {
  b.command("studio", async (ctx) => {
    const arg = ctx.match.trim();
    if (arg === "connect") {
      openClaim();
      return ctx.reply(
        "🎬 Studio kanalini ulash (10 daqiqa):\n1) Telegram'da yangi PRIVATE kanal oching (Bot API kanal yarata olmaydi — buni faqat siz qila olasiz).\n" +
          "2) Kanal → Administrators → Add Admin → ARES botini qo'shing: Post / Edit / Delete messages huquqlari bilan.\n" +
          "Qo'shganingiz zahoti kanal Studio bo'limlari bilan tayyorlanadi.\n\nKanal allaqachon bor va ARES admin bo'lsa: /studio connect @username (yoki -100… id)."
      );
    }
    if (arg.startsWith("connect ")) {
      const r = await connectExisting(arg.slice(8).trim()).catch((e) => `Xato: ${e?.description ?? e?.message}`);
      return r === "ok" ? undefined : ctx.reply(r);
    }
    if (arg === "disconnect") {
      await kvSet("studio_channel", null);
      return ctx.reply("🎬 Studio kanali uzildi (kanalning o'zi o'chirilmadi).");
    }
    const link = dashLink();
    await ctx.reply(await actions.overview(), { parse_mode: "HTML", reply_markup: link ? new InlineKeyboard().url("🎬 Studio'ni ochish", link) : undefined, link_preview_options: { is_disabled: true } });
  });

  b.callbackQuery(/^sw:(ok|priv):(\d+)$/, async (ctx) => {
    const [, act, idStr] = ctx.match!;
    const id = Number(idStr);
    audit("studio", act === "ok" ? "Video public qilishga tasdiqlandi" : "Video private qoldirildi", { target: `video #${id}`, decision: "telegram" });
    const msg = act === "ok" ? await actions.approve(id) : await actions.keepPrivate(id);
    await ctx.answerCallbackQuery({ text: msg.slice(0, 190), show_alert: msg.length > 60 });
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard().text(act === "ok" ? "✅ Tasdiqlandi" : "🔒 Private", "noop") }).catch(() => {});
  });

  // Botga shaxsiy chatda video: so'rab olamiz (boshqa maqsadda yuborilgan bo'lishi mumkin)
  const pendingDm = new Map<number, { fileId: string; name: string; size: number; caption: string }>();
  b.on(["message:video", "message:document"], async (ctx: Context, next) => {
    if (ctx.chat?.type !== "private") return next();
    const info = videoInfo(ctx.message);
    if (!info) return next();
    // Izohida boshqa topshiriq yozilgan video — ARES'ning o'ziga
    const cap = ctx.message!.caption ?? "";
    if (cap.trim() && !/stick|studio|gameplay|geympley|montaj/i.test(cap)) return next();
    // ≤ 2 MB .webm — bu video stiker/emoji (Sticker Studio oladi), gameplay emas
    if (/webm/i.test(info.mime) && info.size > 0 && info.size <= 2 * 1024 * 1024) return next();
    if (info.size > BOT_API_MAX) {
      const link = dashLink("upload");
      return ctx.reply(
        `🎬 Video ${mb(info.size)} — Telegram bot API faqat 20 MB gacha yuklab olishga ruxsat beradi.\n` +
          `Katta gameplay'ni Studio saytida yuklang${link ? "" : " (Studio → Video Upload)"}` +
          (userbotClient() ? " yoki studio kanaliga tashlang (userbot oladi)." : "."),
        { reply_markup: link ? new InlineKeyboard().url("⬆️ Video Upload", link) : undefined }
      );
    }
    pendingDm.set(ctx.message!.message_id, { ...info, caption: ctx.message!.caption ?? "" });
    if (pendingDm.size > 50) pendingDm.delete(pendingDm.keys().next().value!);
    await ctx.reply("🎬 Bu Stick War: Legacy gameplay'mi? Studio'ga montajga yuboraymi?", {
      reply_parameters: { message_id: ctx.message!.message_id },
      reply_markup: new InlineKeyboard().text("🎬 Ha, Studio'ga", `sw:take:${ctx.message!.message_id}`).text("Yo'q", `sw:skip:${ctx.message!.message_id}`),
    });
  });
  b.callbackQuery(/^sw:(take|skip):(\d+)$/, async (ctx) => {
    const [, act, mid] = ctx.match!;
    const p = pendingDm.get(Number(mid));
    pendingDm.delete(Number(mid));
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    if (act === "skip") return ctx.answerCallbackQuery({ text: "Bekor qilindi" });
    if (!p) return ctx.answerCallbackQuery({ text: "Eskirgan — videoni qayta yuboring", show_alert: true });
    const id = await acceptTelegram(p, OWNER_ID, Number(mid), p.caption);
    await ctx.answerCallbackQuery({ text: `Video #${id} navbatga qo'yildi` });
    await post("RAW_GAMEPLAY", `Video #${id} qabul qilindi (bot chati): <b>${esc(p.name)}</b> · ${mb(p.size)}`);
    actions.onNew(id);
  });
}

export async function overviewText(): Promise<string> {
  const s = await studioStats();
  const ch = await getStudioChannel();
  return (
    `🎬 <b>STICK WAR VIDEO STUDIO</b>\n\n` +
    `📊 Jami: ${s.total} · bugun: ${s.today}\n⚙️ Ishlanmoqda: ${s.working} · 🟡 Tasdiq kutmoqda: ${s.awaiting}\n✅ Chiqdi: ${s.published} · ❌ Xato: ${s.failed}\n` +
    `⏱ Gameplay: ${fmtTs(s.src_sec)} → tayyor video: ${fmtTs(s.out_sec)}\n\n` +
    `📡 Kanal: ${ch ? esc(ch.title) + (ch.missing?.length ? ` (⚠️ ${ch.missing.join(", ")})` : "") : "ulanmagan — /studio connect"}`
  );
}

