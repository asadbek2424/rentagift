/**
 * ISH KANALLARI — har bo'lim uchun alohida maxfiy Telegram kanal:
 *   💻 Kompyuter kanali — kompyuterlarni ulash/uzish, nom berish, buyruqlar («Noutbukda word och»)
 *   🎨 Stiker kanali    — matn/rasm/stiker tashlasangiz animatsiyali stiker/emoji yasaladi
 *
 * Ulash: botda /kanal → «Ulash» → 10 daqiqa ichida yangi maxfiy kanal ochib ARES'ni admin qilib qo'shasiz.
 *
 * XAVFSIZLIK: kanal postlarida muallif (from) bo'lmaydi. Shuning uchun buyruq faqat kanal adminlari
 * egasi + botlardan iborat bo'lsa bajariladi (boshqa odam admin bo'lsa — rad etiladi va egasiga aytiladi).
 * Tekshiruvdan o'tgan post egasining xabari sifatida qayta ishlanadi — /ochish, /stiker, tugmalar va boshqa
 * barcha buyruqlar xuddi shaxsiy chatdagidek ishlaydi, javob esa kanalga yoziladi.
 */
import { InlineKeyboard, type Bot } from "grammy";
import { kvGet, kvSet } from "./db.js";
import { audit } from "./security/audit.js";

const OWNER_ID = Number(process.env.OWNER_ID);

export const ROOMS = {
  pc: { icon: "💻", title: "Kompyuter", def: "ARES · Kompyuter" },
  stickers: { icon: "🎨", title: "Stiker", def: "ARES · Stiker" },
  cs2: { icon: "🎮", title: "CS2", def: "ARES · CS2" },
  media: { icon: "🎬", title: "Yuklash", def: "ARES · Yuklash" },
  music: { icon: "🎵", title: "Ares musiqa", def: "Ares musiqa" },
} as const;
export type RoomKind = keyof typeof ROOMS;
type RoomConf = { id: number; title: string; connectedAt: string };
type Rooms = Partial<Record<RoomKind, RoomConf>>;

let rooms: Rooms | null = null;
let botRef: Bot | null = null;
const intros = new Map<RoomKind, () => Promise<{ html: string; kb?: InlineKeyboard }>>();
let claim: { kind: RoomKind; until: number } | null = null;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function load(): Promise<Rooms> {
  if (!rooms) rooms = await kvGet<Rooms>("rooms", {});
  return rooms!;
}
async function save(r: Rooms) {
  rooms = r;
  await kvSet("rooms", r);
}
export async function getRooms() {
  return load();
}
/** Bu chat qaysi ish kanali (yoki null) */
export function roomOf(chatId: number | undefined): RoomKind | null {
  if (!rooms || chatId === undefined) return null;
  for (const k of Object.keys(rooms) as RoomKind[]) if (rooms[k]?.id === chatId) return k;
  return null;
}
export const roomChatId = (kind: RoomKind) => rooms?.[kind]?.id ?? null;

/** Bo'lim modullari kanal ochilganda qo'yiladigan (pin) panel matnini beradi */
export function setRoomIntro(kind: RoomKind, f: () => Promise<{ html: string; kb?: InlineKeyboard }>) {
  intros.set(kind, f);
}

/** Kanal postini AI emas, bo'limning o'zi qabul qiladi (uzatilganlarini ham) */
const posts = new Map<RoomKind, (post: any) => Promise<void>>();
export function setRoomPost(kind: RoomKind, f: (post: any) => Promise<void>) {
  posts.set(kind, f);
}

