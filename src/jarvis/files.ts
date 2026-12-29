import type { Bot } from "grammy";
import type { Message } from "grammy/types";
import JSZip from "jszip";
import { sql } from "../db.js";

/**
 * File Handling Intelligence:
 *  - fayl turini aniqlash (PDF, DOCX, XLSX, matn, rasm, video, audio, arxiv...)
 *  - ochib bo'ladiganlarini (PDF, DOCX, XLSX, TXT/CSV/JSON, rasm) haqiqatan o'qish
 *  - ochib bo'lmaydiganlarini halol aytish (video, ovoz, arxiv) — mazmunini to'qimaslik
 * Fayl mazmuni begona odamniki — AI'ga <untrusted_file> sifatida beriladi.
 */

export type FileKind = "pdf" | "docx" | "xlsx" | "text" | "image" | "video" | "audio" | "voice" | "archive" | "sticker" | "other";

export const KIND_LABEL: Record<FileKind, string> = {
  pdf: "PDF hujjat",
  docx: "Word hujjat",
  xlsx: "Excel jadval",
  text: "matn fayl",
  image: "rasm",
  video: "video",
  audio: "audio",
  voice: "ovozli xabar",
  archive: "arxiv",
  sticker: "stiker",
  other: "fayl",
};

export type FileRef = { file_id: string; name: string; kind: FileKind; mime: string | null; size: number; emoji?: string };

export type Attachment = {
  name: string;
  kind: FileKind;
  label: string;
  sizeKB: number;
  /** Fayldan haqiqatan o'qilgan matn (bo'lsa) */
  text?: string;
  /** Rasm (Claude vision uchun) */
  image?: { media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; data: string };
  /** O'qib bo'lmasa — sababi */
  note?: string;
};

const MAX_DOWNLOAD = 15 * 1024 * 1024; // Telegram bot API 20 MB gacha beradi
const MAX_IMAGE = 4.5 * 1024 * 1024;
const MAX_TEXT = 12_000; // bitta fayldan AI'ga beriladigan belgilar

function kindFromName(name: string, mime: string | null): FileKind {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const m = (mime ?? "").toLowerCase();
  if (ext === "pdf" || m === "application/pdf") return "pdf";
  if (ext === "docx" || m.includes("wordprocessingml")) return "docx";
  if (ext === "xlsx" || m.includes("spreadsheetml")) return "xlsx";
  if (["txt", "csv", "md", "json", "log", "xml", "html", "js", "ts", "py", "sql", "yml", "yaml"].includes(ext) || m.startsWith("text/")) return "text";
  if (["jpg", "jpeg", "png", "webp", "gif"].includes(ext) || m.startsWith("image/")) return "image";
  if (["mp4", "mov", "avi", "mkv", "webm"].includes(ext) || m.startsWith("video/")) return "video";
  if (["mp3", "ogg", "wav", "m4a", "flac"].includes(ext) || m.startsWith("audio/")) return "audio";
  if (["zip", "rar", "7z", "tar", "gz"].includes(ext) || m.includes("zip") || m.includes("compressed")) return "archive";
  return "other";
}

/** Telegram xabaridan fayl ma'lumoti (fayl bo'lmasa — null). */
export function describeMessage(m: Message): FileRef | null {
  if (m.document) {
    const name = m.document.file_name ?? "fayl";
    const mime = m.document.mime_type ?? null;
    return { file_id: m.document.file_id, name, kind: kindFromName(name, mime), mime, size: m.document.file_size ?? 0 };
  }
  if (m.photo?.length) {
    const p = m.photo[m.photo.length - 1]; // eng katta o'lcham
    return { file_id: p.file_id, name: "rasm.jpg", kind: "image", mime: "image/jpeg", size: p.file_size ?? 0 };
  }
  if (m.video) return { file_id: m.video.file_id, name: m.video.file_name ?? "video.mp4", kind: "video", mime: m.video.mime_type ?? null, size: m.video.file_size ?? 0 };
  if (m.animation) return { file_id: m.animation.file_id, name: m.animation.file_name ?? "gif", kind: "video", mime: m.animation.mime_type ?? null, size: m.animation.file_size ?? 0 };
  if (m.video_note) return { file_id: m.video_note.file_id, name: "video xabar", kind: "video", mime: null, size: m.video_note.file_size ?? 0 };
  if (m.voice) return { file_id: m.voice.file_id, name: "ovozli xabar", kind: "voice", mime: m.voice.mime_type ?? null, size: m.voice.file_size ?? 0 };
  if (m.audio) return { file_id: m.audio.file_id, name: m.audio.file_name ?? m.audio.title ?? "audio", kind: "audio", mime: m.audio.mime_type ?? null, size: m.audio.file_size ?? 0 };
  if (m.sticker) return { file_id: m.sticker.file_id, name: "stiker", kind: "sticker", mime: null, size: 0, emoji: m.sticker.emoji };
  return null;
}

