/**
 * ARES YADROSINING QOBILIYATLARI — sahnada markaziy yadroga to'g'ridan-to'g'ri ulangan tugunlar.
 * Har qobiliyat haqiqiy tool/agentga bog'langan va faqat real ishda yonadi:
 *  - tool chaqirilganda (masalan mcp__browser__site_check → «Saytlar ishlashini tekshirish»);
 *  - egasining topshirig'i shu ishni so'rasa (kalit so'zlar bo'yicha) — yadro → qobiliyat impulsi.
 * Workflows ham shu yerda: yadro → «Workflows» → har bir workflow.
 */
import { sql } from "../db.js";
import { forgetNode, observe, pulse } from "./graph.js";

type Skill = { id: string; label: string; tools?: RegExp; words?: RegExp };

export const SKILLS: Skill[] = [
  { id: "search", label: "Internetdan qidirish", tools: /^WebSearch$/, words: /qidir|google|izla|topib ber/i },
  { id: "sites", label: "Saytlarni o'rganish", tools: /^(mcp__browser__browser_(open|extract)|mcp__pc__pc_browser_\w+)$/, words: /sayt\w*\s+(o'rgan|tahlil|ko'rib)/i },
  { id: "competitors", label: "Raqobatchilar tahlili", words: /raqobatchi|konkurent/i },
  { id: "prices", label: "Narxlarni taqqoslash", words: /narx/i },
  { id: "products", label: "Mahsulot izlash", words: /mahsulot|tovar/i },
  { id: "articles", label: "Maqolalarni o'qish", tools: /^WebFetch$/, words: /maqola/i },
  { id: "pdf", label: "PDF tahlili", tools: /^mcp__browser__doc_read$/, words: /\bpdf\b/i },
  { id: "collect", label: "Saytlardan ma'lumot yig'ish", words: /bir nechta sayt|saytlardan|ma'lumot yig'/i },
  { id: "tables", label: "Jadval tuzish", tools: /^mcp__browser__table_save$/, words: /jadval|excel|xlsx/i },
  { id: "forms", label: "Saytga ma'lumot kiritish", tools: /^mcp__browser__browser_(fill|select)$/, words: /saytga\s+.*kirit|forma\w* to'ldir/i },
  { id: "online", label: "Online xizmatlar", tools: /^mcp__browser__browser_(click|press)$/, words: /onlayn|online/i },
  { id: "news", label: "Yangiliklarni kuzatish", words: /yangilik/i },
  { id: "reports", label: "Hisobot tayyorlash", words: /hisobot/i },
  { id: "uptime", label: "Saytlar ishlashini tekshirish", tools: /^mcp__browser__site_check$/, words: /sayt\w*\s+.*(ishlay|tekshir|tezlig)|uptime/i },
];
export const skillNode = (id: string) => `skill:${id}`;
export const WF_HUB = "workflow";

/** Boshlang'ich tugunlar (bir marta, vazn oshirmasdan): yadro → qobiliyatlar, yadro → Workflows */
export async function seedSkills() {
  const ids = [...SKILLS.map((s) => skillNode(s.id)), WF_HUB];
  const labels = [...SKILLS.map((s) => s.label), "Workflows"];
  const types = [...SKILLS.map(() => "skill"), "workflow"];
  await sql(
    `INSERT INTO graph_nodes (id, type, label, parent) SELECT * FROM unnest($1::text[], $2::text[], $3::text[], array_fill('core'::text, ARRAY[$4::int]))
     ON CONFLICT (id) DO UPDATE SET label=EXCLUDED.label, type=EXCLUDED.type, parent='core', gone_at=NULL`,
    [ids, types, labels, ids.length]
  );
  await sql(`INSERT INTO graph_edges (src, dst, kind) SELECT 'core', unnest($1::text[]), 'skill' ON CONFLICT (src, dst) DO NOTHING`, [ids]);
  // mavjud workflow'lar ham Workflows tuguniga ulanadi
  const wfs = await sql<{ id: number; name: string }>(`SELECT id, name FROM workflows`).catch(() => []);
  for (const w of wfs) await sql(`INSERT INTO graph_nodes (id, type, label, parent) VALUES ($1,'workflow',$2,$3) ON CONFLICT (id) DO UPDATE SET label=EXCLUDED.label, gone_at=NULL`, [`workflow:${w.id}`, w.name.slice(0, 48), WF_HUB]);
  if (wfs.length)
    await sql(`INSERT INTO graph_edges (src, dst, kind) SELECT $1, unnest($2::text[]), 'flow' ON CONFLICT (src, dst) DO NOTHING`, [WF_HUB, wfs.map((w) => `workflow:${w.id}`)]);
}

/** Tool ishlatildi → mos qobiliyat yadroga bog'lanib yonadi */
export function skillFromTool(toolName: string) {
  const s = SKILLS.find((k) => k.tools?.test(toolName));
  if (!s) return;
  void observe({ nodes: [{ id: skillNode(s.id), type: "skill", label: s.label, parent: "core" }], edges: [["core", skillNode(s.id), "skill"]], pulse: ["core", skillNode(s.id)], pulseKind: "skill" });
}

/** Egasining topshirig'i: qaysi qobiliyatlar kerak — yadrodan o'shalarga impuls */
export function skillsFromTask(text: string) {
  const t = text.slice(0, 4000);
  const hit = SKILLS.filter((s) => s.words?.test(t)).slice(0, 4);
  for (const s of hit) void observe({ nodes: [{ id: skillNode(s.id), type: "skill", label: s.label, parent: "core" }], edges: [["core", skillNode(s.id), "skill"]], pulse: ["core", skillNode(s.id)], pulseKind: "skill" });
}

/** Workflow grafda: yadro → Workflows → workflow */
export function workflowSeen(id: number, name: string, phase: "created" | "run" | "done" | "error") {
  const wid = `workflow:${id}`;
  void observe({
    nodes: [
      { id: WF_HUB, type: "workflow", label: "Workflows", parent: "core" },
      { id: wid, type: "workflow", label: name.slice(0, 48), parent: WF_HUB },
    ],
    edges: [
      ["core", WF_HUB, "skill"],
      [WF_HUB, wid, "flow"],
    ],
    pulse: phase === "run" ? ["core", WF_HUB, wid] : phase === "created" ? undefined : [wid, WF_HUB, "core"],
    pulseKind: phase === "error" ? "tool_error" : "flow",
  });
}
export async function workflowGone(id: number) {
  await forgetNode(`workflow:${id}`);
}
export { pulse };
