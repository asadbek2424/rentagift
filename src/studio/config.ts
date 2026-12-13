/**
 * STICK WAR VIDEO STUDIO — sozlamalar va fayl yo'llari.
 *
 * Fayllar: STUDIO_DIR (standart: DATA_DIR/studio) — Railway Volume (/data) ichida bo'lishi kerak.
 *   videos/<id>/source.<ext>   — asl gameplay
 *   videos/<id>/frames/*.jpg   — tahlil kadrlari
 *   videos/<id>/final.mp4      — tayyor 16:9 video
 *   videos/<id>/preview.mp4    — Telegram uchun qisqa ko'rinish (≤ 50 MB)
 *   videos/<id>/thumb.jpg      — thumbnail (1280×720, ≤ 2 MB)
 *   videos/<id>/meta.json      — arxiv: title, description, chapters, tahlil
 */
import path from "node:path";
import fs from "node:fs";
import { kvGet, kvSet } from "../db.js";

const DATA_DIR = process.env.DATA_DIR ?? path.resolve("data");
export const STUDIO_DIR = path.resolve(process.env.STUDIO_DIR ?? path.join(DATA_DIR, "studio"));
export const VIDEOS_DIR = path.join(STUDIO_DIR, "videos");
export const UPLOADS_DIR = path.join(STUDIO_DIR, "uploads");
fs.mkdirSync(VIDEOS_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const FFMPEG = process.env.FFMPEG_PATH ?? "ffmpeg";
export const FFPROBE = process.env.FFPROBE_PATH ?? "ffprobe";

/** Bot API getFile chegarasi (Telegram): bundan kattasi faqat userbot (MTProto) orqali olinadi */
export const BOT_API_MAX = 20 * 1024 * 1024;
/** Bot API sendVideo chegarasi */
export const BOT_SEND_MAX = 50 * 1024 * 1024;
/** YouTube thumbnail chegarasi */
export const THUMB_MAX = 2 * 1024 * 1024;

export const videoDir = (id: number) => path.join(VIDEOS_DIR, String(id));

export type StudioSettings = {
  /** Yakuniy o'lcham (faqat 16:9) */
  resolution: "1080p" | "720p";
  /** Manba 16:9 bo'lmasa: "blur" — xira fon bilan to'ldirish, "crop" — chetlarini kesish */
  fit: "blur" | "crop";
  /** x264 tezligi: sekinroq — sifatliroq va kichikroq, lekin uzoqroq */
  preset: "veryfast" | "faster" | "medium";
  crf: number;
  /** Kutish qismlari: tezlashtirish yoki kesish */
  idleMode: "speed" | "cut";
  idleSpeed: 2 | 4 | 8;
  /** Bitta kutish qismi tezlashtirilgandan keyin ko'pi bilan necha soniya qolsin */
  idleMaxOutSec: number;
  /** Shundan qisqa kutish o'zgarmaydi */
  idleKeepSec: number;
  /** Jang deb hisoblanishi uchun minimal uzunlik (s) */
  minBattleSec: number;
  /** Tezlashtirilgan qismda "x4" belgisi */
  speedBadge: boolean;
  /** Boshida eng zo'r jangdan 8 soniyalik "hook" */
  hookIntro: boolean;
  /** Ovoz: maqsadli balandlik (LUFS, YouTube ~ -14) */
  loudness: number;
  denoise: boolean;
  /** Tayyor bo'lgach YouTube'ga avtomatik PRIVATE yuklash */
  autoUpload: boolean;
  /** Title/description tili */
  language: "uz" | "en" | "ru";
  defaultTags: string[];
  /** Description oxiriga qo'shiladigan doimiy matn */
  descriptionFooter: string;
  /** Asl gameplay'ni tayyor bo'lgandan keyin ham saqlash */
  keepSource: boolean;
};

export const DEFAULT_SETTINGS: StudioSettings = {
  resolution: "1080p",
  fit: "blur",
  preset: "veryfast",
  crf: 20,
  idleMode: "speed",
  idleSpeed: 4,
  idleMaxOutSec: 8,
  idleKeepSec: 4,
  minBattleSec: 6,
  speedBadge: true,
  hookIntro: true,
  loudness: -14,
  denoise: true,
  autoUpload: true,
  language: "en",
  defaultTags: ["Stick War Legacy", "Stick War Legacy gameplay", "Stick War", "stick war legacy walkthrough", "strategy game", "mobile games", "gameplay"],
  descriptionFooter: "",
  keepSource: true,
};

export async function getSettings(): Promise<StudioSettings> {
  const saved = await kvGet<Partial<StudioSettings>>("studio_settings", {});
  // Bir martalik: YouTube videolari endi ingliz tilida (egasining talabi). Keyin Settings'dan o'zgartirish mumkin.
  if (!(await kvGet<boolean>("studio_lang_en_v1", false))) {
    await kvSet("studio_lang_en_v1", true);
    if (saved.language && saved.language !== "en") {
      saved.language = "en";
      await kvSet("studio_settings", saved);
    }
  }
  return { ...DEFAULT_SETTINGS, ...saved };
}

/** Kiruvchi sozlamalarni tekshirib saqlaydi (noma'lum yoki noto'g'ri qiymatlar e'tiborsiz). */
export async function saveSettings(patch: Record<string, unknown>): Promise<StudioSettings> {
  const cur = await getSettings();
  const next: StudioSettings = { ...cur };
  const pick = <K extends keyof StudioSettings>(k: K, ok: (v: any) => boolean, conv: (v: any) => StudioSettings[K] = (v) => v) => {
    if (k in patch && ok(patch[k])) next[k] = conv(patch[k]);
  };
  const num = (lo: number, hi: number) => (v: any) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  pick("resolution", (v) => v === "1080p" || v === "720p");
  pick("fit", (v) => v === "blur" || v === "crop");
  pick("preset", (v) => ["veryfast", "faster", "medium"].includes(v));
  pick("crf", num(16, 30), Math.round);
  pick("idleMode", (v) => v === "speed" || v === "cut");
  pick("idleSpeed", (v) => v === 2 || v === 4 || v === 8);
  pick("idleMaxOutSec", num(2, 30));
  pick("idleKeepSec", num(0, 15));
  pick("minBattleSec", num(2, 30));
  pick("speedBadge", (v) => typeof v === "boolean");
  pick("hookIntro", (v) => typeof v === "boolean");
  pick("loudness", num(-24, -9));
  pick("denoise", (v) => typeof v === "boolean");
  pick("autoUpload", (v) => typeof v === "boolean");
  pick("language", (v) => v === "uz" || v === "en" || v === "ru");
  pick(
    "defaultTags",
    (v) => Array.isArray(v) && v.every((t) => typeof t === "string"),
    (v: string[]) => v.map((t) => t.trim().slice(0, 40)).filter(Boolean).slice(0, 20)
  );
  pick("descriptionFooter", (v) => typeof v === "string", (v: string) => v.slice(0, 1500));
  pick("keepSource", (v) => typeof v === "boolean");
  await kvSet("studio_settings", next);
  return next;
}

/** Disk holati (Volume to'lib qolmasin) */
export function diskInfo(): { freeBytes: number; totalBytes: number } | null {
  try {
    const s = fs.statfsSync(STUDIO_DIR);
    return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
  } catch {
    return null;
  }
}

export function dirSize(dir: string): number {
  let total = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      total += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
    }
  } catch {
    /* yo'q */
  }
  return total;
}
