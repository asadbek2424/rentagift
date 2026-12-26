/**
 * ARES MEMORY oynasi API (faqat egasining dashboard sessiyasi; POST — Origin tekshiruvi server.ts'da):
 *   GET  /api/memory?q=&category=     — qidiruv (sarlavha, mazmun, teglar), oxirgi 200
 *   POST /api/memory                  — { id?, category, title, content, tags? } — yangi yoki tahrir
 *   POST /api/memory/:id/delete       — o'chirish
 */
import { sql } from "../db.js";
import { api, HttpError } from "../server.js";
import { MEMORY_CATEGORIES } from "./engine.js";
import { audit } from "../security/audit.js";
import { bus } from "../events.js";
import { toHole } from "../life/hole.js";
import { forgetNode, observeMemory } from "../neural/graph.js";

const newId = () => Math.random().toString(36).slice(2, 10);

export function registerMemoryApi() {
  api("GET", /^\/api\/memory$/, async ({ query }) => {
    const q = (query.get("q") ?? "").trim().toLowerCase();
    const cat = query.get("category");
    const words = q.split(/\s+/).filter(Boolean).slice(0, 8).map((w) => `%${w}%`);
    const rows = await sql(
      `SELECT id, category, title, content, tags, agent_id, source, created_at, updated_at
         FROM memory
        WHERE ($1::text IS NULL OR category = $1)
          AND (cardinality($2::text[]) = 0 OR (SELECT bool_and(lower(title || ' ' || content || ' ' || array_to_string(tags,' ')) LIKE w) FROM unnest($2::text[]) w))
        ORDER BY updated_at DESC
        LIMIT 200`,
      [cat && (MEMORY_CATEGORIES as readonly string[]).includes(cat) ? cat : null, words]
    );
    const counts = await sql(`SELECT category, count(*)::int AS n FROM memory GROUP BY category`);
    return { items: rows, counts: Object.fromEntries(counts.map((c: any) => [c.category, c.n])) };
  });

  api("POST", /^\/api\/memory$/, async ({ body }) => {
    const category = String(body?.category ?? "");
    const title = String(body?.title ?? "").trim();
    const content = String(body?.content ?? "").trim();
    const tags = Array.isArray(body?.tags) ? body.tags.map((t: unknown) => String(t).trim().toLowerCase().slice(0, 30)).filter(Boolean).slice(0, 10) : [];
    if (!(MEMORY_CATEGORIES as readonly string[]).includes(category)) throw new HttpError(400, "Noto'g'ri toifa");
    if (title.length < 2 || title.length > 120) throw new HttpError(400, "Sarlavha 2–120 belgi bo'lsin");
    if (!content || content.length > 8000) throw new HttpError(400, "Mazmun bo'sh bo'lmasin (≤ 8000 belgi)");
    if (body?.id) {
      const r = await sql(`UPDATE memory SET category=$2, title=$3, content=$4, tags=$5, source='qo''lda', updated_at=now() WHERE id=$1 RETURNING id`, [String(body.id), category, title, content, tags]);
      if (!r.length) throw new HttpError(404, "Yozuv topilmadi");
      return { id: body.id, action: "update" };
    }
    const id = newId();
    await sql(`INSERT INTO memory (id, category, title, content, tags, agent_id, source) VALUES ($1,$2,$3,$4,$5,'core','qo''lda')`, [id, category, title, content, tags]);
    void observeMemory({ id, title, content, tags, agent: "core" });
    return { id, action: "create" };
  });

  api("POST", /^\/api\/memory\/([a-z0-9_-]{1,40})\/delete$/, async ({ params }) => {
    const r = await sql(toHole("egasi o'chirdi"), [params[0]]);
    if (!r.length) throw new HttpError(404, "Yozuv topilmadi");
    audit("memory", "Xotira yozuvi o'chirildi", { target: r[0].title, decision: "dashboard" });
    void forgetNode(`memory:${params[0]}`);
    bus.emit("scenes");
    return { ok: true };
  });
}
