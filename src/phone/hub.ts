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
import { remember, talkSince } from "../chat/context.js";
import { isStop, stopEverything } from "../life/stop.js";
import { cleanNotif, HIDDEN } from "../life/private.js";

type Core = { enqueue(prompt: string, sink: CoreSink): CoreJob; stopAll(keep?: boolean): number };
export type PhoneDevice = { id: number; name: string; info: Record<string, unknown> | null; last_seen: Date | null };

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
  const [r] = await sql<{ id: number }>(`INSERT INTO phone_devices (name, token_hash, info, last_seen) VALUES ($1,$2,$3,now()) RETURNING id`, [
    name.slice(0, 60) || "Telefon",
    hash(token),
    JSON.stringify(info ?? {}),
  ]);
  return { id: r.id, token };
}
async function byToken(token: string): Promise<PhoneDevice | null> {
  if (!token || token.length < 20) return null;
  const [r] = await sql<PhoneDevice & { revoked: boolean }>(`SELECT id, name, info, last_seen, revoked FROM phone_devices WHERE token_hash=$1`, [hash(token)]);
  return r && !r.revoked ? r : null;
}
export async function phoneDevices() {
  const list = await sql<PhoneDevice>(`SELECT id, name, info, last_seen FROM phone_devices WHERE NOT revoked ORDER BY id DESC`);
  return list.map((d) => ({ ...d, online: isOpen(conn) && conn!.device.id === d.id }));
}
export async function revokePhone(id: number) {
  await sql(`UPDATE phone_devices SET revoked=true WHERE id=$1`, [id]);
  if (conn?.device.id === id) conn.ws.close(4003, "revoked");
}

// ---------------------------------------------------------------- ulanish (bitta telefon — egasiniki)
type Conn = { ws: WebSocket; device: PhoneDevice; info: Record<string, unknown>; since: number; alive: boolean };
let conn: Conn | null = null;
const waiting = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
const isOpen = (c: Conn | null): c is Conn => Boolean(c && c.ws.readyState === WebSocket.OPEN);
export const phoneOnline = () => isOpen(conn);
export const phoneInfo = (): Record<string, unknown> | null =>
  isOpen(conn) ? { ...conn.info, name: conn.device.name, since: new Date(conn.since).toISOString(), voice_timings: phoneTimings() } : null;
const send = (o: unknown) => isOpen(conn) && conn.ws.send(JSON.stringify(o));

export function phoneCommand<T = any>(action: string, args: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
  if (!isOpen(conn)) return Promise.reject(new Error("Telefon ulanmagan (ARES ilovasi o'chiq yoki internet yo'q)"));
  const id = crypto.randomBytes(6).toString("hex");
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error("Telefon javob bermadi (vaqt tugadi)"));
    }, timeoutMs);
    waiting.set(id, { resolve, reject, timer });
    send({ type: "cmd", id, action, args });
  });
}

/** Telefondagi buyruqni bekor qilish */
export function phoneCancelAll(): string[] {
  const had = waiting.size > 0;
  if (isOpen(conn)) conn.ws.send(JSON.stringify({ type: "cancel" }));
  for (const [id, w] of waiting) (clearTimeout(w.timer), waiting.delete(id), w.reject(new Error("Egasi to'xtatdi")));
  return had && isOpen(conn) ? [conn.device.name] : [];
}

