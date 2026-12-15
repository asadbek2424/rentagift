/**
 * STICKER STUDIO — Telegram uchun animatsiyali stikerlar yasaydigan agent. ARES'ga 3 nuqtada ulanadi:
 *   migrateStickersModule — jadval
 *   registerStickersOwner — OWNER filtridan keyin (/stiker, rasm + /stiker, tugmalar)
 *   startStickers         — API va navbat (qayta ishga tushganda yarim qolganlar davom etadi)
 * Matndan: AI vektor animatsiya chizadi (.tgs). Rasmdan: harakat qo'shiladi (.webm). Ikkalasi bitta paketga.
 */
import { migrateStickers } from "./store.js";
import { registerStickersApi } from "./api.js";
import { resumeQueue } from "./pipeline.js";
export { registerStickersOwner } from "./telegram.js";

export async function migrateStickersModule() {
  await migrateStickers();
}

export function startStickers() {
  registerStickersApi();
  void resumeQueue().catch((e) => console.error("[stickers] navbat tiklanmadi:", e));
  console.log("🎨 Sticker Studio tayyor");
}
