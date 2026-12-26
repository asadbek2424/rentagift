/**
 * QORA TUYNUK — eskirgan, takror va egasi o'chirgan xotiralar (memory_archive). 30 kun davomida qaytarsa bo'ladi.
 * Butunlay o'chirish FAQAT egasining tasdig'i bilan: sahnadagi tugma yoki muddat tugaganda botdagi savol. Javob bo'lmasa — o'chmaydi.
 */
import { InlineKeyboard, type Bot } from "grammy";
import { sql } from "../db.js";
import { HttpError } from "../server.js";
import { audit } from "../security/audit.js";
import { bus, emitEvent } from "../events.js";
import { observeMemory } from "../neural/graph.js";
import { isPaused } from "./control.js";
import { noteChange } from "./recall.js";

export const HOLE_DAYS = 30;
const NOT_TEST = `why NOT LIKE 'sinov%'`;
export async function migrateHole() {
  await sql(`
    ALTER TABLE memory_archive ADD COLUMN IF NOT EXISTS until TIMESTAMPTZ;
    ALTER TABLE memory_archive ADD COLUMN IF NOT EXISTS asked BIGINT;
    UPDATE memory_archive SET until = at + interval '${HOLE_DAYS} days' WHERE until IS NULL;
    ALTER TABLE memory_archive ALTER COLUMN until SET DEFAULT now() + interval '${HOLE_DAYS} days';
  `);
}

/** Xotirani o'chirish so'rovi: nusxasi bitta amalda qora tuynukka tushadi (nusxa olinmasa, o'chmaydi ham) */
export const toHole = (why: string) =>
  `WITH a AS (INSERT INTO memory_archive (why, item) SELECT '${why.replaceAll("'", "''")}', to_jsonb(m) FROM memory m WHERE id=$1) DELETE FROM memory WHERE id=$1 RETURNING id, title`;

/** Necha kun qoldi: 30 — hozir tushgan, 0 — muddati tugagan, egasining javobi kutilyapti */
export const daysLeft = (until: Date, now = Date.now()) => Math.min(HOLE_DAYS, Math.max(0, Math.ceil((+until - now) / 86_400_000)));
/** Nega tushgani, oddiy tilda */
export function whyText(why: string, keep?: string | null) {
  if (why.startsWith("takror")) return keep ? `Takror edi: «${keep}» bilan birlashtirilgan` : "Takror edi, boshqasi bilan birlashtirilgan";
  if (why === "yangilandi") return "Eskirgan: o'rniga yangisi yozilgan";
  return why.includes("unutish") ? "Unutishni o'zingiz so'ragansiz" : "O'zingiz o'chirgansiz";
}

export async function tuynuk() {
  const rows = await sql(
    `SELECT a.id, a.at, a.until, a.why, a.item->>'title' AS title, a.item->>'content' AS text, k.title AS keep
       FROM memory_archive a LEFT JOIN memory k ON a.why LIKE 'takror → %' AND k.id = substr(a.why, 10)
      WHERE ${NOT_TEST} ORDER BY a.until, a.id LIMIT 300`
  );
  const [{ n }] = await sql(`SELECT count(*)::int AS n FROM memory_archive WHERE ${NOT_TEST}`);
  return {
    items: rows.map((r) => ({ id: Number(r.id), title: r.title ?? "", text: String(r.text ?? "").slice(0, 4000), why: whyText(r.why, r.keep), old: r.why === "yangilandi", at: r.at, left: daysLeft(new Date(r.until)) })),
    total: n,
  };
}

