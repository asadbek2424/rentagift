/**
 * Claude: kadrlarni ko'rib, bu haqiqatan Stick War: Legacy ekanini tekshiradi, janglarni nomlaydi,
 * eng yaxshi thumbnail kadrini tanlaydi va Title / Description / Tags / Thumbnail matnini yozadi.
 * AI ishlamasa — aniq qoidalar bilan (shablon) yoziladi, video baribir tayyor bo'ladi.
 */
import fs from "node:fs";
import path from "node:path";
import { askStructured, jarvisEnabled } from "../jarvis/brain.js";
import type { Analysis, Chapter, Meta, Segment } from "./store.js";
import type { StudioSettings } from "./config.js";
import { segOutDur } from "./analyze.js";

export type AiResult = {
  is_stick_war: boolean;
  note: string;
  frame_notes: string[];
  best_frame: number;
  battle_labels: string[];
  title: string;
  description: string;
  tags: string[];
  thumbnail_text: string;
};

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["is_stick_war", "note", "frame_notes", "best_frame", "battle_labels", "title", "description", "tags", "thumbnail_text"],
  properties: {
    is_stick_war: { type: "boolean", description: "Kadrlar Stick War: Legacy o'yinidanmi" },
    note: { type: "string", description: "Qisqa izoh: nima ko'rinyapti (rejim, bosqich, birliklar), muammo bo'lsa — nima" },
    frame_notes: { type: "array", items: { type: "string" }, description: "Har bir kadr uchun 1 gap (kadrlar tartibida)" },
    best_frame: { type: "integer", description: "Thumbnail uchun eng yaxshi kadr raqami (0 dan): ko'p birlik, aniq jang, yorqin" },
    battle_labels: { type: "array", items: { type: "string" }, description: "Har bir jang uchun 2-5 so'zli bob nomi (janglar tartibida)" },
    title: { type: "string", description: "YouTube title, ≤ 90 belgi, clickbait'siz lekin qiziqarli, 'Stick War: Legacy' so'zi bilan" },
    description: { type: "string", description: "2-4 qisqa abzas: videoda nima bo'ladi. Bob vaqtlari va havolalarni YOZMA (tizim qo'shadi)" },
    tags: { type: "array", items: { type: "string" }, description: "8-15 ta teg" },
    thumbnail_text: { type: "string", description: "Thumbnail ustidagi 2-4 so'z, KATTA HARFLAR bilan (masalan 'ULTIMATE ARMY')" },
  },
} as const;

const LANG: Record<string, string> = { uz: "o'zbek (lotin)", en: "English", ru: "русский" };

export async function aiDescribe(o: {
  dir: string;
  frames: Analysis["frames"];
  battles: Analysis["battles"];
  outDuration: number;
  srcDuration: number;
  settings: StudioSettings;
  videoNo: number;
}): Promise<AiResult | null> {
  if (!jarvisEnabled || !o.frames.length) return null;
  const images = o.frames.slice(0, 12).map((f) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: "image/jpeg", data: fs.readFileSync(path.join(o.dir, "frames", f.file)).toString("base64") },
  }));
  const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const system = `Sen STICK WAR VIDEO STUDIO — Stick War: Legacy o'yini uchun YouTube long-form video muharririsan.
Senga gameplay videodan olingan kadrlar va avtomatik topilgan janglar ro'yxati beriladi. Kadrlarni diqqat bilan ko'r.
Faqat ko'rganingga tayan: birliklar (Swordwrath, Archidon, Spearton, Magikill, Giant va h.k.), rejim, bosqich — aniq ko'rinsa ayt, ko'rinmasa to'qima.
Title, description, teglar va thumbnail matni tili: ${LANG[o.settings.language]}. Title'da yolg'on va'da (masalan "1 milliard oltin") bo'lmasin.`;
  const user =
    `Video #${o.videoNo}. Asl davomiylik ${fmt(o.srcDuration)}, montajdan keyin ~${fmt(o.outDuration)}.\n` +
    `Kadrlar (tartib bilan): ${o.frames.map((f, i) => `#${i} — ${fmt(f.t)}`).join(", ")}\n` +
    `Janglar (${o.battles.length}): ${o.battles.map((b, i) => `${i + 1}) ${fmt(b.start)}–${fmt(b.end)} shiddat ${Math.round(b.intensity * 100)}%`).join("; ") || "topilmadi"}`;
  return askStructured<AiResult>(system, user, SCHEMA, "studio" as any, images as any);
}

