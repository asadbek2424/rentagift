import { InlineKeyboard, type Bot } from "grammy";
import { TelegramClient, Api } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { NewMessage, type NewMessageEvent } from "telegram/events/index.js";
import { sql } from "../db.js";
import { emitEvent, emitScene } from "../events.js";
import { logError } from "../usage.js";
import { groupDecide } from "../jarvis/groups.js";
import { getMode, getReplyMode, guardOutbound } from "../jarvis/handlers.js";
import { withIntro, withMark, NOTICE_TEXT, NOTICE_HOURS } from "../jarvis/style.js";
import { cachedTranscript, voiceEnabled, voiceLine } from "../jarvis/voice.js";
import { handleAbuse } from "../jarvis/abuse.js";

/**
 * USERBOT — botni qo'shib bo'lmaydigan guruhlar uchun.
 * ARES sizning akkauntingiz orqali (MTProto) guruhlarni kuzatadi va sizni @mention qilishsa
 * yoki xabaringizga reply qilishsa — o'sha xabaringizni hisobga olib, SIZNING akkauntingizdan javob beradi.
 *
 * ⚠️ TG_SESSION — akkauntingizga TO'LIQ kirish kaliti. Hech kimga bermang, faqat Railway Variables'da saqlang.
 * ⚠️ Avtomatik xabarlar uchun Telegram akkauntni cheklashi mumkin — shuning uchun qat'iy limitlar bor.
 *
 * Kerakli o'zgaruvchilar: TG_API_ID, TG_API_HASH (my.telegram.org), TG_SESSION (npm run tg:login).
 */

const OWNER_ID = Number(process.env.OWNER_ID);
const COOLDOWN_SEC = Number(process.env.USERBOT_COOLDOWN_SEC ?? 15); // BIR ODAMga javoblar orasidagi minimal vaqt
const PER_CHAT_HOUR = Number(process.env.USERBOT_MAX_PER_CHAT_HOUR ?? 15);
const GLOBAL_HOUR = Number(process.env.USERBOT_MAX_PER_HOUR ?? 40);
const FOLLOWUP_COOLDOWN_SEC = 3; // ARES xabariga javob — davom etayotgan suhbat
// Guruhda suhbat tez ketadi: siz shu guruhda oxirgi 10 daqiqada yozgan bo'lsangiz — ARES 20 soniya kutadi
// (shu orada o'zingiz javob bersangiz — aralashmaydi). Undan oldin yozgan bo'lsangiz — darhol javob beradi.
const OWNER_ACTIVE_MIN = Number(process.env.USERBOT_OWNER_ACTIVE_MIN ?? 10);
const GROUP_GRACE_SEC = Number(process.env.USERBOT_GRACE_SEC ?? 20);

type Mode = "reply" | "notify" | "off";
const MODE_LABEL: Record<Mode, string> = { reply: "💬 Javob beradi", notify: "🔔 Faqat bildiradi", off: "⏹ O'chiq" };

let client: TelegramClient | null = null;
let meUsername = "";
const lastReplyAt = new Map<string, number>();

const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function migrateUserbot() {
  await sql(`
    CREATE TABLE IF NOT EXISTS userbot_chats (
      chat_id  TEXT PRIMARY KEY,
      title    TEXT,
      username TEXT,
      mode     TEXT NOT NULL DEFAULT 'reply',
      seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS userbot_replies (
      id         SERIAL PRIMARY KEY,
      chat_id    TEXT NOT NULL,
      user_id    TEXT,
      text       TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS userbot_replies_idx ON userbot_replies (chat_id, created_at);
    -- ARES akkauntingizdan yuborgan xabar id'si: uni "siz yozdingiz" deb hisoblamaslik uchun
    ALTER TABLE userbot_replies ADD COLUMN IF NOT EXISTS msg_id BIGINT;
  `);
}

/** STICK WAR STUDIO: katta videolarni kanal xabaridan yuklab olish uchun (faqat o'qish). */
export const userbotClient = () => (client?.connected ? client : null);

export const userbotConfigured = () =>
  Boolean(process.env.TG_API_ID && process.env.TG_API_HASH && process.env.TG_SESSION);

function link(chat: any, msgId: number): string | null {
  if (chat?.username) return `https://t.me/${chat.username}/${msgId}`;
  if (chat instanceof Api.Channel) return `https://t.me/c/${chat.id.toString()}/${msgId}`;
  return null; // oddiy (eski) guruhlarda xabar havolasi yo'q
}

const nameOf = (u: any) =>
  u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || u.title || u.username || "Noma'lum" : "Noma'lum";

