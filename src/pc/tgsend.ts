/**
 * Egasi nomidan Telegram'da xabar yuborish — ishonchli yo'l birinchi:
 *   1) Userbot (egasining akkaunti, MTProto) — istalgan @username yoki kontaktga; Telegram yuborilganini tasdiqlaydi.
 *   2) Telegram Business ulanishi — oxirgi 24 soatda yozishgan chatlarga; Telegram tasdiqlaydi.
 *   3) Faqat ikkalasi ham bo'lmasa — kompyuterdagi Telegram Desktop (oyna boshqaruvi; tekshirib bo'lmaydi).
 * Qabul qiluvchi: @username, t.me/havola, chat_id yoki kontakt ismi (ARES bazasidagi kontaktlardan, bitta mos kelsa).
 */
import type { Bot } from "grammy";
import { sql, kvGet } from "../db.js";
import { emitEvent } from "../events.js";
import { guardOutbound } from "../jarvis/handlers.js";
import { userbotClient } from "../userbot/userbot.js";
import { pcInfo, pcOnline } from "./hub.js";
import { pcTelegramOpen, pcTelegramSend } from "./actions.js";

let bot: Bot | null = null;
export const setTgSendBot = (b: Bot) => void (bot = b);

type Contact = { chat_id: string; name: string | null; username: string | null };
export type SendResult = { via: "userbot" | "business" | "desktop"; to: string; verified: boolean; note?: string; username?: string | null };

