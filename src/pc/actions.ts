/**
 * Kompyuterdagi amallar (Telegram ham, Core AI tool'lari ham shu yerdan foydalanadi).
 * Har bir amal xavfsizlik chegarasidan o'tadi (apps.ts): dastur/skript ishga tushirilmaydi.
 */
import fs from "node:fs";
import path from "node:path";
import { emitEvent } from "../events.js";
import { isBlockedFile, isSafeUrl, resolveApp } from "./apps.js";
import { offerFile, pcCommand, pcInfo, pcTargetName, requestAgentUpdate, AGENT_LATEST } from "./hub.js";

export type Opened = { kind: "app" | "url" | "file"; target: string; label: string; device?: string };

/** Ilova nomi, sayt (https://…) yoki kompyuterdagi fayl/papka yo'lini ochish */
export async function pcOpen(target: string, device?: string | null): Promise<Opened> {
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
  o.device = pcTargetName(device) ?? undefined;
  await pcCommand("open", { kind: o.kind, target: o.target }, 30_000, device);
  void emitEvent("task_done", "pc", "core", `💻 Ochildi: ${o.label}`, undefined, "agent:pc", { status: "ok" });
  return o;
}

export type Shot = { mime: string; data: string; width: number; height: number };
export async function pcScreenshot(device?: string | null): Promise<Shot> {
  const r = await pcCommand<Shot>("screenshot", {}, 30_000, device);
  if (!r?.data) throw new Error("Skrinshot olinmadi");
  return r;
}

export type Entry = { name: string; dir: boolean; size: number; modified: string };
/** Papka ichi. "desktop", "downloads", "documents" yoki to'liq yo'l */
export async function pcList(dir = "desktop", device?: string | null): Promise<{ path: string; entries: Entry[] }> {
  return pcCommand("list", { path: dir }, 20_000, device);
}

export async function pcInfoCmd(device?: string | null): Promise<Record<string, unknown>> {
  return pcCommand("info", {}, 10_000, device);
}

/** ARES serveridagi faylni kompyuterga yuborish (Hujjatlar\AI ishlar) va ochish */
export async function pcSendFile(file: string, open = true, device?: string | null): Promise<{ path: string; device: string }> {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`Fayl topilmadi: ${file}`);
  if (isBlockedFile(abs)) throw new Error("Dastur/skript fayllari kompyuterga yuborilmaydi");
  const size = fs.statSync(abs).size;
  if (size > 100 * 1024 * 1024) throw new Error("Fayl 100 MB dan katta");
  const id = offerFile(abs);
  const target = pcTargetName(device) ?? "";
  const r = await pcCommand<{ path: string }>("save", { url: `/pc/file/${id}`, name: path.basename(abs), open }, 5 * 60_000, device);
  void emitEvent("task_done", "pc", "core", `💻 ${target || "Kompyuter"}ga yuborildi: ${path.basename(abs)}`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: target };
}

// ---------------------------------------------------------------- Chrome boshqaruvi (agent 1.1.0+)
export const BROWSER_MIN_AGENT = "1.1.0";
const verNum = (v: unknown) => String(v ?? "0").split(".").reduce((a, x) => a * 1000 + (Number(x) || 0), 0);

export type BrowserSnap = { url: string; title: string; elements: string; text: string; more?: boolean; scroll?: string; switched?: string };

/** Kompyuterdagi Chrome'da amal: browser_open | read | click | type | key | scroll | back | tabs | screenshot */
export async function pcBrowser<T = BrowserSnap>(action: string, args: Record<string, unknown> = {}, device?: string | null): Promise<T> {
  const info = pcInfo(device);
  if (info && verNum(info.agent) < verNum(BROWSER_MIN_AGENT))
    throw new Error(
      `Kompyuterdagi ARES Agent eski (${String(info.agent ?? "?")}). Chrome'ni boshqarish uchun yangi versiyani yuklab oching (Telegram: /kompyuter → «Yangi kompyuter ulash»dagi havola) — ulanish saqlanadi.`
    );
  return pcCommand<T>(`browser_${action}`, args, 60_000, device);
}