export async function startUserbot(bot: Bot) {
  if (!userbotConfigured()) {
    console.log("👤 Userbot o'chiq (TG_API_ID / TG_API_HASH / TG_SESSION yo'q)");
    return;
  }
  await migrateUserbot();
  client = new TelegramClient(
    new StringSession(process.env.TG_SESSION!),
    Number(process.env.TG_API_ID),
    process.env.TG_API_HASH!,
    { connectionRetries: 5 }
  );
  client.setLogLevel("error" as any);
  await client.connect();
  if (!(await client.checkAuthorization())) {
    console.error("👤 Userbot: TG_SESSION yaroqsiz — npm run tg:login bilan qayta oling");
    await bot.api.sendMessage(OWNER_ID, "⚠️ Userbot: TG_SESSION yaroqsiz. Kompyuterda `npm run tg:login` bilan yangisini oling.").catch(() => {});
    return;
  }
  const me = (await client.getMe()) as Api.User;
  if (Number(me.id) !== OWNER_ID) {
    console.error("👤 Userbot: sessiya OWNER_ID ga tegishli emas — ishlamaydi");
    await client.disconnect();
    return;
  }
  meUsername = me.username ?? "";
  console.log(`👤 Userbot ulandi: @${meUsername || me.id}`);

  client.addEventHandler((e: NewMessageEvent) => {
    void onMessage(bot, e).catch((err) => {
      console.error("Userbot:", err);
      void logError("userbot", err);
    });
  }, new NewMessage({ incoming: true }));
}

