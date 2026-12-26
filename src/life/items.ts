/** MIYA YOZUVLARI: bazadagi va diskdagi haqiqiy narsalar bir xil ko'rinishda (3D miya va ma'no bo'yicha qidiruv uchun) */
import fs from "node:fs";
import path from "node:path";
import { sql } from "../db.js";

export type Region = "chats" | "facts" | "files" | "tasks" | "skills";
export type Item = { id: string; region: Region; title: string; text: string; date: string; weight: number };

const LIMIT = 500; // har manbadan
const WORKSPACE = path.join(process.env.DATA_DIR ?? path.resolve("data"), "workspace");
const HIDDEN = /(^|\/)(\.|node_modules|ares-src|id_rsa)|\.(pem|key)$/i;
const CAT: Record<string, string> = { project: "Loyiha", decision: "Qaror", instruction: "Ko'rsatma", history: "Tarix", fact: "Fakt", task: "Vazifa" };

const clip = (s: unknown, n: number) => {
  const t = String(s ?? "").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};
const one = (s: unknown, n = 90) => clip(String(s ?? "").replace(/\s+/g, " "), n) || "Nomsiz";
const w = (x: number) => Math.round(Math.max(0.08, Math.min(1, x)) * 100) / 100;

export function files(since: Date): Item[] {
  const out: Item[] = [];
  const walk = (rel: string, depth: number) => {
    let list: fs.Dirent[] = [];
    try {
      list = fs.readdirSync(path.join(WORKSPACE, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      const r = path.join(rel, e.name);
      if (HIDDEN.test(r) || out.length > 3000) continue;
      if (e.isDirectory()) {
        if (depth < 3) walk(r, depth + 1);
      } else if (e.isFile()) {
        try {
          const st = fs.statSync(path.join(WORKSPACE, r));
          if (st.mtime > since)
            out.push({ id: `out:${r}`, region: "files", title: one(e.name), text: `${rel === "output" || rel.startsWith("output/") ? "ARES yasagan fayl" : "ARES'ga berilgan fayl"}: ${r}\nHajmi: ${Math.max(1, Math.round(st.size / 1024))} KB`, date: st.mtime.toISOString(), weight: w(0.2 + Math.log10(1 + st.size / 1024) / 6) });
        } catch {
          /* o'chib ketgan */
        }
      }
    }
  };
  for (const d of ["output", "inbox", "chat-uploads"]) walk(d, 0);
  return out.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, LIMIT);
}

/** Barcha manbalar → bir xil ko'rinish. Bitta manba xato bersa, qolganlari ishlayveradi. */
export async function collect(since = new Date(0)): Promise<Item[]> {
  const q = <T = any>(text: string) => sql<any>(text, [since, LIMIT]).catch((e) => (console.warn("miya:", e?.message ?? e), [])) as Promise<T[]>;
  const at = (d: any) => new Date(d ?? Date.now()).toISOString();
  const [mem, rules, contacts, groups, convs, cf, tasks, rem, goals, journal, refl, skills] = await Promise.all([
    q(`SELECT id, category, title, content, updated_at FROM memory WHERE updated_at > $1 ORDER BY updated_at DESC LIMIT $2`),
    q(`SELECT id, kind, content, created_at FROM jarvis_rules WHERE created_at > $1 ORDER BY id DESC LIMIT $2`),
    q(`SELECT c.chat_id, coalesce(c.name, c.username, 'Noma''lum') AS name, m.n, m.at, m.last FROM contacts c
         JOIN LATERAL (SELECT count(*)::int AS n, max(created_at) AS at,
           (SELECT string_agg(CASE x.direction WHEN 'in' THEN '— ' WHEN 'ai' THEN 'ARES: ' ELSE 'Siz: ' END || left(x.text, 160), E'\\n' ORDER BY x.id)
              FROM (SELECT * FROM messages WHERE chat_id=c.chat_id ORDER BY id DESC LIMIT 3) x) AS last
           FROM messages WHERE chat_id=c.chat_id) m ON m.n > 0
        WHERE NOT c.is_spam AND m.at > $1 ORDER BY m.at DESC LIMIT $2`),
    q(`SELECT g.chat_id, g.title, count(m.id)::int AS n, max(m.created_at) AS at FROM groups g JOIN group_messages m ON m.chat_id=g.chat_id
        GROUP BY g.chat_id, g.title HAVING max(m.created_at) > $1 ORDER BY at DESC LIMIT $2`),
    q(`SELECT c.id, c.title, c.updated_at, (SELECT left(content, 500) FROM chat_messages WHERE conv_id=c.id AND role='assistant' AND content<>'' ORDER BY id DESC LIMIT 1) AS last
         FROM chat_conversations c WHERE c.updated_at > $1 ORDER BY c.updated_at DESC LIMIT $2`),
    q(`SELECT f.id, f.name, f.kind, f.size, f.created_at, coalesce(c.name, c.username) AS who FROM chat_files f LEFT JOIN contacts c ON c.chat_id=f.chat_id
        WHERE f.created_at > $1 ORDER BY f.id DESC LIMIT $2`),
    q(`SELECT id, who, text, due_at, status, created_at FROM tasks WHERE created_at > $1 ORDER BY id DESC LIMIT $2`),
    q(`SELECT id, text, at, repeat FROM reminders WHERE $1::timestamptz IS NOT NULL ORDER BY at LIMIT $2`),
    q(`SELECT id, title, why, status, progress, updated_at FROM mind_goals WHERE updated_at > $1 ORDER BY updated_at DESC LIMIT $2`),
    q(`SELECT id, summary, insights, mood, at FROM mind_journal WHERE at > $1 ORDER BY id DESC LIMIT $2`),
    q(`SELECT id, task, did, wrong, next, at FROM reflections WHERE at > $1 ORDER BY id DESC LIMIT $2`),
    q(`SELECT id, label, hits, last_at FROM graph_nodes WHERE type='skill' AND gone_at IS NULL AND last_at > $1 ORDER BY hits DESC LIMIT $2`),
  ]);
  const max = (l: any[], k: string) => Math.max(1, ...l.map((x) => Number(x[k]) || 0));
  const mc = max(contacts, "n"), mg = max(groups, "n"), ms = max(skills, "hits");
  const full = since.getTime() === 0;
  return [
    ...mem.map((m): Item => ({ id: `memory:${m.id}`, region: m.category === "task" ? "tasks" : "facts", title: one(m.title), text: `${CAT[m.category] ?? "Xotira"}. ${clip(m.content, 700)}`, date: at(m.updated_at), weight: w({ instruction: 0.8, decision: 0.7, project: 0.65 }[m.category as string] ?? 0.4) })),
    ...rules.map((r): Item => ({ id: `rule:${r.id}`, region: "facts", title: one(r.content), text: `${r.kind === "rule" ? "ARES qoidasi" : "Tasdiqlangan ma'lumot"}. ${clip(r.content, 700)}`, date: at(r.created_at), weight: 0.6 })),
    ...journal.map((j): Item => ({ id: `ong:${j.id}`, region: "facts", title: one(`Kundalik: ${j.summary}`), text: clip([j.mood && `Kun holati: ${j.mood}`, j.summary, ...(Array.isArray(j.insights) ? j.insights.map((x: string) => `• ${x}`) : [])].filter(Boolean).join("\n"), 900), date: at(j.at), weight: 0.9 })),
    ...contacts.map((c): Item => ({ id: `contact:${c.chat_id}`, region: "chats", title: one(c.name), text: `Telegram, ${c.n} ta xabar.\n${clip(c.last, 520)}`, date: at(c.at), weight: w(0.25 + (0.75 * Math.log1p(c.n)) / Math.log1p(mc)) })),
    ...groups.map((g): Item => ({ id: `group:${g.chat_id}`, region: "chats", title: one(g.title ?? "Guruh"), text: `Telegram guruhi, ${g.n} ta xabar saqlangan.`, date: at(g.at), weight: w(0.25 + (0.6 * Math.log1p(g.n)) / Math.log1p(mg)) })),
    ...convs.map((c): Item => ({ id: `conv:${c.id}`, region: "chats", title: one(c.title), text: c.last ? `ARES: ${clip(c.last, 500)}` : "Dashboard suhbati", date: at(c.updated_at), weight: 0.45 })),
    ...cf.map((f): Item => ({ id: `file:${f.id}`, region: "files", title: one(f.name), text: `Telegram'dan kelgan fayl${f.who ? `, ${one(f.who, 40)} yuborgan` : ""}.\nHajmi: ${Math.max(1, Math.round(Number(f.size) / 1024))} KB`, date: at(f.created_at), weight: 0.35 })),
    ...files(since),
    ...tasks.map((t): Item => ({ id: `task:${t.id}`, region: "tasks", title: one(t.text), text: [clip(t.text, 500), t.who && `Kim: ${t.who}`, t.due_at && `Muddat: ${new Date(t.due_at).toLocaleString("ru-RU", { timeZone: "Asia/Tashkent", dateStyle: "short", timeStyle: "short" })}`, t.status === "open" ? "Holati: ochiq" : "Holati: yopilgan"].filter(Boolean).join("\n"), date: at(t.created_at), weight: t.status === "open" ? 0.75 : 0.2 })),
    ...(full ? rem : []).map((r): Item => ({ id: `eslatma:${r.id}`, region: "tasks", title: one(r.text), text: `Eslatma: ${new Date(r.at).toLocaleString("ru-RU", { timeZone: "Asia/Tashkent", dateStyle: "short", timeStyle: "short" })}${r.repeat ? `, takror: ${r.repeat}` : ""}`, date: at(r.at), weight: 0.6 })),
    ...goals.map((g): Item => ({ id: `maqsad:${g.id}`, region: "tasks", title: one(`Maqsad: ${g.title}`), text: `${g.why ?? ""}\nBajarilishi: ${g.progress}%`.trim(), date: at(g.updated_at), weight: g.status === "active" ? 0.9 : 0.2 })),
    ...refl.map((r): Item => ({ id: `tajriba:${r.id}`, region: "skills", title: one(`Tajriba: ${r.task}`), text: clip([`Nima qildim: ${r.did}`, r.wrong && `Nima xato ketdi: ${r.wrong}`, `Keyingi safar: ${r.next}`].filter(Boolean).join("\n"), 900), date: at(r.at), weight: r.wrong ? 0.7 : 0.4 })),
    ...skills.map((s): Item => ({ id: s.id, region: "skills", title: one(s.label), text: `ARES ko'nikmasi. ${s.hits} marta ishlatilgan.`, date: at(s.last_at), weight: w(0.3 + (0.7 * Math.log1p(s.hits)) / Math.log1p(ms)) })),
  ];
}

export const findFile = (id: string) => {
  const abs = path.resolve(WORKSPACE, id.replace(/^out:/, ""));
  return abs.startsWith(path.resolve(WORKSPACE) + path.sep) && !HIDDEN.test(path.relative(WORKSPACE, abs)) ? abs : null;
};
