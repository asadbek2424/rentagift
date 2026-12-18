/**
 * O'zbekcha ovoz uchun matnni tayyorlash: raqamlar, vaqt, foiz, valyuta so'z bilan yoziladi.
 * Sabab: TTS (ElevenLabs ham, telefonning o'z ovozi ham) raqamlarni ko'pincha rus yoki ingliz tilida o'qiydi —
 * «12 500 so'm» → «twelve thousand…». So'z bilan yozilsa, o'zbekcha aniq o'qiladi.
 */
const ONES = ["nol", "bir", "ikki", "uch", "to'rt", "besh", "olti", "yetti", "sakkiz", "to'qqiz"];
const TENS = ["", "o'n", "yigirma", "o'ttiz", "qirq", "ellik", "oltmish", "yetmish", "sakson", "to'qson"];
const SCALES: [number, string][] = [
  [1e12, "trillion"],
  [1e9, "milliard"],
  [1e6, "million"],
  [1e3, "ming"],
];

function under1000(n: number): string {
  const out: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) out.push(h === 1 ? "yuz" : `${ONES[h]} yuz`);
  const t = Math.floor(rest / 10);
  const o = rest % 10;
  if (t) out.push(TENS[t]);
  if (o) out.push(ONES[o]);
  return out.join(" ");
}

/** Butun son → o'zbekcha so'z (0 … 999 trillion) */
export function uzNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (n < 0) return `minus ${uzNumber(-n)}`;
  n = Math.floor(n);
  if (n === 0) return "nol";
  if (n >= 1e15) return String(n);
  const out: string[] = [];
  for (const [v, name] of SCALES) {
    if (n >= v) {
      const k = Math.floor(n / v);
      n %= v;
      // «ming» (bir ming emas), lekin «bir million»
      out.push(k === 1 && name === "ming" ? "ming" : `${under1000(k)} ${name}`);
    }
  }
  if (n) out.push(under1000(n));
  return out.join(" ");
}

/** Tartib son: 1 → birinchi, 2 → ikkinchi, 25 → yigirma beshinchi */
export function uzOrdinal(n: number): string {
  const w = uzNumber(n);
  return /[aeiou]$/.test(w) ? `${w}nchi` : `${w}inchi`;
}

const digitsToWords = (s: string) =>
  s
    .split("")
    .map((d) => ONES[Number(d)])
    .join(" ");

/** Matndagi raqam, vaqt, foiz va valyutani so'z bilan yozish */
export function uzSpeech(text: string): string {
  let s = text
    // o'/g' belgilarining turli shakllari → oddiy apostrof (TTS bir xil o'qisin)
    .replace(/[‘’ʻʼ`´]/g, "'")
    // telefon raqamlari: +998 90 123 45 67 — raqamma-raqam emas, guruhlab
    .replace(/\+?998[\s-]?\d{2}[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}/g, (m) =>
      m
        .replace(/^\+/, "")
        .split(/[\s-]+/)
        .map((g) => (g.startsWith("0") ? digitsToWords(g) : uzNumber(Number(g))))
        .join(", ")
    )
    // vaqt: 07:30 → yetti o'ttiz, 9:05 → to'qqiz nol besh
    .replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_m, h, mm) => {
      const hh = uzNumber(Number(h));
      if (mm === "00") return `soat ${hh}`;
      return `${hh} ${mm.startsWith("0") ? `nol ${ONES[Number(mm[1])]}` : uzNumber(Number(mm))}`;
    })
    // valyuta belgisi: $25 → 25 dollar, €10 → 10 yevro
    .replace(/\$\s?(\d[\d\s.,]*)/g, "$1 dollar")
    .replace(/€\s?(\d[\d\s.,]*)/g, "$1 yevro")
    .replace(/(\d)\s?\$/g, "$1 dollar")
    .replace(/(\d)\s?€/g, "$1 yevro")
    .replace(/(\d)\s?₽/g, "$1 rubl")
    // minglik bo'shliqlar: 12 500 → 12500 (keyin so'z bilan)
    .replace(/\b\d{1,3}(?:[  ]\d{3})+\b/g, (m) => m.replace(/[  ]/g, ""))
    // tartib son: 1-mart, 2025-yil, 3-chi → birinchi mart …
    .replace(/\b(\d{1,4})-(?:chi\b|nchi\b|inchi\b)?(?=\s*\p{L})/gu, (_m, d) => `${uzOrdinal(Number(d))} `)
    // o'nli kasr: 12,5 / 12.5 → o'n ikki butun besh
    .replace(/\b(\d+)[.,](\d{1,3})\b/g, (_m, a, b) => `${uzNumber(Number(a))} butun ${b.startsWith("0") ? digitsToWords(b) : uzNumber(Number(b))}`)
    // foiz
    .replace(/(\d)\s?%/g, "$1 foiz")
    // qolgan butun sonlar
    .replace(/\d+/g, (m) => (m.length > 15 ? digitsToWords(m) : m.length > 1 && m.startsWith("0") ? digitsToWords(m) : uzNumber(Number(m))));
  s = s.replace(/\s{2,}/g, " ").trim();
  return s;
}