async function onMessage(bot: Bot, e: NewMessageEvent) {
  const m = e.message;
  // Faqat guruhlar, faqat sizni belgilagan yoki xabaringizga reply qilingan xabarlar
  if (!m.isGroup || !m.mentioned || m.out) return;
  if (Date.now() / 1000 - m.date > 120) return; // qayta ulanishdan keyingi eski xabarlar
  if (m.fwdFrom) return;

  const sender = await m.getSender();
  if (!sender || (sender instanceof Api.User && sender.bot)) return;
  const chat: any = await m.getChat();
  const chatId = String(m.chatId);
  const title = chat?.title ?? "Guruh";
  const fromName = nameOf(sender);
  const senderId = String((sender as any).id);

  // ARES boti shu guruhda bo'lsa — u javob beradi, ikki marta javob bo'lmasin
  const botIdForm = chatId.startsWith("-") ? chatId : `-100${chatId}`;
  if ((await sql(`SELECT 1 FROM groups WHERE chat_id::text IN ($1,$2)`, [chatId, botIdForm])).length) return;

  await sql(
    `INSERT INTO userbot_chats (chat_id, title, username) VALUES ($1,$2,$3)
     ON CONFLICT (chat_id) DO UPDATE SET title=$2, username=$3, seen_at=now()`,
    [chatId, title, chat?.username ?? null]
  );
  const [{ mode }] = await sql(`SELECT mode FROM userbot_chats WHERE chat_id=$1`, [chatId]);
  if (mode === "off") return;

  let text = m.text ?? "";
  // Ovozli xabar (reply yoki @mention bo'lsa) — matnga o'giramiz
  const media: any = m.media;
  const doc = media?.document;
  const isVoice = Boolean(doc && (m.voice || m.videoNote || m.audio));
  if (!text && isVoice && (m.mentioned || m.isReply)) {
    const attr: any = doc.attributes?.find((a: any) => a.duration !== undefined);
    const seconds = Math.round(Number(attr?.duration ?? 0));
    const t = await cachedTranscript(`ub:${String(doc.id)}`, seconds, async () => ({
      buf: (await client!.downloadMedia(m, {})) as Buffer,
      name: m.videoNote ? "video_note.mp4" : "voice.ogg",
      mime: doc.mimeType ?? "audio/ogg",
    }));
    text = voiceLine(m.videoNote ? "video_note" : m.audio ? "audio" : "voice", seconds, t);
  }
  void emitEvent("message_in", "telegram", "core", `👤 ${title}: ${fromName}: ${text}`);
  emitScene("message_received", "telegram");

  // ARES shu guruhda akkauntingizdan yuborgan xabarlar (ularni "siz yozdingiz" deb hisoblamaymiz)
  const aresIds = new Set(
    (await sql(`SELECT msg_id FROM userbot_replies WHERE chat_id=$1 AND msg_id IS NOT NULL AND created_at > now() - interval '2 days'`, [chatId])).map((r) => Number(r.msg_id))
  );

  // Reply: sizning xabaringizgami yoki ARES'ning xabarigami?
  let ownerMessage: string | null = null;
  let followUp = false;
  if (m.isReply) {
    const r = await m.getReplyMessage();
    if (r?.out && aresIds.has(r.id)) followUp = true; // ARES bilan suhbat davom etyapti
    else if (r?.out && r.text) ownerMessage = r.text; // sizning asl xabaringizga javob
  }

  // Haqorat (sizga reply/@mention bilan sokinish) → kutmasdan, o'sha joyda darhol ogohlantirish
  if (
    await handleAbuse(
      bot,
      {
        place: "userbot", chatId, chatTitle: title, userId: senderId, username: (sender as any).username ?? null, name: fromName, messageId: m.id, text, msgTime: new Date(m.date * 1000), ownerMessage,
        // "Saqlangan xabarlar"ga forward — sender o'chirsa ham sizda qoladi
        forward: () => client!.forwardMessages("me", { messages: [m.id], fromPeer: m.peerId }),
      },
      async (t) => {
        const out = await m.reply({ message: t });
        await sql(`INSERT INTO userbot_replies (chat_id, user_id, text, msg_id) VALUES ($1,$2,$3,$4)`, [chatId, senderId, t, out?.id ?? null]);
      }
    )
  )
    return;

  // Siz shu guruhda yaqinda yozgan bo'lsangiz — avval kutamiz: balki o'zingiz javob berarsiz
  const mine = (list: any[], after: number) => list.some((x) => x.out && !aresIds.has(x.id) && x.date >= after);
  let recent = await client!.getMessages(m.peerId, { limit: 20 });
  const ownerActive = mine(recent, Date.now() / 1000 - OWNER_ACTIVE_MIN * 60);
  let ownerAnswered = false;
  if (ownerActive) {
    await sleep(GROUP_GRACE_SEC * 1000);
    recent = await client!.getMessages(m.peerId, { limit: 20 });
    ownerAnswered = mine(recent, m.date); // shu xabardan keyin o'zingiz yozdingizmi
  }
  const context = recent
    .slice()
    .reverse()
    .map((x) => `${x.out ? (aresIds.has(x.id) ? "ARES" : "Yusufbek (egasi)") : nameOf((x as any).sender)}: ${(x.text ?? "").slice(0, 400)}`)
    .join("\n");

  // Javob berish mumkinmi (limitlar va xavfsizlik)
  const reasons: string[] = [];
  if (mode !== "reply") reasons.push("rejim: faqat bildirish");
  if ((await getMode()) === "off") reasons.push("avto-javob o'chiq");
  if (ownerAnswered) reasons.push("o'zingiz javob berdingiz");
  const last = lastReplyAt.get(`${chatId}:${senderId}`) ?? 0; // har bir odam uchun alohida
  if (Date.now() - last < (followUp ? FOLLOWUP_COOLDOWN_SEC : COOLDOWN_SEC) * 1000) reasons.push("juda tez-tez");
  const [{ perChat, total }] = await sql(
    `SELECT count(*) FILTER (WHERE chat_id=$1)::int AS "perChat", count(*)::int AS total
       FROM userbot_replies WHERE created_at > now() - interval '1 hour'`,
    [chatId]
  );
  if (perChat >= PER_CHAT_HOUR) reasons.push(`shu guruhda soatlik limit (${PER_CHAT_HOUR})`);
  if (total >= GLOBAL_HOUR) reasons.push(`umumiy soatlik limit (${GLOBAL_HOUR})`);

  const [{ introduced: wasIntroduced }] = await sql(
    `SELECT EXISTS (SELECT 1 FROM userbot_replies WHERE chat_id=$1 AND user_id=$2 AND created_at > now() - interval '6 hours') AS introduced`,
    [chatId, senderId]
  );

  const introduced = wasIntroduced || followUp;
  const d = await groupDecide(title, context, ownerMessage || followUp ? "reply" : "mention", fromName, text, introduced, ownerMessage);
  if (d.category === "spam") return;

  let sent: string | null = null;
  const notifyMode = (await getReplyMode()) === "notify";
  if (notifyMode) {
    // ESLATMA: shu odamga 12 soatda bir marta "Men ARES..." — boshqa javob yo'q, faqat sizga karta
    const [{ noticed }] = await sql(
      `SELECT EXISTS (SELECT 1 FROM userbot_replies WHERE chat_id=$1 AND user_id=$2 AND created_at > now() - ($3 || ' hours')::interval) AS noticed`,
      [chatId, senderId, String(NOTICE_HOURS)]
    );
    if (noticed) reasons.push("eslatma bu odamga allaqachon yuborilgan");
  }
  if (!reasons.length) {
    const raw = notifyMode ? NOTICE_TEXT : introduced ? d.reply : withIntro(d.reply);
    const reply = raw ? withMark(raw) : raw; // akkauntingizdan ketadi — 🤖 belgisi bilan
    if (reply && (await guardOutbound(bot, reply, title))) {
      lastReplyAt.set(`${chatId}:${senderId}`, Date.now());
      await sleep(3000 + Math.random() * 5000); // odamdek kechikish
      const out = await m.reply({ message: reply });
      await sql(`INSERT INTO userbot_replies (chat_id, user_id, text, msg_id) VALUES ($1,$2,$3,$4)`, [chatId, senderId, reply, out?.id ?? null]);
      void emitEvent("reply", "core", "telegram", `👤 ${title}: ${fromName}ga javob (akkauntingizdan)`);
      emitScene("reply_sent", "telegram");
      sent = reply;
    }
  }

  const url = link(chat, m.id);
  const kb = url ? new InlineKeyboard().url("↗️ Xabarga o'tish", url) : undefined;
  await bot.api.sendMessage(
    OWNER_ID,
    `👤 <b>${esc(title)}</b> · ${followUp ? "ARES bilan suhbat davom etyapti" : ownerMessage ? "xabaringizga javob yozishdi" : "sizni belgilashdi"}\n\n` +
      (ownerMessage ? `🗨 Sizning xabaringiz: <i>${esc(ownerMessage.slice(0, 300))}</i>\n` : "") +
      `👤 <b>${esc(fromName)}</b>: <i>${esc(text.slice(0, 800))}</i>\n\n📝 ${esc(d.owner_summary)}` +
      (sent
        ? `\n\n🤖 ARES akkauntingizdan javob berdi:\n${esc(sent)}`
        : `\n\n⏸ Javob berilmadi: ${esc(reasons.join(", ") || "javob kerak emas")}` + (d.reply && !notifyMode ? `\n💡 Taklif: ${esc(d.reply)}` : "")),
    { parse_mode: "HTML", reply_markup: kb }
  );
}

