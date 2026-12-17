/**
 * ARES YADROSINING QOBILIYATLARI — sahnada markaziy yadroga to'g'ridan-to'g'ri ulangan tugunlar.
 * Har qobiliyat haqiqiy tool/agentga bog'langan va faqat real ishda yonadi:
 *  - tool chaqirilganda (masalan mcp__browser__site_check → «Saytlar ishlashini tekshirish»);
 *  - egasining topshirig'i shu ishni so'rasa (kalit so'zlar bo'yicha) — yadro → qobiliyat impulsi.
 * Workflows ham shu yerda: yadro → «Workflows» → har bir workflow.
 */
import { sql } from "../db.js";
import { forgetNode, observe, pulse, type NodeDef } from "./graph.js";

/** grow: true — oldindan qo'yilmaydi, birinchi marta HAQIQATAN ishlatilganda yadrodan o'sib chiqadi */
type Skill = { id: string; label: string; tools?: RegExp; words?: RegExp; grow?: boolean };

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
  // ---- telefon (ARES ilovasi) — faqat real ishda tug'iladi
  { id: "phone", label: "Telefonni boshqarish", grow: true, tools: /^mcp__phone__phone_(status|apps|open_app|open_url|screen|tap|type|scroll|nav|screenshot)$/ },
  { id: "music", label: "Musiqa va ovoz", grow: true, tools: /^mcp__phone__phone_(media|volume)$/ },
  { id: "messages", label: "Xabar yuborish", grow: true, tools: /^(mcp__phone__phone_message|mcp__pc__telegram_send)$/ },
  { id: "calls", label: "Qo'ng'iroqlar", grow: true, tools: /^mcp__phone__phone_call$/ },
  { id: "contacts", label: "Kontaktlar", grow: true, tools: /^mcp__phone__phone_contacts$/ },
  { id: "notifications", label: "Bildirishnomalar", grow: true, tools: /^mcp__phone__phone_notifications$/ },
  { id: "alarms", label: "Budilnik va eslatmalar", grow: true, tools: /^(mcp__phone__phone_(alarm|timer)|mcp__reminders__reminder_add)$/ },
  { id: "phone_files", label: "Telefon fayllari", grow: true, tools: /^mcp__phone__phone_(files|file_get|send_file)$/ },
  { id: "location", label: "Joylashuv", grow: true, tools: /^mcp__phone__phone_location$/ },
  { id: "device", label: "Telefon sozlamalari", grow: true, tools: /^mcp__phone__phone_(flashlight|brightness|settings)$/ },
  { id: "telegram", label: "Telegram", grow: true, tools: /^mcp__pc__telegram_\w+$/ },
];
export const skillNode = (id: string) => `skill:${id}`;
export const WF_HUB = "workflow";

/** Boshlang'ich tugunlar (bir marta, vazn oshirmasdan): yadro → qobiliyatlar, yadro → Workflows */
export async function seedSkills() {
  const base = SKILLS.filter((s) => !s.grow);
  const ids = [...base.map((s) => skillNode(s.id)), WF_HUB];
  const labels = [...base.map((s) => s.label), "Workflows"];
  const types = [...base.map(() => "skill"), "workflow"];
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

/** Qobiliyat bilan ishlangan real narsa (kontakt, ilova…) — qobiliyatdan o'sib chiqadigan tugun */
function entityOf(skill: string, toolName: string, input: any): NodeDef | null {
  const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 48) : "");
  const key = (t: string) => t.toLowerCase().replace(/\s+/g, " ");
  if (skill === "messages" || skill === "calls") {
    const to = str(input?.to);
    if (to) return { id: `pcontact:${key(to)}`, type: "contact", label: to, parent: skillNode(skill) };
  }
  if (skill === "phone" && /open_app$/.test(toolName)) {
    const app = str(input?.app ?? input?.query);
    if (app) return { id: `papp:${key(app)}`, type: "service", label: app, parent: skillNode(skill) };
  }
  if (skill === "alarms") {
    const t = str(input?.label ?? input?.text);
    if (t) return { id: `remind:${key(t)}`, type: "task", label: t, parent: skillNode(skill) };
  }
  return null;
}

/** Tool ishlatildi → mos qobiliyat yadroga bog'lanib yonadi (yangisi yadrodan tug'iladi), ishlangan narsa undan o'sadi */
export function skillFromTool(toolName: string, input?: unknown) {
  const s = SKILLS.find((k) => k.tools?.test(toolName));
  if (!s) return;
  const sid = skillNode(s.id);
  const nodes: NodeDef[] = [{ id: sid, type: "skill", label: s.label, parent: "core" }];
  const edges: [string, string, string][] = [["core", sid, "skill"]];
  const ent = entityOf(s.id, toolName, input);
  if (ent) {
    nodes.push(ent);
    edges.push([sid, ent.id, "uses"]);
  }
  void observe({ nodes, edges, pulse: ent ? ["core", sid, ent.id] : ["core", sid], pulseKind: "skill" });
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
