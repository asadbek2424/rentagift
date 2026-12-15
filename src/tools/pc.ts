/**
 * Core uchun KOMPYUTER tool'lari: egasining Windows kompyuterida (ARES Agent orqali) ilova/sayt/hujjat ochish,
 * ekranni ko'rish, papkani ko'rish va ARES yasagan faylni (Word, PowerPoint…) kompyuterga tushirib ochish.
 * Xavfsizlik: dastur/skript ishga tushirilmaydi, faqat workspace'dagi (maxfiy bo'lmagan) fayllar yuboriladi.
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { resolveDeliverable } from "./files.js";
import { pcInfo, pcOnline } from "../pc/hub.js";
import { pcBrowser, pcList, pcOpen, pcScreenshot, pcSendFile, type BrowserSnap } from "../pc/actions.js";

const ok = (o: unknown) => ({ content: [{ type: "text" as const, text: typeof o === "string" ? o : JSON.stringify(o, null, 1) }] });
/** Sahifa holati — AI uchun ixcham matn */
const snap = (s: BrowserSnap) =>
  ok(
    `${s.switched ? `(${s.switched})\n` : ""}Sahifa: ${s.title || "(nomsiz)"}\nURL: ${s.url}\nAylantirish: ${s.scroll ?? "?"}\n\n` +
      `ELEMENTLAR (bosish/yozish uchun raqamni ishlat):\n${s.elements || "(yo'q)"}\n\nMATN:\n${s.text || "(bo'sh)"}${s.more ? "\n…(davomi bor — pc_browser_scroll)" : ""}`
  );
const fail = (e: any) => ({ content: [{ type: "text" as const, text: `Xato: ${e?.message ?? e}` }], isError: true });

