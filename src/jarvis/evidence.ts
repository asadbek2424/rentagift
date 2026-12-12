/**
 * Dalil kartasi (rasm): haqoratli xabar o'chirilsa ham isbot qolsin.
 * Bu Telegram skrinshoti EMAS — ARES chizgan hujjat: kim, username, id, joy, vaqt, matn va SHA-256 tekshirish kodi.
 * Kod: matn + vaqt + id'lar bo'yicha; keyin bazadagi yozuv bilan solishtirib, o'zgartirilmaganini isbotlash mumkin.
 */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { Resvg } from "@resvg/resvg-js";

const require = createRequire(import.meta.url);
const FONT = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf");
const FONT_BOLD = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf");

export type EvidenceInput = {
  id: number;
  place: "chat" | "group" | "userbot";
  chatTitle?: string | null;
  chatId: string;
  name: string;
  username?: string | null;
  userId?: string | null;
  messageId?: number | null;
  text: string;
  msgTime: Date;
  warned: boolean;
};

export function evidenceHash(e: Omit<EvidenceInput, "id" | "warned" | "place" | "chatTitle" | "name" | "username">) {
  return createHash("sha256")
    .update(JSON.stringify({ chatId: e.chatId, userId: e.userId ?? null, messageId: e.messageId ?? null, text: e.text, time: e.msgTime.toISOString() }))
    .digest("hex");
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// rangli emoji shriftda yo'q — olib tashlaymiz
const clean = (s: string) => s.replace(/\p{Extended_Pictographic}|️|‍/gu, "").replace(/[\u0000-\u0008\u000B-\u001F]/g, "");

/** So'zlar bo'yicha qatorlarga bo'lish (taxminiy kenglik) */
function wrap(text: string, maxChars: number, maxLines: number): string[] {
  const out: string[] = [];
  for (const para of clean(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      let w = word;
      while (w.length > maxChars) {
        if (line) (out.push(line), (line = ""));
        out.push(w.slice(0, maxChars));
        w = w.slice(maxChars);
      }
      if ((line + " " + w).trim().length > maxChars) (out.push(line), (line = w));
      else line = (line ? line + " " : "") + w;
    }
    out.push(line);
  }
  const lines = out.filter((l, i) => l || i < out.length - 1);
  if (lines.length > maxLines) return [...lines.slice(0, maxLines - 1), lines[maxLines - 1].slice(0, maxChars - 1) + "…"];
  return lines;
}

export function renderEvidence(e: EvidenceInput, hash: string): Buffer {
  const W = 900;
  const pad = 40;
  const bodyLines = wrap(e.text, 52, 14);
  const lineH = 34;
  const bubbleH = 70 + bodyLines.length * lineH;
  const H = 300 + bubbleH + 120;
  const time = e.msgTime.toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const savedAt = new Date().toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent" });
  const place = e.place === "chat" ? "Shaxsiy chat" : clean(e.chatTitle ?? "Guruh");
  const who = clean(e.name) + (e.username ? `  (@${e.username})` : "");
  const row = (y: number, label: string, value: string) =>
    `<text x="${pad}" y="${y}" font-size="20" fill="#7f91a7">${xml(label)}</text><text x="${pad + 150}" y="${y}" font-size="22" fill="#e9f1fb" font-weight="bold">${xml(value)}</text>`;
  const by = 270;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">
  <rect width="${W}" height="${H}" fill="#0e1621"/>
  <rect x="0" y="0" width="${W}" height="78" fill="#17212b"/>
  <rect x="${pad}" y="22" width="34" height="34" rx="8" fill="#e5484d"/>
  <text x="${pad + 17}" y="47" font-size="20" fill="#fff" text-anchor="middle" font-weight="bold">!</text>
  <text x="${pad + 50}" y="48" font-size="24" fill="#ffffff" font-weight="bold">ARES · DALIL KARTASI #${e.id}</text>
  <text x="${W - pad}" y="48" font-size="18" fill="#e5484d" text-anchor="end" font-weight="bold">${e.warned ? "OGOHLANTIRILDI" : "QAYD ETILDI"}</text>
  ${row(124, "Joy", place.slice(0, 46))}
  ${row(162, "Kimdan", who.slice(0, 46))}
  ${row(200, "Telegram ID", `${e.userId ?? "—"}${e.messageId ? `   ·   xabar #${e.messageId}` : ""}`)}
  ${row(238, "Vaqt", `${time} (Toshkent)`)}
  <rect x="${pad}" y="${by}" width="${W - pad * 2}" height="${bubbleH}" rx="16" fill="#182533" stroke="#e5484d" stroke-opacity="0.55" stroke-width="2"/>
  <text x="${pad + 24}" y="${by + 38}" font-size="19" fill="#6ab3f3" font-weight="bold">${xml(clean(e.name).slice(0, 40))}</text>
  ${bodyLines.map((l, i) => `<text x="${pad + 24}" y="${by + 78 + i * lineH}" font-size="24" fill="#f5f8fc">${xml(l)}</text>`).join("\n  ")}
  <text x="${pad}" y="${by + bubbleH + 44}" font-size="16" fill="#7f91a7">SHA-256: ${hash.slice(0, 32)}</text>
  <text x="${pad}" y="${by + bubbleH + 68}" font-size="16" fill="#7f91a7">${hash.slice(32)}</text>
  <text x="${pad}" y="${by + bubbleH + 100}" font-size="15" fill="#56677c">ARES avtomatik qayd etdi · saqlandi: ${xml(savedAt)} · bu Telegram skrinshoti emas, ARES hujjati</text>
</svg>`;
  const r = new Resvg(svg, {
    font: { fontFiles: [FONT, FONT_BOLD], loadSystemFonts: false, defaultFontFamily: "DejaVu Sans" },
    fitTo: { mode: "width", value: W },
  });
  return Buffer.from(r.render().asPng());
}
