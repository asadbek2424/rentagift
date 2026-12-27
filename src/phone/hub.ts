/**
 * TELEFON (Android, ARES ilovasi) — faqat egasining o'z telefoni.
 *   Telegram: /telefon → bir martalik kalit  ARES-XXXX@host  (5 daqiqa)
 *   POST /phone/pair   { code, name, info } → { token }   (token bazada faqat SHA-256 xeshi bilan)
 *   WS   /phone/ws     birinchi xabar { type:"auth", token }
 *        telefon → server: { type:"ask", text? , audio?(base64), mime? }  — «ARES, …» buyrug'i
 *                          { type:"notif", items:[{pkg, app, title, text, at}] }  — kelgan bildirishnomalar
 *                          { type:"result", id, ok, data | error }
 *        server → telefon: { type:"cmd", id, action, args } · { type:"reply", rid, text, ok, voice } · { type:"speech", rid, data|error } · { type:"status", rid, text } · { type:"file", id, name, size }
 *   GET  /phone/file/:id  ARES yasagan faylni telefonga yuklash (token bilan, bir martalik)
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { Bot } from "grammy";
import { WebSocketServer, WebSocket } from "ws";
import { externalRoute, HttpError, publicBase, wsRoute } from "../server.js";
import { kvGet, kvSet, sql } from "../db.js";
import { onReminder } from "../tools/reminders.js";
import { audit } from "../security/audit.js";
import { emitEvent } from "../events.js";
import { transcribe, synthesize, speechText, ttsEnabled, pauseTts } from "../jarvis/voice.js";
import type { CoreSink, CoreJob } from "../core.js";
import { shareRun } from "../chat/chat.js";
import { deviceCmd, devicesChanged, keyOf } from "../devices/log.js";
import { Offline } from "../devices/offline.js";
import { remember, talkSince } from "../chat/context.js";
import { isStop, stopEverything } from "../life/stop.js";
import { cleanNotif, hidePin, HIDDEN } from "../life/private.js";
import { findVideo, isJunk, pinOf, quick, type Quick } from "./quick.js";
import { ownerWords } from "../life/consent.js";
import { linkWake, wakeSet, type WakeState } from "./wake.js";
import { answerPending, listPending } from "../permissions.js";
import { bus } from "../events.js";

type Core = { enqueue(prompt: string, sink: CoreSink): CoreJob; stopAll(keep?: boolean): number; warmPhone(sink: Pick<CoreSink, "extraSystem" | "approvalChatId">, session: string | null): void };
export type PhoneDevice = { id: number; name: string; info: Record<string, unknown> | null; last_seen: Date | null; approved?: boolean };

const DATA_DIR = process.env.DATA_DIR ?? path.resolve("data");
const WORKSPACE = path.join(DATA_DIR, "workspace");
export const PHONE_DIR = path.join(WORKSPACE, "phone");

export async function migratePhone() {
  await sql(`
    CREATE TABLE IF NOT EXISTS phone_devices (
      id          SERIAL PRIMARY KEY,
      name        TEXT NOT NULL DEFAULT 'Telefon',
      token_hash  TEXT NOT NULL UNIQUE,
      info        JSONB,
      revoked     BOOLEAN NOT NULL DEFAULT false,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen   TIMESTAMPTZ
    );
    ALTER TABLE phone_devices ADD COLUMN IF NOT EXISTS approved BOOLEAN NOT NULL DEFAULT true;
    CREATE TABLE IF NOT EXISTS phone_notifications (
      id      BIGSERIAL PRIMARY KEY,
      pkg     TEXT NOT NULL,
      app     TEXT,
      title   TEXT,
      text    TEXT,
      at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS phone_notifications_at ON phone_notifications (at DESC);
  `);
  // oldin filtrsiz yozilgan SMS kodlar va bank xabarlari ham yashiriladi
  for (const n of await sql(`SELECT id, pkg, coalesce(app,'') AS app, coalesce(title,'') AS title, coalesce(text,'') AS text FROM phone_notifications WHERE text IS DISTINCT FROM $1`, [HIDDEN])) {
    const c = cleanNotif(n as any);
    if (c !== n) await sql(`UPDATE phone_notifications SET title=$2, text=$3 WHERE id=$1`, [n.id, c ? c.title : HIDDEN, HIDDEN]);
  }
}

const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

// ---------------------------------------------------------------- ulash kaliti (bir martalik, 5 daqiqa)
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const codes = new Map<string, number>();
export function newPhoneCode() {
  for (const [k, exp] of codes) if (exp < Date.now()) codes.delete(k);
  const code = Array.from(crypto.randomBytes(8), (x) => ALPHABET[x % ALPHABET.length]).join("");
  codes.set(code, Date.now() + 5 * 60_000);
  const host = (publicBase() ?? "").replace(/^https?:\/\//, "");
  return host ? `ARES-${code}@${host}` : null;
}
async function redeem(code: string, name: string, info: Record<string, unknown>) {
  const c = code.toUpperCase().replace(/^ARES-/, "").replace(/@.*$/, "").replace(/[^A-Z0-9]/g, "");
  const exp = codes.get(c);
  if (!exp || exp < Date.now()) return null;
  codes.delete(c);
  const token = crypto.randomBytes(32).toString("base64url");
  const [r] = await sql<{ id: number }>(`INSERT INTO phone_devices (name, token_hash, info, last_seen, approved) VALUES ($1,$2,$3,now(),false) RETURNING id`, [
    name.slice(0, 60) || "Telefon",
    hash(token),
    JSON.stringify(info ?? {}),
  ]);
  return { id: r.id, token };
}
async function byToken(token: string): Promise<PhoneDevice | null> {
  if (!token || token.length < 20) return null;
  const [r] = await sql<PhoneDevice & { revoked: boolean }>(`SELECT id, name, info, last_seen, revoked, approved FROM phone_devices WHERE token_hash=$1`, [hash(token)]);
  return r && !r.revoked ? r : null;
}
let known: PhoneDevice[] = [];
export async function phoneDevices() {
  known = await sql<PhoneDevice>(`SELECT id, name, info, last_seen FROM phone_devices WHERE NOT revoked AND approved ORDER BY id DESC`);
  return known.map((d) => ({ ...d, info: conns.get(d.id)?.info ?? d.info, online: isOpen(conns.get(d.id)) }));
}
export async function revokePhone(id: number) {
  await sql(`UPDATE phone_devices SET revoked=true WHERE id=$1`, [id]);
  conns.get(id)?.ws.close(4003, "revoked");
  pendingConn.get(id)?.ws.close(4003, "revoked");
  pendingConn.delete(id);
  await phoneDevices();
  devicesChanged();
}

// ---------------------------------------------------------------- ulanishlar (bir nechta telefon bo'lishi mumkin)
type Conn = { ws: WebSocket; device: PhoneDevice; info: Record<string, unknown>; since: number; alive: boolean };
const conns = new Map<number, Conn>();
let lastUsed = 0; // egasi oxirgi gapirgan yoki ishlatgan telefon
const waiting = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; dev: number; late?: () => NodeJS.Timeout }>();
const isOpen = (c?: Conn | null): c is Conn => Boolean(c && c.ws.readyState === WebSocket.OPEN);
const online = () => [...conns.values()].filter(isOpen);
const plain = (t: string) => t.toLowerCase().replace(/[‘’ʻʼ`´]/g, "'").trim();
/** Gapda tilga olingan telefon («Redmida chiroqni yoq») */
export const phoneFromText = (t: string) => known.filter((d) => d.name.length > 1 && plain(t).includes(plain(d.name))).sort((a, b) => b.name.length - a.name.length)[0] ?? null;
/** Qaysi telefon: nomi yoki raqami aytilgan bo'lsa — o'sha; bo'lmasa oxirgi ishlatilgan yoki yagona ulangani */
function pick(device?: string | number | null): Conn {
  const on = online();
  if (device !== undefined && device !== null && device !== "") {
    const d = known.find((k) => k.id === Number(device)) ?? known.find((k) => plain(k.name) === plain(String(device))) ?? phoneFromText(String(device));
    if (!d) throw new Error(`«${device}» nomli telefon yo'q. Ulanganlar: ${known.map((k) => k.name).join(", ") || "yo'q"}`);
    const c = conns.get(d.id);
    if (!isOpen(c)) throw new Offline(keyOf("phone", d.id), d.name);
    return c;
  }
  if (!on.length) {
    const d = known.find((k) => k.id === lastUsed) ?? known[0];
    if (d) throw new Offline(keyOf("phone", d.id), d.name);
    throw new Error("Hali telefon ulanmagan. Botda /ulash");
  }
  if (on.length === 1) return on[0];
  const last = conns.get(lastUsed);
  if (isOpen(last)) return last;
  throw new Error(`Bir nechta telefon ulangan: ${on.map((c) => c.device.name).join(", ")}. Egasidan qaysi biri ekanini so'ra.`);
}
const quiet = (device?: string | number | null) => {
  try {
    return pick(device);
  } catch {
    return null;
  }
};
export const phoneOnline = (device?: string | number | null) => quiet(device) !== null;
export const phoneInfo = (device?: string | number | null): Record<string, unknown> | null => {
  const c = quiet(device);
  return c ? { ...c.info, name: c.device.name, since: new Date(c.since).toISOString(), voice_timings: phoneTimings() } : null;
};
const sendTo = (c: Conn | null | undefined, o: unknown) => isOpen(c) && c.ws.send(JSON.stringify(o));

