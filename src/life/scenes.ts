/**
 * MIYA SAHNALARI — /api/scenes/:nom. Faqat bazadagi haqiqiy yozuvlar; bo'sh bo'lsa bo'sh ro'yxat (sahna «Hali bo'sh» deydi).
 *  galaktika  loyihalar, ularning vazifa va fayllari, oxirgi ishi
 *  tuynuk     eskirgan va takror xotiralar (hole.ts): qaytarish, tasdiq bilan butunlay o'chirish
 * Bog'lanish: gapida yoki fayl nomida loyiha nomi bor YANGI yozuv o'zi bog'lanadi; eskilari taklif bo'lib turadi — egasi tasdiqlaydi.
 */
import path from "node:path";
import { kvGet, kvSet, sql } from "../db.js";
import { api, HttpError } from "../server.js";
import { audit } from "../security/audit.js";
import { bus, emitEvent } from "../events.js";
import { observe } from "../neural/graph.js";
import { flat } from "../phone/quick.js";
import { clean, erase, restore, tuynuk } from "./hole.js";
import { noteChange } from "./recall.js";
import { files as diskFiles } from "./items.js";

export async function migrateScenes() {
  await sql(`
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS project_id INT REFERENCES projects(id) ON DELETE SET NULL;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS done_at TIMESTAMPTZ;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS worked_at TIMESTAMPTZ;
    -- vazifa qayerdan yopilsa ham (bot, sayt, ARES) vaqti yoziladi va loyihasi «ishlangan» bo'ladi
    CREATE OR REPLACE FUNCTION ares_task_done() RETURNS trigger LANGUAGE plpgsql AS $f$
    BEGIN
      IF NEW.status = 'done' AND OLD.status IS DISTINCT FROM 'done' THEN
        NEW.done_at := now();
        IF NEW.project_id IS NOT NULL THEN UPDATE projects SET worked_at = now() WHERE id = NEW.project_id; END IF;
      ELSIF NEW.status <> 'done' THEN NEW.done_at := NULL;
      END IF;
      RETURN NEW;
    END $f$;
    DROP TRIGGER IF EXISTS ares_task_done ON tasks;
    CREATE TRIGGER ares_task_done BEFORE UPDATE OF status ON tasks FOR EACH ROW EXECUTE FUNCTION ares_task_done();
    CREATE TABLE IF NOT EXISTS project_files (item TEXT PRIMARY KEY, project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS project_hints (id SERIAL PRIMARY KEY, item TEXT NOT NULL UNIQUE, project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', at TIMESTAMPTZ NOT NULL DEFAULT now());
  `);
  if (!(await kvGet<string | null>("scene_links_from", null))) await kvSet("scene_links_from", new Date().toISOString());
  bus.on("job", (p: string | null) => void onJob(p).catch(() => {}));
}

type P = { id: number; name: string };
/** Matnda nomi butun so'z bo'lib uchragan loyiha («Rentagift'ga» ham). Bir nechtasi bo'lsa — eng uzun nomlisi, tengi bo'lsa — hech biri */
export function projectIn(text: string, list: P[]): P | null {
  const t = ` ${flat(text).replace(/[^a-z0-9]+/g, " ")} `;
  const hit = list
    .map((p) => ({ p, n: flat(p.name).replace(/[^a-z0-9]+/g, " ").trim() }))
    .filter(({ n }) => n.length >= 3 && new RegExp(` ${n}(ni|ga|da|dan|ning|niki|gina|imiz)?(ni|ga|da|dan|ning)? `).test(t))
    .sort((a, b) => b.n.length - a.n.length);
  return hit.length && hit[0].n.length !== hit[1]?.n.length ? hit[0].p : null;
}

