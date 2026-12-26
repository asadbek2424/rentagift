import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { linkOne, projectIn } from "../life/scenes.js";
import { z } from "zod";
import { sql } from "../db.js";
import { untrusted } from "../security.js";
import { hqPost, getHq, SECTION_IDS, type Section } from "../hq/hq.js";
import { emitEvent } from "../events.js";
import { accountChats, accountList, accountRead, accountSearch } from "../userbot/accounts.js";
import { userbotGroups, userbotHistory } from "../userbot/userbot.js";
import { forgetNode, observe } from "../neural/graph.js";

/** Boshqa odamlar yozgan matnni qaytaradigan tool'lar — natijasi <untrusted_data> ichida beriladi. */
const UNTRUSTED = new Set(["telegram_people", "contact_profile", "group_messages", "jarvis_conversation", "jarvis_inbox", "tg_account_chats", "tg_account_read", "tg_account_search"]);


/** Shaxsiy agent ARES'ni boshqarishi uchun: qoidalar, ma'lumotlar, inbox, yozishmalar. */

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const tryJson = async (f: () => Promise<unknown>) => {
  try {
    return text(JSON.stringify(await f()));
  } catch (e: any) {
    return text(`O'qib bo'lmadi: ${e?.message ?? e}`);
  }
};
const ACC = z.string().max(100).default("").describe("akkaunt nomi yoki @username; bitta bo'lsa — bo'sh");