export function phoneCommand<T = any>(action: string, args: Record<string, unknown> = {}, timeoutMs = 30_000, device?: string | number | null): Promise<T> {
  let c: Conn;
  try {
    c = pick(device);
  } catch (e) {
    return Promise.reject(e);
  }
  lastUsed = c.device.id;
  const id = crypto.randomBytes(6).toString("hex");
  const log = deviceCmd("phone", c.device.id, action, args);
  return new Promise<T>((ok, no) => {
    const resolve = (v: T) => (log(true), ok(v));
    const reject = (e: Error) => (log(false, e.message), no(e));
    const late = () => {
      waiting.delete(id);
      reject(new Error(`«${c.device.name}» javob bermadi (vaqt tugadi)`));
    };
    const timer = setTimeout(late, timeoutMs);
    waiting.set(id, { resolve, reject, timer, dev: c.device.id, late: () => setTimeout(late, timeoutMs + 50_000) });
    sendTo(c, { type: "cmd", id, action, args });
  });
}
/** Telefondagi (bitta yoki hamma) buyruqni bekor qilish */
export function phoneCancelAll(only?: number): string[] {
  const busy = new Set([...waiting.values()].map((w) => w.dev).filter((d) => !only || d === only));
  for (const c of online()) if (!only || c.device.id === only) sendTo(c, { type: "cancel" });
  for (const [id, w] of waiting) if (!only || w.dev === only) (clearTimeout(w.timer), waiting.delete(id), w.reject(new Error("Egasi to'xtatdi")));
  return online().filter((c) => busy.has(c.device.id)).map((c) => c.device.name);
}
const pendingConn = new Map<number, { enter: () => void; ws: WebSocket }>();
export const phoneApproved = (id: number) => (pendingConn.get(id)?.enter(), pendingConn.delete(id));

// ---------------------------------------------------------------- telefonga fayl (bir martalik havola)
const outbox = new Map<string, { file: string; name: string; exp: number }>();
export function offerPhoneFile(file: string, name = path.basename(file), device?: string | number | null) {
  const to = pick(device);
  for (const [k, v] of outbox) if (v.exp < Date.now()) outbox.delete(k);
  const id = crypto.randomBytes(16).toString("base64url");
  outbox.set(id, { file, name, exp: Date.now() + 15 * 60_000 });
  const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  sendTo(to, { type: "file", id, name, size });
  return id;
}

/** Telefondan kelgan fayl (base64) → workspace/phone/ */
export function savePhoneFile(name: string, b64: string) {
  fs.mkdirSync(PHONE_DIR, { recursive: true });
  const safe = path.basename(name).replace(/[^\p{L}\p{N}._ -]+/gu, "_").slice(-80) || "fayl";
  const file = path.join(PHONE_DIR, `${Date.now().toString(36)}-${safe}`);
  fs.writeFileSync(file, Buffer.from(b64, "base64"));
  return file;
}

// ---------------------------------------------------------------- «ARES, …» — telefondan buyruq
let core: Core | null = null;
let BOT: Bot | null = null;
const jobs = new Map<string, { cancel(): void }>();
let ttsWarned = false;
let OWNER = 0;
let phoneSession: string | null = null;
let lastAskAt = 0;
let talkSeen = 0; // bot va saytdagi suhbatning telefon ko'rgan joyi

