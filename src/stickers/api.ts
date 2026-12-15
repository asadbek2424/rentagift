/**
 * Sticker Studio API (ARES sayti; sessiya + Origin tekshiruvi server.ts'da):
 *   GET  /api/stickers                    — statistika, paket, ro'yxat, harakatlar
 *   POST /api/stickers/create             — { prompt, emoji? } → matndan .tgs
 *   POST /api/stickers/upload?preset=…    — rasm (≤ 10 MB, xom bayt) → .webm
 *   POST /api/stickers/:id/(pack|redo|delete|telegram)
 *   GET  /api/stickers/:id/file           — .tgs yoki .webm
 *   GET  /api/stickers/:id/lottie         — .tgs ichidagi JSON (saytda ko'rsatish uchun)
 */
import zlib from "node:zlib";
import type http from "node:http";
import { api, apiRaw, HttpError } from "../server.js";
import { audit } from "../security/audit.js";
import { jarvisEnabled } from "../jarvis/brain.js";
import { ffmpegAvailable } from "../studio/ffmpeg.js";
import { addToPack, enqueue, getPack, showToOwner } from "./pipeline.js";
import { createSticker, deleteSticker, getSticker, listStickers, stickerData, stickerStats } from "./store.js";
import { isPreset, PRESETS } from "./webm.js";
import { firstEmoji } from "./lottie.js";

const IMG_MAX = 10 * 1024 * 1024;
const sid = (s: string) => {
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, "id");
  return n;
};

function readBody(req: http.IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > max) {
        reject(new HttpError(413, "Rasm 10 MB dan katta"));
        req.destroy();
        return;
      }
      parts.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });
}

/** Rasm ekanini fayl boshidan tekshirish (PNG / JPEG / WEBP / GIF) */
const isImage = (b: Buffer) =>
  (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) ||
  (b[0] === 0xff && b[1] === 0xd8) ||
  (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") ||
  b.subarray(0, 3).toString() === "GIF";

export function registerStickersApi() {
  api("GET", /^\/api\/stickers$/, async () => {
    const [stats, pack, items] = await Promise.all([stickerStats(), getPack(), listStickers(80)]);
    return {
      stats,
      pack: pack ? { ...pack, url: `https://t.me/addstickers/${pack.name}` } : null,
      items,
      presets: Object.entries(PRESETS).map(([id, p]) => ({ id, ...p })),
      ai: jarvisEnabled,
      ffmpeg: ffmpegAvailable(),
    };
  });

  api("POST", /^\/api\/stickers\/create$/, async ({ body }) => {
    const prompt = String(body?.prompt ?? "").trim();
    if (prompt.length < 3) throw new HttpError(400, "Stikerni tasvirlab yozing (kamida 3 harf)");
    if (!jarvisEnabled) throw new HttpError(503, "AI ulanmagan — matndan stiker yasab bo'lmaydi");
    const s = await createSticker({ kind: "tgs", prompt: prompt.slice(0, 500), emoji: body?.emoji ? firstEmoji(String(body.emoji)) : undefined, source: "site" });
    enqueue(s.id);
    return s;
  });

  apiRaw("POST", /^\/api\/stickers\/upload$/, async ({ req, res, query }) => {
    if (!ffmpegAvailable()) throw new HttpError(503, "Serverda ffmpeg yo'q");
    const preset = query.get("preset") ?? "bounce";
    if (!isPreset(preset)) throw new HttpError(400, "Noma'lum harakat");
    const src = await readBody(req, IMG_MAX);
    if (!src.length || !isImage(src)) throw new HttpError(400, "Rasm (PNG, JPG, WEBP) yuboring");
    const s = await createSticker({ kind: "webm", prompt: String(query.get("hint") ?? "").slice(0, 200), preset, emoji: PRESETS[preset].emoji, src, source: "site" });
    enqueue(s.id);
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(s));
  });

  api("POST", /^\/api\/stickers\/(\d+)\/(pack|redo|delete|telegram)$/, async ({ params }) => {
    const id = sid(params[0]);
    const s = await getSticker(id);
    if (!s) throw new HttpError(404, "Stiker topilmadi");
    switch (params[1]) {
      case "pack": {
        const r = await addToPack(id);
        audit("stickers", "Stiker paketga qo'shildi", { target: `sticker #${id}`, decision: "site" });
        if (!r.ok) throw new HttpError(400, r.text);
        return r;
      }
      case "redo": {
        const src = s.kind === "webm" ? await stickerData(id, "src") : null;
        const n = await createSticker({ kind: s.kind, prompt: s.prompt, preset: s.preset, emoji: s.kind === "webm" ? s.emoji : undefined, src, source: "site" });
        enqueue(n.id);
        return n;
      }
      case "telegram":
        await showToOwner(id);
        return { ok: true };
      default:
        if (s.in_pack) throw new HttpError(409, "Paketdagi stiker o'chirilmaydi");
        await deleteSticker(id);
        return { ok: true };
    }
  });

  apiRaw("GET", /^\/api\/stickers\/(\d+)\/(file|lottie)$/, async ({ res, params }) => {
    const id = sid(params[0]);
    const s = await getSticker(id);
    const data = s ? await stickerData(id) : null;
    if (!s || !data) throw new HttpError(404, "Fayl yo'q");
    if (params[1] === "lottie") {
      if (s.kind !== "tgs") throw new HttpError(400, "Bu video stiker");
      res.writeHead(200, { "content-type": "application/json", "cache-control": "private, max-age=3600" });
      return res.end(zlib.gunzipSync(data));
    }
    res.writeHead(200, {
      "content-type": s.kind === "tgs" ? "application/x-tgsticker" : "video/webm",
      "content-length": String(data.length),
      "content-disposition": `attachment; filename="sticker-${id}.${s.kind}"`,
      "cache-control": "private, max-age=3600",
    });
    res.end(data);
  });
}