// ---------------- Egasi uchun: /userbot ----------------

export function registerUserbotCommands(bot: Bot) {
  bot.command("userbot", async (ctx) => {
    if (!userbotConfigured())
      return ctx.reply(
        "👤 Userbot sozlanmagan.\n\n1) my.telegram.org → API development tools → api_id va api_hash\n" +
          "2) Kompyuterda loyiha papkasida: npm run tg:login\n3) Railway Variables: TG_API_ID, TG_API_HASH, TG_SESSION"
      );
    const ok = client?.connected;
    const rows = await sql(`SELECT chat_id, title, mode FROM userbot_chats ORDER BY seen_at DESC LIMIT 20`);
    const [{ n }] = await sql(`SELECT count(*)::int AS n FROM userbot_replies WHERE created_at > now() - interval '24 hours'`);
    await ctx.reply(
      `👤 Userbot: ${ok ? `✅ ulangan (@${meUsername})` : "❌ ulanmagan"}\n24 soatda javoblar: ${n}\n` +
        `Limitlar: guruhda ${COOLDOWN_SEC}s oraliq, soatiga ${PER_CHAT_HOUR} ta, jami soatiga ${GLOBAL_HOUR} ta.\n` +
        (rows.length ? "\nGuruhlar (sizni belgilashgan joylar):" : "\nHali hech bir guruhda belgilashmagan.")
    );
    for (const r of rows) {
      const kb = new InlineKeyboard()
        .text(r.mode === "reply" ? "• 💬 Javob" : "💬 Javob", `ub:${r.chat_id}:reply`)
        .text(r.mode === "notify" ? "• 🔔 Bildirish" : "🔔 Bildirish", `ub:${r.chat_id}:notify`)
        .text(r.mode === "off" ? "• ⏹ O'chiq" : "⏹ O'chiq", `ub:${r.chat_id}:off`);
      await ctx.reply(`👥 ${r.title}\nRejim: ${MODE_LABEL[r.mode as Mode]}`, { reply_markup: kb });
    }
  });

  bot.callbackQuery(/^ub:(-?\d+):(reply|notify|off)$/, async (ctx) => {
    const [, id, mode] = ctx.match!;
    await sql(`UPDATE userbot_chats SET mode=$2 WHERE chat_id=$1`, [id, mode]);
    await ctx.answerCallbackQuery({ text: MODE_LABEL[mode as Mode] });
    await ctx
      .editMessageText(`${ctx.callbackQuery.message?.text?.split("\n")[0]}\nRejim: ${MODE_LABEL[mode as Mode]}`, {
        reply_markup: ctx.callbackQuery.message?.reply_markup,
      })
      .catch(() => {});
  });
}

