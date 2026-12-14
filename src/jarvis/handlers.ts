import { InlineKeyboard, type Bot, type Context } from "grammy";
import { sql, kvGet, kvSet } from "../db.js";
import { decide, jarvisEnabled, hasApiKey, hasSubscription, type Category, type HistoryItem, type ReplyMode } from "./brain.js";
import { emitEvent, emitScene, queueStats } from "../events.js";
import { getSettings } from "./settings.js";
import { withIntro, withMark, NOTICE_TEXT, NOTICE_HOURS } from "./style.js";
import { hqPost } from "../hq/hq.js";
import { voiceKind, voiceLine, voiceText } from "./voice.js";
import { handleAbuse } from "./abuse.js";
import { describeMessage, fileTag, recentFiles, saveFile, toAttachment } from "./files.js";
import { checkOutbound } from "../security.js";
import { logError } from "../usage.js";
import { beginTask, endTask, withTask } from "../neural/runtime.js";
import { observe } from "../neural/graph.js";

/** Begonaga ketadigan matnni tekshiradi. Xavfli bo'lsa — yubormaydi va egasini ogohlantiradi. */
export async function guardOutbound(bot: Bot, text: string, where: string): Promise<boolean> {
  const why = checkOutbound(text);
  if (!why) return true;
  console.warn(`🛡 Chiqish filtri (${where}): ${why}`);
  await bot.api
    .sendMessage(
      Number(process.env.OWNER_ID),
      `🛡 Javob BLOKLANDI (${where}).\nSabab: ${why}.\nBu prompt injection urinishi bo'lishi mumkin — javob yuborilmadi. Suhbatni o'zingiz tekshiring.`
    )
    .catch(() => {});
  void emitEvent("spam", "telegram", "core", `🛡 Chiqish filtri: ${why} (${where})`);
  return false;
}

/**
 * ARES — shaxsiy Telegram chatlaringizdagi avto-javobchi (Telegram Business orqali).
 * Telegram → Sozlamalar → Telegram Business → Chatbotlar → shu botni ulang (Premium kerak).
 */

const OWNER_ID = Number(process.env.OWNER_ID);
const PAUSE_MIN = Number(process.env.JARVIS_OWNER_PAUSE_MIN ?? 30); // "⏸ jim" tugmasi uchun
// Siz shu chatda suhbatlashayotgan bo'lsangiz (oxirgi 60 daqiqa): ARES javob berishdan oldin shuncha kutadi —
// shu orada o'zingiz yozsangiz, aralashmaydi
const OWNER_GRACE_MIN = Number(process.env.JARVIS_OWNER_GRACE_MIN ?? 1.5);
const OWNER_CONVO_MIN = 60;
const DEBOUNCE_MS = Number(process.env.JARVIS_DEBOUNCE_MS ?? 5000); // ketma-ket xabarlarni yig'ib bitta javob
const MAX_REPLIES_PER_HOUR = Number(process.env.JARVIS_MAX_REPLIES_PER_HOUR ?? 15);
// Avto rejimda bir kunda jami nechta javob (Pro limitni tejash). Oshsa — qoralama rejimiga o'tadi.
const DAILY_AUTO_LIMIT = Number(process.env.JARVIS_DAILY_LIMIT ?? 120);

type Conn = { id: string; enabled: boolean; canReply: boolean };
type Mode = "on" | "off";

const ICON: Record<Category, string> = {
  customer: "🛒 mijoz",
  personal: "👤 shaxsiy",
  important: "⚠️ muhim",
  unclear: "❓ tushunarsiz",
  spam: "🚫 spam",
};

// ---------- Yordamchilar ----------
export const getMode = () => kvGet<Mode>("jarvis_mode", "on");

/**
 * Javob rejimi:
 *  "notify" — ESLATMA (asosiy): bir marta "Men ARES..." deydi, qolgan xabarlarni sizga yetkazadi
 *  "draft"  — qoralama: javobni siz tasdiqlaysiz
 *  "auto"   — o'zi to'liq javob beradi
 */
export async function getReplyMode(): Promise<ReplyMode> {
  const m = await kvGet<ReplyMode | null>("reply_mode", null);
  if (m === "auto" && (hasApiKey || hasSubscription)) return "auto";
  if (m === "draft") return "draft";
  return "notify";
}

/** Bir martalik o'tish: yangi asosiy rejim — eslatma (keyin /jarvis auto|draft bilan qaytarish mumkin). */
export async function migrateNotifyMode() {
  if (await kvGet<boolean>("notify_mode_v1", false)) return;
  await kvSet("reply_mode", "notify");
  await kvSet("notify_mode_v1", true);
}
const getConn = () => kvGet<Conn | null>("business_connection", null);

export async function getRules() {
  const rows = await sql(`SELECT id, kind, content FROM jarvis_rules ORDER BY id`);
  return {
    rows,
    rules: rows.filter((r) => r.kind === "rule").map((r) => r.content as string),
    facts: rows.filter((r) => r.kind === "fact").map((r) => r.content as string),
  };
}

const logMsg = (chatId: number, direction: "in" | "ai" | "owner", text: string, category?: string) =>
  sql(`INSERT INTO messages (chat_id, direction, text, category) VALUES ($1,$2,$3,$4) RETURNING id`, [
    chatId,
    direction,
    text,
    category ?? null,
  ]).then((r) => r[0].id as number);

const pauseChat = (chatId: number, minutes: number) =>
  sql(`UPDATE contacts SET paused_until = now() + ($2 || ' minutes')::interval WHERE chat_id=$1`, [
    chatId,
    String(minutes),
  ]);

const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);

