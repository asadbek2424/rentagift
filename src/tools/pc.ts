/**
 * Core uchun KOMPYUTER tool'lari: egasining Windows kompyuterida (ARES Agent orqali) ilova/sayt/hujjat ochish,
 * ekranni ko'rish, papkani ko'rish va ARES yasagan faylni (Word, PowerPoint…) kompyuterga tushirib ochish.
 * Xavfsizlik: dastur/skript ishga tushirilmaydi, faqat workspace'dagi (maxfiy bo'lmagan) fayllar yuboriladi.
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { resolveDeliverable } from "./files.js";
import { pcInfo, pcOnline } from "../pc/hub.js";
import { pcList, pcOpen, pcScreenshot, pcSendFile } from "../pc/actions.js";

const ok = (o: unknown) => ({ content: [{ type: "text" as const, text: typeof o === "string" ? o : JSON.stringify(o, null, 1) }] });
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
    ],
  });
  return { server, sentToPc };
}