export const jarvisServer = createSdkMcpServer({
  name: "jarvis",
  version: "1.0.0",
  tools: wrapUntrusted([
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
    // ---------- COMMAND CENTER ----------
    tool(
      "telegram_people",
      "Oxirgi N kunda shaxsiy chatlarda kim yozdi: ism, turi (friend/client/unknown), toifalar, xabarlar soni, oxirgi xabar, ARES xulosasi, javob kutilyaptimi. 'Bugun menga kim yozdi', 'muhim odamlarni ko'rsat' kabi savollar uchun.",
      { days: z.number().min(0.1).max(30).optional(), category: z.enum(["customer", "personal", "important", "unclear", "spam"]).optional() },
      async ({ days, category }) => {
        const rows = await sql(
          `SELECT c.chat_id, c.name, c.username, c.kind, c.notes, c.custom_rule, c.is_spam,
                  count(m.id)::int AS msgs,
                  array_remove(array_agg(DISTINCT m.category), NULL) AS categories,
                  (SELECT text FROM messages WHERE chat_id=c.chat_id AND direction='in' ORDER BY id DESC LIMIT 1) AS last_text,
                  max(m.created_at) AS last_at,
                  EXISTS (SELECT 1 FROM escalations e WHERE e.chat_id=c.chat_id AND e.status='open') AS waiting
             FROM contacts c JOIN messages m ON m.chat_id=c.chat_id AND m.direction='in'
                  AND m.created_at > now() - ($1 || ' days')::interval
            WHERE ($2::text IS NULL OR m.category=$2)
            GROUP BY c.chat_id ORDER BY last_at DESC LIMIT 50`,
          [String(days ?? 1), category ?? null]
        );
        return text(rows.length ? JSON.stringify(rows, null, 1) : "Bu davrda hech kim yozmagan.");
      }
    ),
    tool(
      "contact_profile",
      "Bitta odam haqida hammasi: ism yoki username bo'yicha qidiradi. Turi, ARES xulosasi, alohida qoida, oxirgi 25 xabar, vazifalar.",
      { query: z.string().describe("Ism, @username yoki chat_id") },
      async ({ query }) => {
        const q = query.replace(/^@/, "");
        const [c] = await sql(
          `SELECT * FROM contacts WHERE chat_id::text=$1 OR lower(username)=lower($1) OR name ILIKE '%'||$1||'%'
            ORDER BY last_seen DESC LIMIT 1`,
          [q]
        );
        if (!c) return text("Topilmadi.");
        const msgs = await sql(`SELECT direction, text, category, created_at FROM messages WHERE chat_id=$1 ORDER BY id DESC LIMIT 25`, [c.chat_id]);
        const tasks = await sql(`SELECT id, text, due_at, status FROM tasks WHERE chat_id=$1 ORDER BY id DESC LIMIT 10`, [c.chat_id]);
        return text(JSON.stringify({ contact: c, messages: msgs.reverse(), tasks }, null, 1));
      }
    ),
    tool(
      "contact_update",
      "Odamni tanish (friend) yoki mijoz (client) deb belgilash va/yoki unga alohida javob qoidasi berish. Faqat foydalanuvchi so'rasa.",
      {
        chat_id: z.number().int(),
        kind: z.enum(["friend", "client", "unknown"]).optional(),
        custom_rule: z.string().nullable().optional().describe("null — qoidani o'chirish"),
      },
      async ({ chat_id, kind, custom_rule }) => {
        if (kind) await sql(`UPDATE contacts SET kind=$2 WHERE chat_id=$1`, [chat_id, kind]);
        if (custom_rule !== undefined) await sql(`UPDATE contacts SET custom_rule=$2 WHERE chat_id=$1`, [chat_id, custom_rule]);
        return text("Yangilandi.");
      }
    ),
    tool(
      "groups_overview",
      "ARES bor guruhlar: nomi, rejimi, oxirgi N kundagi xabarlar soni, sizni belgilashlar soni.",
      { days: z.number().min(0.1).max(30).optional() },
      async ({ days }) => {
        const rows = await sql(
          `SELECT g.chat_id, g.title, g.mode, count(m.id)::int AS messages, count(DISTINCT m.from_id)::int AS people
             FROM groups g LEFT JOIN group_messages m ON m.chat_id=g.chat_id AND m.created_at > now() - ($1 || ' days')::interval
            GROUP BY g.chat_id ORDER BY messages DESC`,
          [String(days ?? 1)]
        );
        return text(rows.length ? JSON.stringify(rows, null, 1) : "ARES hech bir guruhda yo'q.");
      }
    ),
    tool(
      "group_messages",
      "Guruhdagi xabarlarni o'qish (tahlil, xulosa, savollarni topish uchun). chat_id — groups_overview'dan.",
      { chat_id: z.number().int(), hours: z.number().min(1).max(336).optional(), limit: z.number().int().max(300).optional() },
      async ({ chat_id, hours, limit }) => {
        const rows = await sql(
          `SELECT from_name, text, is_owner, created_at FROM group_messages
            WHERE chat_id=$1 AND created_at > now() - ($2 || ' hours')::interval ORDER BY id DESC LIMIT $3`,
          [chat_id, String(hours ?? 24), limit ?? 150]
        );
        return text(rows.reverse().map((r) => `[${r.is_owner ? "SIZ" : r.from_name}] ${String(r.text).slice(0, 400)}`).join("\n") || "Xabar yo'q.");
      }
    ),
    tool(
      "tasks_list",
      "Xabarlardan ajratilgan vazifalar ro'yxati.",
      { status: z.enum(["open", "done", "all"]).optional() },
      async ({ status }) => {
        const rows = await sql(
          `SELECT id, who, text, due_at, status, source FROM tasks WHERE ($1='all' OR status=$1) ORDER BY due_at NULLS LAST, id DESC LIMIT 50`,
          [status ?? "open"]
        );
        return text(rows.length ? JSON.stringify(rows, null, 1) : "Vazifa yo'q.");
      }
    ),
    tool(
      "hq_post",
      "ARES HQ maxfiy kanaliga bo'lim bilan yozuv qo'shish (PROJECTS, WEBSITES, BOTS, GITHUB, DOCUMENTS, ERRORS, IDEAS, TASKS). Faqat Yusufbek so'raganda yoki o'zi tahlil natijasini saqlashni aytganda ishlat.",
      { section: z.enum(SECTION_IDS as [Section, ...Section[]]), title: z.string().max(200), body: z.string().max(3500).default("") },
      async ({ section, title, body }) => {
        if (!(await getHq()).channelId) return { content: [{ type: "text" as const, text: "HQ kanali ulanmagan. Yusufbek maxfiy kanalga ARES'ni admin qilib qo'shishi kerak." }] };
        const ok = await hqPost(section, title, body);
        return { content: [{ type: "text" as const, text: ok ? `#${section} bo'limiga yozildi.` : "Yozilmadi (takror yoki limit)." }] };
      }
    ),
    tool("task_done", "Vazifani bajarildi deb belgilash.", { id: z.number().int() }, async ({ id }) => {
      const [t] = await sql(`UPDATE tasks SET status='done' WHERE id=$1 RETURNING text`, [id]);
      if (t) {
        void emitEvent("task_done", "secretary", "core", `✅ ${t.text}`, undefined, `task:${id}`);
        void hqPost("TASKS", "Vazifa bajarildi ✅", t.text).catch(() => {});
      }
      return text(t ? "✅" : "Bunday vazifa yo'q");
    }),

    tool(
      "project_upsert",
      "Loyiha qo'shish yoki yangilash (Project Manager). Koinotda yangi yashil yulduz paydo bo'ladi. status: active | paused | done | idea.",
      {
        name: z.string().min(2).max(60),
        status: z.enum(["active", "paused", "done", "idea"]).default("active"),
        description: z.string().max(1000).default(""),
        tech: z.string().max(300).default(""),
      },
      async ({ name, status, description, tech }) => {
        const [p] = await sql(
          `INSERT INTO projects (name, status, description, tech) VALUES ($1,$2,$3,$4)
           ON CONFLICT (name) DO UPDATE SET status=$2,
             description=CASE WHEN $3='' THEN projects.description ELSE $3 END,
             tech=CASE WHEN $4='' THEN projects.tech ELSE $4 END, updated_at=now()
           RETURNING id, (xmax = 0) AS created`,
          [name.trim(), status, description, tech]
        );
        void observe({ nodes: [{ id: `project:${p.id}`, type: "project", label: name.trim(), parent: "core" }], edges: [["core", `project:${p.id}`, "project"]], pulse: ["core", `project:${p.id}`], pulseKind: "create" });
        void emitEvent("node", "developer", "core", `📁 ${p.created ? "Yangi loyiha" : "Loyiha yangilandi"}: ${name}`, undefined, `project:${p.id}`);
        void hqPost("PROJECTS", `${p.created ? "Yangi loyiha" : "Yangilandi"}: ${name}`, [description, tech && `Texnologiyalar: ${tech}`, `Holat: ${status}`].filter(Boolean).join("\n")).catch(() => {});
        return text(`${p.created ? "Qo'shildi" : "Yangilandi"}: ${name} (#${p.id})`);
      }
    ),
    tool(
      "tg_group_history",
      "Yusufbekning akkaunti a'zo bo'lgan Telegram guruhidagi oxirgi xabarlarni o'qish (userbot orqali, admin shart emas). Ovozli xabarlar ham bor: oxirgi 5 tasi avtomatik matnga o'giriladi («...» ichida). chat — guruh nomi (qismi ham bo'ladi) yoki id. to_owner_only=true — faqat Yusufbekka qaratilganlar (reply yoki @mention). 'Kim menga nima dedi', 'kim sokindi', 'guruhda nima gap', 'oxirgi ovozli xabarda nima deyilgan' kabi savollar uchun.",
      { chat: z.string().min(1).max(100), limit: z.number().int().min(10).max(500).default(200), to_owner_only: z.boolean().default(false) },
      async ({ chat, limit, to_owner_only }) => {
        try {
          const r = await userbotHistory(chat, limit, to_owner_only);
          if (!r.found) return text(`"${chat}" nomli guruh topilmadi. Akkaunt a'zo bo'lgan guruhlar: ${r.groups.slice(0, 40).join(", ") || "yo'q"}`);
          return text(untrusted("telegram_group", JSON.stringify(r)));
        } catch (e: any) {
          return text(`Userbot orqali o'qib bo'lmadi: ${e?.message ?? e}. Userbot ulanmagan bo'lsa — TG_SESSION kerak (npm run tg:login).`);
        }
      }
    ),
    tool("tg_groups", "Yusufbekning akkaunti a'zo bo'lgan guruhlar ro'yxati (userbot orqali). query — nom bo'yicha qidiruv.", { query: z.string().max(100).default("") }, async ({ query }) => {
      try {
        const g = await userbotGroups(query);
        return text(g.length ? untrusted("telegram_group", g.map((x) => x.title).join("\n")) : "Guruh topilmadi.");
      } catch (e: any) {
        return text(`Userbot ulanmagan: ${e?.message ?? e}`);
      }
    }),
    tool("tg_accounts", "Egasi ulagan qo'shimcha Telegram akkauntlari ro'yxati (/telegram). Ular faqat o'qiladi.", {}, async () => {
      const a = await accountList();
      return text(a.length ? JSON.stringify(a) : "Qo'shimcha akkaunt yo'q. Ulash: botda /telegram → Akkaunt ulash.");
    }),
    tool(
      "tg_account_chats",
      "Ulangan qo'shimcha Telegram akkauntidagi chatlar: oxirgi xabar, o'qilmaganlar soni. «Ikkinchi akkauntimda kim yozdi» → unread_only=true.",
      { account: ACC, query: z.string().max(100).default(""), unread_only: z.boolean().default(false), limit: z.number().int().min(1).max(100).default(30) },
      ({ account, query, unread_only, limit }) => tryJson(() => accountChats(account, query, unread_only, limit))
    ),
    tool(
      "tg_account_read",
      "Ulangan qo'shimcha akkauntdagi bitta chatning (shaxsiy, guruh, kanal) oxirgi xabarlarini o'qish. chat — nomi, @username yoki id.",
      { account: ACC, chat: z.string().min(1).max(100), limit: z.number().int().min(1).max(300).default(50) },
      ({ account, chat, limit }) => tryJson(() => accountRead(account, chat, limit))
    ),
    tool(
      "tg_account_search",
      "Ulangan qo'shimcha akkaunt xabarlaridan so'z qidirish. chat bo'sh — hamma chatlardan.",
      { account: ACC, query: z.string().min(1).max(100), chat: z.string().max(100).default(""), limit: z.number().int().min(1).max(100).default(40) },
      ({ account, query, chat, limit }) => tryJson(() => accountSearch(account, query, chat, limit))
    ),
    tool(
      "mail_recent",
      "Pochtaga kelgan xatlar (ARES tahlil qilganlari): kimdan, mavzu, toifa, qisqa mazmun. hours — necha soatlik.",
      { hours: z.number().int().min(1).max(168).default(24), important_only: z.boolean().default(false) },
      async ({ hours, important_only }) => {
        const rows = await sql(
          `SELECT from_name, from_addr, subject, category, important, summary, action, created_at FROM mail_seen
            WHERE created_at > now() - ($1 || ' hours')::interval ${important_only ? "AND important" : ""} ORDER BY id DESC LIMIT 40`,
          [String(hours)]
        );
        if (!rows.length) return text("Bu davrda xat yo'q (yoki pochta ulanmagan).");
        return text(untrusted("email", JSON.stringify(rows)));
      }
    ),
    tool(
      "task_add",
      "Egasi bergan vazifani saqlash. due berilsa — vaqti kelganda ARES o'zi uyg'onib, bajaradi (yoki egasiga eslatadi). «Ertaga 9 da kursni tekshirib yoz», «juma kuni hisobot tayyorla» → shu. Oddiy eslatish uchun — reminder_add.",
      { text: z.string().min(2).max(1000).describe("nima qilish kerak, to'liq (keyin suhbat ko'rinmaydi)"), due: z.string().optional().describe("ISO, Toshkent vaqti +05:00"), project: z.string().max(60).optional().describe("shu vazifa tegishli loyiha nomi (project_list), bo'lsa") },
      async ({ text: t, due, project }) => {
        const d = due ? new Date(due) : null;
        if (d && isNaN(d.getTime())) return text("Vaqt formati noto'g'ri.");
        const [r] = await sql(`INSERT INTO tasks (source, text, due_at) VALUES ('owner',$1,$2) RETURNING id`, [t, d?.toISOString() ?? null]);
        const p = project ? projectIn(project, await sql(`SELECT id, name FROM projects`)) : null;
        if (p) await linkOne(`task:${r.id}`, p.id);
        return text(`Vazifa saqlandi #${r.id}${p ? `, loyiha: ${p.name}` : ""}${d ? `, vaqti: ${d.toLocaleString("ru-RU", { timeZone: "Asia/Tashkent" })} (30 daqiqagacha aniqlikda)` : ""}`);
      }
    ),
    tool(
      "project_link",
      "Bor vazifa yoki faylni loyihaga bog'lash (egasi «bu vazifa Rentagift'niki» desa). item: task:12, file:5 yoki out:output/hisobot.docx.",
      { project: z.string().min(2).max(60), item: z.string().regex(/^(task:\d+|file:\d+|out:.{1,300})$/) },
      async ({ project, item }) => {
        const p = projectIn(project, await sql(`SELECT id, name FROM projects`));
        if (!p) return text("Bunday loyiha yo'q. project_list bilan qarang.");
        try {
          await linkOne(item, p.id);
          return text(`Bog'landi: ${item} → ${p.name}`);
        } catch (e: any) {
          return text(e?.message ?? "Bog'lanmadi");
        }
      }
    ),
    tool("project_list", "Barcha loyihalar va holati.", {}, async () => {
      const rows = await sql(`SELECT id, name, status, description, tech, updated_at FROM projects ORDER BY id`);
      return text(rows.length ? JSON.stringify(rows) : "Hali loyiha qo'shilmagan.");
    }),
    tool("project_delete", "Loyihani o'chirish (faqat Yusufbek aniq so'raganda).", { id: z.number().int() }, async ({ id }) => {
      const [p] = await sql(`DELETE FROM projects WHERE id=$1 RETURNING name`, [id]);
      if (p) void forgetNode(`project:${id}`);
      if (p) void emitEvent("node", "developer", "core", `🗑 Loyiha o'chirildi: ${p.name}`, undefined, `project:${id}`);
      return text(p ? `O'chirildi: ${p.name}` : "Topilmadi");
    }),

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
  ]),
});


function wrapUntrusted<T extends { name: string; handler: (...a: any[]) => Promise<any> }>(tools: T[]): T[] {
  return tools.map((t) =>
    UNTRUSTED.has(t.name)
      ? {
          ...t,
          handler: async (...a: any[]) => {
            const r = await t.handler(...a);
            return {
              ...r,
              content: r.content.map((c: any) => (c.type === "text" ? { ...c, text: untrusted("telegram", c.text) } : c)),
            };
          },
        }
      : t
  );
}