/** Chatdagi kutilayotgan qoralamalarni eskirgan deb belgilash (va inbox'dan yopish). */
async function supersedeDrafts(chatId: number) {
  await sql(
    `UPDATE escalations SET status='done' WHERE id IN (SELECT esc_id FROM drafts WHERE chat_id=$1 AND status='pending')`,
    [chatId]
  );
  const sup = await sql(`UPDATE drafts SET status='superseded' WHERE chat_id=$1 AND status='pending' RETURNING id`, [chatId]);
  if (sup.length) emitScene("approval_resolved", "telegram", { chatId });
}

// ---------- Qoralama amallari (Telegram tugmalari va dashboard uchun umumiy) ----------
export type DraftResult = { ok: true; name: string } | { ok: false; error: string };

/** Qoralamani yuborish. text berilsa — tahrirlangan variant yuboriladi. */
export async function sendDraftById(bot: Bot, id: number, text?: string): Promise<DraftResult> {
  const [draft] = await sql(
    `SELECT d.*, c.name FROM drafts d LEFT JOIN contacts c ON c.chat_id=d.chat_id WHERE d.id=$1`,
    [id]
  );
  if (!draft || (draft.status !== "pending" && draft.status !== "editing"))
    return { ok: false, error: "Bu qoralama eskirgan yoki allaqachon ishlatilgan" };
  const name = draft.name ?? String(draft.chat_id);
  // Tahrirlanmagan qoralama — ARES yozgan, 🤖 belgisi bilan; siz tahrirlagan — sizning matningiz, belgisiz
  const body = text !== undefined && text.trim() !== draft.text ? text.trim() : withMark(draft.text);
  if (!body) return { ok: false, error: "Matn bo'sh" };
  const conn = await getConn();
  if (!conn?.enabled) return { ok: false, error: "Business ulanish yo'q" };
  if (!(await guardOutbound(bot, body, name))) {
    await sql(`UPDATE drafts SET status='rejected' WHERE id=$1`, [id]);
    return { ok: false, error: "🛡 Bloklandi: matnda maxfiy ma'lumot bor" };
  }
  try {
    await bot.api.sendMessage(Number(draft.chat_id), body, {
      business_connection_id: conn.id,
      ...(draft.reply_to ? { reply_parameters: { message_id: Number(draft.reply_to), allow_sending_without_reply: true } } : {}),
    });
  } catch (e: any) {
    return { ok: false, error: `Yuborilmadi: ${e?.description ?? e?.message ?? e}`.slice(0, 190) };
  }
  const edited = text !== undefined && text.trim() !== draft.text;
  await sql(`UPDATE drafts SET status=$2 WHERE id=$1`, [id, edited ? "edited" : "sent"]);
  emitScene("approval_resolved", "telegram", { chatId: Number(draft.chat_id) });
  emitScene("reply_sent", "telegram", { chatId: Number(draft.chat_id) });
  await sql(`UPDATE escalations SET status='done' WHERE id=$1`, [draft.esc_id]);
  await sql(`UPDATE contacts SET language=$2, introduced=true WHERE chat_id=$1`, [draft.chat_id, draft.language]);
  await logMsg(Number(draft.chat_id), edited ? "owner" : "ai", body, draft.category);
  void emitEvent("reply", "core", "telegram", `${name}ga javob (tasdiqlangan)`, Number(draft.chat_id));
  return { ok: true, name };
}

export async function rejectDraftById(id: number): Promise<DraftResult> {
  const [d] = await sql(`UPDATE drafts SET status='rejected' WHERE id=$1 AND status IN ('pending','editing') RETURNING esc_id, chat_id`, [id]);
  if (!d) return { ok: false, error: "Topilmadi yoki allaqachon ishlatilgan" };
  await sql(`UPDATE escalations SET status='done' WHERE id=$1`, [d.esc_id]);
  emitScene("approval_resolved", "telegram", { chatId: Number(d.chat_id) });
  return { ok: true, name: String(d.chat_id) };
}

// ---------- Debounce: ketma-ket xabarlarni yig'ish ----------
/** replyTo — suhbatdoshning oxirgi xabari (Telegram message_id): ARES javobi shu xabarga reply bo'ladi */
type Pending = { timer: NodeJS.Timeout; texts: string[]; firstMsgId: number; name: string; username?: string; replyTo: number; flowId: string; size: number };
const pending = new Map<number, Pending>();

// Siz qo'lda javob yozayotgan chat
let replyTarget: { chatId: number; name: string; draftId?: number } | null = null;
// Siz alohida qoida yozayotgan odam
let ruleTarget: { chatId: number; name: string } | null = null;

type Extra = { translation?: string | null; tasks?: string[] };

function extraHtml(x?: Extra) {
  if (!x) return "";
  return (
    (x.translation ? `\n🌐 <b>Tarjima:</b> ${esc(x.translation.slice(0, 1200))}\n` : "") +
    (x.tasks?.length ? `\n📌 <b>Vazifa:</b>\n${x.tasks.map((t) => `• ${esc(t)}`).join("\n")}\n` : "")
  );
}

const contactRow = (kb: InlineKeyboard, chatId: number) =>
  kb.row().text("👤 Tanish", `j:kind:${chatId}:friend`).text("🛒 Mijoz", `j:kind:${chatId}:client`).text("📏 Qoida", `j:rule:${chatId}`);

