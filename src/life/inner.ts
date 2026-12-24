/**
 * ICHKI HOLAT — ishonch, qiziqish, yuklama (0–100). Tasodif va taymer yo'q: har o'zgarishning sababi bor va yoziladi.
 *  ishonch  : ish tasdiqlanib bajarilsa oshadi, xato bo'lsa yoki tekshiruvdan qaytsa tushadi
 *  qiziqish : notanish mavzu (xotirada hech narsa yo'q) va yangi bilim oshiradi, tanish ish pasaytiradi
 *  yuklama  : hozir bajarilayotgan ish + navbat + muddati o'tgan vazifalar (saqlanmaydi, har safar hisoblanadi)
 */
import { kvGet, kvSet, sql } from "../db.js";
import { bus } from "../events.js";

export type Cause = { at: number; what: string; ishonch: number; qiziqish: number };
type State = { ishonch: number; qiziqish: number; log: Cause[] };
let s: State = { ishonch: 60, qiziqish: 50, log: [] };
let load = 0;
let source: () => { running: number; queued: number } = () => ({ running: 0, queued: 0 });
export const LOW = 40;

export type Happened = "bajarildi" | "xato" | "qaytarildi" | "yangi_mavzu" | "tanish_mavzu" | "yangi_bilim";
/** Bitta voqeaning ta'siri (chegaraga yaqinlashgan sari kamayadi — 0 va 100 dan chiqmaydi) */
export function apply(st: { ishonch: number; qiziqish: number }, h: Happened) {
  let { ishonch: i, qiziqish: q } = st;
  if (h === "bajarildi") i += (100 - i) * 0.08;
  if (h === "xato") i -= i * 0.15;
  if (h === "qaytarildi") i -= i * 0.06;
  if (h === "yangi_mavzu") q += (100 - q) * 0.1;
  if (h === "yangi_bilim") q += (100 - q) * 0.05;
  if (h === "tanish_mavzu") q -= q * 0.04;
  const r = (x: number) => Math.round(x * 10) / 10;
  return { ishonch: r(i), qiziqish: r(q) };
}
export async function initInner(src: typeof source) {
  source = src;
  s = { ...s, ...(await kvGet<State | null>("inner", null)) };
  bus.on("control", () => void refreshLoad());
  await refreshLoad();
}
export async function feel(h: Happened, what: string) {
  const n = apply(s, h);
  s = { ...n, log: [{ at: Date.now(), what: what.replace(/\s+/g, " ").slice(0, 140), ishonch: Math.round((n.ishonch - s.ishonch) * 10) / 10, qiziqish: Math.round((n.qiziqish - s.qiziqish) * 10) / 10 }, ...s.log].slice(0, 30) };
  await kvSet("inner", s);
  bus.emit("inner");
}
async function refreshLoad() {
  const { running, queued } = source();
  const [t] = await sql(`SELECT count(*)::int AS n FROM tasks WHERE status='open' AND source='owner' AND due_at < now()`).catch(() => [{ n: 0 }]);
  const v = Math.min(100, (running ? 35 : 0) + queued * 15 + (t?.n ?? 0) * 8);
  if (v !== load) (load = v), bus.emit("inner");
}
export const inner = () => ({ ishonch: Math.round(s.ishonch), qiziqish: Math.round(s.qiziqish), yuklama: load, log: s.log.slice(0, 8) });
export const isUnsure = () => s.ishonch < LOW;
/** Har so'rovda: holat javob uslubi va qaroriga qanday ta'sir qiladi */
export function innerBlock() {
  const i = inner();
  const rules = [
    i.ishonch < LOW
      ? "ISHONCH PAST (oxirgi ishlarda xato bo'lgan): har amal natijasini alohida tekshir, muhim joyda ikki manba bilan solishtir. Natija noaniq bo'lsa yoki xato qimmatga tushsa — bajarmasdan bitta aniq savol ber."
      : i.ishonch > 80
        ? "Ishonch yuqori: qaror qabul qilib, ishni tez yakunla (natijani baribir tekshir)."
        : "Ishonch o'rtacha: odatdagidek ishla va natijani tekshir.",
    i.yuklama >= 60 ? "Yuklama yuqori: javobni juda qisqa yoz, faqat so'ralganini qil." : "",
    i.qiziqish >= 70 ? "Mavzular yangi: xotirada yo'q narsani avval o'rgan, muhimini xotiraga yoz." : "",
  ].filter(Boolean);
  return `\n\n[ICHKI HOLAT (ish natijalaridan hisoblangan): ishonch ${i.ishonch}/100, qiziqish ${i.qiziqish}/100, yuklama ${i.yuklama}/100. ${rules.join(" ")} Bu raqamlarni so'ramasa aytma.]`;
}