/** Qabul qiluvchini aniqlash: aniq username / chat_id / bitta mos ism. Bir nechta bo'lsa — xato bilan ro'yxat. */
async function resolve(to: string): Promise<{ contact: Contact | null; username: string | null; chatId: string | null; label: string }> {
  const q = to.trim().replace(/^(https?:\/\/)?(www\.)?(t|telegram)\.me\//i, "").replace(/^@/, "").replace(/\/$/, "");
  if (/^-?\d{5,}$/.test(q)) {
    const [c] = await sql<Contact>(`SELECT chat_id::text, name, username FROM contacts WHERE chat_id=$1`, [q]);
    return { contact: c ?? null, username: c?.username ?? null, chatId: q, label: c?.name ?? q };
  }
  const rows = await sql<Contact & { exact: boolean }>(
    `SELECT chat_id::text, name, username, lower(coalesce(username,''))=lower($1) AS exact
       FROM contacts
      WHERE NOT coalesce(is_spam,false) AND (lower(coalesce(username,''))=lower($1) OR name ILIKE '%'||$1||'%')
      ORDER BY exact DESC, last_seen DESC LIMIT 6`,
    [q]
  );
  const exact = rows.find((r) => r.exact);
  if (exact) return { contact: exact, username: exact.username, chatId: exact.chat_id, label: `${exact.name ?? ""} @${exact.username}`.trim() };
  if (rows.length === 1) return { contact: rows[0], username: rows[0].username, chatId: rows[0].chat_id, label: `${rows[0].name ?? ""}${rows[0].username ? ` @${rows[0].username}` : ""}` };
  if (rows.length > 1)
    throw new Error(`«${q}» ismli bir nechta odam bor: ${rows.map((r) => `${r.name ?? "?"}${r.username ? ` (@${r.username})` : ""}`).join(", ")} — qaysi biri? @username bilan ayting.`);
  // bazada yo'q: username ko'rinishida bo'lsa — userbot o'zi topadi
  if (/^[a-zA-Z][\w]{3,31}$/.test(q)) return { contact: null, username: q, chatId: null, label: `@${q}` };
  throw new Error(`«${to}» topilmadi. @username yoki t.me havolasini ayting.`);
}

export async function sendAsOwner(
  to: string,
  text: string,
  device?: string | null,
  /** qabul qiluvchi aniqlangach, yuborishdan OLDIN (masalan: chatni kompyuterda ochib qo'yish) */
  beforeSend?: (r: { username: string | null; label: string }) => Promise<void>
): Promise<SendResult> {
  const body = text.trim();
  if (!body) throw new Error("Matn bo'sh");
  if (body.length > 4000) throw new Error("Matn juda uzun (4000 belgigacha)");
  if (bot && !(await guardOutbound(bot, body, "egasi nomidan xabar"))) throw new Error("🛡 Bloklandi: matnda maxfiy ma'lumot bor");
  const r = await resolve(to);
  if (beforeSend) await beforeSend(r).catch(() => {});
  const errors: string[] = [];

  // 1) Userbot
  const ub = userbotClient();
  if (ub && (r.username || r.chatId)) {
    try {
      const peer: any = r.username ? r.username : r.chatId;
      const m: any = await ub.sendMessage(peer, { message: body });
      if (m?.id) {
        await done(r, body, "userbot");
        return { via: "userbot", to: r.label, verified: true, username: r.username };
      }
      errors.push("userbot: javob yo'q");
    } catch (e: any) {
      errors.push(`userbot: ${e?.errorMessage ?? e?.message ?? e}`);
    }
  }

  // 2) Telegram Business
  const conn = await kvGet<{ id: string; enabled: boolean; canReply: boolean } | null>("business_connection", null);
  if (bot && conn?.enabled && conn.canReply && r.chatId) {
    try {
      const m = await bot.api.sendMessage(Number(r.chatId), body, { business_connection_id: conn.id });
      if (m?.message_id) {
        await done(r, body, "business", false); // business_message update o'zi yozib qo'yadi
        return { via: "business", to: r.label, verified: true, username: r.username };
      }
    } catch (e: any) {
      const d = String(e?.description ?? e?.message ?? e);
      errors.push(`business: ${/not found|BUSINESS_PEER|peer_id|chat not found|PEER_ID|USAGE/i.test(d) ? "bu chat Business orqali yozib bo'lmaydi (oxirgi 24 soatda yozishmagan bo'lishi mumkin)" : d}`);
    }
  } else if (!r.chatId && conn?.enabled) errors.push("business: bu odam bilan ARES orqali yozishma yo'q (chat_id noma'lum)");

  // 3) Kompyuterdagi Telegram Desktop (faqat username bilan; tekshirib bo'lmaydi)
  if (r.username && pcOnline(device)) {
    try {
      await pcTelegramSend(`@${r.username}`, body, device);
      return { via: "desktop", to: r.label, verified: false, note: "Kompyuterdagi Telegram orqali yuborildi — Telegram buni tasdiqlamaydi, ekranda tekshiring." };
    } catch (e: any) {
      errors.push(`kompyuter: ${e?.message ?? e}`);
    }
  }
  throw new Error(`Yuborilmadi (${r.label}). ${errors.join("; ") || "Userbot ham, Business ulanish ham yo'q"}`);
}

async function done(r: { chatId: string | null; label: string }, text: string, via: string, log = true) {
  if (log && r.chatId) await sql(`INSERT INTO messages (chat_id, direction, text) VALUES ($1,'owner',$2)`, [r.chatId, text]).catch(() => {});
  void emitEvent("task_done", "telegram", "core", `✉️ ${r.label} ga yozildi (${via})`, undefined, "agent:telegram", { status: "ok" });
}

/** Yuborilgan chatni egasining kompyuteridagi Telegram'da ochib ko'rsatish. Natija — egasiga aytiladigan qisqa izoh. */
export async function showChatOnPc(username: string | null | undefined, device?: string | null): Promise<string> {
  if (!username) return "Kompyuterda ochilmadi: bu odamning @username'i yo'q.";
  if (!pcOnline(device)) return "Kompyuter oflayn — Telegram'da ochib ko'rsatilmadi.";
  // 1.4.7 dan eski agent Telegram'ni "yashirin" belgisi bilan ochib, oynasini yo'qotib qo'yadi — ularga buyurmaymiz
  const v = String(pcInfo(device)?.agent ?? "0").split(".").reduce((a, x) => a * 1000 + (Number(x) || 0), 0);
  if (v < 1004007) return "Kompyuterdagi agent hali yangilanmagan — Telegram ochilmadi (bir necha daqiqada o'zi yangilanadi).";
  try {
    const r = await pcTelegramOpen(`@${username}`, device);
    return r.front ? "💻 Chat kompyuteringizdagi Telegram'da ochildi." : "💻 Chat Telegram'da ochildi (oyna orqada qolgan bo'lishi mumkin).";
  } catch (e: any) {
    return `Kompyuterda ochilmadi: ${e?.message ?? e}`;
  }
}

// ---------------------------------------------------------------- yozishmani ko'rish
export type ChatLine = { me: boolean; text: string; at: string };
/** Odam bilan oxirgi xabarlar (eskidan yangiga). Userbot bo'lsa — Telegram'ning o'zidan, aks holda ARES bazasidan. */
export async function recentChat(to: string, limit = 12): Promise<{ label: string; lines: ChatLine[]; source: string }> {
  const r = await resolve(to);
  const n = Math.max(1, Math.min(limit, 50));
  const fmt = (d: Date) => d.toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const ub = userbotClient();
  if (ub && (r.username || r.chatId)) {
    try {
      const msgs: any[] = await ub.getMessages(r.username ?? r.chatId!, { limit: n });
      const lines = msgs
        .reverse()
        .map((m) => ({ me: Boolean(m.out), text: String(m.message || (m.media ? "[media]" : "")).slice(0, 600), at: fmt(new Date(Number(m.date) * 1000)) }))
        .filter((l) => l.text);
      return { label: r.label, lines, source: "Telegram" };
    } catch {}
  }
  if (!r.chatId) return { label: r.label, lines: [], source: "yo'q" };
  const rows = await sql<{ direction: string; text: string; created_at: Date }>(
    `SELECT direction, text, created_at FROM messages WHERE chat_id=$1 ORDER BY id DESC LIMIT $2`,
    [r.chatId, n]
  );
  return { label: r.label, lines: rows.reverse().map((x) => ({ me: x.direction !== "in", text: String(x.text).slice(0, 600), at: fmt(new Date(x.created_at)) })), source: "ARES bazasi" };
}
