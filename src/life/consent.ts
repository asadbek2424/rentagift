/**
 * EGASI AYTGAN ISH QAYTA SO'RALMAYDI (egasining qarori, 2026-12-26).
 * Yuborish, o'chirish va o'rnatish egasining o'z gapida buyurilgan bo'lsa — darhol bajariladi.
 * Aytilmagan bo'lsa (masalan sahifa yoki begona xabar matni undagan) — avvalgidek so'raladi. To'lov har doim so'raladi.
 * Hammasini so'raydigan qilish: /avto off
 */
import { getAutonomy } from "../autonomy.js";
import { flat } from "../phone/quick.js";

export type Kind = "send" | "delete" | "install" | "pay" | "system" | "run";
const WORDS: Partial<Record<Kind, RegExp>> = {
  send: /(\byoz|yubor|jonat|joyla|\bpost\b|post qil|javob ber|javob qayt|\bayt(ib)?( qoy)?\b|sms\b|otprav|napish|opublik|publik|repl[iy]|\bsend\b|tashla\b|tashlab ber)/,
  delete: /(ochir|udal|delete|tozala|olib tashla|\byoq qil|stert|sotri)/,
  install: /(ornat|ustanov|install|yuklab|yangila|obnov|aktiv)/,
  system: /(deploy|qayta (yukla|yoq|ishga)|restart|redeploy|yangila)/,
};
/** Egasining gapida shu turdagi amal buyurilganmi */
export const asked = (ownerText: string, k: Kind) => WORDS[k]?.test(flat(ownerText)) ?? false;

/** Shu gap uchun so'ralmaydigan amallar (telefonga yuboriladi) */
export const freeKinds = (ownerText: string): Kind[] => (getAutonomy() === "avto" ? (Object.keys(WORDS) as Kind[]).filter((k) => asked(ownerText, k)) : []);

/** Begona matn o'qilgan ishda: kimga yuborilayotgani egasining gapida bormi (matn boshqa odamga burib yubormasin) */
export function named(ownerText: string, to: string): boolean {
  const o = flat(ownerText);
  return flat(to).split(/[^a-z0-9]+/).filter((w) => w.length >= 3).some((w) => o.includes(w.slice(0, Math.max(3, Math.min(5, w.length - 1)))));
}

export function noAsk(kind: Kind | undefined, ownerText: string, o: { tainted?: boolean; to?: string } = {}): boolean {
  if (!kind || kind === "pay" || kind === "run" || getAutonomy() !== "avto" || !asked(ownerText, kind)) return false;
  if (o.tainted) return kind === "send" && !!o.to && named(ownerText, o.to);
  return true;
}

// «ha», «mayli yubor» — oldingi gapning davomi
const last = new Map<string, { text: string; at: number }>();
export function ownerWords(lane: string, prompt: string): string {
  const p = last.get(lane);
  const short = prompt.trim().split(/\s+/).length <= 6 && /^(ha|xa|xop|xo|mayli|ok|okey|boldi|togri|albatta|davom|shunday|bajar|qil|da|davay)\b/.test(flat(prompt).trim());
  const full = short && p && Date.now() - p.at < 10 * 60_000 ? `${p.text}\n${prompt}` : prompt;
  last.set(lane, { text: full.slice(-600), at: Date.now() });
  return full;
}
