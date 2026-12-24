/** Qurilma o'chiq xatosi: ish navbatga qo'yilishi uchun belgi bilan keladi (core.ts tutib oladi) */
export class Offline extends Error {
  constructor(public device: string, name: string) {
    super(`«${name}» hozir o'chiq yoki internetga ulanmagan [NAVBAT ${device}]`);
  }
}
/** Egasi hali tanlamagan papka yoki ilova. Vosita ichida tugma bilan so'raladi */
export class NeedRule extends Error {
  constructor(public device: number, public kind: "PAPKA" | "ILOVA", public what: string) {
    super(`${kind === "PAPKA" ? "Bu papkaga" : "Bu ilovaga"} hali ruxsat berilmagan: ${what}. Botda /qurilmalar → «⚙️ Papka va ilovalar»`);
  }
}
export const offlineDevice = (text: string) => /\[NAVBAT ((?:pc|phone):\d+)\]/.exec(text)?.[1] ?? null;
