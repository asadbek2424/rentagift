/**
 * Javobdagi Markdown jadvallar telefonda o'qiladigan qilinadi (Telegram jadvalni ko'rsata olmaydi):
 *  3 ustungacha va tor — teng kenglikdagi matn; kattaroq — rasm (PNG); juda uzun — Excel (.xlsx).
 */
import { createRequire } from "node:module";
import JSZip from "jszip";
import { Resvg } from "@resvg/resvg-js";

const require = createRequire(import.meta.url);
const FONT = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf");
const FONT_BOLD = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf");

export type Table = { head: string[]; rows: string[][] };
export type Part = { kind: "text"; text: string } | { kind: "pre" | "png" | "xlsx"; table: Table };
export const MAX_WIDTH = 34;
export const MAX_PNG_ROWS = 40;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cells = (l: string) =>
  l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|").replace(/\*\*|`/g, ""));
const isSep = (l: string | undefined) => !!l && l.includes("-") && l.includes("|") && /^[\s|:-]+$/.test(l);

export function splitTables(text: string): Part[] {
  const lines = text.split("\n");
  const out: Part[] = [];
  let buf: string[] = [];
  let code = false;
  const flush = () => {
    const t = buf.join("\n").trim();
    if (t) out.push({ kind: "text", text: t });
    buf = [];
  };
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) code = !code;
    if (code || !lines[i].includes("|") || !isSep(lines[i + 1])) {
      buf.push(lines[i]);
      continue;
    }
    const head = cells(lines[i]);
    const rows: string[][] = [];
    for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) {
      const r = cells(lines[i]);
      rows.push(head.map((_, k) => r[k] ?? ""));
    }
    i--;
    flush();
    const table = { head, rows };
    const w = widths(table).reduce((a, b) => a + b, 0) + (head.length - 1) * 2;
    out.push({ kind: rows.length > MAX_PNG_ROWS ? "xlsx" : head.length <= 3 && w <= MAX_WIDTH ? "pre" : "png", table });
  }
  flush();
  return out;
}

const len = (s: string) => [...s].length;
const widths = (t: Table) => t.head.map((h, i) => Math.max(len(h), ...t.rows.map((r) => len(r[i]))));
/** Ustundagi hamma qiymat raqam bo'lsa — o'ngga tekislanadi */
const numeric = (t: Table) => t.head.map((_, i) => t.rows.length > 0 && t.rows.every((r) => /^[-+]?[$€₽]?[\d\s.,]+\s?(%|so'm|UZS|USD|EUR|\$|€)?$/.test(r[i]) || r[i] === "—" || r[i] === ""));

export function tableText(t: Table): string {
  const w = widths(t);
  const num = numeric(t);
  const line = (r: string[]) => r.map((c, i) => (num[i] ? " ".repeat(w[i] - len(c)) + c : c + " ".repeat(w[i] - len(c)))).join("  ").trimEnd();
  return [line(t.head), w.map((n) => "─".repeat(n)).join("──"), ...t.rows.map(line)].join("\n");
}

function wrap(s: string, max: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (let word of s.split(/\s+/)) {
    while (len(word) > max) {
      if (cur) out.push(cur), (cur = "");
      out.push([...word].slice(0, max).join(""));
      word = [...word].slice(max).join("");
    }
    if (cur && len(cur) + 1 + len(word) > max) out.push(cur), (cur = word);
    else cur = cur ? `${cur} ${word}` : word;
  }
  if (cur || !out.length) out.push(cur);
  return out;
}

export function tablePng(t: Table): Buffer {
  const CH = 15.2, LH = 32, PX = 18, PY = 13;
  const col = Math.max(10, Math.floor(84 / t.head.length));
  const num = numeric(t);
  const all = [t.head, ...t.rows].map((r) => r.map((c) => wrap(c, col)));
  const w = t.head.map((_, i) => Math.max(...all.map((r) => Math.max(...r[i].map(len)))) * CH + PX * 2);
  const W = Math.ceil(w.reduce((a, b) => a + b, 0));
  let y = 0;
  const body = all.map((r, k) => {
    const h = Math.max(...r.map((c) => c.length)) * LH + PY * 2;
    let x = 0;
    const txt = r.map((c, i) => {
      const tx = num[i] ? x + w[i] - PX : x + PX;
      const s = c.map((l, j) => `<text x="${tx}" y="${y + PY + 23 + j * LH}" text-anchor="${num[i] ? "end" : "start"}" font-weight="${k ? 400 : 700}" fill="${k ? "#e6f4ec" : "#5dffa5"}">${esc(l)}</text>`).join("");
      x += w[i];
      return s;
    });
    const s = `<rect x="0" y="${y}" width="${W}" height="${h}" fill="${k === 0 ? "#0d2a20" : k % 2 ? "#08140f" : "#0b1b15"}"/>${txt.join("")}`;
    y += h;
    return s;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${y}" font-family="DejaVu Sans" font-size="23">${body.join("")}</svg>`;
  return Buffer.from(new Resvg(svg, { font: { fontFiles: [FONT, FONT_BOLD], loadSystemFonts: false, defaultFontFamily: "DejaVu Sans" } }).render().asPng());
}

export async function tableXlsx(t: Table): Promise<Buffer> {
  const name = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : name(Math.floor(i / 26) - 1) + name(i % 26));
  const cell = (v: string, c: number, r: number) => {
    const ref = `${name(c)}${r}`;
    return r > 1 && /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v)
      ? `<c r="${ref}"><v>${v}</v></c>`
      : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ""))}</t></is></c>`;
  };
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = "http://schemas.openxmlformats.org";
  const cols = widths(t).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, w + 3)}" customWidth="1"/>`).join("");
  const z = new JSZip();
  z.file("[Content_Types].xml", `${X}<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
  z.file("_rels/.rels", `${X}<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  z.file("xl/workbook.xml", `${X}<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets><sheet name="Jadval" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  z.file("xl/_rels/workbook.xml.rels", `${X}<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`);
  z.file("xl/worksheets/sheet1.xml", `${X}<worksheet xmlns="${ns}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${[t.head, ...t.rows].map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, c, i + 1)).join("")}</row>`).join("")}</sheetData></worksheet>`);
  return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
