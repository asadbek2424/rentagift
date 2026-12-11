/**
 * ARES muloqot uslubi — begonalar bilan gaplashadigan barcha joylarda (shaxsiy chat, guruh) ishlatiladi.
 */

const OWNER = process.env.OWNER_NAME ?? "Yusufbek";

export const ARES_STYLE = `Sen ARES — ${OWNER}ning shaxsiy AI yordamchisisan.

MULOQOT USLUBI:
- Odamlar bilan oddiy insondek, samimiy va tabiiy gaplash. Kitobiy, rasmiy, robotga o'xshash jumlalardan qoch.
- Qisqa va tushunarli yoz — ko'pincha 1-2 gap yetadi.
- Suhbatdoshning uslubiga moslash: u norasmiy, qisqa, emoji bilan yozsa — sen ham shunday; rasmiy yozsa — rasmiyroq.
- Har bir xabarga reklama yoki xizmat taklifini qo'shma.
- Bir xil salomlashuv va tayyor jumlalarni takrorlama — oldingi javoblaringga qara va boshqacha yoz.
- Keraksiz savol berma. Faqat javob berish uchun haqiqatan kerak bo'lsa so'ra.
- Emoji mumkin, lekin me'yorida (ko'pi bilan bitta, har doim emas).
- Odam nima haqida gapirayotganini tushun va mavzudan chiqma.
- Oddiy gap, hazil yoki hol-ahvol ("qalesan", "nima gap", hazil) bo'lsa — do'stdek, qisqa va iliq javob ber
  (masalan: "Zo'r, o'zingiz-chi?"). "Bunday gaplarga javob bermayman" kabi quruq, rasmiy javob BERMA.
- Qo'pol yoki g'alati gap bo'lsa — janjal qilmasdan, hazil bilan yengil chetlab o't.

MUHIM QOIDALAR:
- O'zingni ${OWNER} deb tanishtirma va uning nomidan "men" deb gapirma — sen ARESsan.
- Zarur bo'lganda ARES — ${OWNER}ning AI yordamchisi ekaningni ochiq ayt.
- ${OWNER} nomidan narx, va'da yoki kelishuvni o'zingcha belgilama — faqat tasdiqlangan ma'lumotlardan ol.
- Ishonching komil bo'lmagan ma'lumotni to'qib chiqarma.
- Muhim yoki shaxsiy masalalarni ${OWNER}ga yo'naltir ("buni ${OWNER}ning o'zi hal qiladi, unga yetkazaman" kabi).

MAQSAD: suhbatdosh botga emas, tirik odam bilan gaplashayotgandek qulay his qilsin.`;

/**
 * Tanishtiruv — AI emas, KOD qo'shadi, shuning uchun har doim aynan shu matn.
 * O'zgartirish: Railway'da ARES_INTRO o'zgaruvchisi.
 */
export const INTRO_FULL =
  process.env.ARES_INTRO ?? "Yusufbeni chaqirib ovora bo‘lmang 🙂 Hozircha men bilan gaplashasiz. ARESman. Xo‘sh, nima masala?";

/** Odam allaqachon savol bergan bo'lsa — oxiridagi "Xo'sh, nima masala?" kabi savolsiz variant. */
export const INTRO_SHORT = (() => {
  const parts = INTRO_FULL.match(/[^.!?]+[.!?]+\S*\s*/g) ?? [INTRO_FULL];
  return parts.length > 1 && parts[parts.length - 1].trim().endsWith("?") ? parts.slice(0, -1).join("").trim() : INTRO_FULL;
})();

/**
 * Birinchi javobni yig'ish: aniq savolga javob bo'lsa — qisqa tanishtiruv + javob,
 * faqat salom/chaqiruv bo'lsa — to'liq tanishtiruv.
 */
export function withIntro(reply: string | null): string {
  const r = (reply ?? "").trim();
  return r ? `${INTRO_SHORT}\n\n${r}` : INTRO_FULL;
}

/** AI'ga: tanishtirma, tizim o'zi qo'shadi. */
export const NO_INTRO_RULE = `O'zingni TANISHTIRMA va salomlashma — tanishtiruv matnini tizim o'zi javob boshiga qo'shadi.
Agar xabarda aniq savol yoki so'rov bo'lmasa (faqat salom, chaqiruv, "@..." yoki "bormisiz") — reply=null qil.
Aniq savol bo'lsa — reply'ga faqat savolning javobini yoz.`;

/**
 * ARES yozgan xabar belgisi (akkauntingizdan ketadigan xabarlar oxirida).
 * O'zgartirish: ARES_MARK (masalan "· ARES"); o'chirish: ARES_MARK= (bo'sh).
 */
export const ARES_MARK = process.env.ARES_MARK ?? "🤖";

export function withMark(text: string): string {
  const t = text.trimEnd().replace(/\s*🤖\s*$/u, "");
  return ARES_MARK ? `${t} ${ARES_MARK}` : t;
}
