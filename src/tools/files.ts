/**
 * Fayl yetkazish: agentlar yaratgan fayllarni (slayd, PDF, hujjat, rasm, video) BUYRUQ KELGAN chatga yuborish.
 *  - Faqat workspace ichidagi fayllar; maxfiy/tizim fayllari (.env, kalitlar) — hech qachon.
 *  - Faqat topshiriq kelgan joyga (egasining Telegram chati / boshqaruv guruhi yoki dashboard chati) — begonalarga emas.
 *  - Model yuborishni unutsa ham: ish tugagach workspace/output/ dagi shu ish davomida yaratilgan fayllar avtomatik yuboriladi.
 */
import fs from "node:fs";
import path from "node:path";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { NO_FILE_CHANNEL } from "../life/verify.js";

export type OutFile = { abs: string; rel: string; name: string; size: number; caption?: string };
/** Sink'ning fayl yuboruvchisi: muvaffaqiyatda null, xatoda xato matni */
export type FileSender = (f: OutFile) => Promise<string | null>;

export const OUTPUT_DIR = "output";
const SECRET = /(^|\/)(\.env(\..*)?|\.ssh|\.claude(\.json)?|\.npmrc|\.git|id_rsa.*|.*\.(pem|key))(\/|$)/i;
const DELIVERABLE = /\.(pptx|ppt|pdf|docx|doc|xlsx|xls|csv|odt|odp|ods|png|jpe?g|webp|gif|svg|mp4|mov|webm|mp3|wav|ogg|m4a|zip|txt|md|html|json)$/i;
const MAX_AUTO = 5;

function realish(p: string) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** Yo'lni tekshirish: workspace ichida, mavjud oddiy fayl, maxfiy emas */
export function resolveDeliverable(workspace: string, p: string): OutFile | string {
  const ws = realish(workspace);
  const abs = realish(path.isAbsolute(p) ? p : path.join(ws, p));
  // Agentlar ba'zan serverdagi mutlaq yo'lni (/data/workspace/...) yozadi — workspace ichida bo'lsa, qabul qilinadi
  if (!(abs === ws || abs.startsWith(ws + path.sep))) return `Faqat workspace ichidagi fayllar yuboriladi (${ws}).`;
  const rel = path.relative(ws, abs);
  if (SECRET.test(rel)) return "Bu fayl maxfiy — yuborilmaydi.";
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    return `Fayl topilmadi: ${rel}`;
  }
  if (!st.isFile()) return `Bu fayl emas: ${rel}`;
  if (!st.size) return `Fayl bo'sh: ${rel}`;
  return { abs, rel, name: path.basename(abs), size: st.size };
}

/** Bitta ish (run) uchun: send_file tool'i + yuborilganlar ro'yxati + avtomatik yetkazish */
export function createFileDelivery(workspace: string, send: FileSender | undefined) {
  const startedAt = Date.now();
  const sent = new Set<string>();
  const deliver = async (f: OutFile) => {
    if (!send) return `${NO_FILE_CHANNEL}. Fayl workspace'da saqlangan: ${f.rel}. Qayta urinma, javobda faqat yo'lini yoz.`;
    if (sent.has(f.abs)) return null; // takror yubormaymiz
    const err = await send(f);
    if (!err) sent.add(f.abs);
    return err;
  };

  const server = createSdkMcpServer({
    name: "files",
    version: "1.0.0",
    tools: [
      tool(
        "send_file",
        "Yaratilgan faylni (slayd .pptx, PDF, Word, Excel, rasm, video, zip…) foydalanuvchiga — topshiriq kelgan chatga YUBORADI. " +
          "path — workspace ichidagi yo'l (masalan output/taqdimot.pptx yoki /data/workspace/output/taqdimot.pptx). " +
          "Fayl yaratilgan bo'lsa, uni HAR DOIM shu tool bilan yubor; faqat yo'lini yozib qo'yma.",
        { path: z.string().min(1).max(500), caption: z.string().max(900).optional() },
        async ({ path: p, caption }) => {
          const f = resolveDeliverable(workspace, p);
          if (typeof f === "string") return { content: [{ type: "text", text: `❌ ${f}` }], isError: true };
          const err = await deliver({ ...f, caption });
          return err
            ? { content: [{ type: "text", text: `❌ Yuborilmadi: ${err}` }], isError: true }
            : { content: [{ type: "text", text: `✅ Yuborildi: ${f.name} (${Math.round(f.size / 1024)} KB)` }] };
        }
      ),
    ],
  });

  /** Ish oxirida: output/ dagi shu ish davomida yaratilgan, hali yuborilmagan fayllar */
  /** Shu ish davomida output/ da yaratilgan (yoki o'zgargan) yetkaziladigan fayllar */
  const newFiles = (): OutFile[] => {
    const dir = path.join(workspace, OUTPUT_DIR);
    const found: OutFile[] = [];
    const walk = (d: string, depth: number) => {
      let list: fs.Dirent[] = [];
      try {
        list = fs.readdirSync(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of list) {
        const abs = path.join(d, e.name);
        if (e.isDirectory() && depth < 2) walk(abs, depth + 1);
        else if (e.isFile() && DELIVERABLE.test(e.name)) {
          const st = fs.statSync(abs);
          if (st.mtimeMs >= startedAt - 2000 && st.size > 0) {
            const f = resolveDeliverable(workspace, abs);
            if (typeof f !== "string") found.push(f);
          }
        }
      }
    };
    walk(dir, 0);
    return found;
  };

  const autoDeliver = async (): Promise<{ sent: string[]; failed: string[] }> => {
    const out = { sent: [] as string[], failed: [] as string[] };
    if (!send) return out;
    const found = newFiles();
    for (const f of found.filter((x) => !sent.has(x.abs)).slice(0, MAX_AUTO)) {
      const err = await deliver({ ...f, caption: `📎 ${f.name}` });
      (err ? out.failed : out.sent).push(err ? `${f.name}: ${err}` : f.name);
    }
    return out;
  };

  /** Tayyor faylni darhol buyruq kelgan joyga yuborish (masalan kompyuterdan olingan fayl) */
  const give = async (p: string) => {
    const f = resolveDeliverable(workspace, p);
    return typeof f === "string" ? f : deliver({ ...f, caption: `📎 ${f.name}` });
  };
  return { server, give, autoDeliver, newFiles, sentCount: () => sent.size };
}
