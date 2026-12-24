/**
 * BROWSER AI — haqiqiy brauzer (serverdagi Chromium, playwright-core).
 *  - browser_open / browser_extract / browser_screenshot — o'qish (ruxsatsiz);
 *  - browser_click / browser_fill / browser_select / browser_press — sahifada HARAKAT: egasining ruxsati bilan
 *    (canUseTool orqali; "Shu ish oxirigacha" yoki ONG rejasi ruxsati bo'lsa — qayta so'ralmaydi).
 *  - Ichki tarmoq (localhost, 10.x, 192.168.x, *.internal, metadata) va file:// — taqiqlangan (SSRF himoyasi).
 *  - Sahifa matni boshqalar yozgan ma'lumot — ishonchsiz deb belgilanadi.
 *  Har bir ish (Core run) uchun alohida brauzer konteksti; ish tugagach yopiladi.
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import dns from "node:dns/promises";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { paymentGuard } from "../autonomy.js";
import { untrusted } from "../security.js";
import { webAsk, type Ask } from "../life/gate.js";
import { fetchDoc, saveTable, siteCheck } from "./web.js";

const CHROME = process.env.CHROMIUM_PATH ?? ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].find((p) => fs.existsSync(p)) ?? "";
export const browserAvailable = () => Boolean(CHROME && fs.existsSync(CHROME));
/** Harakat tool'lari — ruxsat talab qiladi (allowedTools'ga kiritilmaydi) */
export const BROWSER_ACTIONS = ["mcp__browser__browser_click", "mcp__browser__browser_fill", "mcp__browser__browser_select", "mcp__browser__browser_press"];

function privateIp(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  return v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:127.") || v.startsWith("::ffff:10.") || v.startsWith("::ffff:192.168.");
}
const ALLOW_LOCAL = process.env.BROWSER_TEST_ALLOW_LOCAL === "1"; // faqat lokal testlar uchun
export async function safeUrl(raw: string): Promise<URL> {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new Error("URL noto'g'ri");
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Faqat http/https");
  if (ALLOW_LOCAL && /^(localhost|127\.0\.0\.1)$/.test(u.hostname)) return u;
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".internal") || h.endsWith(".local") || h === "metadata.google.internal") throw new Error("Ichki manzillar taqiqlangan");
  const addrs = net.isIP(h) ? [h] : (await dns.lookup(h, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addrs.length) throw new Error("Domen topilmadi");
  if (addrs.some(privateIp)) throw new Error("Ichki tarmoq manziliga kirish taqiqlangan");
  return u;
}

type Session = { browser: any; page: any } | null;

/** Element yoki fokusdagi element matni (to'lov tugmasini aniqlash uchun) */
async function labelOf(loc: { evaluate: (fn: (el: any) => string) => Promise<string> }): Promise<string> {
  return loc
    .evaluate((el: any) => [el.innerText, el.value, el.getAttribute?.("aria-label"), el.getAttribute?.("title"), el.getAttribute?.("name"), el.form?.action].filter(Boolean).join(" ").slice(0, 300))
    .catch(() => "");
}