/** Chat oqimi uchun qisqa belgi: "[📎 report.pdf — PDF hujjat, 120 KB]" */
export function fileTag(f: FileRef): string {
  if (f.kind === "sticker") return `[stiker ${f.emoji ?? ""}]`.trim();
  if (f.kind === "voice") return "[🎤 ovozli xabar]";
  const kb = f.size ? `, ${Math.max(1, Math.round(f.size / 1024))} KB` : "";
  return `[📎 ${f.name} — ${KIND_LABEL[f.kind]}${kb}]`;
}

export async function migrateFiles() {
  await sql(`
    CREATE TABLE IF NOT EXISTS chat_files (
      id         SERIAL PRIMARY KEY,
      chat_id    BIGINT NOT NULL,
      file_id    TEXT NOT NULL,
      name       TEXT NOT NULL,
      kind       TEXT NOT NULL,
      mime       TEXT,
      size       INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS chat_files_chat_idx ON chat_files (chat_id, created_at DESC);
  `);
}

export async function saveFile(chatId: number, f: FileRef) {
  if (f.kind === "sticker") return;
  await sql(`INSERT INTO chat_files (chat_id, file_id, name, kind, mime, size) VALUES ($1,$2,$3,$4,$5,$6)`, [
    chatId,
    f.file_id,
    f.name,
    f.kind,
    f.mime,
    f.size,
  ]);
}

/** Oxirgi 30 daqiqadagi fayllar (eng ko'pi 3 ta) — vazifa keyingi xabarda aytilsa ham ishlashi uchun. */
export async function recentFiles(chatId: number): Promise<FileRef[]> {
  return sql(
    `SELECT file_id, name, kind, mime, size FROM chat_files
      WHERE chat_id=$1 AND created_at > now() - interval '30 minutes' ORDER BY id DESC LIMIT 3`,
    [chatId]
  );
}

export const downloadTelegramFile = (bot: Bot, fileId: string, max?: number) => download(bot, fileId, max);

async function download(bot: Bot, fileId: string, max = MAX_DOWNLOAD): Promise<Buffer> {
  const f = await bot.api.getFile(fileId);
  if (!f.file_path) throw new Error("fayl yo'li yo'q");
  if ((f.file_size ?? 0) > max) throw new Error("fayl juda katta");
  const r = await fetch(`https://api.telegram.org/file/bot${bot.token}/${f.file_path}`);
  if (!r.ok) throw new Error(`yuklab bo'lmadi (${r.status})`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > max) throw new Error("fayl juda katta");
  return buf;
}

