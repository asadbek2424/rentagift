/**
 * KONTAKT TOPISH — egasi odamni telefonida saqlagan nomi bilan aytadi («ukam», «Ali aka»).
 * Manbalar: Telegram kontaktlari (egasi saqlagan nom) → shaxsiy chatlar → ARES bazasi.
 * Faqat ism aniq mos kelsa o'zi tanlaydi; o'xshash bo'lsa — egasidan so'raydi (xabar begonaga ketmasin).
 */
import { Api } from "telegram";
import { sql } from "../db.js";
import { userbotClient } from "./userbot.js";
import { ownerAccountClient } from "./accounts.js";

export type Person = { id: string; name: string; username: string | null; entity?: any; saved?: boolean };

const CYR: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", қ: "q", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ў: "o", ф: "f", х: "x", ҳ: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya" };
/** Kirill/lotin, o'/g', emoji va tinish belgilari farqi yo'qoladi: «Укам ❤️» = «ukam» */
export const plain = (s: string) =>
  [...s.toLowerCase().normalize("NFKC")].map((c) => CYR[c] ?? c).join("").replace(/['`‘’ʻʼ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const near = (a: string, b: string) => {
  // bitta harf farqi (uka/ukam, doniyor/doniyer)
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 3) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) i++, j++;
    else {
      if (++d > 1) return false;
      if (a.length >= b.length) i++;
      if (b.length >= a.length) j++;
    }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
};

/** sure — o'sha odam(lar), maybe — o'xshashlari (faqat taklif qilish uchun) */
export function match(q: string, people: Person[]): { sure: Person[]; maybe: Person[] } {
  const w = plain(q);
  if (!w) return { sure: [], maybe: [] };
  const exact = people.filter((p) => plain(p.name) === w);
  // bir xil nomda egasi saqlagan kontakt ustun
  const saved = exact.filter((p) => p.saved);
  if (saved.length || exact.length) return { sure: saved.length ? saved : exact, maybe: [] };
  const want = w.split(" ");
  const all = people.filter((p) => {
    const t = plain(p.name).split(" ");
    return want.every((x) => t.includes(x));
  });
  if (all.length) return { sure: all, maybe: [] };
  const maybe = people.filter((p) => {
    const t = plain(p.name).split(" ");
    return want.every((x) => t.some((y) => (x.length >= 3 && y.startsWith(x)) || near(x, y)));
  });
  return { sure: [], maybe };
}

let cache: { at: number; list: Person[]; full: boolean } | null = null;
export async function people(): Promise<{ list: Person[]; full: boolean }> {
  if (cache && Date.now() - cache.at < 3 * 60_000) return cache;
  const by = new Map<string, Person>();
  const add = (u: any, saved: boolean, entity: boolean) => {
    if (!u || u.bot || u.deleted || u.self || by.has(String(u.id))) return;
    const name = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
    if (name || u.username) by.set(String(u.id), { id: String(u.id), name: name || u.username, username: u.username ?? null, saved, ...(entity ? { entity: u } : {}) });
  };
  const ub: any = userbotClient();
  // Asosiy akkaunt userbot bo'lib ulanmagan, lekin /telegram orqali ulangan bo'lsa — nomni o'shandan topamiz (faqat o'qish)
  const c: any = ub ?? (await ownerAccountClient().catch(() => null));
  let full = false;
  if (c) {
    try {
      const r = await c.invoke(new Api.contacts.GetContacts({ hash: 0 as any }));
      for (const u of r.users ?? []) add(u, true, Boolean(ub));
      full = true;
      for (const d of await c.getDialogs({ limit: 300 })) if (d.isUser) add(d.entity, false, Boolean(ub));
    } catch (e: any) {
      console.warn("kontaktlar:", e?.errorMessage ?? e?.message ?? e);
    }
  }
  for (const r of await sql(`SELECT chat_id::text AS id, name, username FROM contacts WHERE NOT coalesce(is_spam,false) ORDER BY last_seen DESC LIMIT 2000`))
    if (!by.has(r.id) && (r.name || r.username)) by.set(r.id, { id: r.id, name: r.name || r.username, username: r.username });
  cache = { at: Date.now(), list: [...by.values()], full };
  if (!full) cache.at = Date.now() - 2.5 * 60_000; // ulanish tiklansa tez yangilansin
  return cache;
}
export const _reset = () => void (cache = null);

export const personText = (p: Person) => `${p.name}${p.username ? ` (@${p.username})` : ` (id ${p.id})`}`;
/** Ism bo'yicha bitta odam; aniq bo'lmasa — egasiga tushunarli xato */
export async function findPerson(q: string): Promise<Person> {
  const { list, full } = await people();
  const { sure, maybe } = match(q, list);
  if (sure.length === 1) return sure[0];
  if (sure.length > 1) throw new Error(`«${q}» nomli bir nechta odam bor: ${sure.slice(0, 8).map(personText).join(", ")}. Egasidan qaysi biri ekanini so'ra.`);
  if (maybe.length) throw new Error(`«${q}» degan aniq kontakt yo'q. O'xshashlari: ${maybe.slice(0, 8).map(personText).join(", ")}. Taxmin qilib yuborma — egasidan so'ra.`);
  throw new Error(
    full
      ? `«${q}» Telegram kontaktlarida ham, chatlarda ham topilmadi. Egasidan u qanday nom bilan saqlanganini yoki @username'ini so'ra.`
      : `«${q}» ARES'ga yozganlar orasida topilmadi. Telegram kontaktlari ro'yxatini ko'rib bo'lmadi: asosiy akkaunt ulanmagan. Egasi botda /telegram → Akkaunt ulash bilan asosiy akkauntini ulasa, saqlangan nomlar bo'yicha topiladi. Hozircha @username so'ra.`
  );
}
