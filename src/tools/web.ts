/**
 * Veb yordamchilar (Browser/Research AI uchun, faqat o'qish):
 *  - siteCheck — sayt ishlayaptimi: HTTP holat, yo'naltirishlar, javob vaqti, hajm, SSL sertifikat muddati, sarlavha;
 *  - fetchDoc  — havoladagi PDF / Word / Excel / matnni o'qish;
 *  - saveTable — jadvalni haqiqiy .xlsx yoki .csv faylga yozish (workspace/output).
 * Har bir manzil (yo'naltirishlar ham) safeUrl'dan o'tadi — ichki tarmoqqa kirib bo'lmaydi.
 */
import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";
import JSZip from "jszip";
import { safeUrl } from "./browser.js";
import { readDocx, readPdf, readXlsx } from "../jarvis/files.js";

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 ARES";
const MAX_DOC = 25 * 1024 * 1024;

/** Yo'naltirishlarni qo'lda kuzatamiz: har bir qadam safeUrl'dan o'tadi */
async function safeFetch(raw: string, timeoutMs: number, method = "GET") {
  let u = await safeUrl(raw);
  const hops: { url: string; status: number }[] = [];
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    for (let i = 0; i < 6; i++) {
      const t0 = performance.now();
      const r = await fetch(u, { method, redirect: "manual", signal: ac.signal, headers: { "user-agent": UA, accept: "*/*" } });
      const ttfb = Math.round(performance.now() - t0);
      const loc = r.headers.get("location");
      if (r.status >= 300 && r.status < 400 && loc) {
        hops.push({ url: u.toString(), status: r.status });
        await r.body?.cancel().catch(() => {});
        u = await safeUrl(new URL(loc, u).toString());
        continue;
      }
      return { res: r, url: u, hops, ttfb, t0, done: () => clearTimeout(timer), signal: ac.signal };
    }
    throw new Error("Juda ko'p yo'naltirish (redirect)");
  } catch (e) {
    clearTimeout(timer);
    if ((e as Error).name === "AbortError") throw new Error(`Javob ${Math.round(timeoutMs / 1000)} s ichida kelmadi`);
    throw e;
  }
}

