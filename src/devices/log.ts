/** Qurilmalarning haqiqiy amallari: miyadagi shakl shundan jonlanadi, paneldagi «Oxirgi amallar» ham shu */
import { sql } from "../db.js";
import { bus } from "../events.js";

export type Kind = "pc" | "phone";
export const keyOf = (kind: Kind, id: number) => `${kind}:${id}`;
const NAME: Record<string, string> = {
  open: "Ochdi", app_start: "Ilova ochdi", screenshot: "Ekran rasmini oldi", list: "Papkani ko'rdi", save: "Fayl qabul qildi", file_get: "Fayl yubordi", file_search: "Fayl qidirdi", file_op: "Faylni ko'chirdi",
  file_delete: "Savatga tashladi", folder_new: "Papka ochdi", mouse: "Sichqoncha bilan bosdi", keys: "Klaviaturada yozdi", word_write: "Word'da yozdi", analyze: "Tahlil qildi", fix: "Tuzatdi", lock: "Ekranni qulfladi",
  power: "Quvvat buyrug'i", message: "Ekranga xabar chiqardi", media: "Musiqa va ovoz", app_install: "Dastur o'rnatdi", app_uninstall: "Dastur o'chirdi", app_list: "Dasturlarni ko'rdi", proc_list: "Ishlayotganlarni ko'rdi", proc_kill: "Dasturni yopdi",
  open_app: "Ilova ochdi", open_url: "Sahifa ochdi", screen: "Ekranni o'qidi", tap: "Bosdi", type: "Yozdi", scroll: "Aylantirdi", nav: "Orqaga yoki uyga", files: "Fayllarni ko'rdi", location: "Joylashuvni oldi", contacts: "Kontakt qidirdi",
  dial: "Raqam terdi", volume: "Ovoz", alarm: "Budilnik", timer: "Taymer", flashlight: "Chiroq", brightness: "Yorqinlik", settings: "Sozlama ochdi", apps: "Ilovalarni ko'rdi",
};
const HIDE = new Set(["info", "version", "update", "probe", "start_apps", "admin_status"]); // ichki tekshiruvlar
export const labelOf = (action: string, args: any) => {
  const base = NAME[action] ?? (action.startsWith("browser_") ? "Chrome'da ishladi" : action.startsWith("tg_") ? "Telegram" : action);
  const d = [args?.target, args?.name, args?.query, args?.app, args?.path, args?.url].find((x) => typeof x === "string" && x && !/^\/(pc|phone)\/file/.test(x));
  return d ? `${base}: ${String(d).split(/[\\/]/).filter(Boolean).pop()!.slice(0, 60)}` : base;
};

export async function migrateDeviceLog() {
  await sql(`
    CREATE TABLE IF NOT EXISTS device_log (id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), device TEXT NOT NULL, label TEXT NOT NULL, ok BOOLEAN NOT NULL, error TEXT);
    CREATE INDEX IF NOT EXISTS device_log_device ON device_log (device, id DESC);
    DELETE FROM device_log WHERE at < now() - interval '30 days';
  `);
}
/** Buyruq qurilmaga ketdi. Qaytgan funksiya natija kelganda chaqiriladi */
export function deviceCmd(kind: Kind, id: number, action: string, args: unknown) {
  const device = keyOf(kind, id);
  if (HIDE.has(action)) return () => {};
  const label = labelOf(action, args);
  bus.emit("device", { device, phase: "cmd", label });
  return (ok: boolean, error?: string) => {
    if (error && /^RUXSAT_/.test(error)) return void bus.emit("device", { device, phase: "ask", label }); // xato emas: egasidan so'raladi
    bus.emit("device", { device, phase: ok ? "ok" : "error", label, error: error?.slice(0, 200) });
    void sql(`INSERT INTO device_log (device, label, ok, error) VALUES ($1,$2,$3,$4)`, [device, label, ok, error?.slice(0, 300) ?? null]).catch(() => {});
  };
}
export const lastActions = (device: string, n = 8) => sql(`SELECT at, label, ok, error FROM device_log WHERE device=$1 ORDER BY id DESC LIMIT $2`, [device, n]).catch(() => []);
export const devicesChanged = () => void bus.emit("devices");