export function createPcServer(workspace: string) {
  /** Shu ish (run) davomida kompyuterga yuborilgan fayllar — oxirida takror yubormaslik uchun */
  const sentToPc = new Set<string>();
  const server = createSdkMcpServer({
    name: "pc",
    version: "1.0.0",
    tools: [
      tool("pc_status", "Egasining kompyuteri (ARES Agent) ulanganmi: nomi, Windows versiyasi, qachondan beri onlayn.", {}, async () =>
        ok(pcOnline() ? { online: true, ...pcInfo() } : { online: false, hint: "Kompyuterda ARES Agent ishga tushmagan. Telegram: /kompyuter" })
      ),
      tool(
        "pc_open",
        "Egasining kompyuterida ochish: ilova nomi (word, powerpoint, excel, chrome, edge, notepad, kalkulyator, paint, explorer, vscode, telegram, sozlamalar), " +
          "sayt (https://…) yoki kompyuterdagi hujjat/papka yo'li (masalan C:\\\\Users\\\\...\\\\Desktop\\\\hisobot.docx). Dastur/skript fayllari ochilmaydi.",
        { target: z.string().min(1).max(500) },
        async ({ target }) => {
          try {
            const r = await pcOpen(target);
            return ok(`Ochildi: ${r.label}`);
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "pc_screenshot",
        "Kompyuter ekranining hozirgi rasmini olish (nima ochiq, nima bo'layapti — ko'rish uchun). Rasm sizga qaytadi.",
        {},
        async () => {
          try {
            const s = await pcScreenshot();
            return { content: [{ type: "image" as const, data: s.data, mimeType: s.mime }, { type: "text" as const, text: `Ekran: ${s.width}×${s.height}` }] };
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "pc_list",
        "Kompyuterdagi papka ichini ko'rish: 'desktop' (ish stoli), 'downloads', 'documents' yoki to'liq yo'l. Fayl nomi, hajmi, sanasi.",
        { path: z.string().max(400).optional() },
        async ({ path }) => {
          try {
            return ok(await pcList(path || "desktop"));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "pc_send_file",
        "ARES workspace'idagi tayyor faylni (siz yasagan .pptx, .docx, .xlsx, PDF, rasm…) egasining kompyuteriga yuborish: Yuklanmalar\\\\ARES papkasiga tushadi va " +
          "open=true bo'lsa o'zi ochiladi (PowerPoint/Word'da). Taqdimot yoki hujjat yasab, kompyuterda ochib berish uchun shuni ishlat.",
        { path: z.string().min(1).max(500), open: z.boolean().optional() },
        async ({ path, open }) => {
          const f = resolveDeliverable(workspace, path);
          if (typeof f === "string") return fail(f);
          try {
            const r = await pcSendFile(f.abs, open ?? true);
            sentToPc.add(f.abs);
            return ok(`Kompyuterga yuborildi${open === false ? "" : " va ochildi"}: ${r.path}`);
          } catch (e) {
            return fail(e);
          }
        }
      ),
      // ------------------------------------------------ Chrome (egasining kompyuterida, ko'rinib turadi)
      tool(
        "pc_browser_open",
        "Egasining KOMPYUTERIDAGI Chrome'da saytni ochish (egasi ekranda ko'rib turadi). Qidiruv uchun: https://www.google.com/search?q=... yoki saytning o'zi. " +
          "Natija: sahifa matni va raqamlangan elementlar ([5] tugma \"Kirish\"). Keyin pc_browser_click / pc_browser_type bilan ishlang.",
        { url: z.string().min(3).max(2000) },
        async ({ url }) => {
          try {
            return snap(await pcBrowser("open", { url }));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool("pc_browser_read", "Kompyuterdagi Chrome'ning hozirgi sahifasini qayta o'qish (matn + raqamlangan elementlar).", {}, async () => {
        try {
          return snap(await pcBrowser("read"));
        } catch (e) {
          return fail(e);
        }
      }),
      tool(
        "pc_browser_click",
        "Kompyuterdagi Chrome'da element raqami bo'yicha bosish (raqam oxirgi pc_browser_* natijasidan). Yangi tab ochilsa unga o'zi o'tadi.",
        { id: z.number().int().min(1) },
        async ({ id }) => {
          try {
            return snap(await pcBrowser("click", { id }));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "pc_browser_type",
        "Kompyuterdagi Chrome'da maydonga matn yozish (eski matn o'chiriladi). enter=true — yozgach Enter bosadi (qidiruv uchun). Parol/karta maydoniga yozilmaydi.",
        { id: z.number().int().min(1), text: z.string().max(5000), enter: z.boolean().optional() },
        async ({ id, text, enter }) => {
          try {
            return snap(await pcBrowser("type", { id, text, enter: !!enter }));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "pc_browser_key",
        "Kompyuterdagi Chrome'da tugma bosish: Enter, Tab, Escape, Backspace, ArrowDown, ArrowUp, PageDown, PageUp, Home, End, Space.",
        { key: z.enum(["Enter", "Tab", "Escape", "Backspace", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "PageDown", "PageUp", "Home", "End", "Space"]) },
        async ({ key }) => {
          try {
            return snap(await pcBrowser("key", { key }));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool("pc_browser_scroll", "Kompyuterdagi Chrome sahifasini pastga/yuqoriga aylantirish.", { direction: z.enum(["down", "up"]) }, async ({ direction }) => {
        try {
          return snap(await pcBrowser("scroll", { direction }));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("pc_browser_back", "Kompyuterdagi Chrome'da orqaga qaytish.", {}, async () => {
        try {
          return snap(await pcBrowser("back"));
        } catch (e) {
          return fail(e);
        }
      }),
      tool(
        "pc_browser_tabs",
        "Kompyuterdagi Chrome tablari ro'yxati; index berilsa — o'sha tabga o'tadi.",
        { index: z.number().int().min(0).optional() },
        async ({ index }) => {
          try {
            const r = await pcBrowser<BrowserSnap & { tabs?: string }>("tabs", index === undefined ? {} : { index });
            return r.tabs !== undefined ? ok(r.tabs || "(tab yo'q)") : snap(r);
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool("pc_browser_screenshot", "Kompyuterdagi Chrome sahifasining rasmi (ko'rinishni tekshirish uchun).", {}, async () => {
        try {
          const s = await pcBrowser<{ mime: string; data: string }>("screenshot");
          return { content: [{ type: "image" as const, data: s.data, mimeType: s.mime }] };
        } catch (e) {
          return fail(e);
        }
      }),
    ],
  });
  return { server, sentToPc };
}
