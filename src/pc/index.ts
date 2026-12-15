/**
 * KOMPYUTER AGENTI — egasining Windows kompyuterini ARES'dan boshqarish (1-bosqich).
 *   migratePcModule — jadval
 *   registerPcOwner — OWNER filtridan keyin (/kompyuter, /ochish, /ekran)
 *   startPc         — /pc/pair, /pc/ws, /pc/file marshrutlari
 * Kompyuterdagi dastur: pc-agent/ (GitHub Actions Windows'da yig'adi → Releases: ares-agent.exe)
 */
import type { Bot } from "grammy";
import { migratePc } from "./store.js";
import { registerPcHub } from "./hub.js";
import { setTgSendBot } from "./tgsend.js";
import { makeNotifier, makePairedNotifier, registerPcOwner } from "./telegram.js";

export async function migratePcModule() {
  await migratePc();
}
export function startPc(bot: Bot) {
  registerPcHub(makeNotifier(bot), makePairedNotifier(bot));
  setTgSendBot(bot);
  console.log("💻 Kompyuter agenti markazi tayyor (/pc/ws)");
}
export { registerPcOwner };