// ---------------------------------------------------------------- Parollar seyfi va Telegram Desktop (agent 1.4.0+)
export const VAULT_MIN_AGENT = "1.4.0";
function needAgent(min: string, what: string, device?: string | null) {
  const info = pcInfo(device);
  if (info && verNum(info.agent) < verNum(min)) {
    // Online agent eski bo'lsa — o'sha zahoti yangilanishni boshlaymiz
    const up = verNum(info.agent) < verNum(AGENT_LATEST) ? requestAgentUpdate(device) : { updating: false };
    throw new Error(
      up.updating
        ? `Kompyuterdagi ARES Agent eski (${String(info.agent ?? "?")}) — «${what}» uchun ${min}+ kerak. Hoziroq avtomatik yangilanmoqda — ~1 daqiqadan keyin qayta urinib ko'ring.`
        : `Kompyuterdagi ARES Agent eski (${String(info.agent ?? "?")}) — «${what}» uchun ${min}+ kerak. /kompyuter → ⚙️ Kompyuterlar → «⬆️ Agentni yangilash».`
    );
  }
}
/** Parolni faqat kompyuterdagi seyfga uzatadi (serverda saqlanmaydi, log qilinmaydi) */
export async function pcVaultSet(site: string, user: string, pass: string, device?: string | null) {
  needAgent(VAULT_MIN_AGENT, "parollar seyfi", device);
  const r = await pcCommand<{ site: string; user: string }>("vault_set", { site, user, pass }, 40_000, device);
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcVaultList(device?: string | null) {
  needAgent(VAULT_MIN_AGENT, "parollar seyfi", device);
  return pcCommand<{ sites: { site: string; user: string }[] }>("vault_list", {}, 40_000, device);
}
export async function pcVaultDel(site: string, device?: string | null) {
  needAgent(VAULT_MIN_AGENT, "parollar seyfi", device);
  return pcCommand<{ site: string }>("vault_del", { site }, 40_000, device);
}
export async function pcBrowserLogin(submit: boolean, device?: string | null) {
  needAgent(VAULT_MIN_AGENT, "seyfdan login", device);
  return pcCommand<BrowserSnap & { login: string }>("browser_login", { submit }, 60_000, device);
}
export async function pcTelegramSend(to: string, text: string, device?: string | null) {
  needAgent("1.4.7", "Telegram'ga yozish", device);
  const r = await pcCommand<{ sent: boolean; to: string }>("tg_send", { to, text }, 60_000, device);
  void emitEvent("task_done", "pc", "core", `✉️ Telegram: ${to} ga yozildi`, undefined, "agent:pc", { status: "ok" });
  return r;
}

/** Chatni kompyuterdagi Telegram Desktop'da ochib ko'rsatish (hech narsa yozmaydi) — agent 1.4.5+ */
export async function pcTelegramOpen(to: string, device?: string | null) {
  needAgent("1.4.7", "Telegram'da chatni ochish", device);
  return pcCommand<{ opened: string; front: boolean }>("tg_open", { to }, 40_000, device);
}

/** Word / WPS Writer'ni kompyuterda ochib, matnni ko'z oldida yozish va saqlash — agent 1.4.6+ */
export async function pcWordWrite(o: { title?: string; paragraphs: string[]; name?: string; typing?: boolean }, device?: string | null) {
  needAgent("1.4.6", "Word'da yozish", device);
  const r = await pcCommand<{ path: string; app: string; paragraphs: number; words: number }>("word_write", o, 7 * 60_000, device);
  void emitEvent("task_done", "pc", "core", `📝 ${r.app}: ${o.title ?? o.name ?? "hujjat"} yozildi`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}

// ---------------------------------------------------------------- fayl boshqaruvi + tizim (agent 1.5.2+)
const FILE_MIN_AGENT = "1.5.2";
export type FileOp = "copy" | "move" | "rename";

export async function pcLock(device?: string | null) {
  needAgent(FILE_MIN_AGENT, "ekranni qulflash", device);
  const r = await pcCommand<{ locked: boolean }>("lock", {}, 20_000, device);
  void emitEvent("task_done", "pc", "core", `🔒 «${pcTargetName(device) ?? ""}» ekrani qulflandi`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcOpenPasswords(browser: string, device?: string | null) {
  needAgent(FILE_MIN_AGENT, "brauzer parol menejeri", device);
  const r = await pcCommand<{ browser: string; opened: string; note: string }>("open_passwords", { browser }, 30_000, device);
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcFolderNew(path: string, name: string, device?: string | null) {
  needAgent(FILE_MIN_AGENT, "papka yaratish", device);
  const r = await pcCommand<{ created: string }>("folder_new", { path, name }, 30_000, device);
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcFileOp(op: FileOp, src: string, opts: { dst?: string; name?: string }, device?: string | null) {
  needAgent(FILE_MIN_AGENT, "fayl boshqaruvi", device);
  const r = await pcCommand<{ op: string; from: string; to: string }>("file_op", { op, src, ...opts }, 2 * 60_000, device);
  void emitEvent("task_done", "pc", "core", `📦 ${op}: ${r.to}`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcFileDelete(path: string, device?: string | null) {
  needAgent(FILE_MIN_AGENT, "faylni savatga tashlash", device);
  const r = await pcCommand<{ deleted: string; recycled: boolean }>("file_delete", { path }, 60_000, device);
  void emitEvent("task_done", "pc", "core", `🗑 Savatga: ${r.deleted}`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}

// ---------------------------------------------------------------- quvvat (agent 1.5.3+)
export type PowerAction = "shutdown" | "restart" | "sleep" | "logoff" | "cancel";
export async function pcPower(action: PowerAction, delay: number, device?: string | null) {
  needAgent("1.5.3", "kompyuterni o'chirish/qayta yoqish", device);
  const r = await pcCommand<{ action: string; delay: number; note: string }>("power", { action, delay }, 20_000, device);
  void emitEvent("task_done", "pc", "core", `⏻ «${pcTargetName(device) ?? ""}» ${action}`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}

// ---------------------------------------------------------------- qo'shimcha amallar (agent 1.5.5+)
const X_MIN = "1.5.5";
export async function pcAppSearch(query: string, device?: string | null) {
  needAgent(X_MIN, "dastur qidirish", device);
  return pcCommand<{ query: string; results: { name: string; id: string }[] }>("app_search", { query }, 70_000, device);
}
type AppChoice = { name: string; id: string; version?: string };
export async function pcAppInstall(o: { name?: string; id?: string }, device?: string | null) {
  needAgent(X_MIN, "dastur o'rnatish", device);
  const r = await pcCommand<{ installed?: string; id?: string; note?: string; ambiguous?: boolean; query?: string; choices?: AppChoice[] }>("app_install", o, 16 * 60_000, device);
  if (r.ambiguous) return { ...r, device: pcTargetName(device) ?? "" };
  void emitEvent("task_done", "pc", "core", `📥 O'rnatildi: ${r.installed}`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcAppList(query: string | undefined, device?: string | null) {
  needAgent("1.5.6", "o'rnatilgan dasturlar", device);
  return pcCommand<{ count: number; results: AppChoice[] }>("app_list", { query }, 100_000, device);
}
export async function pcAppUpgrade(o: { id?: string; name?: string; all?: boolean }, device?: string | null) {
  needAgent("1.5.6", "dasturni yangilash", device);
  const r = await pcCommand<{ upgraded?: string; note?: string; available?: AppChoice[] }>("app_upgrade", o, (o.all ? 30 : 15) * 60_000, device);
  if (r.upgraded) void emitEvent("task_done", "pc", "core", `⬆️ Yangilandi: ${r.upgraded}`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcAppUninstall(o: { name?: string; id?: string }, device?: string | null) {
  needAgent(X_MIN, "dastur o'chirish", device);
  const r = await pcCommand<{ uninstalled: string }>("app_uninstall", o, 11 * 60_000, device);
  void emitEvent("task_done", "pc", "core", `🗑 O'chirildi: ${r.uninstalled}`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcProcList(device?: string | null) {
  needAgent(X_MIN, "jarayonlar ro'yxati", device);
  return pcCommand<{ windows: { name: string; pid: number; mb: number; title: string }[]; top: { name: string; pid: number; mb: number }[] }>("proc_list", {}, 30_000, device);
}
export async function pcProcKill(o: { name?: string; pid?: number }, device?: string | null) {
  needAgent(X_MIN, "dasturni yopish", device);
  const r = await pcCommand<{ killed: string }>("proc_kill", o, 20_000, device);
  void emitEvent("task_done", "pc", "core", `✖️ Yopildi: ${r.killed}`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcFileSearch(query: string, opts: { root?: string; limit?: number }, device?: string | null) {
  needAgent(X_MIN, "fayl qidirish", device);
  return pcCommand<{ query: string; count: number; results: { name: string; path: string; dir: boolean; size: number; modified: string }[] }>("file_search", { query, ...opts }, 40_000, device);
}
export async function pcMessage(text: string, title: string | undefined, device?: string | null) {
  needAgent(X_MIN, "ekranga xabar", device);
  const r = await pcCommand<{ shown: string }>("message", { text, title }, 20_000, device);
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcClipboardGet(device?: string | null) {
  needAgent(X_MIN, "klipboard", device);
  return pcCommand<{ text: string }>("clipboard_get", {}, 20_000, device);
}
export async function pcClipboardSet(text: string, device?: string | null) {
  needAgent(X_MIN, "klipboard", device);
  return pcCommand<{ set: boolean; length: number }>("clipboard_set", { text }, 20_000, device);
}
export async function pcMedia(action: string, device?: string | null) {
  needAgent(X_MIN, "ovoz/media", device);
  return pcCommand<{ action: string; times: number }>("media", { action }, 20_000, device);
}

// ---------------------------------------------------------------- admin rejim (agent 1.5.7+)
export async function pcAdminStatus(device?: string | null) {
  needAgent("1.5.7", "admin rejim", device);
  return pcCommand<{ admin: boolean; task: boolean }>("admin_status", {}, 20_000, device);
}
export async function pcAdminEnable(device?: string | null) {
  needAgent("1.5.7", "admin rejim", device);
  const r = await pcCommand<{ enabled?: boolean; admin?: boolean; prompted?: boolean; note?: string }>("admin_enable", {}, 40_000, device);
  return { ...r, device: pcTargetName(device) ?? "" };
}
export async function pcAdminDisable(device?: string | null) {
  needAgent("1.5.7", "admin rejim", device);
  const r = await pcCommand<{ disabled: boolean }>("admin_disable", {}, 30_000, device);
  return { ...r, device: pcTargetName(device) ?? "" };
}

// ---------------------------------------------------------------- Windows aktivatsiya (faqat qonuniy kalit bilan)
export async function pcActivate(key: string, device?: string | null) {
  needAgent("1.6.2", "Windows aktivatsiya", device);
  const r = await pcCommand<{ activated: boolean; result: string }>("activate", { key }, 100_000, device);
  if (r.activated) void emitEvent("task_done", "pc", "core", `🔑 Windows aktivatsiya qilindi`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}

// ---------------------------------------------------------------- fon rasmi (agent 1.6.8+)
export async function pcSetWallpaper(imagePath: string, device?: string | null) {
  needAgent("1.6.8", "fon rasmini o'zgartirish", device);
  const id = offerFile(imagePath);
  const r = await pcCommand<{ set: boolean; path: string }>("set_wallpaper", { url: `/pc/file/${id}` }, 60_000, device);
  void emitEvent("task_done", "pc", "core", `🖼 «${pcTargetName(device) ?? ""}» fon rasmi o'zgartirildi`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}