const fmtDue = (d: Date) => d.toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Vazifalarni saqlash; muddati bo'lsa — 30 daqiqa oldin eslatma. */
async function saveTasks(chatId: number, who: string, source: "chat" | "group", tasks: { text: string; due: string | null }[], flowId?: string) {
  const out: string[] = [];
  for (const t of tasks.slice(0, 5)) {
    // NEURAL: Secretary AI vazifa yaratadi (alohida agent ishi, oqimga bog'langan)
    const secTask = await beginTask("secretary", "create_task", `Vazifa: ${t.text}`, { flowId, ref: `chat:${chatId}` });
    const due = t.due ? new Date(t.due) : null;
    const valid = due && !isNaN(due.getTime()) && due.getTime() > Date.now();
    void hqPost("TASKS", `Yangi vazifa — ${who}`, t.text + (valid ? `\n⏰ Muddat: ${fmtDue(due!)}` : "")).catch(() => {});
    const [row] = await sql(`INSERT INTO tasks (source, chat_id, who, text, due_at) VALUES ($1,$2,$3,$4,$5) RETURNING id, text`, [
      source,
      chatId,
      who,
      t.text,
      valid ? due!.toISOString() : null,
    ]);
    void observe({
      nodes: [{ id: `task:${row.id}`, type: "task", label: row.text, parent: "agent:secretary" }],
      edges: [["agent:secretary", `task:${row.id}`, "task"], ...(chatId && chatId > 0 ? ([[`contact:${chatId}`, `task:${row.id}`, "asked"]] as [string, string, string][]) : [])],
      pulse: ["agent:secretary", `task:${row.id}`],
      pulseKind: "create",
    });
    await emitEvent("node", "core", "secretary", `✅ Yangi vazifa: ${t.text}`, chatId, `task:${row.id}`, { taskId: secTask, flowId, size: t.text.length });
    if (valid) {
      const at = new Date(Math.max(Date.now() + 60_000, due!.getTime() - 30 * 60_000));
      await sql(`INSERT INTO reminders (id, text, at) VALUES ($1,$2,$3)`, [
        Math.random().toString(36).slice(2, 8),
        `📌 ${who}: ${t.text} (${fmtDue(due!)})`,
        at.toISOString(),
      ]);
      out.push(`${t.text} — ${fmtDue(due!)} ⏰`);
    } else out.push(t.text);
    await endTask(secTask, true);
  }
  if (out.length) void emitEvent("reminder", "secretary", "core", `${who}: ${out.length} ta vazifa saqlandi`, chatId, undefined, { flowId });
  return out;
}

// ---------- Business update'lar (OWNER middleware'dan OLDIN ro'yxatdan o'tadi) ----------
export function registerJarvisBusiness(bot: Bot) {
  bot.on("business_connection", async (ctx) => {
    const bc = ctx.businessConnection;
    if (bc.user.id !== OWNER_ID) return; // boshqa birov o'z akkauntini ulasa — e'tibor bermaymiz
    const conn: Conn = { id: bc.id, enabled: bc.is_enabled, canReply: Boolean(bc.rights?.can_reply) };
    await kvSet("business_connection", conn);
    if (!conn.enabled) emitScene("disconnected", "telegram");
    await bot.api.sendMessage(
      OWNER_ID,
      conn.enabled
        ? `🔗 ARES akkauntingizga ulandi.${conn.canReply ? "" : "\n⚠️ 'Xabarlarga javob berish' ruxsatini yoqing."}`
        : "🔌 ARES akkauntingizdan uzildi."
    );
  });

  bot.on("business_message", async (ctx) => {
    const m = ctx.businessMessage;
    const conn = await getConn();
    if (!conn || conn.id !== m.business_connection_id || !conn.enabled) return;

    const chatId = m.chat.id;
    // Fayl bo'lsa: "[📎 report.pdf — PDF hujjat, 120 KB]" + caption
    const file = describeMessage(m);
    const caption = m.text ?? m.caption ?? "";
    // Ovozli xabar / dumaloq video / audio — matnga o'giramiz (GROQ_API_KEY yoki OPENAI_API_KEY bo'lsa)
    const vk = voiceKind(m);
    const voice = vk ? await voiceText(bot, m) : null;
    const head = vk && voice ? voiceLine(vk, voice.seconds, voice.text) : file ? fileTag(file) : "";
    const text = [head, caption].filter(Boolean).join("\n");

    // Siz o'zingiz yozdingiz → ARES bu chatda jim turadi
    if (m.from?.id === OWNER_ID) {
      // Siz o'zingiz yozdingiz: kutilayotgan ARES javobi bekor bo'ladi (siz javob berdingiz)
      if (text) await logMsg(chatId, "owner", text);
      await supersedeDrafts(chatId);
      const p = pending.get(chatId);
      if (p) {
        clearTimeout(p.timer);
        pending.delete(chatId);
      }
      await sql(
        `INSERT INTO contacts (chat_id, owner_last_at) VALUES ($1, now())
         ON CONFLICT (chat_id) DO UPDATE SET owner_last_at = now()`,
        [chatId]
      );
      return;
    }

    const name = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ") || "Noma'lum";
    const username = m.from?.username;
    const [contact] = await sql(
      `INSERT INTO contacts (chat_id, name, username) VALUES ($1,$2,$3)
       ON CONFLICT (chat_id) DO UPDATE SET name=$2, username=$3, last_seen=now()
       RETURNING *`,
      [chatId, name, username ?? null]
    );

    if (contact.is_spam) return;

    if (file) await saveFile(chatId, file);
    // Boshqa turdagi xabar (joylashuv, kontakt, so'rovnoma...) — sizga yetkazamiz
    if (!text) {
      await logMsg(chatId, "in", "[media xabar]");
      if ((await getMode()) === "on") await notifyOwner(bot, chatId, name, username, "unclear", "[media xabar]", "Matnsiz xabar yubordi — o'zingiz ko'ring.", null);
      return;
    }

    const msgId = await logMsg(chatId, "in", text);
    // NEURAL: bitta debounce to'plami = bitta oqim (flow)
    const flowId = pending.get(chatId)?.flowId ?? `tg:${chatId}:${msgId}`;
    void emitEvent("message_in", "telegram", "core", `${name}: ${text}`, chatId, undefined, { flowId, size: Buffer.byteLength(text) });
    emitScene("message_received", "telegram", { chatId });

    // Haqorat → o'sha zahoti qat'iy ogohlantirish (AI javob jarayoni to'xtaydi)
    if (
      conn.canReply &&
      (await handleAbuse(
        bot,
        { place: "chat", chatId, userId: m.from?.id, username, name, messageId: m.message_id, text, msgTime: new Date(m.date * 1000) },
        async (t) => {
          await bot.api.sendMessage(chatId, t, {
            business_connection_id: conn.id,
            reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true },
          });
          await logMsg(chatId, "ai", t, "spam");
          await sql(`UPDATE contacts SET notice_at=now(), introduced=true WHERE chat_id=$1`, [chatId]);
        }
      ))
    )
      return;

    if ((await getMode()) === "off" || !jarvisEnabled) return;
    if (contact.paused_until && new Date(contact.paused_until) > new Date()) return;

    // Siz shu chatda yaqinda yozgan bo'lsangiz — bu sizning suhbatingiz: ARES OWNER_GRACE_MIN kutadi
    const ownerChatting =
      contact.owner_last_at && Date.now() - new Date(contact.owner_last_at).getTime() < OWNER_CONVO_MIN * 60_000;
    const delay = ownerChatting ? OWNER_GRACE_MIN * 60_000 : DEBOUNCE_MS;

    // Debounce (ketma-ket xabarlar bitta javobga)
    const p = pending.get(chatId);
    if (p) {
      clearTimeout(p.timer);
      p.texts.push(text);
      p.size += Buffer.byteLength(text);
      p.replyTo = m.message_id;
      p.timer = setTimeout(() => processChat(bot, chatId), delay);
    } else {
      pending.set(chatId, {
        texts: [text],
        replyTo: m.message_id,
        firstMsgId: msgId,
        flowId,
        size: Buffer.byteLength(text),
        name,
        username,
        timer: setTimeout(() => processChat(bot, chatId), delay),
      });
    }
  });
}