/** Javob tanasini limit bilan o'qish */
async function readBody(res: Response, limit: number): Promise<Buffer> {
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > limit) {
      await reader.cancel().catch(() => {});
      throw new Error(`Fayl juda katta (${Math.round(limit / 1024 / 1024)} MB dan ortiq)`);
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

function certInfo(host: string, port = 443): Promise<{ valid_to: string; days_left: number; issuer: string } | { error: string }> {
  return new Promise((resolve) => {
    const s = tls.connect({ host, port, servername: host, timeout: 8000 }, () => {
      const c = s.getPeerCertificate();
      s.end();
      if (!c?.valid_to) return resolve({ error: "sertifikat olinmadi" });
      const to = new Date(c.valid_to);
      resolve({ valid_to: to.toISOString().slice(0, 10), days_left: Math.floor((to.getTime() - Date.now()) / 86_400_000), issuer: String(c.issuer?.O ?? c.issuer?.CN ?? "") });
    });
    s.on("error", (e) => resolve({ error: e.message.slice(0, 160) }));
    s.on("timeout", () => (s.destroy(), resolve({ error: "SSL ulanish vaqti tugadi" })));
  });
}

export type SiteResult = Record<string, unknown> & { url: string; ok: boolean };

export async function siteCheck(raw: string): Promise<SiteResult> {
  const started = performance.now();
  try {
    const f = await safeFetch(raw, 20_000);
    try {
      const body = await readBody(f.res, 3 * 1024 * 1024).catch(() => Buffer.alloc(0));
      const total = Math.round(performance.now() - started);
      const ct = f.res.headers.get("content-type") ?? "";
      const html = /html/i.test(ct) ? body.toString("utf8") : "";
      const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim().slice(0, 160) ?? null;
      const ssl = f.url.protocol === "https:" ? await certInfo(f.url.hostname, Number(f.url.port) || 443) : { error: "HTTPS emas (shifrlanmagan)" };
      const ok = f.res.status < 400;
      const warn: string[] = [];
      if (!ok) warn.push(`HTTP ${f.res.status}`);
      if (total > 3000) warn.push(`sekin: ${total} ms`);
      if ("days_left" in ssl && ssl.days_left < 14) warn.push(`SSL ${ssl.days_left} kunda tugaydi`);
      if ("error" in ssl) warn.push(`SSL: ${ssl.error}`);
      return {
        url: raw,
        final_url: f.url.toString(),
        ok,
        status: f.res.status,
        redirects: f.hops,
        ttfb_ms: f.ttfb,
        total_ms: total,
        bytes: body.length,
        content_type: ct.slice(0, 80),
        title,
        server: f.res.headers.get("server"),
        ssl,
        warnings: warn,
      };
    } finally {
      f.done();
    }
  } catch (e) {
    return { url: raw, ok: false, error: (e as Error).message.slice(0, 240), total_ms: Math.round(performance.now() - started) };
  }
}

/** Havoladagi hujjatni matnga aylantirish. offset/limit — uzun hujjatni bo'lib o'qish uchun. */
export async function fetchDoc(raw: string, offset = 0, limit = 30_000) {
  const f = await safeFetch(raw, 60_000);
  try {
    if (f.res.status >= 400) throw new Error(`HTTP ${f.res.status}`);
    const buf = await readBody(f.res, MAX_DOC);
    const ct = (f.res.headers.get("content-type") ?? "").toLowerCase();
    const name = decodeURIComponent(f.url.pathname.split("/").pop() ?? "");
    const ext = name.split(".").pop()?.toLowerCase() ?? "";
    const head = buf.subarray(0, 5).toString("latin1");
    let kind: string;
    let text: string;
    if (head === "%PDF-" || ct.includes("pdf") || ext === "pdf") {
      kind = "pdf";
      text = await readPdf(buf);
    } else if (ext === "docx" || ct.includes("wordprocessingml")) {
      kind = "docx";
      text = await readDocx(buf);
    } else if (ext === "xlsx" || ct.includes("spreadsheetml")) {
      kind = "xlsx";
      text = await readXlsx(buf);
    } else if (/text|json|xml|csv|html/.test(ct) || ["txt", "csv", "md", "json"].includes(ext)) {
      kind = ct.includes("html") ? "html" : "text";
      text = buf.toString("utf8");
      if (kind === "html") text = text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ");
    } else throw new Error(`Bu turdagi faylni o'qiy olmayman (${ct || ext || "noma'lum"})`);
    text = text.replace(/\u0000/g, "").replace(/\n{3,}/g, "\n\n").trim();
    const part = text.slice(offset, offset + limit);
    return {
      url: f.url.toString(),
      kind,
      bytes: buf.length,
      total_chars: text.length,
      offset,
      next_offset: offset + limit < text.length ? offset + limit : null,
      note: text.length ? undefined : "Ichida matn yo'q — skanerlangan (rasm) hujjat bo'lishi mumkin",
      text: part,
    };
  } finally {
    f.done();
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const colName = (i: number) => {
  let s = "";
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};
type Cell = string | number | null;

/** Haqiqiy .xlsx (bir yoki bir nechta varaq) — qo'shimcha kutubxonasiz */
async function xlsx(sheets: { name: string; columns: string[]; rows: Cell[][] }[]): Promise<Buffer> {
  const zip = new JSZip();
  const sheetXml = (s: { columns: string[]; rows: Cell[][] }) => {
    const all: Cell[][] = [s.columns, ...s.rows];
    const rows = all
      .map((r, ri) => {
        const cells = r
          .map((v, ci) => {
            const ref = `${colName(ci)}${ri + 1}`;
            if (v === null || v === undefined || v === "") return "";
            if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"${ri === 0 ? ' s="1"' : ""}><v>${v}</v></c>`;
            return `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ""}><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
          })
          .join("");
        return `<row r="${ri + 1}">${cells}</row>`;
      })
      .join("");
    const widths = s.columns
      .map((c, i) => {
        const w = Math.min(60, Math.max(8, ...all.slice(0, 200).map((r) => String(r[i] ?? "").length + 2)));
        return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
      })
      .join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${widths ? `<cols>${widths}</cols>` : ""}<sheetData>${rows}</sheetData></worksheet>`;
  };
  const names = sheets.map((s, i) => (s.name || `Varaq${i + 1}`).replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || `Varaq${i + 1}`);
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`
  );
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
  );
  zip.file(
    "xl/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`
  );
  sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

const csvCell = (v: Cell) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function saveTable(workspace: string, name: string, format: "xlsx" | "csv", sheets: { name: string; columns: string[]; rows: Cell[][] }[]) {
  const dir = path.join(workspace, "output");
  fs.mkdirSync(dir, { recursive: true });
  const base = (name.replace(/[^\p{L}\p{N} _.-]+/gu, "").trim().replace(/\s+/g, "_").slice(0, 60) || "jadval").replace(/\.(xlsx|csv)$/i, "");
  const file = path.join(dir, `${base}-${Date.now().toString(36)}.${format}`);
  if (format === "csv") {
    const s = sheets[0];
    fs.writeFileSync(file, "\uFEFF" + [s.columns, ...s.rows].map((r) => r.map(csvCell).join(",")).join("\r\n"));
  } else fs.writeFileSync(file, await xlsx(sheets));
  return { path: `output/${path.basename(file)}`, rows: sheets.reduce((n, s) => n + s.rows.length, 0), sheets: sheets.length };
}
