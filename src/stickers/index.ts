/**
 * STICKER STUDIO — Telegram uchun animatsiyali stikerlar yasaydigan agent. ARES'ga 3 nuqtada ulanadi:
 *   migrateStickersModule — jadval
 *   registerStickersOwner — OWNER filtridan keyin (/stiker, rasm + /stiker, tugmalar)
 *   startStickers         — API va navbat (qayta ishga tushganda yarim qolganlar davom etadi)
 * Matndan: AI vektor animatsiya chizadi (.tgs). Rasmdan: harakat qo'shiladi (.webm). Ikkalasi bitta paketga.
 */
import { migrateStickers } from "./store.js";
import { registerStickersApi } from "./api.js";
import { resumeQueue, syncPacks } from "./pipeline.js";
export { registerStickersOwner } from "./telegram.js";

export async function migrateStickersModule() {
  await migrateStickers();
}

export function startStickers() {
  registerStickersApi();
  void resumeQueue().catch((e) => console.error("[stickers] navbat tiklanmadi:", e));
  // egasi Telegram'da paketdan o'chirgan stikerlarni vaqti-vaqti bilan aniqlash
  setTimeout(() => void syncPacks(true), 15_000);
  setInterval(() => void syncPacks(), 5 * 60_000).unref();
  console.log("🎨 Sticker Studio tayyor");
}