/** Bob (chapter) lar: chiqish vaqt chizig'ida har bir jang boshlanishi. YouTube talabi: 00:00 dan, ≥ 3 ta, har biri ≥ 10 s. */
export function buildChapters(plan: Segment[], battleLabels: string[], battles: Analysis["battles"], lang: string): Chapter[] {
  const T = {
    uz: { intro: "Boshlanish", hook: "Eng zo'r lahza", battle: "Jang", final: "Yakuniy jang" },
    en: { intro: "Intro", hook: "Best moment", battle: "Battle", final: "Final battle" },
    ru: { intro: "Начало", hook: "Лучший момент", battle: "Битва", final: "Финальная битва" },
  }[lang as "uz" | "en" | "ru"] ?? { intro: "Intro", hook: "Best moment", battle: "Battle", final: "Final battle" };
  const raw: Chapter[] = [];
  let t = 0;
  let firstNonHook = true;
  for (const g of plan) {
    const d = segOutDur(g);
    if (d <= 0) continue;
    if (g.kind === "hook") raw.push({ t, title: T.hook });
    else if (firstNonHook) {
      raw.push({ t, title: T.intro });
      firstNonHook = false;
    }
    if (g.kind === "battle") {
      const idx = battles.findIndex((b) => Math.abs(b.start - g.start) < 0.6);
      const label = (idx >= 0 && battleLabels[idx]?.trim()) || `${T.battle} ${idx >= 0 ? idx + 1 : ""}`.trim();
      raw.push({ t, title: idx === battles.length - 1 && !battleLabels[idx] ? T.final : label });
    }
    t += d;
  }
  // 00:00 dan boshlansin, har biri ≥ 10 s, ketma-ket bir xil nomlar birlashadi
  const out: Chapter[] = [];
  for (const c of raw) {
    const last = out[out.length - 1];
    if (!last) out.push({ t: 0, title: c.title });
    else if (c.t - last.t >= 10 && c.title !== last.title) out.push({ t: Math.round(c.t), title: c.title.slice(0, 80) });
  }
  if (out.length && t - out[out.length - 1].t < 10) out.pop();
  return out.length >= 3 ? out : [];
}

export const fmtTs = (t: number) => {
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};

/** Yakuniy description: AI matni + boblar + doimiy pastki matn. */
export function composeDescription(body: string, chapters: Chapter[], footer: string, lang: string): string {
  const head = { uz: "Boblar:", en: "Chapters:", ru: "Главы:" }[lang as "uz"] ?? "Chapters:";
  return [body.trim(), chapters.length ? `${head}\n${chapters.map((c) => `${fmtTs(c.t)} ${c.title}`).join("\n")}` : "", footer.trim()]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 4900);
}

/** AI yo'q yoki xato bo'lganda — shablon metama'lumot. */
export function fallbackMeta(o: { videoNo: number; battles: number; outDuration: number; settings: StudioSettings }): Omit<Meta, "chapters" | "description"> & { body: string } {
  const min = Math.max(1, Math.round(o.outDuration / 60));
  const L = o.settings.language;
  const title =
    L === "en"
      ? `Stick War: Legacy — ${o.battles} Epic Battles | Full Gameplay #${o.videoNo}`
      : L === "ru"
        ? `Stick War: Legacy — ${o.battles} эпичных битв | Полный геймплей #${o.videoNo}`
        : `Stick War: Legacy — ${o.battles} ta zo'r jang | To'liq gameplay #${o.videoNo}`;
  const body =
    L === "en"
      ? `Full Stick War: Legacy gameplay (${min} min) — ${o.battles} battles, waiting parts sped up.`
      : L === "ru"
        ? `Полный геймплей Stick War: Legacy (${min} мин) — ${o.battles} битв, ожидание ускорено.`
        : `Stick War: Legacy to'liq gameplay (${min} daqiqa) — ${o.battles} ta jang, kutishlar tezlashtirilgan.`;
  return {
    title: title.slice(0, 100),
    body,
    tags: o.settings.defaultTags,
    thumbText: L === "en" ? "EPIC BATTLE" : L === "ru" ? "ЭПИЧНАЯ БИТВА" : "ZO'R JANG",
    language: L,
  };
}

/** YouTube talablari: title ≤ 100, < va > yo'q; teglar jami ≤ 500 belgi. */
export function sanitizeMeta(m: Meta): Meta {
  const clean = (s: string) => s.replace(/[<>]/g, "").trim();
  const tags: string[] = [];
  let len = 0;
  for (const t of m.tags.map(clean).filter(Boolean)) {
    if (tags.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
    if (len + t.length + 2 > 480) break;
    tags.push(t.slice(0, 60));
    len += t.length + 2;
  }
  return {
    ...m,
    title: clean(m.title).slice(0, 100) || "Stick War: Legacy",
    description: clean(m.description).slice(0, 4900),
    tags,
    thumbText: clean(m.thumbText).slice(0, 40),
  };
}
