/**
 * RASM QIDIRISH VA YUKLASH (Research AI) — ruxsat so'ramasdan ishlaydi, chunki faqat ochiq rasmni O'QIYDI:
 *  - image_search: Wikimedia Commons / Wikipedia'dan rasm qidiradi (litsenziya va muallif bilan);
 *  - image_from_page: berilgan sahifadagi asosiy rasm(lar)ni topadi (og:image, twitter:image, <img>);
 *  - image_download: rasmni workspace/output/images/ ga yuklaydi → keyin mcp__files__send_file bilan yuboriladi.
 * Xavfsizlik: faqat http/https GET; ichki tarmoq taqiqlangan (har bir redirect ham tekshiriladi);
 * faqat image/* turdagi javob, 15 MB gacha; hech qanday ma'lumot tashqariga yuborilmaydi (curl/wget o'rniga).
 */
import fs from "node:fs";
import path from "node:path";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { safeUrl } from "./browser.js";
import { untrusted } from "../security.js";

const UA = "ARES-bot/1.0 (personal assistant; image lookup)";
const MAX_BYTES = 15 * 1024 * 1024;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg", "image/avif": "avif" };

/** Redirect'larni qo'lda kuzatadi — har bir qadamda ichki tarmoq tekshiriladi */
async function safeFetch(raw: string, accept: string, signal?: AbortSignal): Promise<Response> {
  let url = (await safeUrl(raw)).toString();
  for (let hop = 0; hop < 5; hop++) {
    const r = await fetch(url, { redirect: "manual", headers: { "User-Agent": UA, Accept: accept }, signal: signal ?? AbortSignal.timeout(20_000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      url = (await safeUrl(new URL(r.headers.get("location")!, url).toString())).toString();
      continue;
    }
    return r;
  }
  throw new Error("Juda ko'p yo'naltirish (redirect)");
}

const strip = (s?: string) => (s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 160);
const ok = (o: unknown) => ({ content: [{ type: "text" as const, text: typeof o === "string" ? o : JSON.stringify(o, null, 1) }] });
const fail = (m: string) => ({ content: [{ type: "text" as const, text: `❌ ${m}` }], isError: true });

async function wiki(api: string, params: Record<string, string>) {
  const u = new URL(api);
  for (const [k, v] of Object.entries({ format: "json", origin: "*", ...params })) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`${u.host}: HTTP ${r.status}`);
  return (await r.json()) as any;
}

export async function searchImages(query: string, count = 6) {
  const out: { title: string; url: string; thumb?: string; width?: number; height?: number; license?: string; author?: string; source: string; page?: string }[] = [];
  // 1) Wikipedia maqolasining asosiy rasmi (shaxs, joy, tashkilot uchun eng aniq natija)
  for (const lang of ["uz", "en", "ru"]) {
    try {
      const j = await wiki(`https://${lang}.wikipedia.org/w/api.php`, { action: "query", generator: "search", gsrsearch: query, gsrlimit: "2", prop: "pageimages|info", piprop: "original|thumbnail", pithumbsize: "800", inprop: "url" });
      for (const p of Object.values<any>(j.query?.pages ?? {})) {
        if (!p.original?.source) continue;
        if (out.some((o) => o.url === p.original.source)) continue;
        out.push({ title: p.title, url: p.original.source, thumb: p.thumbnail?.source, width: p.original.width, height: p.original.height, source: `${lang}.wikipedia.org`, page: p.fullurl });
      }
    } catch {}
    if (out.length >= 2) break;
  }
  // 2) Wikimedia Commons fayllari (litsenziya va muallif bilan)
  try {
    const j = await wiki("https://commons.wikimedia.org/w/api.php", {
      action: "query", generator: "search", gsrsearch: `${query} filetype:bitmap`, gsrnamespace: "6", gsrlimit: String(Math.min(20, count + 4)),
      prop: "imageinfo", iiprop: "url|size|extmetadata|mime", iiurlwidth: "1600",
    });
    const pages = Object.values<any>(j.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    for (const p of pages) {
      const ii = p.imageinfo?.[0];
      if (!ii?.url || !/^image\//.test(ii.mime ?? "")) continue;
      const m = ii.extmetadata ?? {};
      out.push({ title: p.title.replace(/^File:/, ""), url: ii.url, thumb: ii.thumburl, width: ii.width, height: ii.height, license: strip(m.LicenseShortName?.value), author: strip(m.Artist?.value), source: "commons.wikimedia.org", page: ii.descriptionurl });
    }
  } catch {}
  return out.slice(0, count);
}

export async function imagesFromPage(pageUrl: string) {
  const r = await safeFetch(pageUrl, "text/html,application/xhtml+xml");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const html = (await r.text()).slice(0, 2_000_000);
  const base = r.url || pageUrl;
  const found: { url: string; kind: string; alt?: string }[] = [];
  const add = (u: string | undefined, kind: string, alt?: string) => {
    if (!u) return;
    try {
      const abs = new URL(u.replace(/&amp;/g, "&"), base).toString();
      if (/^https?:/.test(abs) && !found.some((f) => f.url === abs)) found.push({ url: abs, kind, alt: alt ? strip(alt) : undefined });
    } catch {}
  };
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)=["'](og:image(?::secure_url)?|twitter:image(?::src)?)["'][^>]*>/gi)) add(/content=["']([^"']+)["']/i.exec(m[0])?.[1], m[1]);
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const src = /\b(?:data-src|src)=["']([^"']+)["']/i.exec(m[0])?.[1];
    if (!src || src.startsWith("data:") || /sprite|logo|icon|avatar|pixel|blank|1x1/i.test(src)) continue;
    add(src, "img", /\balt=["']([^"']*)["']/i.exec(m[0])?.[1]);
    if (found.length >= 15) break;
  }
  return found;
}

export async function downloadImage(workspace: string, url: string, name?: string) {
  const r = await safeFetch(url, "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const type = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!type.startsWith("image/")) throw new Error(`Bu rasm emas (${type || "turi noma'lum"})`);
  const len = Number(r.headers.get("content-length") ?? 0);
  if (len > MAX_BYTES) throw new Error("Rasm juda katta (15 MB dan ortiq)");
  const reader = r.body!.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error("Rasm juda katta (15 MB dan ortiq)");
    }
    chunks.push(Buffer.from(value));
  }
  const ext = EXT[type] ?? "img";
  const safe = (name ?? path.basename(new URL(url).pathname).replace(/\.[a-z0-9]+$/i, "") ?? "rasm").replace(/[^\p{L}\p{N}_ -]+/gu, "").trim().slice(0, 60) || "rasm";
  const dir = path.join(workspace, "output", "images");
  fs.mkdirSync(dir, { recursive: true });
  let file = path.join(dir, `${safe}.${ext}`);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${safe}-${i}.${ext}`);
  fs.writeFileSync(file, Buffer.concat(chunks));
  return { path: path.relative(workspace, file), bytes: total, type };
}

export function createImagesServer(workspace: string) {
  return createSdkMcpServer({
    name: "images",
    version: "1.0.0",
    tools: [
      tool(
        "image_search",
        "Internetdan rasm qidiradi (Wikipedia asosiy rasmi + Wikimedia Commons). Mashhur shaxs, joy, bino, hayvon, tarixiy narsa rasmi uchun. Natija: URL, o'lcham, litsenziya, muallif. Keyin image_download bilan yukla.",
        { query: z.string().min(2).describe("Qidiruv so'zi, masalan 'Shavkat Mirziyoyev'. Inglizcha/lotincha nom yaxshiroq topadi"), count: z.number().int().min(1).max(12).optional() },
        async ({ query, count }) => {
          try {
            const list = await searchImages(query, count ?? 6);
            if (!list.length) return ok(`"${query}" bo'yicha rasm topilmadi. Boshqa nom bilan urinib ko'r yoki WebSearch bilan sahifa topib, image_from_page ishlat.`);
            return ok(untrusted("image_search", JSON.stringify(list, null, 1)));
          } catch (e: any) {
            return fail(e.message);
          }
        },
      ),
      tool(
        "image_from_page",
        "Berilgan veb-sahifadagi asosiy rasmlarni topadi (og:image, twitter:image, <img>). Masalan, WebSearch topgan rasmiy sayt yoki yangilik sahifasidan.",
        { url: z.string().describe("Sahifa manzili (http/https)") },
        async ({ url }) => {
          try {
            const list = await imagesFromPage(url);
            return ok(list.length ? untrusted("image_from_page", JSON.stringify(list, null, 1)) : "Bu sahifada rasm topilmadi.");
          } catch (e: any) {
            return fail(e.message);
          }
        },
      ),
      tool(
        "image_download",
        "Rasmni URL bo'yicha yuklab oladi (output/images/ ga). Natijadagi path'ni mcp__files__send_file ga berib foydalanuvchiga yubor. curl/wget o'rniga shuni ishlat — ruxsat so'ralmaydi.",
        { url: z.string().describe("Rasmning to'g'ridan-to'g'ri manzili"), name: z.string().optional().describe("Fayl nomi (kengaytmasiz), masalan 'mirziyoyev'") },
        async ({ url, name }) => {
          try {
            const r = await downloadImage(workspace, url, name);
            return ok(`✅ Yuklandi: ${r.path} (${Math.round(r.bytes / 1024)} KB, ${r.type}). Endi mcp__files__send_file bilan path: "${r.path}" ni yubor.`);
          } catch (e: any) {
            return fail(e.message);
          }
        },
      ),
    ],
  });
}
