/** BOT MENYUSI: /ulash /qurilmalar /holat /vazifalar /xotira /tarix. Hammasi bazadagi haqiqiy holatdan, AI chaqirilmaydi. */
import { InlineKeyboard, type Bot, type Context } from "grammy";
import { sql } from "../db.js";
import { quietly } from "../chat/context.js";
import { pcDevices, refreshDevices } from "../pc/hub.js";
import { phoneDevices } from "../phone/hub.js";
import { budget } from "./control.js";
import { inner } from "./inner.js";
import { listApprovals } from "./approval.js";
import { bus } from "../events.js";
import type { createCore } from "../core.js";

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const TZ = "Asia/Tashkent";
const when = (d: Date | string) => new Date(d).toLocaleString("ru-RU", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const ago = (d: Date | string | null) => {
  if (!d) return "hali ulanmagan";
  const m = Math.round((Date.now() - new Date(d).getTime()) / 60_000);
  return m < 1 ? "hozirgina" : m < 60 ? `${m} daqiqa oldin` : m < 2880 ? `${Math.round(m / 60)} soat oldin` : `${Math.round(m / 1440)} kun oldin`;
};
const cut = (s: unknown, n: number) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const reply = (ctx: Context, html: string, kb?: InlineKeyboard) => quietly(() => ctx.reply(html.slice(0, 4000), { parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(kb ? { reply_markup: kb } : {}) }));

async function devices() {
  await refreshDevices();
  const ph = await phoneDevices().catch(() => []);
  return [
    ...pcDevices().map((d) => ({ rules: `dr:open:${d.id}`, key: `pc:rq:${d.id}`, icon: "💻", name: d.name, online: d.online, seen: d.last_seen, more: [d.info?.os, d.default ? "asosiy" : ""].filter(Boolean).join(", ") })),
    ...ph.map((d) => ({ rules: "", key: `ph:rq:${d.id}`, icon: "📱", name: d.name, online: d.online, seen: d.last_seen, more: d.online && (d.info as any)?.battery != null ? `quvvat ${(d.info as any).battery}%` : "" })),
  ];
}

async function taskList() {
  const t = await sql(`SELECT id, text, due_at FROM tasks WHERE status='open' AND source IN ('owner','chat') ORDER BY due_at NULLS LAST, id LIMIT 10`);
  const r = await sql(`SELECT text, at, repeat FROM reminders ORDER BY at LIMIT 10`);
  const kb = new InlineKeyboard();
  t.forEach((x, i) => (kb.text(`✅ ${i + 1}`, `mn:done:${x.id}`), i % 5 === 4 && kb.row()));
  const html =
    `📌 <b>Vazifalar</b>\n${t.length ? t.map((x, i) => `${i + 1}. ${esc(cut(x.text, 160))}${x.due_at ? ` <i>(${when(x.due_at)})</i>` : ""}`).join("\n") : "Ochiq vazifa yo'q."}` +
    (r.length ? `\n\n⏰ <b>Eslatmalar</b>\n${r.map((x) => `• ${when(x.at)}${x.repeat === "daily" ? ", har kuni" : x.repeat === "weekly" ? ", har hafta" : ""}: ${esc(cut(x.text, 120))}`).join("\n")}` : "") +
    `\n\n${t.length ? "Bajarilganini raqamidan bosing. " : ""}Yangisi: «Ertaga 10 da bankka borishni eslat» deb yozing.`;
  return { html, kb: t.length ? kb : undefined };
}

export function registerMenu(bot: Bot, core: ReturnType<typeof createCore>) {
  bot.command("ulash", (ctx) =>
    ctx.chat.type !== "private"
      ? reply(ctx, "🔐 Ulash kodi faqat shaxsiy chatda beriladi. Botning o'ziga /ulash yozing.")
      : reply(ctx, "🔗 <b>Qaysi qurilmani ulaymiz?</b>\n\nMac va iPhone hali tayyor emas.", new InlineKeyboard().text("💻 Windows kompyuter", "pc:pair").row().text("📱 Android telefon", "mn:android"))
  );
  bot.callbackQuery("mn:android", async (ctx) => {
    await ctx.answerCallbackQuery();
    const { PHONE_APK_URL } = await import("../phone/telegram.js");
    await reply(
      ctx,
      `📱 <b>Android telefonni ulash</b>\n\n1) Telefonda yuklab oling: <a href="${PHONE_APK_URL}">ares.apk</a>\n2) O'rnating. «Noma'lum manba» desa, ruxsat bering\n3) Pastdagi tugma bilan kod oling va ilovaga kiriting\n4) Shu yerda «Bu sizmisiz?» degan savol chiqadi, «Ha, meniki» ni bosing`,
      new InlineKeyboard().text("🔗 Kod olish", "ph:pair")
    );
  });

  bot.command("qurilmalar", async (ctx) => {
    const l = await devices();
    const kb = new InlineKeyboard();
    for (const d of l) {
      if (d.rules) kb.text(`⚙️ ${d.name}: papka va ilovalar`, d.rules).row();
      kb.text(`⛔ Uzish: ${d.name}`, d.key).row();
    }
    kb.text("🔗 Yangi qurilma ulash", "mn:add");
    await reply(ctx, l.length ? `📟 <b>Qurilmalar</b>\n\n${l.map((d) => `${d.online ? "🟢" : "⚪"} ${d.icon} <b>${esc(d.name)}</b>${d.more ? ` · ${esc(d.more)}` : ""}${d.online ? "" : ` · oxirgi marta ${ago(d.seen)}`}`).join("\n")}` : "📟 Hali qurilma ulanmagan.", kb);
  });
  bot.callbackQuery("mn:add", async (ctx) => {
    await ctx.answerCallbackQuery();
    await reply(ctx, "🔗 <b>Qaysi qurilmani ulaymiz?</b>\n\nMac va iPhone hali tayyor emas.", new InlineKeyboard().text("💻 Windows kompyuter", "pc:pair").row().text("📱 Android telefon", "mn:android"));
  });

  bot.command("holat", async (ctx) => {
    const [b, l, ask] = [await budget(), await devices(), await listApprovals().catch(() => [])];
    const i = core.info(), m = inner();
    await reply(
      ctx,
      `🧠 <b>${i.paused ? "To'xtatib turilgan (/davom)" : i.current ? "Ishlayapman" : "Bo'shman, buyruq kutyapman"}</b>\n` +
        (i.current ? `Ish: ${esc(cut(i.current.title, 150))}\nHozir: ${esc(cut(i.current.step?.text ?? "boshlanyapti", 120))}\nNavbatda: ${i.queued}\n` : i.held ? `To'xtatilgan ish: ${esc(cut(i.held, 150))} (/davom)\n` : "") +
        (ask.length ? `🟡 Ruxsat kutyapti: ${ask.map((a) => esc(cut(a.title, 60))).join("; ")}\n` : "") +
        `\n📟 Qurilmalar: ${l.length ? l.map((d) => `${d.online ? "🟢" : "⚪"} ${esc(d.name)}`).join(", ") : "ulanmagan (/ulash)"}\n` +
        `💵 Bugungi sarf: ${b.spent.toFixed(2)} $ / ${b.limit ? `${b.limit} $` : "limitsiz"}\n` +
        `Ishonch ${m.ishonch}, qiziqish ${m.qiziqish}, yuklama ${m.yuklama}`
    );
  });

  bot.command("vazifalar", async (ctx) => {
    const t = await taskList();
    await reply(ctx, t.html, t.kb);
  });
  bot.callbackQuery(/^mn:done:(\d+)$/, async (ctx) => {
    const [r] = await sql(`UPDATE tasks SET status='done' WHERE id=$1 AND status='open' RETURNING text`, [Number(ctx.match[1])]);
    if (r) bus.emit("scenes");
    await ctx.answerCallbackQuery(r ? `Bajarildi: ${cut(r.text, 150)}` : "Bu vazifa allaqachon yopilgan");
    const t = await taskList();
    await ctx.editMessageText(t.html, { parse_mode: "HTML", ...(t.kb ? { reply_markup: t.kb } : {}) }).catch(() => {});
  });

  bot.command(["xotira", "memory"], async (ctx) => {
    const q = String(ctx.match ?? "").trim();
    const l = await sql(`SELECT title, content FROM memory WHERE $1 = '' OR title ILIKE '%' || $1 || '%' OR content ILIKE '%' || $1 || '%' ORDER BY updated_at DESC LIMIT 12`, [q]);
    const [n] = await sql(`SELECT count(*)::int AS n FROM memory`);
    await reply(
      ctx,
      `🗂 <b>Xotira</b>${q ? `: «${esc(q)}»` : ` · ${n.n} ta yozuv`}\n\n${l.length ? l.map((m) => `• <b>${esc(cut(m.title, 60))}</b>: ${esc(cut(m.content, 110))}`).join("\n") : "Topilmadi."}\n\nQidirish: /xotira Ali\nO'chirish: «Shuni unut: …» deb yozing yoki miyada nuqtani bosing.`
    );
  });

  bot.command("tarix", async (ctx) => {
    const l = await sql(
      `SELECT title, status, error, started_at FROM agent_tasks WHERE agent_id='core' AND kind='command' AND coalesce(ref,'') <> 'sinov' ORDER BY id DESC LIMIT 15`
    );
    const icon = (t: any) => (t.status === "done" ? "✅" : t.status === "running" ? "⏳" : /to'xtat|bekor/i.test(t.error ?? "") ? "⏹" : "❌");
    await reply(ctx, l.length ? `🕘 <b>Oxirgi ishlar</b>\n\n${l.map((t) => `${icon(t)} ${when(t.started_at)} ${esc(cut(String(t.title).replace(/^\[[^\]]*\]\s*/, ""), 90))}`).join("\n")}` : "Hali ish bo'lmagan.");
  });
}