/** Faqat testlar uchun. */
// ---------- Guruh tarixini o'qish (faqat O'QISH; sizning akkauntingiz a'zo bo'lgan guruhlar) ----------
const norm = (s: string) => s.toLowerCase().replace(/[\s\-_/.]+/g, "");

/** Akkauntingiz a'zo bo'lgan guruhlar ro'yxati */
export async function userbotGroups(query = ""): Promise<{ id: string; title: string }[]> {
  if (!client) throw new Error("Userbot ulanmagan");
  const dialogs = await client.getDialogs({ limit: 400 });
  const q = norm(query);
  return dialogs
    .filter((d) => d.isGroup && (!q || norm(d.title ?? "").includes(q)))
    .map((d) => ({ id: String(d.id), title: d.title ?? "" }))
    .slice(0, 50);
}

/**
 * Guruhdagi oxirgi xabarlar. Har biri: kim, qachon, matn, sizga qaratilganmi (reply yoki @mention).
 * Admin bo'lish shart emas — akkauntingiz guruh a'zosi bo'lsa yetarli.
 */
export async function userbotHistory(chat: string, limit = 200, toOwnerOnly = false, transcribeVoices = 5) {
  if (!client) throw new Error("Userbot ulanmagan");
  const dialogs = await client.getDialogs({ limit: 400 });
  const q = norm(chat);
  const d =
    dialogs.find((x) => x.isGroup && String(x.id) === chat) ??
    dialogs.find((x) => x.isGroup && norm(x.title ?? "") === q) ??
    dialogs.find((x) => x.isGroup && norm(x.title ?? "").includes(q));
  if (!d) return { found: false as const, groups: (await userbotGroups()).map((g) => g.title) };

  const msgs = await client.getMessages(d.entity, { limit: Math.min(Math.max(limit, 10), 500) });
  const own = new Map<number, string>();
  for (const m of msgs) if (m.out) own.set(m.id, (m.message ?? "").slice(0, 160));
  // Ovozli xabarlar: eng oxirgi `transcribeVoices` tasini matnga o'giramiz (GROQ_API_KEY / OPENAI_API_KEY bo'lsa)
  const voiceIds = new Set(
    msgs.filter((m: any) => !m.message && (m.voice || m.videoNote || m.audio)).slice(0, transcribeVoices).map((m) => m.id)
  );
  const rows = [];
  for (const m of [...msgs].reverse()) {
    const mm: any = m;
    let body = m.message ?? "";
    if (!body && (mm.voice || mm.videoNote || mm.audio)) {
      const doc = mm.media?.document;
      const attr = doc?.attributes?.find((a: any) => a.duration !== undefined);
      const seconds = Math.round(Number(attr?.duration ?? 0));
      const kind = mm.videoNote ? "video_note" : mm.audio ? "audio" : "voice";
      let t: string | null = null;
      if (voiceIds.has(m.id) && doc) {
        t = await cachedTranscript(`ub:${String(doc.id)}`, seconds, async () => ({
          buf: (await client!.downloadMedia(m, {})) as Buffer,
          name: kind === "video_note" ? "video_note.mp4" : "voice.ogg",
          mime: doc.mimeType ?? "audio/ogg",
        }));
      }
      body = voiceLine(kind, seconds, t) + (t ? "" : voiceEnabled ? " (matnga o'girilmadi: juda eski yoki uzun)" : " (matnga o'girish uchun Railway'ga GROQ_API_KEY kerak)");
    } else if (!body && m.media) {
      body = "[media: rasm/video/stiker]";
    }
    if (!body) continue;
    let from = "Siz";
    if (!m.out) {
      const s: any = m.sender ?? (await m.getSender().catch(() => null));
      from = [s?.firstName, s?.lastName].filter(Boolean).join(" ") || s?.title || (s?.username ? "@" + s.username : "Noma'lum");
      if (s?.username) from += ` (@${s.username})`;
    }
    const replyId = (m.replyTo as any)?.replyToMsgId as number | undefined;
    const toOwner = !m.out && (Boolean(m.mentioned) || (replyId !== undefined && own.has(replyId)));
    if (toOwnerOnly && !toOwner) continue;
    rows.push({
      vaqt: new Date(m.date * 1000).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }),
      kim: from,
      matn: body.slice(0, 600),
      sizga: toOwner || undefined,
      javob_berilgan_xabaringiz: replyId !== undefined && own.has(replyId) ? own.get(replyId) : undefined,
    });
  }
  return { found: true as const, title: d.title ?? "", count: rows.length, messages: rows };
}

export const _internal = { onMessage, setClient: (c: any) => (client = c) };
