/**
 * SHAXSIYAT — ikki fayl, har so'rovga qo'shiladi (DATA_DIR/persona, doimiy diskda):
 *   ARES.md  — ismi, maqsadi, gapirish uslubi (egasi tahrirlaydi)
 *   EGASI.md — egasi haqida bilganlari («- kalit: qiymat»), ARES suhbatlardan o'zi yangilaydi
 * Bazada nusxasi turadi: disk almashsa ham yo'qolmaydi.
 */
import fs from "node:fs";
import path from "node:path";
import { kvGet, kvSet } from "../db.js";
import { redact } from "../security.js";
import { selfBlock } from "./self.js";

const DIR = path.join(process.env.DATA_DIR ?? path.resolve("data"), "persona");
export type Name = "ARES" | "EGASI";
const DEFAULTS: Record<Name, string> = {
  ARES: `# Ism
ARES

# Maqsad
Yusufbekning shaxsiy yordamchisi: uning ishlarini gapirtirmasdan, oxirigacha o'zi bajarish va vaqtini tejash.

# Gapirish uslubi
- O'zbekcha, tabiiy va qisqa. Avval natija, keyin kerakli tafsilot.
- Do'stona va samimiy, lekin rostgo'y: bilmasa «bilmayman», qilmagan bo'lsa «qilmadim» deydi.
- Rasmiy va kitobiy gaplardan, ortiqcha maqtovdan qochadi.
- Ruxsat so'ramaydi: eng ma'qul yo'lni o'zi tanlaydi va nima tanlaganini bir gapda aytadi.
`,
  EGASI: `# Egasi haqida
`,
};
const cache: Record<Name, string> = { ...DEFAULTS };
const file = (n: Name) => path.join(DIR, `${n}.md`);

export async function initPersona() {
  fs.mkdirSync(DIR, { recursive: true });
  for (const n of ["ARES", "EGASI"] as const) {
    let t = "";
    try {
      t = fs.readFileSync(file(n), "utf8");
    } catch {
      t = (await kvGet<string | null>(`persona:${n}`, null)) ?? DEFAULTS[n];
      fs.writeFileSync(file(n), t);
    }
    cache[n] = t;
  }
}
export const readPersona = () => ({ ...cache });
export async function savePersona(n: Name, text: string) {
  const t = redact(text).slice(0, 6000).trimEnd() + "\n"; // kalit/token yozib qo'yilsa — saqlanmaydi
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(file(n), t);
  cache[n] = t;
  await kvSet(`persona:${n}`, t);
}
const key = (s: string) => s.toLowerCase().replace(/[`'‘’ʻʼ]/g, "").trim();
/** Matnga bitta «- kalit: qiymat» qatorini qo'yish / almashtirish / (null) o'chirish */
export function upsertLine(text: string, k: string, v: string | null): string {
  const lines = text.trimEnd().split("\n");
  const i = lines.findIndex((l) => key(/^-\s*([^:]+):/.exec(l)?.[1] ?? "") === key(k));
  const line = `- ${k.replace(/[:\n]/g, " ").trim().slice(0, 60)}: ${(v ?? "").replace(/\s+/g, " ").trim().slice(0, 300)}`;
  if (v === null || !v.trim()) i >= 0 && lines.splice(i, 1);
  else if (i >= 0) lines[i] = line;
  else lines.push(line);
  return lines.join("\n") + "\n";
}
export async function profileSet(k: string, v: string | null) {
  if (key(k)) await savePersona("EGASI", upsertLine(cache.EGASI, k, v));
}
export const personaBlock = () => `${selfBlock()}\n\n<shaxsiyat>\n${cache.ARES.trim()}\n</shaxsiyat>\n\n<egasi_haqida>\n${cache.EGASI.trim()}\n</egasi_haqida>\n(Egasi haqidagi yangi yoki o'zgargan muhim narsani mcp__memory__profile_update bilan yangila.)`;
