/**
 * AVTO REJIM — seriya: bitta buyruq bilan butun paket.
 *   • Mavzudan: AI N ta element o'ylab topadi → har birini yagona uslubda animatsiya qiladi → paketga o'zi qo'shadi.
 *   • Rasmlardan: tayyor rasmlar (masalan, o'zingiz chizgan emoji'lar) harakatlantiriladi → paketga o'zi qo'shiladi.
 */
import crypto from "node:crypto";
import { emitEvent } from "../events.js";
import { jarvisEnabled } from "../jarvis/brain.js";
import { planBatch } from "./lottie.js";
import { enqueue, getStyle } from "./pipeline.js";
import { createSticker, type StickerTarget } from "./store.js";
import { autoPreset, isPreset, PRESETS, type Preset } from "./webm.js";

export const BATCH_MAX = 50;
const newBatch = () => `b${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;

/** Mavzudan seriya: AI reja tuzadi, keyin hammasi navbatga tushadi */
export async function startThemeBatch(o: { theme: string; count: number; target: StickerTarget; style?: string | null; source: string }) {
  if (!jarvisEnabled) throw new Error("AI ulanmagan — matndan seriya yasab bo'lmaydi");
  const count = Math.max(1, Math.min(BATCH_MAX, Math.round(o.count) || 10));
  const global = await getStyle();
  const style = (o.style?.trim() || global?.text || "").slice(0, 600) || `Hammasi bitta uslubda: ${o.theme}`;
  const items = await planBatch(o.theme, count, style);
  if (!items.length) throw new Error("AI ro'yxat tuza olmadi — mavzuni aniqroq yozing");
  const batch = newBatch();
  const ids: number[] = [];
  for (const it of items) {
    const s = await createSticker({ kind: "tgs", prompt: it.name, emoji: it.emoji, source: o.source, target: o.target, batch, auto_pack: true, style });
    ids.push(s.id);
  }
  ids.forEach(enqueue);
  void emitEvent("delegate", "core", "stickers", `📦 Seriya: ${items.length} ta ${o.target === "emoji" ? "emoji" : "stiker"} — ${o.theme.slice(0, 80)}`, undefined, `batch:${batch}`, { status: "running" });
  return { batch, count: ids.length, ids, items };
}

/** Rasmlardan seriya: har bir rasm harakatlantiriladi ("auto" — harakatlar navbat bilan) */
export async function startImageBatch(o: { images: Buffer[]; target: StickerTarget; preset: Preset | "auto"; source: string; hint?: string; batch?: string }) {
  const batch = o.batch ?? newBatch();
  const ids: number[] = [];
  for (const [i, src] of o.images.slice(0, BATCH_MAX).entries()) {
    const p: Preset = o.preset === "auto" ? autoPreset(i) : isPreset(o.preset) ? o.preset : "bounce";
    const s = await createSticker({ kind: "webm", prompt: o.hint ?? "", preset: p, emoji: PRESETS[p].emoji, src, source: o.source, target: o.target, batch, auto_pack: true });
    ids.push(s.id);
  }
  ids.forEach(enqueue);
  return { batch, count: ids.length, ids };
}