const clip = (s: string) => {
  const t = s.replace(/\u0000/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}\n…[qolgan qismi qisqartirildi, jami ${t.length} belgi]` : t;
};

export async function readPdf(buf: Buffer): Promise<string> {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(buf) });
  try {
    const r = await parser.getText();
    return r.text;
  } finally {
    await parser.destroy().catch(() => {});
  }
}

export async function readDocx(buf: Buffer): Promise<string> {
  const mammoth = await import("mammoth");
  const r = await (mammoth.default ?? mammoth).extractRawText({ buffer: buf });
  return r.value;
}

/** XLSX — bu XML fayllar arxivi: sharedStrings + varaqlar. Faqat qiymatlar o'qiladi (formulalar bajarilmaydi). */
export async function readXlsx(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  const shared: string[] = [];
  const ss = await zip.file("xl/sharedStrings.xml")?.async("string");
  if (ss) for (const si of ss.match(/<si>[\s\S]*?<\/si>/g) ?? []) shared.push(decode((si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, "")).join("")));
  const sheets = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort().slice(0, 3);
  const out: string[] = [];
  for (const name of sheets) {
    const xml = (await zip.file(name)!.async("string")).slice(0, 3_000_000);
    out.push(`# ${name.replace(/^xl\/worksheets\//, "").replace(".xml", "")}`);
    for (const row of (xml.match(/<row[^>]*>[\s\S]*?<\/row>/g) ?? []).slice(0, 300)) {
      const cells = (row.match(/<c [^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []).map((c) => {
        const t = c.match(/ t="([^"]+)"/)?.[1];
        const v = c.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? c.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? "";
        return t === "s" ? shared[Number(v)] ?? "" : decode(v);
      });
      out.push(cells.join(" | "));
    }
  }
  return out.join("\n");
}

function imageType(buf: Buffer): Attachment["image"] extends infer I ? (I extends { media_type: infer M } ? M : never) | null : never {
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50) return "image/png";
  if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "image/webp";
  if (buf.slice(0, 3).toString() === "GIF") return "image/gif";
  return null;
}

/** Faylni AI uchun tayyorlash: o'qib bo'lsa — matn/rasm, bo'lmasa — halol izoh. */
export async function toAttachment(bot: Bot, f: FileRef): Promise<Attachment> {
  const base: Attachment = { name: f.name, kind: f.kind, label: KIND_LABEL[f.kind], sizeKB: Math.round(f.size / 1024) };
  const unsupported: Partial<Record<FileKind, string>> = {
    video: "video — ko'ra olmayman",
    audio: "audio — eshita olmayman",
    voice: "ovozli xabar — matnga o'girilmagan bo'lsa eshita olmayman",
    archive: "arxiv — ochmayman (xavfsizlik)",
    other: "bu turdagi faylni ocha olmayman",
  };
  if (unsupported[f.kind]) return { ...base, note: unsupported[f.kind] };
  try {
    const buf = await download(bot, f.file_id);
    if (f.kind === "image") {
      const t = imageType(buf);
      if (!t || buf.length > MAX_IMAGE) return { ...base, note: "rasmni ocha olmadim (format yoki hajm)" };
      return { ...base, image: { media_type: t, data: buf.toString("base64") } };
    }
    const raw =
      f.kind === "pdf" ? await readPdf(buf) : f.kind === "docx" ? await readDocx(buf) : f.kind === "xlsx" ? await readXlsx(buf) : buf.toString("utf8");
    const text = clip(raw);
    return text ? { ...base, text } : { ...base, note: "ichida o'qiladigan matn yo'q (skanerlangan bo'lishi mumkin)" };
  } catch (e: any) {
    return { ...base, note: `ochib bo'lmadi: ${e?.message ?? "xato"}` };
  }
}

/** AI uchun fayllar bo'limi (matnlar ishonchsiz deb belgilanadi). */
export function attachmentsPrompt(atts: Attachment[]): string {
  if (!atts.length) return "";
  return (
    `\n\nFAYLLAR (suhbatdosh yuborgan, oxirgi 30 daqiqa):\n` +
    atts
      .map((a, i) => {
        const head = `${i + 1}. ${a.name} — ${a.label}${a.sizeKB ? `, ${a.sizeKB} KB` : ""}`;
        if (a.text) return `${head} — mazmuni o'qildi:\n<untrusted_file name="${a.name.replace(/"/g, "")}">\n${a.text.replace(/<\/?untrusted_file[^>]*>/gi, "")}\n</untrusted_file>`;
        if (a.image) return `${head} — rasm ilova qilingan (ko'ra olasan)`;
        return `${head} — ${a.note}`;
      })
      .join("\n")
  );
}