async function processChat(bot: Bot, chatId: number) {
  if (!pending.has(chatId)) return;
  emitScene("ai_thinking", "telegram", { chatId, active: true });
  try {
    await processChatInner(bot, chatId);
  } finally {
    emitScene("ai_thinking", "telegram", { chatId, active: false });
  }
}

async function processChatInner(bot: Bot, chatId: number) {
  const p = pending.get(chatId);
  pending.delete(chatId);
  if (!p) return;
  const flowId = p.flowId;
  // NEURAL: Telegram AI ishi (xabarni qayta ishlash) — tugaganda done/failed
  const tgTask = await beginTask("telegram", "message", `Xabar: ${p.name}`, { flowId, ref: `chat:${chatId}` });
  let coreTask: number | null = null;
  let failed: string | null = null;

  try {
    const conn = await getConn();
    if (!conn?.enabled) return;

    // Limit: bir chatga soatiga N ta javob (xarajat va suiiste'moldan himoya)
    const [{ n }] = await sql(
      `SELECT (SELECT count(*) FROM messages WHERE chat_id=$1 AND direction='ai' AND created_at > now() - interval '1 hour')
            + (SELECT count(*) FROM drafts WHERE chat_id=$1 AND created_at > now() - interval '1 hour') AS n`,
      [chatId]
    );
    const incoming = p.texts.join("\n");
    if (Number(n) >= MAX_REPLIES_PER_HOUR) {
      await pauseChat(chatId, 60);
      await notifyOwner(bot, chatId, p.name, p.username, "unclear", incoming, "Juda ko'p xabar — ARES bu chatda 1 soatga to'xtadi.", null);
      return;
    }

    const history = (
      await sql(
        `SELECT direction, text FROM messages WHERE chat_id=$1 AND id < $2 ORDER BY id DESC LIMIT 20`,
        [chatId, p.firstMsgId]
      )
    ).reverse() as HistoryItem[];

    const [contact] = await sql(
      `SELECT introduced, kind, notes, custom_rule, reply_mode, owner_last_at,
              EXISTS (SELECT 1 FROM messages WHERE chat_id=$1 AND direction='owner') AS owner_talked
         FROM contacts WHERE chat_id=$1`,
      [chatId]
    );
    // Qora ro'yxat: hech qachon javob bermaymiz va AI'ga yubormaymiz (xabar bazada qoladi)
    if (contact?.reply_mode === "never") return;
    const { rules, facts } = await getRules();
    const settings = await getSettings();

    // Tanishlarga alohida qoida
    if (!contact?.reply_mode && contact?.kind === "friend" && settings.friends === "off") {
      await notifyOwner(bot, chatId, p.name, p.username, "personal", incoming, "Tanishingiz yozdi (ARES javob bermaydi).", null);
      return;
    }

    // Ustuvorlik: kontaktning o'z rejimi > (eslatma bo'lmasa) tanishlar sozlamasi > umumiy rejim
    const globalMode = await getReplyMode();
    let mode: ReplyMode =
      contact?.reply_mode === "auto" || contact?.reply_mode === "draft"
        ? contact.reply_mode
        : contact?.kind === "friend" && globalMode !== "notify"
          ? (settings.friends as ReplyMode)
          : globalMode;
    if (mode === "auto") {
      const [{ today }] = await sql(
        `SELECT count(*)::int AS today FROM messages WHERE direction='ai'
           AND created_at > date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'`
      );
      if (today >= DAILY_AUTO_LIMIT) {
        mode = "draft";
        if (!(await kvGet<boolean>("daily_limit_warned:" + new Date().toDateString(), false))) {
          await kvSet("daily_limit_warned:" + new Date().toDateString(), true);
          await bot.api
            .sendMessage(OWNER_ID, `⚠️ Bugun ${DAILY_AUTO_LIMIT} ta avto javob berildi. Ertagacha qoralama rejimida ishlayman.`)
            .catch(() => {});
        }
      }
    }
    // So'nggi 30 daqiqadagi fayllar — ochib bo'ladiganlari haqiqatan o'qiladi
    const files = await recentFiles(chatId);
    const attachments = files.length ? await Promise.all(files.map((f) => toAttachment(bot, f))) : [];

    coreTask = await beginTask("core", "analyze", `Tahlil: ${p.name}`, { flowId, ref: `chat:${chatId}` });
    void emitEvent("process", "core", "core", `${p.name}: xabar tahlil qilinmoqda`, chatId, undefined, { status: "running", taskId: coreTask, flowId, size: p.size });
    const d = await decide({
      mode,
      attachments,
      incoming,
      history,
      rules,
      facts,
      introduced: Boolean(contact?.introduced || contact?.owner_talked),
      ownerConversation: Boolean(contact?.owner_talked),
      contactName: p.name,
      profile: { kind: contact?.kind ?? "unknown", notes: contact?.notes ?? null, customRule: contact?.custom_rule ?? null },
    });

    // Tanishtiruv faqat sizga birinchi bo'lib yozgan (siz hali gaplashmagan) odamlarga.
    // Siz o'zingiz gaplashgan suhbatda ARES shunchaki mavzuni davom ettiradi (oxirida 🤖 belgisi).
    if (!contact?.introduced && !contact?.owner_talked && d.category !== "spam") d.reply = withIntro(d.reply);

    await endTask(coreTask, true);
    void emitEvent("process", "core", "core", `${p.name}: tahlil tugadi (${d.category})`, chatId, undefined, { status: "ok", taskId: coreTask, flowId });

    // Contact Intelligence: odam haqidagi xulosani yangilash
    if (d.contact_note) await sql(`UPDATE contacts SET notes=$2 WHERE chat_id=$1`, [chatId, d.contact_note.slice(0, 400)]);
    // NEURAL: Memory AI kontekstni saqlaydi (bir kontakt — bitta yozuv, yangilanadi). Teg "contact" — orkestrator prompt'iga kirmaydi.
    if (d.contact_note && d.category !== "spam") {
      await withTask("memory", "store_context", `Kontekst: ${p.name}`, { flowId, ref: `chat:${chatId}` }, async (memTask) => {
        await sql(
          `INSERT INTO memory (id, category, title, content, tags, agent_id) VALUES ($1,'history',$2,$3,$4,'memory')
           ON CONFLICT (id) DO UPDATE SET title=$2, content=$3, updated_at=now()`,
          [`contact-${chatId}`, `Kontakt: ${p.name}`.slice(0, 120), d.contact_note.slice(0, 400), ["contact", "telegram"]]
        );
        await emitEvent("memory", "core", "memory", `Kontekst saqlandi: ${p.name}`, chatId, `memory:contact-${chatId}`, { taskId: memTask, flowId, size: d.contact_note.length });
      });
    }

    // Muhim/tushunarsiz xabar — avto rejimda ham sizning tasdig'ingiz bilan
    // Faqat haqiqatan muhim (pul, shartnoma, uchrashuv, shoshilinch) xabar — avto rejimda ham tasdiq bilan.
    // Oddiy shaxsiy gap yoki "egasi ko'rsin" belgisi qoralamaga aylanmaydi — javob ketadi, egasiga esa bildiriladi.
    if (mode === "auto" && settings.importantConfirm && d.category === "important") mode = "draft";

    const extra: Extra = {
      translation: settings.translate && d.language !== "uz" ? d.translation : null,
      tasks: settings.tasks && d.category !== "spam" ? await saveTasks(chatId, p.name, "chat", d.tasks, flowId) : [],
    };

    await sql(`UPDATE messages SET category=$2 WHERE chat_id=$1 AND id >= $3 AND direction='in'`, [
      chatId,
      d.category,
      p.firstMsgId,
    ]);

    if (d.category === "spam") {
      await sql(`UPDATE contacts SET is_spam=true WHERE chat_id=$1`, [chatId]);
      // Eslatma rejimida spam: javob ham, bildirishnoma ham yo'q
      if (mode !== "notify") await notifyOwner(bot, chatId, p.name, p.username, "spam", incoming, d.owner_summary, null);
      return;
    }

    // ---- ESLATMA rejimi: bir marta "Men ARES..." (12 soatda), qolgani — faqat sizga karta ----
    if (mode === "notify") {
      const [c2] = await sql(
        `SELECT (notice_at IS NOT NULL AND notice_at > now() - ($2 || ' hours')::interval) AS noticed,
                (owner_last_at IS NOT NULL AND owner_last_at > now() - ($2 || ' hours')::interval) AS owner_recent
           FROM contacts WHERE chat_id=$1`,
        [chatId, String(NOTICE_HOURS)]
      );
      let noticeSent = false;
      if (!c2?.noticed && !c2?.owner_recent && conn.canReply) {
        await bot.api.sendMessage(chatId, NOTICE_TEXT, {
          business_connection_id: conn.id,
          reply_parameters: { message_id: p.replyTo, allow_sending_without_reply: true },
        });
        await logMsg(chatId, "ai", NOTICE_TEXT, d.category);
        await sql(`UPDATE contacts SET notice_at=now(), introduced=true WHERE chat_id=$1`, [chatId]);
        void emitEvent("reply", "core", "telegram", `${p.name}: eslatma yuborildi`, chatId, undefined, { flowId, size: Buffer.byteLength(NOTICE_TEXT) });
        emitScene("reply_sent", "telegram", { chatId });
        noticeSent = true;
      }
      await notifyOwner(bot, chatId, p.name, p.username, d.category, incoming, d.owner_summary, noticeSent ? NOTICE_TEXT : null, extra);
      return;
    }

    // ---- QORALAMA rejimi: javob sizga taklif qilinadi, ✅ bossangiz yuboriladi ----
    if (mode === "draft") {
      if (d.reply) {
        await supersedeDrafts(chatId);
        await sendDraftCard(bot, chatId, p.name, p.username, d.category, incoming, d.owner_summary, d.reply, d.language, extra, p.replyTo);
      } else {
        await notifyOwner(bot, chatId, p.name, p.username, d.category, incoming, d.owner_summary, null, extra);
      }
      return;
    }

    // ---- AVTO rejim (faqat API key bilan) ----
    let sent: string | null = null;
    if (d.reply) d.reply = withMark(d.reply);
    if (d.reply && conn.canReply && (await guardOutbound(bot, d.reply, p.name))) {
      await bot.api.sendChatAction(chatId, "typing", { business_connection_id: conn.id }).catch(() => {});
      await new Promise((r) => setTimeout(r, Math.min(4000, 800 + d.reply!.length * 20)));
      await bot.api.sendMessage(chatId, d.reply, {
        business_connection_id: conn.id,
        // Javob — suhbatdoshning oxirgi xabariga reply (xabar o'chirilgan bo'lsa ham yuboriladi)
        reply_parameters: { message_id: p.replyTo, allow_sending_without_reply: true },
      });
      await logMsg(chatId, "ai", d.reply, d.category);
      void emitEvent("reply", "core", "telegram", `${p.name}ga javob: ${d.reply}`, chatId, undefined, { flowId, size: Buffer.byteLength(d.reply) });
      emitScene("reply_sent", "telegram", { chatId });
      await sql(`UPDATE contacts SET introduced=true, language=$2 WHERE chat_id=$1`, [chatId, d.language]);
      sent = d.reply;
    }

    if (d.notify_owner || d.category === "important" || d.category === "unclear" || extra.tasks?.length) {
      await notifyOwner(bot, chatId, p.name, p.username, d.category, incoming, d.owner_summary, sent, extra);
    }
  } catch (e: any) {
    failed = String(e?.message ?? e);
    console.error("ARES xatosi:", e);
    void logError("telegram", e);
    await endTask(coreTask, false, failed);
    // NEURAL: xato aynan shu bog'lanishda (yadro → Telegram) — ip vaqtincha qizil bo'ladi
    void emitEvent("process", "core", "telegram", `${p.name}: xatolik — ${failed}`, chatId, undefined, { status: "error", taskId: tgTask, flowId });
    await bot.api.sendMessage(OWNER_ID, `⚠️ ARES xatosi (${p.name}): ${e?.message ?? e}`).catch(() => {});
  } finally {
    await endTask(tgTask, !failed, failed ?? undefined);
  }
}