/** Oxirgi ovozli so'rovlar vaqti (diagnostika: qaysi bosqich sekin) — phone_status'da ko'rinadi */
type Timing = { at: string; stt_ms?: number; think_ms?: number; tts_ms?: number; tts?: string; text: string };
const timings: Timing[] = [];
const timingOf = new Map<string, Timing & { t0: number }>();
export const phoneTimings = () => timings.slice(-10);
function noteTiming(rid: string, patch: Partial<Timing>) {
  const t = timingOf.get(rid);
  if (t) Object.assign(t, patch);
}

/** Telefondan aytilgan ishda xavfli amal: o'sha telefonda barmoq izi so'raladi. Botdagi tugma ham ishlayveradi — qaysi biri oldin bo'lsa. */
const askedBy = new Map<string, number>();
const pres = new Map<string, Promise<string>>();
const lockedAsks = new Set<string>();
/** Hozir qulfdagi telefondan ovozda so'ralyaptimi: shaxsiy ma'lumotdan oldin qulf ochtiriladi */
export const askedLocked = () => lockedAsks.size > 0;
const fingers = new Map<string, number>();
bus.on("approval", () => {
  const now = listPending();
  for (const [id, dev] of fingers) if (!now.some((p) => p.id === id)) fingers.delete(id), sendTo(conns.get(dev), { type: "approve_done", id });
  const dev = [...askedBy.values()].pop();
  if (dev === undefined) return;
  for (const p of now) if (!fingers.has(p.id)) fingers.set(p.id, dev), sendTo(conns.get(dev), { type: "approve", id: p.id, title: p.title.replace(/^🔐\s*/, ""), detail: p.preview.slice(0, 400) });
});

const channel = (locked: boolean, wake: boolean) =>
      "JAVOB KANALI: egasining TELEFONI (ARES ilovasi). Javob ovoz bilan o'qib beriladi va ekranda chiqadi — " +
      "qisqa, oddiy gaplar bilan yoz (1–4 gap), markdown, jadval, havola va emoji ishlatma. " +
      "Ish bitgach natijani BIR gapda ayt va to'xta: «yana nima qilay», «xohlaysizmi», «kerakmi» kabi savol va taklif QO'SHMA. Savolni faqat usiz ishni bajarib bo'lmasa ber. " +
      "MUHIM — BU BUYRUQ TELEFONDAN KELDI: «yoz», «xabar yubor», «och», «qo'ng'iroq», «ko'r», «tekshir» kabi barcha amallarni TELEFONDA, " +
      "mcp__phone__* tool'lari bilan bajar. KIMGADIR XABAR (Telegram/WhatsApp/SMS) — FAQAT mcp__phone__phone_message {to: kontakt nomi, text, app}: " +
      "u kontaktni telefonda o'zi topadi, username SO'RAMA. Qo'ng'iroq — mcp__phone__phone_call (darhol teradi). " +
      "Musiqa qo'yish — phone_play, boshqarish — phone_media, ovoz — phone_volume, budilnik — phone_alarm, taymer — phone_timer, chiroq — phone_flashlight, yorqinlik — phone_brightness, " +
      "Wi-Fi, Bluetooth, samolyot rejimi kabilar — phone_toggle, qulflash — phone_lock, o'chirish yoki qayta yoqish — phone_power, boshqa har qanday sozlama — phone_settings bilan oynasini ochib, phone_screen/phone_tap bilan O'ZING topib o'zgartir, fayl qidirish — phone_files {query}, vaqtli eslatma — mcp__reminders__reminder_add. Go'shak, xabar o'qish va javob, budilnikni o'chirish, yo'l, skrinshot, rasmga olish — phone_do. Boshqa har qanday ish — phone_open_app, phone_screen, phone_steps bilan o'zing top. Kompyuter tool'larini (mcp__pc__*, jumladan mcp__pc__telegram_send) ISHLATMA — " +
      "faqat egasi aniq «kompyuterda / noutbukda» desa ishlat. Telefon ulanmagan bo'lsa — buni ayt, kompyuterga o'tib ketma. " +
      "Egasi buyurgan ishni (xabar yuborish ham) SO'RAMASDAN darhol bajar: «yuboraymi», «ruxsat bering» dema. " +
      (wake ? "Bu gap «Ares» dan keyin mikrofondan yozilgan. Agar u ANIQ sizga aytilmagan bo'lsa (televizor, qo'shiq yoki boshqalarning suhbatidan parcha) — hech narsa qilma va faqat JIM deb yoz. Buyruq yoki savolga o'xshasa — odatdagidek bajar." : "") +
      (locked ? " TELEFON HOZIR QULFDA, lekin hamma ishni ODATDAGIDEK bajar: ilova ochish, ekran, bosish va xabar kerak bo'lsa, kerakli tool'ni chaqiraver — telefonning o'zi egasidan barmoq izi yoki PIN so'raydi, ochilgach ish davom etadi. «Avval qulfdan chiqaring» deb to'xtama. Tool «egasi ochmadi» desa, bir gapda shuni ayt. SHAXSIY narsa (xabarlar, bildirishnomalar, xotira, yozishmalar, fayl, kontakt, joylashuv, kundalik) so'ralsa, AVVAL phone_unlock chaqir: gapirayotgan boshqa odam bo'lishi mumkin. Ochilmasa, shaxsiy narsani aytma. PIN yoki parolni so'rama, terma va takrorlama: uni telefonning o'zi so'raydi va teradi." : "");