// ---------------------------------------------------------------- telefonga fayl (bir martalik havola)
const outbox = new Map<string, { file: string; name: string; exp: number }>();
export function offerPhoneFile(file: string, name = path.basename(file)) {
  for (const [k, v] of outbox) if (v.exp < Date.now()) outbox.delete(k);
  const id = crypto.randomBytes(16).toString("base64url");
  outbox.set(id, { file, name, exp: Date.now() + 15 * 60_000 });
  const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  send({ type: "file", id, name, size });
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

async function ask(rid: string, text: string, voice = false) {
  if (!core) return send({ type: "reply", rid, ok: false, text: "ARES hali tayyor emas" });
  if (isStop(text)) return send({ type: "reply", rid, ok: true, text: stopEverything(core, "telefon").text.replace(/\n.*$/s, ""), voice: false });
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
    extraSystem:
      "JAVOB KANALI: egasining TELEFONI (ARES ilovasi). Javob ovoz bilan o'qib beriladi va ekranda chiqadi — " +
      "qisqa, oddiy gaplar bilan yoz (1–4 gap), markdown, jadval, havola va emoji ishlatma. " +
      "MUHIM — BU BUYRUQ TELEFONDAN KELDI: «yoz», «xabar yubor», «och», «qo'ng'iroq», «ko'r», «tekshir» kabi barcha amallarni TELEFONDA, " +
      "mcp__phone__* tool'lari bilan bajar. KIMGADIR XABAR (Telegram/WhatsApp/SMS) — FAQAT mcp__phone__phone_message {to: kontakt nomi, text, app}: " +
      "u kontaktni telefonda o'zi topadi, username SO'RAMA. Qo'ng'iroq — mcp__phone__phone_call. " +
      "Musiqa — phone_media, ovoz — phone_volume, budilnik — phone_alarm, taymer — phone_timer, chiroq — phone_flashlight, yorqinlik — phone_brightness, " +
      "Wi-Fi/Bluetooth — phone_settings (oyna ochiladi), vaqtli eslatma — mcp__reminders__reminder_add. Boshqa ishlar — phone_open_app/phone_screen/phone_tap/phone_type. Kompyuter tool'larini (mcp__pc__*, jumladan mcp__pc__telegram_send) ISHLATMA — " +
      "faqat egasi aniq «kompyuterda / noutbukda» desa ishlat. Telefon ulanmagan bo'lsa — buni ayt, kompyuterga o'tib ketma. " +
      "Yuborish (xabar, «Отправить/Send/Yuborish» tugmasi) har doim telefonda egasining tasdig'idan o'tadi.",
    context: async () => {
      const from = talkSeen;
      talkSeen = Date.now();
      return { text: await talkSince(OWNER, from), tainted: false };
    },
    getSession: async () => phoneSession,
    saveSession: async (id) => void (phoneSession = id),
    onAgent: ({ agent, title, phase }) => {
      if (phase === "start" && agent !== "core") send({ type: "status", rid, text: title.slice(0, 80) });
    },
    onFile: async (f) => {
      try {
        offerPhoneFile(f.abs, f.name);
        return null;
      } catch (e: any) {
        return String(e?.message ?? e);
      }
    },
    onFinal: async (t, ok) => {
      if (ok) await remember(OWNER, "egasi", `(telefonda) ${text}`), await remember(OWNER, "ares", t), (talkSeen = Date.now());
      const say = voice && ok && ttsEnabled() ? speechText(t) : "";
      const tm = timingOf.get(rid);
      if (tm) tm.think_ms = Date.now() - tm.t0 - (tm.stt_ms ?? 0);
      if (tm && !say) (tm.tts = voice ? (ttsEnabled() ? "xato javob" : "ElevenLabs o'chiq/limit — telefon ovozi") : "ovoz o'chiq"), finishTiming(rid);
      // say_local — telefonning o'z ovozi uchun tayyor matn (raqamlar so'z bilan, uzunroq)
      send({ type: "reply", rid, ok, text: t.slice(0, 4000), voice: Boolean(say), say_local: speechText(t, 1200) });
      if (say) void speak(rid, say);
    },
    onError: async (m) => void send({ type: "reply", rid, ok: false, text: m.slice(0, 500) }),
  };
  if (!timingOf.has(rid)) timingOf.set(rid, { at: new Date().toISOString(), t0: Date.now(), text: text.slice(0, 60) });
  else noteTiming(rid, { text: text.slice(0, 60) });
  const shared = shareRun("telefon", text, sink);
  const job = shared.bind(core.enqueue(text, shared.sink));
  jobs.set(rid, job);
  void job.done.finally(() => jobs.delete(rid));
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

async function speak(rid: string, text: string) {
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

export function startPhone(c: Core, bot: Bot, ownerId: number) {
  BOT = bot;
  // eslatma vaqti kelganda — telefonda ham chiqsin
  onReminder((text) => send({ type: "remind", text: text.slice(0, 1000) }));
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
      return json(res, 401, { error: "Kalit noto'g'ri yoki eskirgan. Telegram'da /telefon bilan yangisini oling." });
    }
    audit("phone", "Telefon ulandi", { target: String(body?.name ?? ""), decision: "kalit to'g'ri", detail: ip });
    void bot.api.sendMessage(ownerId, `📱 Telefon ulandi: <b>${String(body?.name ?? "Telefon").replace(/[<>&]/g, "")}</b>\nEndi «ARES» deb gapirsangiz yoki ilovada yozsangiz, men bajaraman.`, { parse_mode: "HTML" }).catch(() => {});
    return json(res, 200, { token: r.token, id: r.id });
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
          ws.send(JSON.stringify({ type: "auth_failed", error: "Telefon uzilgan yoki token noto'g'ri — /telefon bilan qayta ulang" }));
          return ws.close(4003, "revoked");
        }
        const info = typeof m.info === "object" && m.info ? m.info : {};
        if (conn && conn.ws !== ws) conn.ws.close(4000, "qayta ulanish");
        me = { ws, device: dev, info, since: Date.now(), alive: true };
        conn = me;
        await sql(`UPDATE phone_devices SET last_seen=now(), info=$2 WHERE id=$1`, [dev.id, JSON.stringify(info)]).catch(() => {});
        ws.send(JSON.stringify({ type: "ready", name: dev.name, tts: ttsEnabled() }));
        // telefonda «Aha» eskirgan bo'lsa — yangisini yuboramiz
        void ahaAudio().then((a) => {
          if (a && a.id !== String(m.aha ?? "") && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "aha", id: a.id, data: a.data }));
        });
        void emitEvent("result", "core", "core", `📱 Telefon ulandi: ${dev.name}`, undefined, undefined, { status: "ok" });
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
      if (m?.type === "ask" && typeof m.rid === "string") {
        try {
          let text = String(m.text ?? "").trim();
          if (!text && typeof m.audio === "string" && m.audio.length > 100) {
            send({ type: "status", rid: m.rid, text: "Eshitdim, tushunyapman…" });
            const s0 = Date.now();
            timingOf.set(m.rid, { at: new Date().toISOString(), t0: s0, text: "" });
            text = (await transcribe(Buffer.from(m.audio, "base64"), `ares.${String(m.ext ?? "m4a").replace(/\W/g, "")}`, String(m.mime ?? "audio/mp4"))).trim();
            noteTiming(m.rid, { stt_ms: Date.now() - s0 });
            send({ type: "heard", rid: m.rid, text });
          }
          if (!text) return send({ type: "reply", rid: m.rid, ok: false, text: "Gapingizni eshitmadim. Qaytadan ayting." });
          await ask(m.rid, text.slice(0, 4000), m.speak === true);
        } catch (e: any) {
          send({ type: "reply", rid: m.rid, ok: false, text: `Xato: ${String(e?.message ?? e).slice(0, 200)}` });
        }
        return;
      }
      if (m?.type === "cancel") {
        const ids = typeof m.rid === "string" ? [m.rid] : [...jobs.keys()];
        for (const id of ids) jobs.get(id)?.cancel();
        return send({ type: "status", rid: m.rid ?? "", text: ids.length ? "To'xtatildi" : "Hozir bajarilayotgan ish yo'q" });
      }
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
      if (me && conn === me) {
        conn = null;
        for (const [id, w] of waiting) (clearTimeout(w.timer), w.reject(new Error("Telefon uzildi")), waiting.delete(id));
        void sql(`UPDATE phone_devices SET last_seen=now() WHERE id=$1`, [me.device.id]).catch(() => {});
      }
    });
    ws.on("error", () => {});
  });

  setInterval(() => {
    if (!conn) return;
    if (!conn.alive) return void conn.ws.terminate();
    conn.alive = false;
    conn.ws.ping();
    send({ type: "ping", t: Date.now() });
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
