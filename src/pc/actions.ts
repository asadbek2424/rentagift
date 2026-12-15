/**
 * Kompyuterdagi amallar (Telegram ham, Core AI tool'lari ham shu yerdan foydalanadi).
 * Har bir amal xavfsizlik chegarasidan o'tadi (apps.ts): dastur/skript ishga tushirilmaydi.
 */
import fs from "node:fs";
import path from "node:path";
import { emitEvent } from "../events.js";
import { isBlockedFile, isSafeUrl, resolveApp } from "./apps.js";
import { offerFile, pcCommand, pcInfo } from "./hub.js";

export type Opened = { kind: "app" | "url" | "file"; target: string; label: string };

/** Ilova nomi, sayt (https://…) yoki kompyuterdagi fayl/papka yo'lini ochish */
export async function pcOpen(target: string): Promise<Opened> {
  const t = target.trim().replace(/^["']|["']$/g, "");
  if (!t) throw new Error("Nimani ochish kerak?");
  let o: Opened;
  if (/^[a-z]+:\/\//i.test(t) || /^www\./i.test(t)) {
    const u = t.startsWith("www.") ? `https://${t}` : t;
    if (!isSafeUrl(u)) throw new Error("Faqat http/https saytlar ochiladi");
    o = { kind: "url", target: u, label: u };
  } else if (/^[a-z]:[\\/]|^\\\\|^~[\\/]|^%\w+%/i.test(t) || /[\\/]/.test(t) || /\.\w{1,5}$/.test(t)) {
    if (isBlockedFile(t)) throw new Error("Dastur/skript fayllari xavfsizlik uchun ochilmaydi (faqat hujjat, rasm, video, papka)");
    o = { kind: "file", target: t, label: t };
  } else {
    const app = resolveApp(t);
    if (!app) throw new Error(`«${t}» ilovasi ro'yxatda yo'q. Mumkin: Word, PowerPoint, Excel, Chrome, Edge, Bloknot, Kalkulyator, Paint, Provodnik, VS Code, Telegram, Sozlamalar`);
    o = { kind: "app", target: app.cmd, label: app.label };
  }
  await pcCommand("open", { kind: o.kind, target: o.target });
  void emitEvent("task_done", "computer", "core", `💻 Ochildi: ${o.label}`, undefined, "pc", { status: "ok" });
  return o;
}

export type Shot = { mime: string; data: string; width: number; height: number };
export async function pcScreenshot(): Promise<Shot> {
  const r = await pcCommand<Shot>("screenshot", {}, 30_000);
  if (!r?.data) throw new Error("Skrinshot olinmadi");
  return r;
}

export type Entry = { name: string; dir: boolean; size: number; modified: string };
/** Papka ichi. "desktop", "downloads", "documents" yoki to'liq yo'l */
export async function pcList(dir = "desktop"): Promise<{ path: string; entries: Entry[] }> {
  return pcCommand("list", { path: dir }, 20_000);
}

export async function pcInfoCmd(): Promise<Record<string, unknown>> {
  return pcCommand("info", {}, 10_000);
}

/** ARES serveridagi faylni kompyuterga yuborish (Yuklanmalar\ARES) va ochish */
export async function pcSendFile(file: string, open = true): Promise<{ path: string }> {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`Fayl topilmadi: ${file}`);
  if (isBlockedFile(abs)) throw new Error("Dastur/skript fayllari kompyuterga yuborilmaydi");
  const size = fs.statSync(abs).size;
  if (size > 100 * 1024 * 1024) throw new Error("Fayl 100 MB dan katta");
  const id = offerFile(abs);
  const r = await pcCommand<{ path: string }>("save", { url: `/pc/file/${id}`, name: path.basename(abs), open }, 5 * 60_000);
  void emitEvent("task_done", "computer", "core", `💻 Kompyuterga yuborildi: ${path.basename(abs)}`, undefined, "pc", { status: "ok" });
  return r;
}

// ---------------------------------------------------------------- Chrome boshqaruvi (agent 1.1.0+)
export const BROWSER_MIN_AGENT = "1.1.0";
const verNum = (v: unknown) => String(v ?? "0").split(".").reduce((a, x) => a * 1000 + (Number(x) || 0), 0);

export type BrowserSnap = { url: string; title: string; elements: string; text: string; more?: boolean; scroll?: string; switched?: string };

/** Kompyuterdagi Chrome'da amal: browser_open | read | click | type | key | scroll | back | tabs | screenshot */
export async function pcBrowser<T = BrowserSnap>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  const info = pcInfo();
  if (info && verNum(info.agent) < verNum(BROWSER_MIN_AGENT))
    throw new Error(
      `Kompyuterdagi ARES Agent eski (${String(info.agent ?? "?")}). Chrome'ni boshqarish uchun yangi versiyani yuklab oching (Telegram: /kompyuter → «Yangi kompyuter ulash»dagi havola) — ulanish saqlanadi.`
    );
  return pcCommand<T>(`browser_${action}`, args, 60_000);
}