/** Bog'lanmagan yozuvlarni loyihasiga ulash: yangisi darhol, eskisi — taklif */
export async function linkProjects() {
  const list = await sql<P>(`SELECT id, name FROM projects`);
  if (!list.length) return;
  const from = new Date((await kvGet<string | null>("scene_links_from", null)) ?? Date.now());
  const hint = (item: string, p: P, title: string) => sql(`INSERT INTO project_hints (item, project_id, title) VALUES ($1,$2,$3) ON CONFLICT (item) DO NOTHING`, [item, p.id, title.slice(0, 160)]);
  const known = new Set((await sql<{ item: string }>(`SELECT item FROM project_files UNION SELECT item FROM project_hints`)).map((r) => r.item));
  for (const t of await sql<{ id: number; text: string; created_at: Date }>(`SELECT id, text, created_at FROM tasks WHERE project_id IS NULL ORDER BY id DESC LIMIT 1000`)) {
    if (known.has(`task:${t.id}`)) continue;
    const p = projectIn(t.text, list);
    if (!p) continue;
    if (t.created_at > from) await sql(`UPDATE tasks SET project_id=$2 WHERE id=$1`, [t.id, p.id]);
    else await hint(`task:${t.id}`, p, t.text);
  }
  const cf = await sql<{ id: number; name: string; created_at: Date }>(`SELECT id, name, created_at FROM chat_files ORDER BY id DESC LIMIT 1000`).catch(() => []);
  const fs = [...cf.map((f) => ({ item: `file:${f.id}`, name: f.name, text: f.name, at: f.created_at })), ...diskFiles(new Date(0)).map((f) => ({ item: f.id, name: f.title, text: f.id.slice(4), at: new Date(f.date) }))];
  for (const f of fs) {
    if (known.has(f.item)) continue;
    const p = projectIn(f.text.replace(/\.\w+$/, ""), list);
    if (!p) continue;
    if (f.at > from) await sql(`INSERT INTO project_files (item, project_id, name, at) VALUES ($1,$2,$3,$4) ON CONFLICT (item) DO NOTHING`, [f.item, p.id, f.name, f.at]);
    else await hint(f.item, p, f.name);
  }
}
/** ARES yoki egasi aniq aytganda */
export async function linkOne(item: string, projectId: number) {
  if (item.startsWith("task:")) {
    if (!(await sql(`UPDATE tasks SET project_id=$2 WHERE id=$1 RETURNING id`, [Number(item.slice(5)), projectId])).length) throw new HttpError(404, "Vazifa topilmadi");
  } else {
    let name = path.basename(item.slice(4)), at = new Date();
    if (item.startsWith("file:")) {
      const [f] = await sql(`SELECT name, created_at FROM chat_files WHERE id=$1`, [Number(item.slice(5))]);
      if (!f) throw new HttpError(404, "Fayl topilmadi");
      (name = f.name), (at = f.created_at);
    } else {
      const f = diskFiles(new Date(0)).find((x) => x.id === item);
      if (!f) throw new HttpError(404, "Fayl topilmadi");
      at = new Date(f.date);
    }
    await sql(`INSERT INTO project_files (item, project_id, name, at) VALUES ($1,$2,$3,$4) ON CONFLICT (item) DO UPDATE SET project_id=$2`, [item, projectId, name, at]);
  }
  await sql(`UPDATE project_hints SET status='ok' WHERE item=$1`, [item]);
  bus.emit("scenes");
}

const DAY = 86_400_000;
const HOLD: Record<string, number> = { active: 1, idea: 0.5, paused: 0.4, done: 0.3 };
/** Qanchalik «issiq»: 1 — bugun ishlangan faol loyiha (markazda), 0 — tashlab qo'yilgan (chetda) */
export const heat = (status: string, last: Date, now = Date.now()) => Math.round(Math.exp(-Math.max(0, now - +last) / DAY / 21) * (HOLD[status] ?? 0.5) * 100) / 100;

/** ARES hozir qaysi loyihada ishlayapti (topshiriqda nomi bor bo'lsa) */
let working: number | null = null;
async function onJob(prompt: string | null) {
  const p = prompt ? projectIn(prompt.slice(0, 1500), await sql<P>(`SELECT id, name FROM projects`)) : null;
  if ((p?.id ?? null) === working) return;
  working = p?.id ?? null;
  bus.emit("work", working);
  if (p) await sql(`UPDATE projects SET worked_at=now() WHERE id=$1`, [p.id]);
  bus.emit("scenes");
}

