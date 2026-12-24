/**
 * BOSHQARUV: to'xtatish / davom ettirish, kunlik xarajat limiti, hozirgi qadam va xato holati.
 * Panel (yurak), Telegram (/pauza, /davom, /limit) va Core shu yagona holatdan foydalanadi.
 */
import { kvGet, kvSet, sql } from "../db.js";
import { bus } from "../events.js";
import { redact } from "../security.js";

const KV = "ares_control";
const DEFAULT_LIMIT = Number(process.env.DAILY_LIMIT_USD ?? 5);
/** from — hisob shu paytdan (undan oldingi yozuvlar davom etgan suhbatlarda ortiqcha sanalgan) */
type State = { paused: boolean; limit: number; from: string };
let state: State = { paused: false, limit: DEFAULT_LIMIT, from: new Date(0).toISOString() };
export async function initControl() {
  const s = await kvGet<Partial<State> | null>(KV, null);
  state = { paused: s?.paused === true, limit: typeof s?.limit === "number" && s.limit >= 0 ? s.limit : DEFAULT_LIMIT, from: s?.from ?? new Date().toISOString() };
  if (!s?.from) await kvSet(KV, state);
}
const changed = () => bus.emit("control");
async function save(p: Partial<State>) {
  state = { ...state, ...p };
  await kvSet(KV, state);
  changed();
}

// ---------------------------------------------------------------- pauza
let wake: (() => void)[] = [];
export const isPaused = () => state.paused;
export async function setPaused(v: boolean) {
  await save({ paused: v });
  if (!v) wake.splice(0).forEach((f) => f());
}
/** Pauzada — davom ettirilguncha (yoki ish bekor bo'lguncha) kutadi */
export async function whenRunning(signal: AbortSignal) {
  while (state.paused && !signal.aborted)
    await new Promise<void>((r) => {
      wake.push(r);
      signal.addEventListener("abort", () => r(), { once: true });
    });
}

// ---------------------------------------------------------------- kunlik limit (obunada — taxminiy qiymat)
const TODAY = `date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'`;
export async function budget() {
  const [r] = await sql(`SELECT coalesce(sum(cost_usd),0)::float AS s FROM ai_usage WHERE created_at > greatest(${TODAY}, $1::timestamptz)`, [state.from]);
  const spent = Number(r?.s ?? 0);
  return { spent, limit: state.limit, left: state.limit > 0 ? Math.max(0, state.limit - spent) : Infinity };
}
export const setLimit = (v: number) => save({ limit: Math.max(0, Math.min(1000, Math.round(v * 100) / 100)) });
export const LIMIT_TEXT = () => `Bugungi xarajat limiti (${state.limit} $) tugadi. Ertaga o'zi ochiladi. Hozir davom ettirish uchun limitni oshiring: botda /limit 10 yoki miyada yurakni bosing.`;
export const isLimitError = (s: string) => /xarajat limiti|error_max_budget_usd/.test(s);
export async function assertBudget(): Promise<number> {
  const b = await budget();
  if (b.left <= 0) throw new Error(LIMIT_TEXT());
  return b.left;
}
let notify: (t: string) => void = () => {};
export const onBudgetNotice = (f: (t: string) => void) => void (notify = f);
/** Har sarfdan keyin: 80% va 100% da kuniga bir martadan ogohlantirish */
export async function noteSpend() {
  changed();
  if (!state.limit) return;
  const { spent, limit } = await budget();
  const lvl = spent >= limit ? 100 : spent >= limit * 0.8 ? 80 : 0;
  if (!lvl) return;
  const key = `limit_notice:${new Date().toLocaleDateString("sv", { timeZone: "Asia/Tashkent" })}`;
  if ((await kvGet<number>(key, 0)) >= lvl) return;
  await kvSet(key, lvl);
  notify(lvl === 100 ? `⛔ ${LIMIT_TEXT()}` : `⚠️ Bugungi limitning 80% i sarflandi (${spent.toFixed(2)} $ / ${limit} $).`);
}
/** SDK davom etgan suhbatda jami summani qaytaradi — faqat shu ishning ulushi yoziladi */
const totals = new Map<string, number>();
export function costDelta(session: string | undefined, resumed: boolean, total: number | null | undefined): number | null {
  if (typeof total !== "number") return null;
  const prev = session ? totals.get(session) : undefined;
  if (session) totals.set(session, total);
  if (totals.size > 500) totals.delete(totals.keys().next().value!);
  return prev !== undefined && resumed && total >= prev ? total - prev : total;
}
export async function loadTotal(session: string | null) {
  if (session && !totals.has(session)) {
    const v = await kvGet<number | null>(`cost_total:${session}`, null);
    if (v !== null) totals.set(session, v);
  }
}
export const saveTotal = (session: string, total: unknown) => (typeof total === "number" ? kvSet(`cost_total:${session}`, total).catch(() => {}) : undefined);

// ---------------------------------------------------------------- hozir nima qilyapti
export type Phase = "tushunish" | "xotira" | "reja" | "bajarish" | "tekshirish" | "javob";
export type Step = { phase: Phase; text: string; at: number };
let now: Step | null = null;
export const currentStep = () => now;
export function step(phase: Phase | null, text = "") {
  now = phase ? { phase, text: redact(text).replace(/\s+/g, " ").slice(0, 120), at: Date.now() } : null;
  bus.emit("step", now);
}

// ---------------------------------------------------------------- xato holati (yurak qizaradi, sababi yoziladi)
let fault: { text: string; at: number; sticky: boolean } | null = null;
export const currentFault = () => (fault && (fault.sticky || Date.now() - fault.at < 8000) ? fault : null);
export function setFault(text: string, sticky = false) {
  fault = { text: redact(text).replace(/\s+/g, " ").slice(0, 200), at: Date.now(), sticky };
  bus.emit("fault");
}
export function clearFault() {
  if (!fault) return;
  fault = null;
  bus.emit("fault");
}
export const TOKEN_FAULT = "Claude tokeni ishlamayapti (noto'g'ri yoki eskirgan). Botga yangi token yuboring.";
