/**
 * NATIJANI TEKSHIRISH — model "tugatdim" deganda (Stop) kod daftarga qaraydi: aytganini vositalar tasdiqlaydimi.
 * Tasdiqlamasa — sababi bilan ishga qaytariladi (bir ishda ko'pi bilan 2 marta). Bu qo'shimcha AI so'rovi emas, oddiy mantiq.
 */
export type Call = { name: string; ok: boolean; error?: string };

/** Kanal imkoni yo'q (masalan ARES'ning ichki ishida fayl yuboriladigan chat yo'q) — bu ishning xatosi emas */
export const NO_FILE_CHANNEL = "Bu kanalda fayl yuborib bo'lmaydi";
export const isChannelLimit = (c: Call) => !c.ok && !!c.error?.includes(NO_FILE_CHANNEL);
const SENT = /\b(yubordim|yuborildi|jo['‘’`]?natdim)/i;

const short = (n: string) => n.replace(/^mcp__[a-z0-9]+__/, "");
const READ = /^(Read|Glob|Grep|WebSearch|WebFetch|ToolSearch|LS|Skill|TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet)$|_(list|search|read|status|overview|get|chats|accounts|people|recent|info|contacts|profile|inbox|messages|history|groups|screen|chat|extract|open|stats)$/;
export const isAction = (n: string) => !isRead(n);
const isRead = (n: string) => READ.test(n) && !/open_app|open_url|pc_open/.test(n);
/** Fayl/kod o'zgardi — keyin ishga tushirib yoki o'qib tekshirilishi kerak */
const WRITES = /^(Write|Edit|MultiEdit|NotebookEdit)$/;
const CHECKS = /^(Read|Bash|Grep|Glob)$|browser_(open|screenshot|extract)|site_check|send_file/;
const CLAIM = /\b(yubordim|yuborildi|jo['‘’`]?natdim|bajardim|bajarildi|saqladim|saqlab qo['‘’`]?ydim|yaratdim|yaratildi|o['‘’`]?chirdim|o['‘’`]?chirildi|tuzatdim|tuzatildi|qo['‘’`]?shdim|qo['‘’`]?shib qo['‘’`]?ydim|yozib qo['‘’`]?ydim|o['‘’`]?rnatdim|joyladim|joylandi|almashtirdim|eslatma qo['‘’`]?ydim|eslatma qo['‘’`]?yildi)/i;
const HONEST = /(bo['‘’`]?lmadi|olmadim|bajarilmadi|yuborilmadi|xato|muvaffaqiyatsiz|topilmadi|topa olma|ilojsiz|imkoni yo['‘’`]?q|rad etildi|taqiqlangan|to['‘’`]?xta)/i;

/** null — hammasi joyida; string — modelga aytiladigan sabab */
/** strict — ishonch past: har amaldan keyin alohida tekshiruv talab qilinadi */
export function verdict(calls: Call[], text: string, strict = false): string | null {
  const acts = calls.filter((c) => !isRead(c.name));
  if (CLAIM.test(text) && !HONEST.test(text) && !acts.some((c) => c.ok))
    return "Javobingda ish bajarildi deyilgan, lekin bu ishda birorta amal muvaffaqiyatli bajarilmagan. Hozir haqiqatan bajar. Imkoni bo'lmasa yoki gap avval qilingan ish haqida bo'lsa — buni aniq ayt.";
  // oxirgi urinishi xato bilan tugagan va javobda aytilmagan amallar
  const failed = acts.filter((c, i) => !c.ok && (!isChannelLimit(c) || SENT.test(text)) && !acts.slice(i + 1).some((d) => d.ok));
  if (failed.length && !HONEST.test(text)) {
    const f = failed.at(-1)!;
    return `«${short(f.name)}» xato bilan tugagan (${(f.error ?? "sabab noma'lum").slice(0, 160)}), javobda esa bu aytilmagan. Boshqa yo'l bilan bajar; bo'lmasa nima bajarilmaganini ochiq yoz.`;
  }
  const w = calls.map((c) => c.ok && WRITES.test(c.name)).lastIndexOf(true);
  if (w >= 0 && !calls.slice(w + 1).some((c) => c.ok && CHECKS.test(c.name)))
    return "Fayl o'zgartirilgan, lekin natija tekshirilmagan. Uni ishga tushirib yoki ochib tekshir, xato bo'lsa tuzat, keyin yakuniy javobni to'liq yoz.";
  if (strict) {
    const last = calls.map((c) => c.ok && !isRead(c.name)).lastIndexOf(true);
    if (last >= 0 && !calls.slice(last + 1).some((c) => c.ok) && !/\?\s*$/.test(text.trim()))
      return "Oxirgi ishlarda xato bo'lgani uchun ishonch past: shu amal natijasini alohida tekshir (o'qib, ro'yxatini ko'rib yoki qayta so'rab). Tekshirib bo'lmasa yoki natija noaniq bo'lsa — egasidan bitta aniq savol so'ra.";
  }
  return null;
}