async function sendDraftCard(
  bot: Bot,
  chatId: number,
  name: string,
  username: string | undefined,
  category: Category,
  incoming: string,
  summary: string,
  reply: string,
  language: string,
  extra?: Extra,
  replyTo?: number
) {
  const [esc_] = await sql(
    `INSERT INTO escalations (chat_id, category, summary) VALUES ($1,$2,$3) RETURNING id`,
    [chatId, category, summary]
  );
  const [draft] = await sql(
    `INSERT INTO drafts (chat_id, text, category, language, esc_id, reply_to) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [chatId, reply, category, language, esc_.id, replyTo ?? null]
  );
  emitScene("pending_approval", "telegram", { chatId });
  void emitEvent("notify", "telegram", "core", `📝 ${name}: qoralama tayyor`, chatId);

  const kb = new InlineKeyboard()
    .text("✅ Yuborish", `j:send:${draft.id}`)
    .text("✍️ O'zgartirish", `j:edit:${draft.id}`)
    .row()
    .text("✖️ Kerak emas", `j:skip:${draft.id}`)
    .text("🚫 Spam", `j:spam:${chatId}`);
  contactRow(kb, chatId);

  const who = `${esc(name)}${username ? ` (@${esc(username)})` : ""}`;
  await bot.api.sendMessage(
    OWNER_ID,
    `📩 <b>${who}</b> · ${ICON[category]}\n\n` +
      `💬 <i>${esc(incoming.slice(0, 1200))}</i>\n` +
      extraHtml(extra) +
      `\n📝 ${esc(summary)}\n\n` +
      `🤖 <b>Javob qoralamasi:</b>\n${esc(reply.slice(0, 2000))}`,
    { parse_mode: "HTML", reply_markup: kb }
  );
}

async function notifyOwner(
  bot: Bot,
  chatId: number,
  name: string,
  username: string | undefined,
  category: Category,
  incoming: string,
  summary: string,
  aiReply: string | null,
  extra?: Extra
) {
  const [row] = await sql(
    `INSERT INTO escalations (chat_id, category, summary, status) VALUES ($1,$2,$3,$4) RETURNING id`,
    [chatId, category, summary, category === "spam" ? "done" : "open"]
  );
  void emitEvent(category === "spam" ? "spam" : "notify", "telegram", "core", `${ICON[category]} ${name}: ${summary}`, chatId);
  if (category === "unclear" || category === "important") emitScene("escalated", "telegram", { chatId });

  const kb =
    category === "spam"
      ? new InlineKeyboard().text("↩️ Spam emas", `j:unspam:${chatId}`)
      : new InlineKeyboard()
          .text("✍️ Javob yozish", `j:reply:${chatId}`)
          .text("⏸ 1 soat jim", `j:pause:${chatId}`)
          .row()
          .text("✅ Hal qilindi", `j:done:${row.id}`);
  if (category !== "spam") contactRow(kb, chatId);

  const who = `${esc(name)}${username ? ` (@${esc(username)})` : ""}`;
  const body =
    `📩 <b>${who}</b> · ${ICON[category]}\n\n` +
    `💬 <i>${esc(incoming.slice(0, 1200))}</i>\n` +
    extraHtml(extra) +
    `\n📝 ${esc(summary)}` +
    (aiReply ? `\n\n🤖 ARES javobi:\n${esc(aiReply.slice(0, 800))}` : "");

  await bot.api.sendMessage(OWNER_ID, body, { parse_mode: "HTML", reply_markup: kb });
}

// ---------- Egasi uchun buyruqlar va tugmalar (OWNER middleware'dan KEYIN) ----------
export function registerJarvisOwner(bot: Bot) {
  bot.callbackQuery(/^j:(reply|pause|done|unspam|send|edit|skip|spam):(-?\d+)$/, async (ctx) => {
    const [, action, idStr] = ctx.match!;
    const id = Number(idStr);

    if (action === "send" || action === "edit" || action === "skip") {
      const [draft] = await sql(
        `SELECT d.*, c.name FROM drafts d LEFT JOIN contacts c ON c.chat_id=d.chat_id WHERE d.id=$1`,
        [id]
      );
      if (!draft || draft.status !== "pending") {
        await ctx.answerCallbackQuery({ text: "Bu qoralama eskirgan yoki allaqachon ishlatilgan." });
        await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
        return;
      }
      const name = draft.name ?? String(draft.chat_id);

      if (action === "skip") {
        await rejectDraftById(id);
        await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
        return ctx.answerCallbackQuery({ text: "Yuborilmadi" });
      }

      if (action === "edit") {
        await sql(`UPDATE drafts SET status='editing' WHERE id=$1`, [id]);
        replyTarget = { chatId: Number(draft.chat_id), name, draftId: id };
        await ctx.answerCallbackQuery();
        return ctx.reply(
          `✍️ ${esc(name)} uchun o'z variantingizni yozing (qoralamani bosib nusxalashingiz mumkin):\n\n<code>${esc(draft.text)}</code>\n\nBekor qilish: /cancel`,
          { parse_mode: "HTML" }
        );
      }

      // send
      const r = await sendDraftById(bot, id);
      if (!r.ok) return ctx.answerCallbackQuery({ text: r.error, show_alert: true });
      await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard().text("✅ Yuborildi", "noop") }).catch(() => {});
      return ctx.answerCallbackQuery({ text: "✅ Yuborildi" });
    }

    if (action === "spam") {
      await sql(`UPDATE contacts SET is_spam=true WHERE chat_id=$1`, [id]);
      await sql(`UPDATE drafts SET status='rejected' WHERE chat_id=$1 AND status='pending'`, [id]);
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
      return ctx.answerCallbackQuery({ text: "🚫 Spam deb belgilandi" });
    }

    if (action === "reply") {
      const [c] = await sql(`SELECT name FROM contacts WHERE chat_id=$1`, [id]);
      replyTarget = { chatId: id, name: c?.name ?? String(id) };
      await ctx.reply(`✍️ ${replyTarget.name} uchun javobingizni yozing. Bekor qilish: /cancel`);
    } else if (action === "pause") {
      await pauseChat(id, 60);
      await ctx.reply("⏸ ARES bu chatda 1 soat jim turadi.");
    } else if (action === "done") {
      await sql(`UPDATE escalations SET status='done' WHERE id=$1`, [id]);
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    } else if (action === "unspam") {
      await sql(`UPDATE contacts SET is_spam=false WHERE chat_id=$1`, [id]);
      await ctx.reply("↩️ Spam ro'yxatidan chiqarildi.");
    }
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("noop", (ctx) => ctx.answerCallbackQuery());

  // Contact Intelligence: odamni tanish/mijoz deb belgilash va unga alohida qoida
  bot.callbackQuery(/^j:kind:(-?\d+):(friend|client)$/, async (ctx) => {
    const [, id, kind] = ctx.match!;
    await sql(`UPDATE contacts SET kind=$2 WHERE chat_id=$1`, [Number(id), kind]);
    await ctx.answerCallbackQuery({ text: kind === "friend" ? "👤 Tanish deb belgilandi" : "🛒 Mijoz deb belgilandi" });
  });
  bot.callbackQuery(/^j:rule:(-?\d+)$/, async (ctx) => {
    const id = Number(ctx.match![1]);
    const [c] = await sql(`SELECT name, custom_rule FROM contacts WHERE chat_id=$1`, [id]);
    ruleTarget = { chatId: id, name: c?.name ?? String(id) };
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `📏 ${c?.name ?? id} uchun alohida qoida yozing (masalan: "har doim ruscha yoz", "chegirma bermagin", "faqat salomlash").\n` +
        (c?.custom_rule ? `Hozirgi: ${c.custom_rule}\n` : "") +
        `O'chirish uchun: - (chiziqcha). Bekor: /cancel`
    );
  });

  bot.command("cancel", async (ctx) => {
    if (replyTarget?.draftId) await sql(`UPDATE drafts SET status='pending' WHERE id=$1`, [replyTarget.draftId]);
    replyTarget = null;
    ruleTarget = null;
    await ctx.reply("Bekor qilindi.");
  });

  bot.command("jarvis", async (ctx) => {
    const arg = ctx.match.trim();
    if (arg === "on" || arg === "off") await kvSet("jarvis_mode", arg);
    if (arg === "draft") await kvSet("reply_mode", "draft");
    if (arg === "notify") await kvSet("reply_mode", "notify");
    if (arg === "auto") {
      if (!hasApiKey && !hasSubscription) return ctx.reply("❌ AI token yo'q (CLAUDE_CODE_OAUTH_TOKEN yoki API key).");
      await kvSet("reply_mode", "auto");
      if (!hasApiKey)
        await ctx.reply(
          `⚡ Avto rejim Pro obuna orqali yoqildi.\nKuniga ${DAILY_AUTO_LIMIT} tagacha javob, keyin qoralamaga o'tadi.\nQaytarish: /jarvis draft`
        );
    }
    const [mode, conn, { rows }, replyMode] = await Promise.all([getMode(), getConn(), getRules(), getReplyMode()]);
    const q = await queueStats();
    await ctx.reply(
      `🤖 ARES: ${mode === "on" ? "🟢 AI Active" : "🔴 o'chiq"}\n` +
        `🔗 Business ulanish: ${conn?.enabled ? (conn.canReply ? "✅" : "⚠️ javob ruxsati yo'q") : "❌ ulanmagan"}\n` +
        `✍️ Javob rejimi: ${
          replyMode === "notify"
            ? "🔔 Eslatma — bir marta tanishtiradi, qolganini sizga yetkazadi"
            : replyMode === "draft"
              ? "📝 Qoralama — siz tasdiqlaysiz"
              : `⚡ Avto — o'zi yuboradi (${hasApiKey ? "API" : "Pro"}, kuniga ${DAILY_AUTO_LIMIT})`
        }\n` +
        `🔑 AI: ${hasApiKey ? "API key ✅" : hasSubscription ? "Pro obuna ✅" : "❌ token yo'q"}\n` +
        `📚 Qoidalar/ma'lumotlar: ${rows.length}\n📥 Navbatda: ${q.total} (📝 ${q.drafts} tasdiq kutmoqda · 💬 ${q.waiting} javobingizni kutmoqda)\n\n` +
        `/jarvis on · /jarvis off\n/jarvis notify · /jarvis draft · /jarvis auto\n/rule <matn> · /fact <matn> · /rules · /delrule <id>\n/inbox`
    );
  });

  bot.command(["rule", "fact"], async (ctx) => {
    const content = ctx.match.trim();
    const kind = ctx.message!.text.startsWith("/fact") ? "fact" : "rule";
    if (!content) return ctx.reply(`Misol: /${kind} ${kind === "fact" ? "Landing sayt narxi: 300$ dan, muddat 5-7 kun" : "Rus tilida yozganlarga ham o'zbekcha emas, ruscha javob ber"}`);
    const [r] = await sql(`INSERT INTO jarvis_rules (kind, content) VALUES ($1,$2) RETURNING id`, [kind, content]);
    await ctx.reply(`✅ ${kind === "fact" ? "Ma'lumot" : "Qoida"} qo'shildi (#${r.id})`);
  });

  bot.command("rules", async (ctx) => {
    const { rows } = await getRules();
    if (!rows.length) return ctx.reply("Hali qoida yo'q. /rule yoki /fact bilan qo'shing.");
    await ctx.reply(rows.map((r) => `#${r.id} ${r.kind === "fact" ? "📚" : "📏"} ${r.content}`).join("\n"));
  });

  bot.command("delrule", async (ctx) => {
    await sql(`DELETE FROM jarvis_rules WHERE id=$1`, [Number(ctx.match)]);
    await ctx.reply("O'chirildi.");
  });

  bot.command("inbox", async (ctx) => {
    const rows = await sql(
      `SELECT e.id, e.category, e.summary, c.name, c.username FROM escalations e
         LEFT JOIN contacts c ON c.chat_id = e.chat_id
        WHERE e.status='open' ORDER BY e.id DESC LIMIT 15`
    );
    if (!rows.length) return ctx.reply("📥 Ochiq xabar yo'q.");
    await ctx.reply(
      rows.map((r) => `#${r.id} ${ICON[r.category as Category]} ${r.name ?? ""}${r.username ? ` @${r.username}` : ""}\n   ${r.summary}`).join("\n\n")
    );
  });
}

