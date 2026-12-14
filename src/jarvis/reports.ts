import type { Bot } from "grammy";
import { sql, kvGet, kvSet } from "../db.js";
import { groupDigest, type Digest } from "./groups.js";
import { getSettings } from "./settings.js";
import { jarvisEnabled } from "./brain.js";
import { queueStats } from "../events.js";
import { mailReportSection } from "../mail/mail.js";
import { graphDigest } from "../neural/graph.js";

/** Kunlik hisobot: shaxsiy chatlar + har bir guruh (126 ta xabar · 8 muhim · 3 sizga savol · 2 taklif · 1 spam). */

const OWNER_ID = Number(process.env.OWNER_ID);
const OWNER_NAME = process.env.OWNER_NAME ?? "Yusufbek";
const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);
const TODAY = `date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'`;

const tashkent = () => {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Tashkent" }));
  return { hour: d.getHours(), date: d.toISOString().slice(0, 10) };
};

export async function buildReport(): Promise<string> {
  const [p] = await sql(`
    SELECT
      (SELECT count(*)::int FROM messages WHERE direction='in' AND created_at > ${TODAY}) AS received,
      (SELECT count(DISTINCT chat_id)::int FROM messages WHERE direction='in' AND created_at > ${TODAY}) AS people,
      (SELECT count(*)::int FROM messages WHERE direction='ai' AND created_at > ${TODAY}) AS replies`);
  const q = await queueStats();
  const cats = await sql(
    `SELECT category, count(DISTINCT chat_id)::int AS n FROM messages
      WHERE direction='in' AND created_at > ${TODAY} AND category IS NOT NULL GROUP BY category`
  );
  const cat = (c: string) => cats.find((r) => r.category === c)?.n ?? 0;
  const tasks = await sql(
    `SELECT who, text, due_at FROM tasks WHERE status='open' AND (created_at > ${TODAY} OR due_at::date = (now() AT TIME ZONE 'Asia/Tashkent')::date)
      ORDER BY due_at NULLS LAST LIMIT 8`
  );

  const date = new Date().toLocaleDateString("uz-UZ", { timeZone: "Asia/Tashkent", day: "numeric", month: "long" });
  let out =
    `📊 <b>Kunlik hisobot — ${date}</b>\n\n` +
    `💬 <b>Shaxsiy chatlar</b>\n` +
    `• ${p.received} ta xabar, ${p.people} kishidan\n` +
    `• ${cat("customer")} mijoz · ${cat("important")} muhim · ${cat("personal")} shaxsiy · ${cat("spam")} spam\n` +
    `• ARES ${p.replies} ta javob berdi` +
    (q.total ? `\n• 📥 Navbatda: ${q.total} (📝 ${q.drafts} tasdiq kutmoqda · 💬 ${q.waiting} javobingizni kutmoqda)` : "");

  if (tasks.length) {
    out += `\n\n📌 <b>Vazifalar</b>\n` + tasks
      .map((t) => `• ${esc(t.who ?? "")}: ${esc(t.text)}${t.due_at ? ` — ${new Date(t.due_at).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}` : ""}`)
      .join("\n");
  }

  out += await mailReportSection(TODAY).catch(() => "");
  out += await graphDigest(TODAY).catch(() => "");

  const groups = await sql(`
    SELECT g.chat_id, g.title, count(m.id)::int AS n
      FROM groups g JOIN group_messages m ON m.chat_id=g.chat_id AND m.created_at > ${TODAY}
     WHERE g.mode <> 'off' GROUP BY g.chat_id, g.title ORDER BY n DESC LIMIT 8`);

  for (const g of groups) {
    out += `\n\n👥 <b>${esc(g.title ?? "Guruh")}</b>\n• ${g.n} ta yangi xabar`;
    if (!jarvisEnabled || g.n < 3) continue;
    try {
      const rows = await sql(
        `SELECT from_name, text, is_owner FROM group_messages WHERE chat_id=$1 AND created_at > ${TODAY} ORDER BY id DESC LIMIT 200`,
        [g.chat_id]
      );
      const transcript = rows
        .reverse()
        .map((r) => `${r.is_owner ? `${OWNER_NAME} (egasi)` : r.from_name}: ${String(r.text).slice(0, 400)}`)
        .join("\n");
      const d: Digest = await groupDigest(g.title ?? "guruh", transcript);
      out +=
        ` · ${d.important_discussions} muhim muhokama · ${d.owner_questions.length} sizga tegishli savol · ${d.project_offers} loyiha taklifi · ${d.spam.length} spam` +
        (d.owner_questions.length ? `\n❓ <b>Sizga:</b>\n${d.owner_questions.slice(0, 3).map((q) => `   «${esc(q)}»`).join("\n")}` : "") +
        (d.owner_note ? `\n👉 ${esc(d.owner_note)}` : "");
    } catch (e) {
      console.error("Hisobot (guruh):", e);
    }
  }
  return out;
}

export function registerReports(bot: Bot) {
  bot.command("report", async (ctx) => {
    await ctx.reply("📊 Hisobot tayyorlanmoqda…");
    await ctx.reply(await buildReport(), { parse_mode: "HTML" });
  });

  setInterval(async () => {
    try {
      const s = await getSettings();
      if (s.reportHour === null) return;
      const t = tashkent();
      if (t.hour !== s.reportHour) return;
      if (await kvGet<boolean>(`report_sent:${t.date}`, false)) return;
      await kvSet(`report_sent:${t.date}`, true);
      await bot.api.sendMessage(OWNER_ID, await buildReport(), { parse_mode: "HTML" });
    } catch (e) {
      console.error("Kunlik hisobot:", e);
    }
  }, 60_000);
}
