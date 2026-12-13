/**
 * STICK WAR VIDEO STUDIO — mustaqil modul. ARES'ga 3 nuqtada ulanadi:
 *   registerStudioEarly  — OWNER filtridan oldin (kanal ulanishi va kanal postlari)
 *   registerStudioOwner  — OWNER filtridan keyin (/studio, tasdiq tugmalari, botga yuborilgan video)
 *   startStudio          — migratsiya, API, ishchi
 * Telegram, sayt va koinot bitta backend (shu modul + studio_videos jadvali) bilan ishlaydi.
 */
import type { Bot } from "grammy";
import { migrateStudio } from "./store.js";
import { registerStudioApi, studioFfmpegOk } from "./api.js";
import { approve, announceNew, cleanupUploads, keepPrivate, kick, startWorker } from "./pipeline.js";
import { overviewText, registerStudioEarly as early, registerStudioOwner as owner } from "./telegram.js";
import { getVideo } from "./store.js";

export async function migrateStudioModule() {
  await migrateStudio();
}

const onNew = async (id: number) => {
  const v = await getVideo(id);
  if (v) announceNew(id, v.src_name, v.src_size, "Telegram");
  kick();
};

export function registerStudioEarly(bot: Bot) {
  early(bot, (id) => void onNew(id));
}

export function registerStudioOwner(bot: Bot) {
  owner(bot, { approve, keepPrivate, onNew: (id) => void onNew(id), overview: overviewText });
}

export function startStudio() {
  registerStudioApi();
  if (!studioFfmpegOk()) console.warn("🎬 Studio: ffmpeg topilmadi — video ishlov berilmaydi (Dockerfile'da ffmpeg o'rnatilsin)");
  startWorker();
  cleanupUploads();
  setInterval(cleanupUploads, 6 * 3600_000);
  console.log("🎬 Stick War Video Studio tayyor");
}
