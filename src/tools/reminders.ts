import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { sql } from "../db.js";
import { emitEvent } from "../events.js";

/** Secretary AI eslatmalari (Postgres: reminders jadvali). */

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fmt = (d: Date | string) =>
  new Date(d).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent" });

export const createRemindersServer = (alwaysLoad = false) => createSdkMcpServer({
  name: "reminders",
  ...(alwaysLoad ? { alwaysLoad } : {}),
  version: "1.0.0",
  tools: [
    tool(
      "reminder_add",
      "Eslatma qo'shish. at — ISO 8601, Toshkent uchun +05:00 bilan (masalan 2026-12-12T09:00:00+05:00).",
      { text: z.string(), at: z.string(), repeat: z.enum(["daily", "weekly"]).optional(), run: z.boolean().optional().describe("true — vaqti kelganda ARES buni O'ZI BAJARADI («har kuni 9 da vazifalarimni yoz», «ertalab kursni ayt»). Bo'lmasa faqat matn eslatiladi. text — bajariladigan buyruq") },
      async (a) => {
        const t = new Date(a.at);
        if (isNaN(t.getTime())) return text("Vaqt formati noto'g'ri.");
        const id = Math.random().toString(36).slice(2, 8);
        await sql(`INSERT INTO reminders (id, text, at, repeat, run) VALUES ($1,$2,$3,$4,$5)`, [
          id,
          a.text,
          t.toISOString(),
          a.repeat ?? null,
          a.run ?? false,
        ]);
        return text(`Eslatma qo'yildi (${id}): ${fmt(t)} — ${a.text}`);
      }
    ),
    tool("reminder_list", "Barcha faol eslatmalar.", {}, async () => {
      const rows = await sql(`SELECT * FROM reminders ORDER BY at`);
      if (!rows.length) return text("Eslatmalar yo'q.");
      return text(
        rows.map((r) => `${r.id}: ${fmt(r.at)}${r.repeat ? ` (${r.repeat})` : ""} — ${r.text}`).join("\n")
      );
    }),
    tool("reminder_delete", "Eslatmani id bo'yicha o'chirish.", { id: z.string() }, async ({ id }) => {
      await sql(`DELETE FROM reminders WHERE id=$1`, [id]);
      return text("O'chirildi.");
    }),
  ],
});
export const remindersServer = createRemindersServer();

/** Eslatma vaqti kelganda qo'shimcha kanallar (masalan telefon ilovasi) */
const reminderHooks: ((text: string) => void)[] = [];
export const onReminder = (fn: (text: string) => void) => void reminderHooks.push(fn);

/** Har 30 soniyada vaqti kelgan eslatmalarni yuboradi. */
export function startReminderLoop(send: (msg: string) => Promise<unknown>, run?: (text: string) => void) {
  setInterval(async () => {
    try {
      const due = await sql(`SELECT * FROM reminders WHERE at <= now()`);
      for (const r of due) {
        if (r.run && run) run(r.text);
        else await send(`⏰ Eslatma: ${r.text}`).catch(() => {});
        void emitEvent("reminder", "secretary", "core", r.text);
        for (const h of reminderHooks) {
          try {
            h(r.text);
          } catch {}
        }
        if (r.repeat) {
          const step = r.repeat === "daily" ? "1 day" : "7 days";
          // keyingi kelajakdagi vaqtga suramiz
          await sql(
            `UPDATE reminders
                SET at = at + (floor(extract(epoch FROM now() - at) / extract(epoch FROM $2::interval)) + 1) * $2::interval
              WHERE id = $1`,
            [r.id, step]
          );
        } else {
          await sql(`DELETE FROM reminders WHERE id=$1`, [r.id]);
        }
      }
    } catch (e) {
      console.error("Reminder loop:", e);
    }
  }, 30_000);
}