/** Miyaga qaytarish. Yangisi bilan almashtirilgan bo'lsa, o'rnini almashadi: hozirgisi qora tuynukka tushadi */
export async function restore(id: number) {
  const [a] = await sql(`SELECT m.id AS now FROM memory_archive a LEFT JOIN memory m ON m.id = a.item->>'id' WHERE a.id=$1 AND ${NOT_TEST}`, [id]);
  if (!a) throw new HttpError(404, "Bu xotira endi qora tuynukda yo'q");
  const [m] = a.now
    ? await sql(
        `WITH a AS (DELETE FROM memory_archive WHERE id=$1 RETURNING item),
              o AS (INSERT INTO memory_archive (why, item) SELECT 'yangilandi', to_jsonb(m) FROM memory m, a WHERE m.id = a.item->>'id')
         UPDATE memory m SET title=a.item->>'title', content=a.item->>'content', updated_at=now() FROM a WHERE m.id = a.item->>'id' RETURNING m.id, m.title, m.content, m.tags`,
        [id]
      )
    : await sql(
        `WITH a AS (DELETE FROM memory_archive WHERE id=$1 RETURNING item)
         INSERT INTO memory SELECT (jsonb_populate_record(null::memory, a.item || jsonb_build_object('updated_at', now()))).* FROM a RETURNING id, title, content, tags`,
        [id]
      );
  if (!m) throw new HttpError(404, "Bu xotira endi qora tuynukda yo'q");
  audit("memory", "Xotira qora tuynukdan qaytarildi", { target: String(m.title).slice(0, 100), decision: "egasi" });
  await noteChange(`Qaytarildi, yana amal qiladi: «${m.title}: ${String(m.content).slice(0, 200)}»`);
  void observeMemory({ id: m.id, title: m.title, content: m.content, tags: m.tags, agent: "memory" });
  void emitEvent("memory", "core", "memory", `Xotira qaytarildi: ${String(m.title).slice(0, 80)}`);
  return { ok: true, id: `memory:${m.id}` };
}
/** Butunlay o'chirish — faqat tasdiq belgisi bilan */
export async function erase(id: number, sure: unknown) {
  if (sure !== true) throw new HttpError(400, "Butunlay o'chirish uchun tasdiq kerak");
  const [r] = await sql(`DELETE FROM memory_archive WHERE id=$1 AND ${NOT_TEST} RETURNING item->>'title' AS title`, [id]);
  if (!r) throw new HttpError(404, "Bu xotira endi qora tuynukda yo'q");
  audit("memory", "Xotira butunlay o'chirildi", { target: String(r.title).slice(0, 100), decision: "egasi tasdiqladi" });
  bus.emit("scenes");
  return { ok: true };
}

/** Muddati tugaganlar haqida bir marta so'raydi (kunduzi). Javob bo'lmasa hech narsa o'chmaydi */
export function registerHole(bot: Bot, owner: number) {
  const ask = async () => {
    const h = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Tashkent", hour: "2-digit", hour12: false }));
    if (h < 10 || h >= 20 || isPaused()) return;
    const mark = Date.now();
    const l = await sql(`UPDATE memory_archive SET asked=$1 WHERE until < now() AND asked IS NULL AND ${NOT_TEST} RETURNING item->>'title' AS title`, [mark]);
    if (!l.length) return;
    const text = `🕳 ${l.length} ta eski xotiraning 30 kuni tugadi:\n${l.slice(0, 12).map((x) => `• ${x.title}`).join("\n")}${l.length > 12 ? `\n…yana ${l.length - 12} ta` : ""}\n\nButunlay o'chiraymi? Javob bermasangiz, turaveradi.`;
    await bot.api
      .sendMessage(owner, text, { reply_markup: new InlineKeyboard().text("O'chirish", `hole:del:${mark}`).text("Yana 30 kun tursin", `hole:keep:${mark}`) })
      .catch(() => sql(`UPDATE memory_archive SET asked=NULL WHERE asked=$1`, [mark]));
  };
  setInterval(() => void ask().catch((e) => console.error("qora tuynuk:", e)), 60 * 60_000).unref?.();
  setTimeout(() => void ask().catch(() => {}), Number(process.env.HOLE_ASK_MS) || 5 * 60_000).unref?.();
  bot.callbackQuery(/^hole:(del|keep):(\d{10,16})$/, async (ctx) => {
    if (ctx.from.id !== owner) return ctx.answerCallbackQuery();
    const del = ctx.match![1] === "del";
    const r = del
      ? await sql(`DELETE FROM memory_archive WHERE asked=$1 AND until < now() RETURNING id`, [ctx.match![2]])
      : await sql(`UPDATE memory_archive SET until = now() + interval '${HOLE_DAYS} days', asked=NULL WHERE asked=$1 RETURNING id`, [ctx.match![2]]);
    audit("memory", del ? "Eski xotiralar butunlay o'chirildi" : "Eski xotiralar yana 30 kun qoldirildi", { target: `${r.length} ta`, decision: "egasi (telegram)" });
    bus.emit("scenes");
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await ctx.reply(!r.length ? "Bu ro'yxat allaqachon hal qilingan." : del ? `${r.length} ta xotira butunlay o'chirildi.` : `${r.length} ta xotira yana 30 kun turadi.`);
  });
}