// ---------------------------------------------------------------- tez buyruqlar (modelsiz)
const QUICK_LIST = "eng yaxshi o'zbek qo'shiqlari";
/** Musiqa qo'yish: telefon o'zi qidiradi va qo'yadi; topolmasa — server qidirib beradi */
export async function phonePlay(query: string, app?: string, device?: string | number | null): Promise<any> {
  const go = (x: Record<string, unknown> = {}) => phoneCommand("play", { query, app: app ?? "youtube", ...x }, 45_000, device);
  try {
    return await go();
  } catch (e: any) {
    const old = /Noma'lum buyruq/.test(e?.message ?? "");
    if (!old && !/topilmadi|qidir/i.test(e?.message ?? "")) throw e;
    const v = await findVideo(query).catch(() => null);
    if (!v) throw e;
    if (!old) return go({ video: v.id, title: v.title });
    return { ...(await phoneCommand("open_url", { url: `https://www.youtube.com/watch?v=${v.id}` }, 15_000, device)), title: v.title }; // ilova hali yangilanmagan
  }
}
const now = (r: any) => {
  const s = r?.sessions?.find((x: any) => x.playing || x.held) ?? r?.sessions?.[0];
  return s?.title ? `${s.title}${s.artist ? `, ${s.artist}` : ""}` : "";
};
/** silent — ovozda gapirmaydi (musiqa ustidan gapirib yubormasin), faqat ekranda */
async function runQuick(q: Quick, dev: number): Promise<{ text: string; silent?: boolean } | null> {
  const cmd = (a: string, x: Record<string, unknown> = {}, ms = 15_000) => phoneCommand<any>(a, x, ms, dev);
  switch (q.do) {
    case "media": {
      const r = await cmd("media", { action: q.action });
      if (q.action === "status") return { text: now(r) ? `Hozir ${now(r)}.` : "Hozir hech narsa chalinmayapti." };
      if (q.action === "pause") return { text: "To'xtatdim.", silent: true };
      if (!r.sessions?.length && !r.music_active) {
        if (q.action === "play") return runQuick({ do: "play", query: "" }, dev);
        return { text: "Hozir musiqa ochiq emas." };
      }
      if (q.action !== "play" && r.changed === false) return null; // almashmadi — model boshqa yo'l topadi
      return { text: now(r) || (q.action === "play" ? "Davom etyapti." : "Almashtirdim."), silent: true };
    }
    case "play": {
      const query = q.query || QUICK_LIST;
      const r = await phonePlay(query, q.app, dev);
      if (r.playing === false) return { text: `${r.title ?? query} ochildi, lekin o'zi boshlanmadi. Ekranda bir marta bosing.` };
      return { text: r.title ? `${r.title}` : "Qo'ydim.", silent: true };
    }
    case "volume": {
      const r = await cmd("volume", q.level !== undefined ? { level: q.level } : { change: q.change, by: 2 });
      return { text: `Ovoz ${r.level} foiz.`, silent: true };
    }
    case "flash":
      await cmd("flashlight", { on: q.on });
      return { text: q.on ? "Chiroqni yoqdim." : "Chiroqni o'chirdim.", silent: true };
    case "timer":
      await cmd("timer", { seconds: q.seconds }, 60_000);
      return { text: `${q.seconds % 3600 === 0 ? `${q.seconds / 3600} soatga` : q.seconds % 60 === 0 ? `${q.seconds / 60} daqiqaga` : `${q.seconds} soniyaga`} taymer qo'ydim.` };
    case "open": {
      for (const n of q.names)
        try {
          const r = await cmd("open_app", { query: n, fast: true }, 60_000);
          return { text: `${r.opened} ochildi.`, silent: true };
        } catch (e: any) {
          if (!/ilovasi topilmadi/.test(e?.message ?? "")) throw e;
        }
      return null;
    }
    case "nav":
      await cmd("nav", { key: q.key });
      return { text: "Bo'ldi.", silent: true };
    case "battery": {
      const r = await cmd("info");
      return { text: `Batareya ${r.battery} foiz${r.charging ? ", quvvat olyapti" : ""}.` };
    }
    case "time":
      return { text: `Soat ${new Date().toLocaleTimeString("ru-RU", { timeZone: "Asia/Tashkent", hour: "2-digit", minute: "2-digit" })}.` };
    case "lock":
      await cmd("lock");
      return { text: "Qulfladim.", silent: true };
    case "power":
      // telefon o'chayotganda javob kelmasligi mumkin
      await Promise.race([cmd("power", { action: q.action }), new Promise((r) => setTimeout(r, 9000))]);
      return { text: q.action === "off" ? "Telefonni o'chiryapman." : "Telefonni qayta yoqyapman.", silent: true };
    case "toggle": {
      const N: Record<string, string> = { wifi: "Wi-Fi", bluetooth: "Bluetooth", airplane: "Samolyot rejimi", data: "Mobil internet", location: "Joylashuv", dnd: "Bezovta qilmang rejimi", saver: "Quvvat tejash", hotspot: "Ulanish nuqtasi", dark: "Qorong'i rejim", nfc: "NFC" };
      const r = await cmd("toggle", { what: q.what, on: q.on }, 40_000);
      return { text: r.changed === false ? `${N[q.what]} allaqachon ${q.on ? "yoqilgan" : "o'chirilgan"}.` : `${N[q.what]} ${q.on ? "yoqildi" : "o'chirildi"}.`, silent: true };
    }
    case "unlock":
      await cmd("unlock", {}, 90_000);
      return { text: "Ochildi.", silent: true };
  }
}

/** Telefon bu gapni o'zi bajara oladimi: 1,5 s ichida javob bermasa, odatdagidek Claude'ga boradi */
const tried = new Map<string, (take: boolean) => void>();
function tryLocal(to: Conn, rid: string, text: string): Promise<boolean> {
  const k = `${to.device.id}:${rid}`;
  return new Promise((ok) => {
    const end = (v: boolean) => (clearTimeout(t), tried.delete(k), ok(v));
    const t = setTimeout(() => end(false), 1500);
    tried.set(k, end);
    sendTo(to, { type: "try", rid, text });
  });
}

/** Oxirgi yonishlar: nega yongani ko'rinib tursin (/uygotish) */
export type Woke = { at: number; dev: number; phrase: string; p: number; heard?: string };
const wokes: Woke[] = [];
const heardAs = (dev: number, text: string) => {
  const w = wokes.at(-1);
  if (w && w.dev === dev && Date.now() - w.at < 60_000) w.heard = text.slice(0, 60);
};

/** AI hozir nima qilyapti: telefon ekranida ko'rinadigan qisqa so'z */
const STEP: Record<string, string> = { phone_screen: "Ekranni ko'ryapman…", phone_screenshot: "Ekranni ko'ryapman…", phone_tap: "Bosyapman…", phone_steps: "Bajaryapman…", phone_type: "Yozyapman…", phone_scroll: "Qidiryapman…", phone_open_app: "Ilovani ochyapman…", phone_open_url: "Ochyapman…", phone_message: "Xabar yozyapman…", phone_settings: "Sozlamani ochyapman…", phone_files: "Fayl qidiryapman…", phone_play: "Musiqa qidiryapman…", WebSearch: "Internetdan qidiryapman…", davom: "Boshqa yo'l bilan qilyapman…" };

