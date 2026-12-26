/** Parol, bank va SMS kodlar: bildirishnomadan kelsa ham saqlanmaydi va modelga ko'rsatilmaydi */
const BANK = /(bank|\bclick\b|clickuz|air\.com\.ssdsoftwaresolutions|payme|dida\.payme|uzum\.?(bank|nasiya)|\bhumo\b|uzcard|paynet|apelsin|\banor\b|hamkor|ipoteka|\balif\b|\btbc\b|zoomrad|tinkoff|\bqiwi\b|paypal|\bwallet\b|authenticator|1password|bitwarden|lastpass)/i;
const WORD = /(\bkod\w*|\bcode\b|код\w*|parol\w*|парол\w*|password|passcode|\botp\b|\bpin\b|tasdiq\w*|подтвержд\w*|verif\w*|kirish\w* uchun)/iu;
const NUM = /(^|[^\d.,:/])\d{3}[\s-]?\d{3}(?![\d.,:/]\d)|(^|[^\d.,:/])\d{4,8}(?!\d|[.,:/]\d)/;
const CARD = /\b(?:\d[ -]?){15,18}\d\b|(^|\s)\*+\s?\d{4}\b/;
export const HIDDEN = "[maxfiy: kod yoki bank ma'lumoti yashirildi]";

import { maskWords } from "../phone/quick.js";

/** Egasi PIN yoki parolni ovoz chiqarib aytsa: raqami Claude'ga, xotiraga va tarixga tushmaydi */
export const hidePin = (t: string) =>
  /(parol|пароль|\bpin|пин|qulf|блокиров)/i.test(t) ? t.replace(/\d(?:[\s,.-]?\d){3,11}/g, "[PIN yashirildi]").replace(/^[\s\S]*$/, maskWords) : t;

export type Notif = { pkg: string; app: string; title: string; text: string };
/** null — umuman saqlanmaydi (bank ilovasi); aks holda maxfiy joyi yashirilgan nusxa */
export function cleanNotif<T extends Notif>(n: T): T | null {
  if (BANK.test(n.pkg) || BANK.test(n.app)) return null;
  const all = `${n.title}\n${n.text}`;
  if (CARD.test(all) || (WORD.test(all) && NUM.test(all))) return { ...n, title: NUM.test(n.title) ? HIDDEN : n.title, text: HIDDEN };
  return n;
}