/** «Yangi loyiha och: Kino bot, telegramda kino topadi» → nomi va izohi. Boshqa gap — null */
export function newProject(q: string): { name: string; about: string } | null {
  const m = /^\s*(?:ares[\s,!.:]+)?(?:menga\s+)?yangi\s+(?:loyiha|proyekt|proekt)(?:ni)?\s+(?:och|yarat|qo.?sh|boshla)(?:ing|gin|ib ber)?\s*[:\-–—,]?\s+(.+)$/is.exec(q.replace(/:(?=\S)/, ": "));
  if (!m) return null;
  const [, name, about = ""] = /^([^,;\n—–]+)(?:\s*[,;\n—–]\s*([\s\S]*))?$/.exec(m[1].trim()) ?? [];
  const n = (name ?? "").replace(/^[«"“'\s]+|[»"”'\s.!]+$/g, "").trim();
  return n.length >= 2 && n.length <= 60 ? { name: n[0].toUpperCase() + n.slice(1), about: about.trim().slice(0, 1000) } : null;
}
export async function openProject(p: { name: string; about: string }): Promise<string> {
  if ((await sql(`SELECT 1 FROM projects WHERE lower(name)=lower($1)`, [p.name])).length) return `«${p.name}» loyihasi allaqachon bor.`;
  const [r] = await sql(`INSERT INTO projects (name, description) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING RETURNING id`, [p.name, p.about]);
  if (!r) return `«${p.name}» loyihasi allaqachon bor.`;
  void observe({ nodes: [{ id: `project:${r.id}`, type: "project", label: p.name, parent: "core" }], edges: [["core", `project:${r.id}`, "project"]], pulse: ["core", `project:${r.id}`], pulseKind: "create" });
  void emitEvent("node", "developer", "core", `📁 Yangi loyiha: ${p.name}`, undefined, `project:${r.id}`);
  await noteChange(`Egasi yangi loyiha ochdi: «${p.name}»${p.about ? `, ${p.about.slice(0, 150)}` : ""}`);
  bus.emit("scenes");
  return `Yangi loyiha ochildi: «${p.name}».`;
}
const project = async (id: unknown) => {
  const [p] = await sql(`SELECT id, name, status FROM projects WHERE id=$1`, [Number(id) || 0]);
  if (!p) throw new HttpError(404, "Loyiha topilmadi");
  return p;
};

async function galaktika() {
  await linkProjects();
  const [projects, tasks, files, hints] = await Promise.all([
    sql(`SELECT id, name, status, description, tech, created_at, updated_at, worked_at FROM projects ORDER BY created_at, id`),
    sql(`SELECT id, project_id, text, due_at, status, created_at, done_at FROM tasks WHERE project_id IS NOT NULL ORDER BY (status='open') DESC, id DESC LIMIT 2000`),
    sql(`SELECT item, project_id, name, at FROM project_files ORDER BY at DESC LIMIT 400`),
    sql(`SELECT h.id, h.title, h.item, p.name AS project FROM project_hints h JOIN projects p ON p.id=h.project_id WHERE h.status='pending' ORDER BY h.id DESC LIMIT 60`),
  ]);
  return {
    items: projects.map((p) => {
      const t = tasks.filter((x) => x.project_id === p.id), f = files.filter((x) => x.project_id === p.id);
      const works = [
        { text: +new Date(p.updated_at) - +new Date(p.created_at) > 1000 ? "Loyiha ma'lumoti yangilandi" : "Loyiha qo'shildi", at: new Date(p.updated_at) },
        ...(p.worked_at ? [{ text: "ARES shu loyihada ishladi", at: new Date(+new Date(p.worked_at) - 1000) }] : []),
        ...t.map((x) => (x.done_at ? { text: `Bajarildi: ${x.text}`, at: new Date(x.done_at) } : { text: `Vazifa qo'shildi: ${x.text}`, at: new Date(x.created_at) })),
        ...f.map((x) => ({ text: `Fayl: ${x.name}`, at: new Date(x.at) })),
      ].sort((a, b) => +b.at - +a.at);
      return {
        id: p.id, name: p.name, status: p.status, description: p.description, tech: p.tech, created: p.created_at,
        last: { text: works[0].text.slice(0, 200), at: works[0].at }, heat: heat(p.status, works[0].at),
        done: t.filter((x) => x.status === "done").length, total: t.length,
        tasks: t.slice(0, 60).map((x) => ({ id: x.id, text: x.text.slice(0, 300), due: x.due_at, open: x.status === "open", at: x.created_at })),
        files: f.slice(0, 40).map((x) => ({ id: x.item, name: x.name, at: x.at })),
        more: Math.max(0, t.length - 60) + Math.max(0, f.length - 40),
      };
    }),
    hints,
    working,
  };
}

/** Tayyor sahnalar. Qolganlari navbat bilan qo'shiladi */
export const SCENES: Record<string, () => Promise<unknown>> = { galaktika, tuynuk };

/** «Loyihalarimni ko'rsat» → galaktika, «miyani och» → miya, «nimalarni unutding» → qora tuynuk. Boshqa gap — null */
export function sceneOf(q: string): string | null {
  const t = ` ${flat(q).replace(/[^a-z0-9]+/g, " ").trim()} `;
  if (t.length <= 60 && / nima\w* (unutding|unutgansan|unutib yubording)/.test(t)) return "tuynuk";
  if (t.length > 80 || !/ (korsat|och|ochib|qani|korib|koray|pokaji)/.test(t)) return null;
  if (/ (miya|miyani|miyangni) /.test(t)) return "miya";
  if (/ (tuynuk\w*|(eskirgan|takror|unutilgan|unutgan) (xotira|narsa)\w*) /.test(t)) return "tuynuk";
  if (/ (loyiha|proyekt|proekt|galaktika)\w* /.test(t) && !/ (yoz|yubor|qosh|ochir|telegram)\w* /.test(t)) return "galaktika";
  return null;
}

export function registerScenes() {
  api("GET", /^\/api\/scenes$/, async () => ({ ready: Object.keys(SCENES) }));
  api("GET", /^\/api\/scenes\/([a-z]+)$/, async ({ params }) => {
    if (!Object.hasOwn(SCENES, params[0])) throw new HttpError(404, "Bu sahna hali tayyor emas");
    return SCENES[params[0]]();
  });
  api("POST", /^\/api\/scenes\/tuynuk\/restore$/, ({ body }) => restore(Number(body?.id) || 0, body?.muhim === true));
  api("POST", /^\/api\/scenes\/tuynuk\/clean$/, () => clean());
  api("POST", /^\/api\/scenes\/galaktika\/task$/, async ({ body }) => {
    const p = await project(body?.project), text = String(body?.text ?? "").trim().slice(0, 1000);
    if (text.length < 2) throw new HttpError(400, "Vazifani yozing");
    const [t] = await sql(`INSERT INTO tasks (source, text, project_id) VALUES ('owner',$1,$2) RETURNING id`, [text, p.id]);
    bus.emit("scenes");
    return { ok: true, id: t.id };
  });
  api("POST", /^\/api\/scenes\/galaktika\/status$/, async ({ body }) => {
    const p = await project(body?.project), to = body?.status;
    if (to !== "active" && to !== "paused") throw new HttpError(400, "Holat noto'g'ri");
    await sql(`UPDATE projects SET status=$2, updated_at=now() WHERE id=$1`, [p.id, to]);
    audit("control", to === "paused" ? "Loyiha to'xtatib turildi" : "Loyiha davom ettirildi", { target: p.name, decision: "egasi" });
    await noteChange(`«${p.name}» loyihasi ${to === "paused" ? "to'xtatib turilgan: egasi aytmaguncha u bo'yicha ish qilma" : "yana faol"}`);
    bus.emit("scenes");
    return { ok: true };
  });
  api("POST", /^\/api\/scenes\/tuynuk\/delete$/, ({ body }) => erase(Number(body?.id) || 0, body?.tasdiq));
  api("POST", /^\/api\/scenes\/galaktika\/hint$/, async ({ body }) => {
    const [h] = await sql(`SELECT id, item, project_id, title FROM project_hints WHERE id=$1 AND status='pending'`, [Number(body?.id) || 0]);
    if (!h) throw new HttpError(404, "Bu taklif endi yo'q");
    if (typeof body?.ok !== "boolean") throw new HttpError(400, "Javob noto'g'ri");
    if (body.ok) await linkOne(h.item, h.project_id);
    else await sql(`UPDATE project_hints SET status='no' WHERE id=$1`, [h.id]);
    audit("memory", "Loyihaga bog'lash taklifi", { target: h.title.slice(0, 80), decision: body.ok ? "egasi tasdiqladi" : "egasi rad etdi" });
    return { ok: true };
  });
}