/** failed — telefon bu buyruqni o'zi bajarolmadi (sababi): tayyor yo'llar chetlab o'tiladi, AI boshqa yo'l topadi */
async function ask(from: Conn, rid: string, text: string, voice = false, locked = false, wake = false, failed = "") {
  const send = (o: unknown) => sendTo(conns.get(from.device.id) ?? from, o); // javob aynan so'ragan telefonga
  lastUsed = from.device.id;
  if (!core) return send({ type: "reply", rid, ok: false, text: "ARES hali tayyor emas" });
  if (isStop(text)) return send({ type: "reply", rid, ok: true, text: stopEverything(core, "telefon").text.replace(/\n.*$/s, ""), voice: false });
  const fast = failed ? null : quick(text);
  if (fast) {
    const t0 = Date.now();
    void emitEvent("notify", "core", "core", `📱 Telefondan: ${text.slice(0, 80)}`);
    try {
      const r = await runQuick(fast, from.device.id);
      if (r) {
        ownerWords("phone", text);
        await remember(OWNER, "egasi", `(telefonda) ${text}`);
        await remember(OWNER, "ares", r.text);
        const tm = timingOf.get(rid) ?? { at: new Date().toISOString(), t0, text: text.slice(0, 60) };
        timingOf.set(rid, { ...tm, text: text.slice(0, 60), think_ms: Date.now() - t0, tts: "tez buyruq" });
        finishTiming(rid);
        audit("phone", "Tez buyruq", { decision: fast.do, detail: `${Date.now() - t0} ms` });
        return send({ type: "reply", rid, ok: true, text: r.text, voice: false, silent: r.silent === true, say_local: speechText(r.text, 400) });
      }
    } catch (e: any) {
      const m = String(e?.message ?? e);
      // egasi ochmadi yoki to'xtatdi — model ham boshqa narsa qila olmaydi
      if (/^(unlock|lock|power|toggle)$/.test(fast.do) || /qulfda|To'xtat|ulanmagan|o'zingiz oching/.test(m)) return send({ type: "reply", rid, ok: false, text: m.slice(0, 300), voice: false, say_local: speechText(m, 300) });
      console.warn("[phone] tez buyruq:", fast.do, m.slice(0, 120));
    }
  }
  // 30 daqiqa jimlikdan keyin yangi suhbat
  if (Date.now() - lastAskAt > 30 * 60_000) (phoneSession = null), (talkSeen = Date.now() - 6 * 3600_000);
  lastAskAt = Date.now();
  void emitEvent("notify", "core", "core", `📱 Telefondan: ${text.slice(0, 80)}`);
  const sink: CoreSink = {
    source: "web",
    lane: "phone",
    approvalChatId: OWNER,
    timeoutMs: 10 * 60_000,
    owner: true,
    extraSystem: channel(locked, wake),
    hard: Boolean(failed),
    onStep: (t) => void (STEP[t] && send({ type: "status", rid, text: STEP[t] })),
    context: async () => {
      const from = talkSeen;
      talkSeen = Date.now();
      const talk = await talkSince(OWNER, from);
      return { text: failed ? `${talk}\n\n[TELEFON] Bu buyruqni telefonning o'zi bajarolmadi: «${failed}». Boshqa yo'l top va bajar.`.trim() : talk, tainted: false };
    },
    getSession: async () => phoneSession,
    saveSession: async (id) => void (phoneSession = id),
    onAgent: ({ agent, title, phase }) => {
      if (phase === "start" && agent !== "core") send({ type: "status", rid, text: title.slice(0, 80) });
    },
    onFile: async (f) => {
      try {
        offerPhoneFile(f.abs, f.name, from.device.id);
        return null;
      } catch (e: any) {
        return String(e?.message ?? e);
      }
    },
    onFinal: async (t, ok) => {
      if (wake && /^[\s"«*]*JIM[\s".»*!]*$/.test(t)) return void (heardAs(from.device.id, "(buyruq emas)"), timingOf.delete(rid), send({ type: "drop", rid }));
      if (ok) await remember(OWNER, "egasi", `(telefonda) ${text}`), await remember(OWNER, "ares", t), (talkSeen = Date.now());
      const say = voice && ok && ttsEnabled() ? speechText(t) : "";
      const tm = timingOf.get(rid);
      if (tm) tm.think_ms = Date.now() - tm.t0 - (tm.stt_ms ?? 0);
      if (tm && !say) (tm.tts = voice ? (ttsEnabled() ? "xato javob" : "ElevenLabs o'chiq/limit — telefon ovozi") : "ovoz o'chiq"), finishTiming(rid);
      // say_local — telefonning o'z ovozi uchun tayyor matn (raqamlar so'z bilan, uzunroq)
      send({ type: "reply", rid, ok, text: t.slice(0, 4000), voice: Boolean(say), say_local: speechText(t, 1200) });
      if (say) void speak(from, rid, say);
    },
    onError: async (m) => void send({ type: "reply", rid, ok: false, text: m.slice(0, 500) }),
  };
  if (!timingOf.has(rid)) timingOf.set(rid, { at: new Date().toISOString(), t0: Date.now(), text: text.slice(0, 60) });
  else noteTiming(rid, { text: text.slice(0, 60) });
  const shared = shareRun("telefon", text, sink, keyOf("phone", from.device.id));
  const job = shared.bind(core.enqueue(text, shared.sink));
  jobs.set(rid, job);
  askedBy.set(rid, from.device.id);
  if (locked) lockedAsks.add(rid);
  void job.done.finally(() => (jobs.delete(rid), askedBy.delete(rid), lockedAsks.delete(rid)));
}

/**
 * «ARES» deganda telefon aytadigan «Aha» — ElevenLabs ayol ovozida, bir marta yasalib bazada saqlanadi (~3 kredit).
 * Telefon uni o'zida saqlaydi va internetsiz darhol ijro etadi. Ovoz: ELEVENLABS_AHA_VOICE_ID (standart — Sarah).
 */