export function createBrowserServer(workspace: string, opts: { ownerText?: () => string | undefined; confirm?: (a: Ask) => Promise<string | null> } = {}) {
  let s: Session = null;
  const permit = async (label: string, url: string, enter?: string) => {
    const a = webAsk({ label, url, enter: enter !== undefined, text: enter });
    const no = a && (await opts.confirm?.(a));
    return no ? { content: [{ type: "text" as const, text: `⛔ ${no}` }], isError: true } : null;
  };
  const page = async () => {
    if (s) return s.page;
    if (!browserAvailable()) throw new Error("Serverda Chromium yo'q");
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "uz-UZ", userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 ARES" });
    // har bir so'rov (sahifa ichidagi ham) ichki tarmoqqa ketmasin
    await ctx.route("**/*", async (route: any) => {
      try {
        await safeUrl(route.request().url());
        await route.continue();
      } catch {
        await route.abort();
      }
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(20_000);
    s = { browser, page: p };
    return p;
  };

  /** Sahifadagi interaktiv elementlar — ref raqamlari bilan (click/fill uchun) */
  const snapshot = async (p: any, maxText = 6000) => {
    const els = await p.evaluate(() => {
      const out: any[] = [];
      let n = 0;
      for (const el of Array.from(document.querySelectorAll("a[href], button, input, textarea, select, [role=button], [role=link]")) as HTMLElement[]) {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || getComputedStyle(el).visibility === "hidden") continue;
        const ref = String(++n);
        el.setAttribute("data-ares-ref", ref);
        const lab = (el as any).labels?.[0]?.innerText || el.getAttribute("aria-label") || (el as any).placeholder || el.innerText || (el as any).value || el.getAttribute("name") || "";
        out.push({ ref, tag: el.tagName.toLowerCase(), type: (el as any).type || undefined, text: String(lab).trim().slice(0, 80), href: (el as HTMLAnchorElement).href || undefined });
        if (out.length >= 80) break;
      }
      return out;
    });
    const text = String(await p.evaluate(() => document.body?.innerText ?? "")).replace(/\n{3,}/g, "\n\n").slice(0, maxText);
    return { url: p.url(), title: await p.title(), text, elements: els };
  };
  const out = (o: unknown) => ({ content: [{ type: "text" as const, text: untrusted("web sahifa (Browser AI)", JSON.stringify(o, null, 1)) }] });
  const fail = (e: any) => ({ content: [{ type: "text" as const, text: `❌ ${String(e?.message ?? e).slice(0, 300)}` }], isError: true });
  const byRef = (p: any, ref: string) => p.locator(`[data-ares-ref="${ref.replace(/\D/g, "")}"]`).first();

  const server = createSdkMcpServer({
    name: "browser",
    version: "1.0.0",
    tools: [
      tool("browser_open", "Sahifani haqiqiy brauzerda ochadi: sarlavha, matn va bosiladigan elementlar ro'yxati (ref raqamlari bilan).", { url: z.string().min(3).max(2000) }, async ({ url }) => {
        try {
          const u = await safeUrl(url);
          const p = await page();
          await p.goto(u.toString(), { waitUntil: "domcontentloaded" });
          await p.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
          return out(await snapshot(p));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("browser_extract", "Joriy sahifadan ma'lumot: CSS selektor bo'yicha matn yoki jadvallar (qatorlar).", { selector: z.string().max(200).optional(), tables: z.boolean().optional() }, async ({ selector, tables }) => {
        try {
          const p = await page();
          if (tables) {
            const t = await p.evaluate(() => Array.from(document.querySelectorAll("table")).slice(0, 5).map((tb) => Array.from(tb.querySelectorAll("tr")).slice(0, 60).map((tr) => Array.from(tr.querySelectorAll("th,td")).map((c) => (c as HTMLElement).innerText.trim().slice(0, 120)))));
            return out({ url: p.url(), tables: t });
          }
          if (selector) {
            const items = await p.locator(selector).allInnerTexts();
            return out({ url: p.url(), selector, items: items.slice(0, 100).map((x: string) => x.slice(0, 500)) });
          }
          return out(await snapshot(p, 12000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("browser_screenshot", "Joriy sahifa skrinshoti → workspace/output/*.png (keyin Core uni send_file bilan yuborishi mumkin).", { full_page: z.boolean().optional() }, async ({ full_page }) => {
        try {
          const p = await page();
          const dir = path.join(workspace, "output");
          fs.mkdirSync(dir, { recursive: true });
          const file = path.join(dir, `browser-${Date.now()}.png`);
          await p.screenshot({ path: file, fullPage: Boolean(full_page) });
          return { content: [{ type: "text" as const, text: `✅ Skrinshot: output/${path.basename(file)} (${p.url()})` }] };
        } catch (e) {
          return fail(e);
        }
      }),
      tool(
        "site_check",
        "Saytlar ishlayaptimi: HTTP holat, yo'naltirishlar, javob vaqti (ms), hajm, SSL sertifikat necha kunda tugashi, sarlavha, ogohlantirishlar. 1–10 ta manzil, parallel. Faqat o'qiydi.",
        { urls: z.array(z.string().min(3).max(2000)).min(1).max(10) },
        async ({ urls }) => {
          const res = await Promise.all(urls.map((u) => siteCheck(u)));
          const down = res.filter((r) => !r.ok || (Array.isArray(r.warnings) && r.warnings.length)).length;
          return out({ checked_at: new Date().toISOString(), summary: down ? `${down} ta saytda muammo bor` : "hamma sayt ishlayapti", results: res });
        }
      ),
      tool(
        "doc_read",
        "Havoladagi hujjatni o'qish: PDF, Word (.docx), Excel (.xlsx), matn/CSV yoki HTML → matn. Uzun bo'lsa offset bilan davomini o'qi (next_offset). 25 MB gacha.",
        { url: z.string().min(3).max(2000), offset: z.number().int().min(0).optional() },
        async ({ url, offset }) => {
          try {
            return out(await fetchDoc(url, offset ?? 0));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "table_save",
        "Jadvalni haqiqiy Excel (.xlsx) yoki CSV faylga yozadi → workspace/output (keyin Core uni send_file bilan yuboradi). Bir nechta varaq mumkin (faqat xlsx). Raqamlarni son sifatida ber.",
        {
          name: z.string().min(1).max(80),
          format: z.enum(["xlsx", "csv"]).optional(),
          sheets: z
            .array(
              z.object({
                name: z.string().max(31).optional(),
                columns: z.array(z.string().max(200)).min(1).max(50),
                rows: z.array(z.array(z.union([z.string().max(5000), z.number(), z.null()])).max(50)).max(20000),
              })
            )
            .min(1)
            .max(10),
        },
        async ({ name, format, sheets }) => {
          try {
            const r = await saveTable(workspace, name, format ?? "xlsx", sheets.map((s) => ({ name: s.name ?? "", columns: s.columns, rows: s.rows })));
            return { content: [{ type: "text" as const, text: `✅ Jadval: ${r.path} (${r.sheets} varaq, ${r.rows} qator)` }] };
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool("browser_click", "Element bosish (ref — browser_open ro'yxatidan). HARAKAT: egasining ruxsati bilan.", { ref: z.string().max(8) }, async ({ ref }) => {
        try {
          const p = await page();
          const stop = paymentGuard(await labelOf(byRef(p, ref) as any), p.url(), opts.ownerText?.());
          if (stop) return { content: [{ type: "text" as const, text: `⛔ ${stop}` }], isError: true };
          const no = await permit(await labelOf(byRef(p, ref) as any), p.url());
          if (no) return no;
          await byRef(p, ref).click();
          await p.waitForLoadState("domcontentloaded").catch(() => {});
          await p.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
          return out(await snapshot(p));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("browser_fill", "Maydonga matn yozish (ref). HARAKAT: egasining ruxsati bilan. Parol va karta ma'lumotlarini yozma.", { ref: z.string().max(8), value: z.string().max(2000) }, async ({ ref, value }) => {
        try {
          const p = await page();
          const el = byRef(p, ref);
          const type = await el.getAttribute("type");
          if (type === "password") throw new Error("Parol maydoniga yozish taqiqlangan");
          await el.fill(value);
          return { content: [{ type: "text" as const, text: `✅ Yozildi (ref ${ref})` }] };
        } catch (e) {
          return fail(e);
        }
      }),
      tool("browser_select", "Ro'yxatdan (select) qiymat tanlash. HARAKAT: egasining ruxsati bilan.", { ref: z.string().max(8), value: z.string().max(200) }, async ({ ref, value }) => {
        try {
          const p = await page();
          await byRef(p, ref).selectOption(value);
          return { content: [{ type: "text" as const, text: `✅ Tanlandi: ${value}` }] };
        } catch (e) {
          return fail(e);
        }
      }),
      tool("browser_press", "Klavisha bosish (masalan Enter). HARAKAT: egasining ruxsati bilan.", { key: z.enum(["Enter", "Tab", "Escape", "ArrowDown", "ArrowUp", "PageDown", "PageUp"]) }, async ({ key }) => {
        try {
          const p = await page();
          if (key === "Enter") {
            const stop = paymentGuard(await labelOf(p.locator(":focus") as any), p.url(), opts.ownerText?.());
            if (stop) return { content: [{ type: "text" as const, text: `⛔ ${stop}` }], isError: true };
            const typed = await (p.locator(":focus") as any).evaluate((el: any) => String(el.value ?? el.innerText ?? "").slice(0, 1500)).catch(() => "");
            const no = await permit("", p.url(), typed);
            if (no) return no;
          }
          await p.keyboard.press(key);
          await p.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
          return out(await snapshot(p));
        } catch (e) {
          return fail(e);
        }
      }),
    ],
  });
  const close = async () => {
    const b = s?.browser;
    s = null;
    await b?.close().catch(() => {});
  };
  return { server, close };
}
