import { keepOld, KEEP_TAGS, toHole } from "../life/hole.js";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { sql } from "../db.js";
import { recallFor } from "../life/recall.js";
import { FIELDS } from "../life/self.js";
import { propose } from "../life/approval.js";
import { profileSet } from "../life/persona.js";
import { bus } from "../events.js";
import { forgetNode, observeMemory } from "../neural/graph.js";

/** Shared Memory — barcha agentlar uchun umumiy xotira (Postgres: memory jadvali). */

const CATEGORIES = ["project", "decision", "instruction", "task", "history", "fact"] as const;
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const newId = () => Math.random().toString(36).slice(2, 10);

export async function memorySummary(limit = 30): Promise<string> {
  const rows = await sql(
    // "contact" tegli yozuvlar (begonalar haqidagi AI xulosasi) orkestrator prompt'iga kiritilmaydi
    `SELECT id, category, title FROM memory WHERE NOT ('contact' = ANY(tags)) ORDER BY updated_at DESC LIMIT $1`,
    [limit]
  );
  if (!rows.length) return "(xotira hozircha bo'sh)";
  return rows.map((m) => `- [${m.category}] ${m.title} (id:${m.id})`).join("\n");
}

export const memoryServer = createSdkMcpServer({
  name: "memory",
  version: "1.0.0",
  tools: [
    tool(
      "memory_save",
      "Umumiy xotiraga yozuv saqlash yoki yangilash (loyihalar, qarorlar, ko'rsatmalar, ish tarixi). id berilsa — o'sha yozuv yangilanadi.",
      {
        category: z.enum(CATEGORIES),
        title: z.string().describe("Qisqa sarlavha, masalan 'GiftRent — deploy'"),
        content: z.string(),
        tags: z.array(z.string()).optional().describe("'muhim' — egasi «muhim, eslab qol, o'chirma» desa; 'shaxsiy' — egasining shaxsiy ma'lumoti. Bu ikkisi tozalashda hech qachon olib tashlanmaydi"),
        id: z.string().optional(),
        agent: z.enum(["core", "telegram", "developer", "research", "computer", "business", "secretary", "security", "memory", "planner", "critic", "ops", "social", "data", "browser", "devops", "cs2"]).optional().describe("Yozuvni saqlayotgan agent (o'z id'ing)"),
      },
      async (a) => {
        if (a.id) {
          await keepOld(a.id, a.content);
          const r = await sql(
            `UPDATE memory SET category=$2, title=$3, content=$4, tags=CASE WHEN $5::text[] IS NULL THEN tags ELSE ${KEEP_TAGS("$5")} END, agent_id=COALESCE($6, agent_id), updated_at=now()
             WHERE id=$1 RETURNING id`,
            [a.id, a.category, a.title, a.content, a.tags ?? null, a.agent ?? null]
          );
          if (r.length) {
            void observeMemory({ id: a.id, title: a.title, content: a.content, tags: a.tags, agent: a.agent });
            return text(`Yangilandi: ${a.id}`);
          }
        }
        const id = newId();
        await sql(
          `INSERT INTO memory (id, category, title, content, tags, agent_id) VALUES ($1,$2,$3,$4,$5,$6)`,
          [id, a.category, a.title, a.content, a.tags ?? [], a.agent ?? null]
        );
        void observeMemory({ id, title: a.title, content: a.content, tags: a.tags, agent: a.agent });
        return text(`Saqlandi: ${id}`);
      }
    ),

    tool(
      "memory_search",
      "Umumiy xotiradan kalit so'zlar bo'yicha qidirish. Bo'sh query — oxirgi yozuvlar.",
      {
        query: z.string(),
        category: z.enum(CATEGORIES).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      async ({ query, category, limit }) => {
        // ma'nosi bo'yicha: savolga so'zma-so'z mos kelmasa ham topiladi
        if (query.trim() && !category) {
          const m = (await recallFor(query).catch(() => [])).filter((h) => h.id.startsWith("memory:")).slice(0, limit ?? 10);
          if (m.length) return text(m.map((h) => `[${h.id.slice(7)}] ${h.title}\n${h.text}`).join("\n\n"));
        }
        const words = query.toLowerCase().split(/\s+/).filter(Boolean).map((w) => `%${w}%`);
        const rows = await sql(
          `SELECT id, category, title, left(content, 400) AS content,
                  (SELECT count(*) FROM unnest($1::text[]) w
                    WHERE lower(title || ' ' || content || ' ' || array_to_string(tags,' ')) LIKE w) AS score
             FROM memory
            WHERE ($2::text IS NULL OR category = $2)
            ORDER BY score DESC, updated_at DESC
            LIMIT $3`,
          [words, category ?? null, limit ?? 10]
        );
        const hits = words.length ? rows.filter((r) => Number(r.score) > 0) : rows;
        if (!hits.length) return text("Hech narsa topilmadi.");
        bus.emit("miya", { ids: hits.map((m) => `memory:${m.id}`), by: "memory" });
        return text(hits.map((m) => `[${m.id}] (${m.category}) ${m.title}\n${m.content}`).join("\n\n"));
      }
    ),

    tool("memory_read", "Bitta yozuvni id bo'yicha to'liq o'qish.", { id: z.string() }, async ({ id }) => {
      const r = await sql(`SELECT * FROM memory WHERE id=$1`, [id]);
      if (r.length) bus.emit("miya", { ids: [`memory:${id}`], by: "memory" });
      return text(r.length ? JSON.stringify(r[0], null, 2) : "Topilmadi.");
    }),

    tool(
      "profile_update",
      "Egasi haqidagi doimiy ma'lumotni (ismi, shahri, ishi, oilasi, afzalligi) profil fayliga yozish yoki o'zgartirish. value bo'sh — o'chirish. Faqat egasi o'zi aytgan narsa.",
      { key: z.string().min(1).max(60), value: z.string().max(300).default("") },
      async ({ key, value }) => {
        await profileSet(key, value || null);
        return text(value ? `Profilga yozildi: ${key} — ${value}` : `Profildan o'chirildi: ${key}`);
      }
    ),
    tool(
      "self_propose",
      "O'zlikni (self.json) tajribaga qarab yangilash. qobiliyatlar va maqsad darhol yangilanadi; ism, qadriyatlar, cheklovlar — egasining ruxsatidan keyin. value — maydonning TO'LIQ yangi qiymati (ro'yxat). Faqat aniq sabab bo'lsa yoki egasi so'rasa.",
      { field: z.enum(FIELDS), value: z.array(z.string().min(2).max(200)).min(1).max(12), why: z.string().min(5).max(400) },
      async ({ field, value, why }) => text(await propose(field, field === "ism" || field === "maqsad" ? value[0] : value, why))
    ),
    tool(
      "memory_delete",
      "Xotiradan yozuvni o'chirish (faqat foydalanuvchi so'rasa).",
      { id: z.string() },
      async ({ id }) => {
        const r = await sql(toHole("egasi unutishni so'radi"), [id]);
        if (r.length) void forgetNode(`memory:${id}`), bus.emit("scenes");
        return text(r.length ? "O'chirildi (30 kun qora tuynukda turadi, qaytarsa bo'ladi)." : "Topilmadi.");
      }
    ),
  ],
});