async function ahaAudio(): Promise<{ id: string; data: string } | null> {
  if (!ttsEnabled()) return null;
  const voice = process.env.ELEVENLABS_AHA_VOICE_ID || "EXAVITQu4vr4xnSDxMaL";
  const word = process.env.ARES_AHA_TEXT || "Aha?";
  const id = crypto.createHash("sha1").update(`${voice}|${word}`).digest("hex").slice(0, 12);
  const cached = await kvGet<{ id: string; data: string } | null>("phone_aha", null).catch(() => null);
  if (cached?.id === id) return cached;
  try {
    const mp3 = await synthesize(word, { voice, model: "eleven_multilingual_v2" });
    const v = { id, data: mp3.toString("base64") };
    await kvSet("phone_aha", v).catch(() => {});
    return v;
  } catch (e: any) {
    console.warn("[phone] aha:", e?.message ?? e);
    return null;
  }
}

/** Javobni ElevenLabs ovozida telefonga yuborish (xato bo'lsa telefon o'z ovozida o'qiydi) */
function finishTiming(rid: string) {
  const t = timingOf.get(rid);
  if (!t) return;
  timingOf.delete(rid);
  const { t0: _t0, ...rest } = t;
  timings.push(rest);
  while (timings.length > 20) timings.shift();
}

async function speak(from: Conn, rid: string, text: string) {
  const send = (o: unknown) => sendTo(conns.get(from.device.id) ?? from, o);
  const s0 = Date.now();
  try {
    const mp3 = await synthesize(text);
    send({ type: "speech", rid, mime: "audio/mpeg", data: mp3.toString("base64") });
    noteTiming(rid, { tts_ms: Date.now() - s0, tts: "ElevenLabs" });
    finishTiming(rid);
  } catch (e: any) {
    noteTiming(rid, { tts_ms: Date.now() - s0, tts: `xato: ${String(e?.message ?? e).slice(0, 80)}` });
    finishTiming(rid);
    console.warn("[phone] tts:", e?.message ?? e);
    const msg = String(e?.message ?? e);
    const quota = /quota_exceeded|exceeds your quota|credits remaining/i.test(msg);
    // limit tugagan — 6 soat ElevenLabs'ga so'rov yubormaymiz (keyin yana bir urinib ko'radi)
    if (quota) pauseTts(6 * 3600_000);
    // egasiga bir marta: nega ElevenLabs ovozi ishlamayapti
    if (quota && !ttsWarned && BOT) {
      ttsWarned = true;
      void BOT.api
        .sendMessage(
          OWNER,
          "🔊 ElevenLabs'da oylik kredit tugadi — telefon hozircha o'z ovozida o'qiydi.\n" +
            "Kredit yangilanganda (yoki tarifni oshirsangiz) ElevenLabs ovozi o'zi qaytadi. ARES 6 soatda bir tekshirib turadi.",
        )
        .catch(() => {});
    }
    if (!quota && !ttsWarned && BOT) {
      ttsWarned = true;
      void BOT.api
        .sendMessage(
          OWNER,
          `🔊 Telefonda ElevenLabs ovozi ishlamadi, telefon o'z ovozida o'qidi.\nXato: ${String(e?.message ?? e).slice(0, 300).replace(/[<>&]/g, "")}\n\n` +
            "Ko'pincha sabab: ElevenLabs API kalitida «Text to Speech» ruxsati yoqilmagan (elevenlabs.io → API Keys → kalitni tahrirlash → Text to Speech: Access).",
        )
        .catch(() => {});
    }
    send({ type: "speech", rid, error: String(e?.message ?? e).slice(0, 200) });
  }
}

// ---------------------------------------------------------------- yordamchilar
const tries = new Map<string, number[]>();
const ipOf = (req: import("node:http").IncomingMessage) => String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim();
const bearer = (req: import("node:http").IncomingMessage) => String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
async function readJson(req: import("node:http").IncomingMessage, max = 16 * 1024): Promise<any> {
  let size = 0;
  const parts: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new HttpError(413, "katta");
    parts.push(c as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString() || "{}");
  } catch {
    throw new HttpError(400, "json");
  }
}
const json = (res: import("node:http").ServerResponse, status: number, o: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(o));
};

