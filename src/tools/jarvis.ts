import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { sql } from "../db.js";

/** Shaxsiy agent ARES'ni boshqarishi uchun: qoidalar, ma'lumotlar, inbox, yozishmalar. */

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

export const jarvisServer = createSdkMcpServer({
  name: "jarvis",
  version: "1.0.0",
  tools: [
    tool("jarvis_rules_list", "ARES qoidalari (rule) va tasdiqlangan ma'lumotlari (fact) ro'yxati.", {}, async () => {
      const rows = await sql(`SELECT id, kind, content FROM jarvis_rules ORDER BY id`);
      return text(rows.length ? rows.map((r) => `#${r.id} [${r.kind}] ${r.content}`).join("\n") : "Bo'sh.");
    }),
    tool(
      "jarvis_rule_add",
      "ARES'ga qoida (rule — qanday javob berish) yoki tasdiqlangan ma'lumot (fact — xizmat, narx, muddat, portfolio) qo'shish. Faqat foydalanuvchi aytgan/tasdiqlagan narsani qo'sh.",
      { kind: z.enum(["rule", "fact"]), content: z.string() },
      async ({ kind, content }) => {
        const [r] = await sql(`INSERT INTO jarvis_rules (kind, content) VALUES ($1,$2) RETURNING id`, [kind, content]);
        return text(`Qo'shildi #${r.id}`);
      }
    ),
    tool("jarvis_rule_delete", "ARES qoidasini id bo'yicha o'chirish.", { id: z.number().int() }, async ({ id }) => {
      await sql(`DELETE FROM jarvis_rules WHERE id=$1`, [id]);
      return text("O'chirildi.");
    }),
    tool("jarvis_inbox", "ARES foydalanuvchiga yetkazgan ochiq (hal qilinmagan) xabarlar.", {}, async () => {
      const rows = await sql(
        `SELECT e.id, e.chat_id, e.category, e.summary, e.created_at, c.name, c.username
           FROM escalations e LEFT JOIN contacts c ON c.chat_id=e.chat_id
          WHERE e.status='open' ORDER BY e.id DESC LIMIT 30`
      );
      return text(rows.length ? JSON.stringify(rows, null, 2) : "Ochiq xabar yo'q.");
    }),
    tool(
      "jarvis_conversation",
      "Bitta odam bilan yozishma tarixi (chat_id bo'yicha).",
      { chat_id: z.number().int(), limit: z.number().int().max(100).optional() },
      async ({ chat_id, limit }) => {
        const rows = await sql(
          `SELECT direction, text, category, created_at FROM messages WHERE chat_id=$1 ORDER BY id DESC LIMIT $2`,
          [chat_id, limit ?? 30]
        );
        return text(rows.reverse().map((r) => `[${r.direction}] ${r.text}`).join("\n") || "Bo'sh.");
      }
    ),
    tool(
      "jarvis_stats",
      "Oxirgi N kun statistikasi: nechta odam yozdi, toifalar bo'yicha.",
      { days: z.number().int().min(1).max(90).optional() },
      async ({ days }) => {
        const rows = await sql(
          `SELECT coalesce(category,'-') AS category, count(*)::int AS n, count(DISTINCT chat_id)::int AS people
             FROM messages WHERE direction='in' AND created_at > now() - ($1 || ' days')::interval
            GROUP BY 1 ORDER BY 2 DESC`,
          [String(days ?? 7)]
        );
        return text(JSON.stringify(rows));
      }
    ),
  ],
});