/** Siz "✍️ Javob yozish" ni bosgan bo'lsangiz — keyingi matningiz o'sha odamga ketadi. */
export async function tryOwnerManualReply(ctx: Context): Promise<boolean> {
  if (ruleTarget && ctx.message?.text && !ctx.message.text.startsWith("/")) {
    const t = ruleTarget;
    ruleTarget = null;
    const rule = ctx.message.text.trim() === "-" ? null : ctx.message.text.trim();
    await sql(`UPDATE contacts SET custom_rule=$2 WHERE chat_id=$1`, [t.chatId, rule]);
    await ctx.reply(rule ? `📏 ${t.name} uchun qoida saqlandi.` : `📏 ${t.name} uchun qoida o'chirildi.`);
    return true;
  }
  if (!replyTarget || !ctx.message?.text || ctx.message.text.startsWith("/")) return false;
  const conn = await getConn();
  const target = replyTarget;
  replyTarget = null;
  if (!conn?.enabled) {
    await ctx.reply("❌ Business ulanish yo'q.");
    return true;
  }
  await ctx.api.sendMessage(target.chatId, ctx.message.text, { business_connection_id: conn.id });
  await logMsg(target.chatId, "owner", ctx.message.text);
  if (target.draftId) {
    await sql(`UPDATE drafts SET status='edited' WHERE id=$1`, [target.draftId]);
    await sql(`UPDATE escalations SET status='done' WHERE id=(SELECT esc_id FROM drafts WHERE id=$1)`, [target.draftId]);
  }
  void emitEvent("reply", "core", "telegram", `Siz ${target.name}ga javob yozdingiz`, target.chatId);
  await sql(`UPDATE contacts SET owner_last_at=now() WHERE chat_id=$1`, [target.chatId]);
  await ctx.reply(`✅ ${target.name}ga yuborildi.`);
  return true;
}