/** Kanalga xabar (bo'lim bildirishnomalari). Kanal yo'q bo'lsa false — chaqiruvchi egasiga shaxsan yuboradi. */
export async function postToRoom(kind: RoomKind, html: string, kb?: InlineKeyboard): Promise<boolean> {
  const id = roomChatId(kind);
  if (!botRef || !id) return false;
  try {
    await botRef.api.sendMessage(id, html, { parse_mode: "HTML", reply_markup: kb, link_preview_options: { is_disabled: true } });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- xavfsizlik: kanal faqat egasiniki
const adminCache = new Map<number, { ok: boolean; at: number; others: string[] }>();
async function ownerOnly(chatId: number): Promise<{ ok: boolean; others: string[] }> {
  const c = adminCache.get(chatId);
  if (c && Date.now() - c.at < 5 * 60_000) return c;
  const admins = await botRef!.api.getChatAdministrators(chatId).catch(() => null);
  if (!admins) return { ok: false, others: ["(adminlarni o'qib bo'lmadi)"] };
  const hasOwner = admins.some((a) => a.user.id === OWNER_ID);
  const others = admins.filter((a) => !a.user.is_bot && a.user.id !== OWNER_ID).map((a) => a.user.first_name);
  const r = { ok: hasOwner && others.length === 0, others: hasOwner ? others : ["(egasi admin emas)"], at: Date.now() };
  adminCache.set(chatId, r);
  return r;
}
/** Kanalda egasi va botdan boshqa a'zo yo'qmi (maxfiy ma'lumot — kalit, ekran rasmi — shu yerga chiqsa bo'ladimi) */
export async function roomIsPrivate(chatId: number): Promise<boolean> {
  if (!roomOf(chatId)) return true;
  const n = await botRef!.api.getChatMemberCount(chatId).catch(() => 99);
  return n <= 2 && (await ownerOnly(chatId)).ok;
}

// ---------------------------------------------------------------- ulash
export function openRoomClaim(kind: RoomKind) {
  claim = { kind, until: Date.now() + 10 * 60_000 };
}
export async function disconnectRoom(kind: RoomKind) {
  const r = { ...(await load()) };
  delete r[kind];
  await save(r);
}

async function connect(kind: RoomKind, chatId: number, title: string) {
  const r = { ...(await load()) };
  for (const k of Object.keys(r) as RoomKind[]) if (r[k]?.id === chatId) delete r[k]; // bitta kanal — bitta bo'lim
  r[kind] = { id: chatId, title, connectedAt: new Date().toISOString() };
  await save(r);
  adminCache.delete(chatId);
  audit("control", `${ROOMS[kind].title} kanali ulandi`, { target: title, decision: "telegram" });
  const intro = await intros.get(kind)?.().catch(() => null);
  if (intro) {
    const m = await botRef!.api.sendMessage(chatId, intro.html, { parse_mode: "HTML", reply_markup: intro.kb, link_preview_options: { is_disabled: true } }).catch(() => null);
    if (m) await botRef!.api.pinChatMessage(chatId, m.message_id, { disable_notification: true }).catch(() => {});
  }
  // musiqa kanali ommaviy bo'lishi mumkin: u yerda buyruq bajarilmaydi, boshqa adminlar xavfsiz
  const sec = kind === "music" ? { ok: true, others: [] } : await ownerOnly(chatId);
  await botRef!.api
    .sendMessage(
      OWNER_ID,
      `${ROOMS[kind].icon} <b>${ROOMS[kind].title} kanali ulandi:</b> ${esc(title)}\n${kind === "music" ? "Tayyor musiqalarni shu yerga joylayman." : "Endi bu bo'lim bilan shu kanalda ishlaysiz."}` +
        (sec.ok ? "" : `\n⚠️ Kanalda boshqa adminlar bor (${esc(sec.others.join(", "))}) — xavfsizlik uchun u yerdagi buyruqlar bajarilmaydi. Ularni adminlikdan oling.`),
      { parse_mode: "HTML" }
    )
    .catch(() => {});
}

/** /kanal — holat va ulash tugmalari */
export async function roomsMenu(): Promise<{ html: string; kb: InlineKeyboard }> {
  const r = await load();
  const kb = new InlineKeyboard();
  const lines = (Object.keys(ROOMS) as RoomKind[]).map((k) => {
    const c = r[k];
    if (c) kb.text(`${ROOMS[k].icon} ${ROOMS[k].title}: uzish`, `room:off:${k}`).row();
    else kb.text(`${ROOMS[k].icon} ${ROOMS[k].title} kanalini ulash`, `room:on:${k}`).row();
    return `${ROOMS[k].icon} <b>${ROOMS[k].title}</b>: ${c ? `✅ ${esc(c.title)}` : "ulanmagan"}`;
  });
  return {
    html:
      `📢 <b>Ish kanallari</b> — har bo'lim alohida kanalda\n\n${lines.join("\n")}\n\n` +
      `💻 Kompyuter kanali: kompyuterlarni ulash/uzish, nom berish, «Noutbukda word och» kabi buyruqlar.\n` +
      `🎨 Stiker kanali: matn yozsangiz — animatsiyali emoji/stiker; rasm yoki tayyor stiker tashlasangiz — paketga.\n` +
      `🎮 CS2 kanali: match hisobotlari, lahzalar jadvali va highlight video holati.\n` +
      `🎬 Yuklash kanali: TikTok/YouTube/Instagram havolasi — video; musiqa — «Ares musiqa»ga.\n` +
      `🎵 Ares musiqa: tayyor musiqalar chiqadigan kanal (ommaviy bo'lishi mumkin).`,
    kb,
  };
}

// ---------------------------------------------------------------- ro'yxatdan o'tkazish
/** OWNER filtridan va Studio/HQ'dan OLDIN: kanal ulanishi va kanal postlari */
export function registerRoomsEarly(bot: Bot) {
  botRef = bot;
  void load();

  bot.on("my_chat_member", async (ctx, next) => {
    await load();
    const chat = ctx.myChatMember.chat;
    const st = ctx.myChatMember.new_chat_member;
    const cur = roomOf(chat.id);
    if (cur) {
      if (st.status === "left" || st.status === "kicked") {
        await disconnectRoom(cur);
        await bot.api.sendMessage(OWNER_ID, `${ROOMS[cur].icon} ARES ${ROOMS[cur].title} kanalidan chiqarildi — kanal uzildi. Qayta ulash: /kanal`).catch(() => {});
      }
      adminCache.delete(chat.id);
      return;
    }
    if (claim && Date.now() < claim.until && ctx.myChatMember.from.id === OWNER_ID && (st.status === "administrator" || st.status === "member")) {
      if (chat.type !== "channel") {
        await bot.api.sendMessage(OWNER_ID, "📢 Bu guruh. Ish bo'limi uchun <b>kanal</b> oching (Yangi kanal → Maxfiy) va ARES'ni admin qilib qo'shing.", { parse_mode: "HTML" }).catch(() => {});
        return next();
      }
      const kind = claim.kind;
      claim = null;
      if (st.status !== "administrator") {
        await bot.api.sendMessage(OWNER_ID, "📢 ARES'ni kanalga <b>admin</b> qilib qo'shing (Post / Edit / Delete messages huquqlari bilan).", { parse_mode: "HTML" }).catch(() => {});
        return;
      }
      await connect(kind, chat.id, chat.title ?? ROOMS[kind].def);
      return;
    }
    return next();
  });

  // Kanaldagi post → tekshiruv → egasining xabari sifatida qayta ishlash
  bot.on("channel_post", async (ctx, next) => {
    await load();
    const kind = roomOf(ctx.chat.id);
    if (!kind) return next();
    if (kind === "music") return; // faqat chiqish kanali
    const sec = await ownerOnly(ctx.chat.id);
    if (!sec.ok) {
      const warned = adminCache.get(ctx.chat.id) as any;
      if (warned && !warned.told) {
        warned.told = true;
        await ctx.reply(`🛡 Bu kanalda egasidan boshqa adminlar bor (${sec.others.join(", ")}) — buyruqlar bajarilmaydi.`).catch(() => {});
      }
      return;
    }
    const post = ctx.channelPost as any;
    const own = posts.get(kind);
    if (own) return own(post).catch((e: any) => void console.error(`${kind} kanali:`, e?.message ?? e));
    // faqat boshqa joydan forward/inline bo'lsa tashlaymiz — oddiy kanal posti (sender_chat bo'lmasa ham) o'tadi
    if (post.via_bot || post.forward_origin || post.forward_from || post.forward_from_chat) return;
    try {
      await bot.handleUpdate({
        update_id: (Date.now() % 2000000000) + Math.floor(Math.random() * 1000),
        message: { ...post, from: { id: OWNER_ID, is_bot: false, first_name: "Egasi" } },
      } as any);
    } catch (e: any) {
      await ctx.reply(`⚠️ Buyruqni bajarib bo'lmadi: ${String(e?.message ?? e).slice(0, 200)}`).catch(() => {});
    }
  });
  bot.on("edited_channel_post", async (ctx, next) => (roomOf(ctx.chat.id) ? undefined : next()));
}

/** OWNER filtridan KEYIN: /kanal buyrug'i va tugmalar */
export function registerRoomsOwner(bot: Bot) {
  bot.command(["kanal", "kanallar"], async (ctx) => {
    const m = await roomsMenu();
    await ctx.reply(m.html, { parse_mode: "HTML", reply_markup: m.kb });
  });
  bot.callbackQuery(/^room:on:(pc|stickers|cs2|media|music)$/, async (ctx) => {
    const kind = ctx.match![1] as RoomKind;
    openRoomClaim(kind);
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `${ROOMS[kind].icon} <b>${ROOMS[kind].title} kanalini ulash</b> (10 daqiqa ichida):\n\n` +
        `1) Telegram → ✏️ → <b>Yangi kanal</b> → nomi, masalan «${ROOMS[kind].def}» → turi: <b>${kind === "music" ? "Ommaviy yoki maxfiy, o'zingiz tanlang" : "Maxfiy (Private)"}</b>\n` +
        `2) Kanal → Adminlar → Admin qo'shish → ARES botini tanlang (xabar yozish/tahrirlash/o'chirish huquqi bilan)\n\n` +
        (kind === "music"
          ? `Qo'shganingiz zahoti ulanadi. Postlarda ijrochi o'rnida kanalning nomi chiqadi.`
          : `Qo'shganingiz zahoti kanal tayyorlanadi va boshqaruv paneli tepaga qadab qo'yiladi.\n🛡 Kanalga boshqa admin qo'shmang — aks holda ARES u yerdagi buyruqlarni bajarmaydi.`),
      { parse_mode: "HTML" }
    );
  });
  bot.callbackQuery(/^room:off:(pc|stickers|cs2|media|music)$/, async (ctx) => {
    const kind = ctx.match![1] as RoomKind;
    await disconnectRoom(kind);
    await ctx.answerCallbackQuery({ text: "Uzildi" });
    const m = await roomsMenu();
    await ctx.editMessageText(m.html, { parse_mode: "HTML", reply_markup: m.kb }).catch(() => {});
  });
}
