/**
 * RUXSAT KUTAYOTGANLAR — miyada (yurak sariq) va Telegram'da bir xil ro'yxat:
 *   self — o'zlikni o'zgartirish taklifi;  plan — tashabbus rejasidagi xavfsiz bo'lmagan qadamlar;  perm — /avto off rejimidagi so'rov.
 * Egasi o'zi bergan buyruqlar bu yerga tushmaydi: ular so'ramasdan bajariladi.
 */
import { InlineKeyboard, type Bot } from "grammy";
import { sql } from "../db.js";
import { bus } from "../events.js";
import { audit } from "../security/audit.js";
import { answerPending, listPending } from "../permissions.js";
import { decide } from "../mind/mind.js";
import { applySelf, PROTECTED, readSelf, type Field } from "./self.js";
import { answerNew, answerQueue, deviceApprovals } from "../devices/index.js";

export type Approval = { id: string; title: string; detail: string };
export async function migrateApproval() {
  await sql(`CREATE TABLE IF NOT EXISTS self_proposals (
    id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), field TEXT NOT NULL, value JSONB NOT NULL, why TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_at TIMESTAMPTZ)`);
}
const LABEL: Record<Field, string> = { ism: "ismim", qadriyatlar: "qadriyatlarim", qobiliyatlar: "qobiliyatlarim", cheklovlar: "cheklovlarim", maqsad: "hozirgi maqsadim" };
const show = (v: unknown) => (Array.isArray(v) ? v.map((x) => `• ${x}`).join("\n") : String(v));

let bot: Bot | null = null;
let owner = 0;
export async function propose(field: Field, value: string | string[], why: string): Promise<string> {
  if (JSON.stringify(readSelf()[field]) === JSON.stringify(value)) return "Allaqachon shunday.";
  if (!PROTECTED.has(field)) {
    await applySelf(field, value, "ARES (tajribadan)");
    bus.emit("inner");
    return `Yangilandi: ${LABEL[field]}.`;
  }
  const [dup] = await sql(`SELECT id FROM self_proposals WHERE status='pending' AND field=$1`, [field]);
  if (dup) return "Bu qism bo'yicha taklifim allaqachon egasining javobini kutyapti.";
  const [r] = await sql(`INSERT INTO self_proposals (field, value, why) VALUES ($1,$2::jsonb,$3) RETURNING id`, [field, JSON.stringify(value), why.slice(0, 400)]);
  audit("permission", `O'zlik: ${field} o'zgarishi taklif qilindi`, { decision: "ruxsat kutyapti", detail: why.slice(0, 200) });
  await bot?.api
    .sendMessage(owner, `🪞 ${LABEL[field][0].toUpperCase()}${LABEL[field].slice(1)}ni o'zgartirishni taklif qilaman.\n\nHozir:\n${show(readSelf()[field])}\n\nTaklif:\n${show(value)}\n\nSabab: ${why}`.slice(0, 3900), {
      reply_markup: new InlineKeyboard().text("Ruxsat", `self:ok:${r.id}`).text("Rad etish", `self:no:${r.id}`),
    })
    .catch(() => {});
  bus.emit("approval");
  return "Taklif yuborildi. Egasi ruxsat bermaguncha o'zgarmaydi.";
}

export async function listApprovals(): Promise<Approval[]> {
  const self = await sql(`SELECT id, field, value, why FROM self_proposals WHERE status='pending' ORDER BY id`).catch(() => []);
  const plan = await sql(`SELECT id, plan FROM mind_journal WHERE status='proposed' AND at > now() - interval '24 hours' ORDER BY id DESC LIMIT 1`).catch(() => []);
  return [
    ...(await deviceApprovals()),
    ...listPending().map((p) => ({ id: `perm:${p.id}`, title: p.title, detail: p.preview })),
    ...self.map((s) => ({ id: `self:${s.id}`, title: `${LABEL[s.field as Field][0].toUpperCase()}${LABEL[s.field as Field].slice(1)}ni o'zgartirsammi?`, detail: `Taklif:\n${show(s.value)}\n\nSabab: ${s.why}` })),
    ...plan.map((p) => ({ id: `plan:${p.id}`, title: "Shu ishlarni bajarsammi?", detail: (p.plan as any[]).filter((x) => !x.auto).map((x, i) => `${i + 1}. ${x.action}\n   ${x.why}`).join("\n") })),
  ];
}
export async function answerApproval(id: string, ok: boolean, via: string): Promise<string> {
  const [kind, key] = [id.slice(0, 4), id.slice(5)];
  try {
    if (kind === "perm") return answerPending(key, ok) ? (ok ? "Ruxsat berildi." : "Rad etildi.") : "Bu so'rov allaqachon yopilgan.";
    if (kind === "newd") return await answerNew(key, ok, via);
    if (!/^\d{1,18}$/.test(key)) return "Noto'g'ri so'rov.";
    if (kind === "wait") return await answerQueue(key, ok);
    if (kind === "plan") return await decide(Number(key), ok, via);
    if (kind === "self") {
      const [r] = await sql(`UPDATE self_proposals SET status=$2, decided_at=now() WHERE id=$1 AND status='pending' RETURNING field, value`, [key, ok ? "approved" : "rejected"]);
      if (!r) return "Bu taklif allaqachon hal qilingan.";
      audit("permission", `O'zlik taklifi: ${r.field}`, { decision: ok ? "ruxsat" : "rad", detail: via });
      if (!ok) return "Mayli, o'zgartirmayman.";
      await applySelf(r.field, r.value, `egasi (${via})`);
      return "Ruxsat olindi, o'zgartirdim.";
    }
    return "Noto'g'ri so'rov.";
  } finally {
    bus.emit("approval");
  }
}
export function registerApprovals(b: Bot, ownerId: number) {
  bot = b;
  owner = ownerId;
  b.callbackQuery(/^self:(ok|no):(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    const msg = await answerApproval(`self:${ctx.match![2]}`, ctx.match![1] === "ok", "telegram");
    await ctx.answerCallbackQuery(msg.slice(0, 180));
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await ctx.reply(msg);
  });
}