export function startPhone(c: Core, bot: Bot, ownerId: number, onPaired?: (id: number, name: string, ip: string) => void, onOnline?: (id: number, name: string) => void) {
  void phoneDevices().catch(() => {});
  linkWake({
    send: (o) => online().filter((c) => sendTo(c, o) !== false).length,
    wokes: () => wokes.slice(-5),
    states: () => online().map((c) => ({ name: c.device.name, wake: c.info.wake_set as WakeState | undefined })),
  });
  BOT = bot;
  // eslatma vaqti kelganda — telefonda ham chiqsin
  onReminder((text) => online().forEach((c) => sendTo(c, { type: "remind", text: text.slice(0, 1000) })));
  core = c;
  OWNER = ownerId;

  externalRoute("POST", /^\/phone\/pair$/, async ({ req, res }) => {
    const ip = ipOf(req);
    const list = (tries.get(ip) ?? []).filter((t) => Date.now() - t < 10 * 60_000);
    tries.set(ip, list);
    if (list.length >= 8) return json(res, 429, { error: "Juda ko'p urinish — 10 daqiqadan keyin qayta urining" });
    const body = await readJson(req);
    const r = await redeem(String(body?.code ?? ""), String(body?.name ?? ""), typeof body?.info === "object" && body.info ? body.info : {});
    if (!r) {
      list.push(Date.now());
      audit("phone", "Telefon ulash rad etildi", { decision: "kalit noto'g'ri yoki eskirgan", detail: ip });
      return json(res, 401, { error: "Kalit noto'g'ri yoki eskirgan. Botda /ulash bilan yangisini oling." });
    }
    audit("phone", "Yangi telefon kodi to'g'ri, egasining tasdig'i kutilyapti", { target: String(body?.name ?? ""), decision: "kutilyapti", detail: ip });
    onPaired?.(r.id, String(body?.name ?? "Telefon"), ip);
    return json(res, 200, { token: r.token, id: r.id });
  });

  externalRoute("GET", /^\/phone\/app\/(version\.json|[0-9a-f]{64}\.apk)$/, async ({ req, res, params }) => {
    if (!(await byToken(bearer(req)))) return json(res, 401, { error: "token" });
    const app = await import("./app.js");
    try {
      if (params[0] === "version.json") return json(res, 200, await app.appMeta());
      await app.sendApp(params[0].slice(0, 64), req.headers.range, res);
    } catch (e: any) {
      if (!res.headersSent) json(res, 502, { error: String(e?.message ?? e).slice(0, 200) });
    }
  });

  externalRoute("GET", /^\/phone\/file\/([\w-]{16,})$/, async ({ req, res, params }) => {
    if (!(await byToken(bearer(req)))) return json(res, 401, { error: "token" });
    const f = outbox.get(params[0]);
    outbox.delete(params[0]);
    if (!f || f.exp < Date.now() || !fs.existsSync(f.file)) return json(res, 404, { error: "fayl yo'q" });
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": String(fs.statSync(f.file).size),
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      "cache-control": "no-store",
    });
    fs.createReadStream(f.file).pipe(res);
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 40 * 1024 * 1024 });
  wsRoute("/phone/ws", (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req)));
  wss.on("connection", (ws: WebSocket) => {
    let me: Conn | null = null;
    const authTimer = setTimeout(() => ws.close(4001, "auth"), 5000);
    ws.on("message", async (raw) => {
      let m: any;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!me) {
        if (m?.type !== "auth") return ws.close(4001, "auth");
        const dev = await byToken(String(m.token ?? ""));
        clearTimeout(authTimer);
        if (!dev) {
          ws.send(JSON.stringify({ type: "auth_failed", error: "Telefon uzilgan yoki token noto'g'ri — botda /ulash bilan qayta ulang" }));
          return ws.close(4003, "revoked");
        }
        const info = typeof m.info === "object" && m.info ? m.info : {};
        const enter = async () => {
          if (ws.readyState !== WebSocket.OPEN) return;
          const old = conns.get(dev.id);
          if (old && old.ws !== ws) old.ws.close(4000, "qayta ulanish");
          me = { ws, device: dev, info, since: Date.now(), alive: true };
          conns.set(dev.id, me);
          if (!known.some((k) => k.id === dev.id)) await phoneDevices();
          await sql(`UPDATE phone_devices SET last_seen=now(), info=$2 WHERE id=$1`, [dev.id, JSON.stringify(info)]).catch(() => {});
          ws.send(JSON.stringify({ type: "ready", name: dev.name, tts: ttsEnabled(), pre: true }));
          // telefonda «Aha» eskirgan bo'lsa — yangisini yuboramiz
          void ahaAudio().then((a) => {
            if (a && a.id !== String(m.aha ?? "") && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "aha", id: a.id, data: a.data }));
          });
          void emitEvent("result", "core", "core", `📱 Telefon ulandi: ${dev.name}`, undefined, undefined, { status: "ok" });
          devicesChanged();
          const w = await wakeSet().catch(() => null);
          if (w && w.rev > Number((info as any).wake_set?.rev ?? 0)) ws.send(JSON.stringify({ type: "wake_set", ...w }));
          onOnline?.(dev.id, dev.name);
        };
        if (!dev.approved) {
          ws.send(JSON.stringify({ type: "wait", text: "Botda yoki saytda «Ha, meniki» ni bosing" }));
          pendingConn.set(dev.id, { enter: () => void enter(), ws });
          return;
        }
        await enter();
        return;
      }
      // telefon qulfda: egasi ochguncha kutamiz (bir marta)
      if (m?.type === "hold" && typeof m.id === "string") {
        const w = waiting.get(m.id);
        if (w?.late) clearTimeout(w.timer), (w.timer = w.late()), (w.late = undefined);
        return;
      }
      if (m?.type === "result" && typeof m.id === "string") {
        const w = waiting.get(m.id);
        if (!w) return;
        waiting.delete(m.id);
        clearTimeout(w.timer);
        if (m.ok) w.resolve(m.data);
        else w.reject(new Error(String(m.error ?? "Telefonda xato").slice(0, 400)));
        return;
      }
      // gap to'xtadi, lekin tugagani hali aniq emas: matnga aylantirishni oldindan boshlaymiz (shu telefon, shu so'rov uchun)
      if (m?.type === "pre" && typeof m.rid === "string" && typeof m.audio === "string" && m.audio.length > 100) {
        const k = `${me.device.id}:${m.rid.slice(0, 20)}`;
        const p = transcribe(Buffer.from(m.audio, "base64"), "ares.wav", "audio/wav");
        p.catch(() => {});
        pres.set(k, p);
        setTimeout(() => pres.get(k) === p && pres.delete(k), 40_000).unref();
        return;
      }
      if (m?.type === "ask" && typeof m.rid === "string") {
        try {
          let text = String(m.text ?? "").trim();
          const early = m.pre === true ? pres.get(`${me.device.id}:${m.rid}`) : undefined;
          if (early) pres.delete(`${me.device.id}:${m.rid}`);
          if (!text && (early || (typeof m.audio === "string" && m.audio.length > 100))) {
            sendTo(me, { type: "status", rid: m.rid, text: "Eshitdim, tushunyapman…" });
            const s0 = Date.now();
            timingOf.set(m.rid, { at: new Date().toISOString(), t0: s0, text: "" });
            text = (await (early ?? transcribe(Buffer.from(m.audio, "base64"), `ares.${String(m.ext ?? "m4a").replace(/\W/g, "")}`, String(m.mime ?? "audio/mp4")))).trim();
            noteTiming(m.rid, { stt_ms: Date.now() - s0 });
            // qulfdagi telefonga aytilgan PIN: faqat o'sha telefonga qaytadi, saqlanmaydi, modelga bormaydi
            const pin = m.locked === true ? pinOf(text) : null;
            if (pin && (/(pin|parol|qulf|kod|och)/i.test(text) || quick(text)?.do === "unlock" || !text.replace(/[\d\s.,-]/g, ""))) {
              sendTo(me, { type: "pin", pin });
              text = quick(text)?.do === "unlock" || !/\p{L}{3}/u.test(text) ? "telefonni och" : hidePin(`qulf ${text}`).slice(5);
            }
            text = hidePin(text);
            if (m.wake) {
              if (isJunk(text)) return void (heardAs(me.device.id, "(bo'sh)"), timingOf.delete(m.rid), sendTo(me, { type: "drop", rid: m.rid }));
            }
            heardAs(me.device.id, text);
            sendTo(me, { type: "heard", rid: m.rid, text });
          }
          if (!text) return sendTo(me, { type: "reply", rid: m.rid, ok: false, again: true, text: "Eshitmadim, qaytaring.", say_local: "Eshitmadim, qaytaring" });
          text = hidePin(text);
          // oddiy buyruqni telefonning o'zi bajaradi; bajarib natijasini «done» bilan aytadi
          const failed = typeof m.failed === "string" ? hidePin(m.failed).slice(0, 200) : "";
          if (!failed && (me.info as any).local && typeof m.text !== "string" && (await tryLocal(me, m.rid, text))) return void timingOf.delete(m.rid);
          await ask(me, m.rid, text.slice(0, 4000), m.speak === true, m.locked === true, Boolean(m.wake), failed);
        } catch (e: any) {
          sendTo(me, { type: "reply", rid: m.rid, ok: false, text: `Xato: ${String(e?.message ?? e).slice(0, 200)}` });
        }
        return;
      }
      // «PIN'ni ayting» deb so'ralganda aytilgan javob
      if (m?.type === "pin" && typeof m.rid === "string" && typeof m.audio === "string") {
        const text = await transcribe(Buffer.from(m.audio, "base64"), "ares.wav", "audio/wav").catch(() => "");
        return sendTo(me, { type: "pin", rid: m.rid, pin: pinOf(text) ?? "" });
      }
      // iborani eshitdi: buyruq aytilguncha javob beradigan jarayon tayyor bo'lib turadi
      if (m?.type === "woke") {
        wokes.push({ at: Date.now(), dev: me.device.id, phrase: String(m.phrase || m.by || "tugma").slice(0, 20), p: Number(m.p) || 0 });
        if (wokes.length > 30) wokes.shift();
        return void core?.warmPhone({ extraSystem: channel(m.locked === true, Boolean(m.phrase)), approvalChatId: OWNER }, Date.now() - lastAskAt > 30 * 60_000 ? null : phoneSession);
      }
      if (m?.type === "cancel") {
        const ids = typeof m.rid === "string" ? [m.rid] : [...jobs.keys()];
        for (const id of ids) jobs.get(id)?.cancel();
        return sendTo(me, { type: "status", rid: m.rid ?? "", text: ids.length ? "To'xtatildi" : "Hozir bajarilayotgan ish yo'q" });
      }
      if (m?.type === "tried" && typeof m.rid === "string") return void tried.get(`${me.device.id}:${m.rid}`)?.(m.take === true);
      if (m?.type === "done" && typeof m.a === "string") {
        lastUsed = me.device.id;
        const q = hidePin(String(m.q ?? "")).slice(0, 400), a = m.a.slice(0, 400);
        ownerWords("phone", q);
        void emitEvent("notify", "core", "core", `📱 Telefonda: ${q.slice(0, 80)}`);
        await remember(OWNER, "egasi", `(telefonda) ${q}`).catch(() => {});
        await remember(OWNER, "ares", a).catch(() => {});
        return void audit("phone", "Telefonning o'zi bajardi", { decision: m.ok === false ? "bo'lmadi" : "bajarildi", detail: a.slice(0, 120) });
      }
      if (m?.type === "wake_state" && m.wake) return void (me.info = { ...me.info, wake_set: m.wake });
      if (m?.type === "approve_answer" && typeof m.id === "string") {
        if (fingers.get(m.id) !== me.device.id) return; // faqat shu telefonga yuborilgan so'rov
        audit("permission", "Telefonda barmoq izi", { decision: m.ok === true ? "tasdiqlandi" : "rad etildi", target: me.device.name });
        answerPending(m.id, m.ok === true);
        return;
      }
      // egasi ilovada «Telegram'ni ulash»ni bosdi: ilova raqami (hisob kaliti yoki sessiya emas) faqat tasdiqlangan telefonga beriladi
      if (m?.type === "tg_api") {
        audit("phone", "Telegram ilova raqami telefonga berildi", { target: me.device.name });
        return void sendTo(me, { type: "tg_api", id: Number(process.env.TG_API_ID) || 0, hash: process.env.TG_API_HASH ?? "" });
      }
      if (m?.type === "test_report" && typeof m.text === "string") return void bot.api.sendMessage(ownerId, m.text.slice(0, 3900)).catch(() => {});
      if (m?.type === "notif" && Array.isArray(m.items)) {
        const items = m.items
          .slice(0, 50)
          .filter((n: any) => n && typeof n.pkg === "string")
          .map((n: any) => cleanNotif({ ...n, app: String(n.app ?? ""), title: String(n.title ?? ""), text: String(n.text ?? "") }))
          .filter(Boolean) as any[];
        for (const n of items)
          await sql(`INSERT INTO phone_notifications (pkg, app, title, text, at) VALUES ($1,$2,$3,$4,coalesce(to_timestamp($5::double precision / 1000), now()))`, [
            String(n.pkg).slice(0, 120),
            String(n.app ?? "").slice(0, 80),
            String(n.title ?? "").slice(0, 300),
            String(n.text ?? "").slice(0, 2000),
            Number(n.at) || null,
          ]).catch(() => {});
      }
    });
    ws.on("pong", () => me && (me.alive = true));
    ws.on("close", () => {
      clearTimeout(authTimer);
      if (me && conns.get(me.device.id) === me) {
        const id0 = me.device.id;
        conns.delete(id0);
        for (const [id, w] of waiting) if (w.dev === id0) (clearTimeout(w.timer), w.reject(new Error("Telefon uzildi")), waiting.delete(id));
        void sql(`UPDATE phone_devices SET last_seen=now() WHERE id=$1`, [id0]).catch(() => {});
        devicesChanged();
      }
    });
    ws.on("error", () => {});
  });

  setInterval(() => {
    for (const c of conns.values()) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
      sendTo(c, { type: "ping", t: Date.now() });
    }
  }, 25_000).unref();
  // bildirishnomalar 14 kun saqlanadi
  setInterval(() => void sql(`DELETE FROM phone_notifications WHERE at < now() - interval '14 days'`).catch(() => {}), 6 * 3600_000).unref();
  console.log("📱 Telefon markazi tayyor (/phone/ws)");
}

export async function recentNotifications(o: { hours?: number; app?: string; limit?: number }) {
  return sql<{ app: string; pkg: string; title: string; text: string; at: Date }>(
    `SELECT app, pkg, title, text, at FROM phone_notifications
      WHERE at > now() - ($1::int * interval '1 hour') AND ($2::text IS NULL OR app ILIKE '%'||$2||'%' OR pkg ILIKE '%'||$2||'%')
      ORDER BY at DESC LIMIT $3`,
    [Math.min(168, Math.max(1, o.hours ?? 24)), o.app?.trim() || null, Math.min(300, o.limit ?? 80)]
  );
}
