/**
 * Kompyuter agenti bilan aloqa markazi.
 * Bir nechta kompyuter (uy, noutbuk…) bir vaqtda ulanadi; buyruq nom bo'yicha yoki ⭐ asosiysiga boradi.
 *   POST /pc/pair      { code, name, info } → { token }   (Telegram'dagi bir martalik kod bilan)
 *   WS   /pc/ws        agent ulanadi; birinchi xabar { type:"auth", token } — 5 s ichida
 *   GET  /pc/file/:id  ARES'dan kompyuterga fayl (qurilma tokeni bilan, bir martalik)
 *
 * Buyruq: server → { type:"cmd", id, action, args } ; javob: agent → { type:"result", id, ok, data | error }
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { externalRoute, HttpError, wsRoute } from "../server.js";
import { audit } from "../security/audit.js";
import { emitEvent } from "../events.js";
import { kvGet, kvSet } from "../db.js";
import { deviceByToken, listDevices, redeemPairCode, touchDevice, type PcDevice, type Rules } from "./store.js";
import { deviceCmd, devicesChanged, keyOf } from "../devices/log.js";
import { NeedRule, Offline } from "../devices/offline.js";

type Conn = { ws: WebSocket; device: PcDevice; info: Record<string, unknown>; since: number; alive: boolean };
/** Bir nechta kompyuter bir vaqtda ulanishi mumkin (uy, noutbuk…) — qurilma id → ulanish */
const conns = new Map<number, Conn>();
const waiting = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; dev: number }>();
let defaultId: number | null = null; // ⭐ asosiy kompyuter (nom aytilmasa)
let known: PcDevice[] = []; // nomlar (oflayn ham) — xato xabarlari va matndan aniqlash uchun

export async function refreshDevices() {
  known = await listDevices().catch(() => known);
  const d = Number(await kvGet<string | null>("pc_default", null).catch(() => null));
  defaultId = d && known.some((k) => k.id === d) ? d : (known.at(-1)?.id ?? null); // bo'lmasa — birinchi ulangani
}
export const defaultDeviceId = () => defaultId;
export async function setDefaultDevice(id: number) {
  await kvSet("pc_default", String(id));
  defaultId = id;
}

const isOpen = (c?: Conn | null): c is Conn => Boolean(c && c.ws.readyState === WebSocket.OPEN);
const onlineConns = () => [...conns.values()].filter(isOpen);

// ---------------------------------------------------------------- nom bo'yicha topish ("uydagi", "noutbukimda", "Noutbuk")
const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/[ʻʼ‘’`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
const SUFFIX = "(?:imdagi|imda|imga|imni|imning|dagi|da|ga|ni|ning|im|i|dan|imdan)?";
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function nameRe(name: string) {
  const n = norm(name);
  // qisqa nomlar ("Uy") oddiy so'z bo'lib ham kelishi mumkin — faqat joy qo'shimchasi bilan: "uyda", "uydagi"
  const suf = n.length <= 3 ? "(?:dagi|da|imdagi|imda|dagisi)" : SUFFIX;
  return new RegExp(`(^|[^\\p{L}'])${esc(n)}${suf}(?![\\p{L}'])`, "u");
}
/** Matnda tilga olingan kompyuter (eng uzun nom ustun) */
export function deviceFromText(text: string): PcDevice | null {
  const t = norm(text);
  const hits = known.filter((d) => d.name && nameRe(d.name).test(t));
  return hits.sort((a, b) => b.name.length - a.name.length)[0] ?? null;
}
/** "Noutbuk", "#3", "noutbukda", "DESKTOP-AB12" → qurilma */
export function findDevice(q: string): PcDevice | null {
  const t = norm(q).replace(/^#/, "");
  if (/^\d+$/.test(t)) return known.find((d) => d.id === Number(t)) ?? null;
  return (
    known.find((d) => norm(d.name) === t) ??
    known.find((d) => norm(String(d.info?.host ?? "")) === t) ??
    deviceFromText(q) ??
    known.find((d) => norm(d.name).startsWith(t) && t.length >= 2) ??
    null
  );
}

/** Buyruq qaysi kompyuterga: nom berilgan bo'lsa — o'sha; bo'lmasa ⭐ asosiysi (onlayn bo'lsa) yoki yagona onlayn */
function pick(device?: string | null): Conn {
  const on = onlineConns();
  if (device && device.trim()) {
    const d = findDevice(device);
    if (!d) throw new Error(`«${device}» nomli kompyuter yo'q. Ulanganlar: ${known.map((k) => k.name).join(", ") || "—"}`);
    const c = conns.get(d.id);
    if (!isOpen(c)) throw new Offline(keyOf("pc", d.id), d.name);
    return c;
  }
  if (!on.length) {
    const d = known.find((k) => k.id === defaultId) ?? known[0];
    if (d) throw new Offline(keyOf("pc", d.id), d.name);
    throw new Error("Hali kompyuter ulanmagan. Botda /ulash");
  }
  const def = defaultId != null ? conns.get(defaultId) : null;
  if (isOpen(def)) return def;
  if (on.length === 1) return on[0];
  throw new Error(`Bir nechta kompyuter onlayn: ${on.map((c) => c.device.name).join(", ")} — qaysi birida? (nomini ayting)`);
}

export const pcOnline = (device?: string | null) => {
  if (!device) return onlineConns().length > 0;
  try {
    pick(device);
    return true;
  } catch {
    return false;
  }
};
type Info = Record<string, unknown> & { device: string; id: number; since: string; default: boolean };
const infoOf = (c: Conn): Info => ({
  ...c.info,
  device: c.device.name,
  id: c.device.id,
  since: new Date(c.since).toISOString(),
  default: c.device.id === defaultId,
  ...(updateStuck(c) ? { update_note: `Agent ${String(c.info?.agent)} da qolib ketdi (yangilanish o'tmadi) — kompyuterda ares-agent.exe ni yangisiga almashtirish kerak` } : {}),
});
/** Buyruq boradigan kompyuter ma'lumoti (yo'q/aniq emas bo'lsa null) */
export const pcInfo = (device?: string | null): Info | null => {
  try {
    return infoOf(pick(device));
  } catch {
    return null;
  }
};
/** Barcha kompyuterlar holati */
export function pcDevices() {
  return known.map((d) => {
    const c = conns.get(d.id);
    return { id: d.id, name: d.name, online: isOpen(c), default: d.id === defaultId, last_seen: d.last_seen, rules: d.rules, info: isOpen(c) ? c.info : d.info ?? {} };
  });
}

/** Kompyuterga buyruq yuborib natijani kutish */
/** Eng yangi agent versiyasi (pc-agent/agent.cjs VERSION bilan bir xil bo'lsin) */
export const AGENT_LATEST = "1.8.0";
const verNum = (v: string) => v.split(".").reduce((a, x) => a * 1000 + (Number(x) || 0), 0);

const lastUpdateAsk = new Map<number, number>();
/** Eski agentni darhol yangilashga undaydi (foydalanuvchi yangi funksiyani chaqirganda). Online va AGENT_LATEST'dan past bo'lsa — true. */
export function requestAgentUpdate(device?: string | null): { updating: boolean; from?: string } {
  let c: Conn;
  try {
    c = pick(device);
  } catch {
    return { updating: false };
  }
  const v = String(c.info?.agent ?? "0");
  if (verNum(v) < verNum("1.3.0") || verNum(v) >= verNum(AGENT_LATEST)) return { updating: false };
  if (Date.now() - (lastUpdateAsk.get(c.device.id) ?? 0) < 60_000) return { updating: true, from: v };
  lastUpdateAsk.set(c.device.id, Date.now());
  sendUpdate(c, true);
  return { updating: true, from: v };
}

/**
 * Yangilanish buyrug'i agentni qayta ishga tushiradi — shuning uchun:
 *  - kompyuterda buyruq bajarilayotgan paytda HECH QACHON yuborilmaydi (aks holda u «uzildi» bilan tugaydi);
 *  - agent shu eski versiyada qolib ketsa (yangilanish o'tmagan), har ulanishda qayta-qayta so'ralmaydi:
 *    15 daqiqa, 15 daqiqa, keyin 6 soatda bir marta. Aks holda ulanish → yangilash → qayta ishga tushish halqasi bo'ladi.
 */
const updateTries = new Map<number, { from: string; at: number; tries: number }>();
const busy = (devId: number) => [...waiting.values()].some((w) => w.dev === devId);
function sendUpdate(c: Conn, manual = false): boolean {
  const v = String(c.info?.agent ?? "0");
  if (verNum(v) < verNum("1.3.0") || verNum(v) >= verNum(AGENT_LATEST)) return false;
  if (busy(c.device.id) || c.ws.readyState !== c.ws.OPEN) return false;
  const u = updateTries.get(c.device.id);
  const same = u && u.from === v;
  if (same && !manual) {
    const gap = u.tries >= 3 ? 6 * 3600_000 : 15 * 60_000;
    if (Date.now() - u.at < gap) return false;
  }
  const tries = same ? u.tries + 1 : 1;
  updateTries.set(c.device.id, { from: v, at: Date.now(), tries });
  if (tries === 3)
    audit("pc", "Agent yangilanmayapti", { target: c.device.name, decision: `${v} → ${AGENT_LATEST} 3 marta o'tmadi`, detail: "endi 6 soatda bir so'raladi; ares-agent.exe ni qo'lda yangilash kerak bo'lishi mumkin" });
  c.ws.send(JSON.stringify({ type: "cmd", id: `up${Date.now().toString(36)}`, action: "update", args: {} }));
  return true;
}
/** Agent eski versiyada qolib ketganmi (yangilanish 2+ marta o'tmagan) */
const updateStuck = (c: Conn) => {
  const u = updateTries.get(c.device.id);
  return Boolean(u && u.tries >= 2 && u.from === String(c.info?.agent ?? "0"));
};
/** Bir xil kompyuterning eski ulanishi hali tirikmi — ping yuborib pong kutamiz */
function probe(ws: WebSocket, ms = 4000): Promise<boolean> {
  if (ws.readyState !== ws.OPEN) return Promise.resolve(false);
  return new Promise((resolve) => {
    const t = setTimeout(() => (ws.off("pong", ok), resolve(false)), ms);
    const ok = () => (clearTimeout(t), resolve(true));
    ws.once("pong", ok);
    try {
      ws.ping();
    } catch {
      clearTimeout(t);
      resolve(false);
    }
  });
}

export function pcCommand<T = any>(action: string, args: Record<string, unknown> = {}, timeoutMs = 30_000, device?: string | null): Promise<T> {
  let c: Conn;
  try {
    c = pick(device);
  } catch (e) {
    return Promise.reject(e);
  }
  const id = crypto.randomBytes(6).toString("hex");
  const log = deviceCmd("pc", c.device.id, action, args);
  return new Promise<T>((ok, no) => {
    const resolve = (v: T) => (log(true), ok(v));
    const reject = (e: Error) => (log(false, e instanceof NeedRule ? "RUXSAT_" : e.message), no(e));
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error(`«${c.device.name}» javob bermadi (vaqt tugadi)`));
    }, timeoutMs);
    waiting.set(id, { resolve, reject, timer, dev: c.device.id });
    c.ws.send(JSON.stringify({ type: "cmd", id, action, args }));
  });
}
/** Bitta (yoki hamma) kompyuterdagi buyruqni bekor qilish. Bajarilayotgani bo'lgan kompyuterlar nomi qaytadi */
export function pcCancelAll(only?: number): string[] {
  const busyDevs = new Set([...waiting.values()].map((w) => w.dev).filter((d) => !only || d === only));
  for (const c of onlineConns()) if (!only || c.device.id === only) c.ws.send(JSON.stringify({ type: "cancel" }));
  for (const [id, w] of waiting) if (!only || w.dev === only) (clearTimeout(w.timer), waiting.delete(id), w.reject(new Error("Egasi to'xtatdi")));
  return onlineConns().filter((c) => busyDevs.has(c.device.id)).map((c) => c.device.name);
}
/** Buyruq qaysi kompyuterga borishini oldindan bilish (xabarlar uchun) */
export const pcTargetName = (device?: string | null) => {
  try {
    return pick(device).device.name;
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------- kompyuterga yuboriladigan fayllar (bir martalik)
const outbox = new Map<string, { file: string; name: string; exp: number }>();
export function offerFile(file: string, name = path.basename(file)): string {
  for (const [k, v] of outbox) if (v.exp < Date.now()) outbox.delete(k);
  const id = crypto.randomBytes(16).toString("base64url");
  outbox.set(id, { file, name, exp: Date.now() + 10 * 60_000 });
  return id;
}

// ---------------------------------------------------------------- ulash urinishlari cheklovi
const tries = new Map<string, number[]>();
function limited(ip: string) {
  const now = Date.now();
  const list = (tries.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
  tries.set(ip, list);
  return list.length >= 8;
}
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

/** Papka va ilova qoidalari kompyuterga: u yerda ham saqlanadi va tekshiriladi */
export function sendRules(id: number, rules: Rules | null) {
  const c = conns.get(id);
  if (isOpen(c)) c.ws.send(JSON.stringify({ type: "policy", folders: rules?.folders ?? null, apps: rules?.apps ?? null }));
}
/** Tasdiq kutayotgan ulanishlar: egasi «Ha, meniki» desa davom etadi */
const pendingConn = new Map<number, { enter: () => void; ws: WebSocket }>();
export const pcApproved = (id: number) => (pendingConn.get(id)?.enter(), pendingConn.delete(id));

export function registerPcHub(onChange: (online: boolean, device: string, id: number) => void, onPaired?: (id: number, name: string, ip: string) => void) {
  void refreshDevices();
  externalRoute("POST", /^\/pc\/pair$/, async ({ req, res }) => {
    const ip = ipOf(req);
    if (limited(ip)) return json(res, 429, { error: "Juda ko'p urinish — 10 daqiqadan keyin qayta urining" });
    const body = await readJson(req);
    const r = await redeemPairCode(String(body?.code ?? ""), String(body?.name ?? ""), typeof body?.info === "object" && body.info ? body.info : {});
    if (!r) {
      tries.get(ip)!.push(Date.now());
      audit("pc", "Kompyuter ulash rad etildi", { decision: "kod noto'g'ri yoki eskirgan", detail: ip });
      return json(res, 401, { error: "Kod noto'g'ri yoki eskirgan. Telegram'da /kompyuter → «Yangi kompyuter ulash» bilan yangisini oling." });
    }
    audit("pc", "Yangi kompyuter kodi to'g'ri, egasining tasdig'i kutilyapti", { target: String(body?.name ?? ""), decision: "kutilyapti", detail: ip });
    await refreshDevices();
    onPaired?.(r.id, String(body?.name ?? "Kompyuter"), ip);
    return json(res, 200, { token: r.token, id: r.id });
  });

  externalRoute("GET", /^\/pc\/file\/([\w-]{16,})$/, async ({ req, res, params }) => {
    const dev = await deviceByToken(bearer(req));
    if (!dev) return json(res, 401, { error: "token" });
    const f = outbox.get(params[0]);
    outbox.delete(params[0]);
    if (!f || f.exp < Date.now() || !fs.existsSync(f.file)) return json(res, 404, { error: "fayl yo'q" });
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(fs.statSync(f.file).size), "cache-control": "no-store" });
    fs.createReadStream(f.file).pipe(res);
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 40 * 1024 * 1024 });
  wsRoute("/pc/ws", (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req)));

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
        const dev = await deviceByToken(String(m.token ?? ""));
        clearTimeout(authTimer);
        if (!dev) {
          ws.send(JSON.stringify({ type: "auth_failed", error: "Bu kompyuter uzilgan yoki token noto'g'ri — qayta ulang" }));
          return ws.close(4003, "revoked");
        }
        const info = typeof m.info === "object" && m.info ? m.info : {};
        const enter = async () => {
          if (ws.readyState !== ws.OPEN) return;
          // Xuddi shu kompyuterning eski ulanishi bor. Ikki holat:
          //  1) eski ulanish o'lik (Wi-Fi almashdi, uxlab uyg'ondi) — uni yopib, yangisini olamiz;
          //  2) eski ulanish TIRIK — demak kompyuterda agent IKKI nusxada ishlayapti (masalan, admin rejim + qo'lda ochilgan).
          //     Ular bir-birini navbat bilan itarib, bajarilayotgan buyruqlarni «uzildi» bilan uzib yuborardi.
          //     Endi ishlab turganini qoldiramiz, yangisini rad etamiz (1.7.1+ agent bunda o'zi yopiladi).
          const old = conns.get(dev.id);
          if (old && old.ws !== ws) {
            if (await probe(old.ws)) {
              clearTimeout(authTimer);
              audit("pc", "Takroriy agent rad etildi", { target: dev.name, decision: "shu kompyuterda ARES Agent allaqachon ishlayapti", detail: String(info.agent ?? "") });
              return ws.close(4000, "takror");
            }
            old.ws.close(4000, "qayta ulanish");
          }
          me = { ws, device: dev, info, since: Date.now(), alive: true };
          conns.set(dev.id, me);
          if (!known.some((k) => k.id === dev.id)) await refreshDevices();
          await touchDevice(dev.id, info).catch(() => {});
          ws.send(JSON.stringify({ type: "ready", name: dev.name }));
          sendRules(dev.id, dev.rules);
          devicesChanged();
          void emitEvent("result", "pc", "core", `💻 Kompyuter ulandi: ${dev.name}`, undefined, `int:pc:${dev.id}`, { status: "ok" });
          onChange(true, dev.name, dev.id);
          // eski agent (1.3.0+ o'zi yangilana oladi) — yangi versiyaga o'tkazamiz (cheklov bilan — sendUpdate'ga qarang)
          sendUpdate(me);
        };
        if (!dev.approved) {
          // kod to'g'ri, lekin egasi hali «Ha, meniki» demagan: buyruq ham, ma'lumot ham berilmaydi
          ws.send(JSON.stringify({ type: "wait", text: "Telegram botda yoki saytda «Ha, meniki» ni bosing." }));
          pendingConn.set(dev.id, { enter: () => void enter(), ws });
          return;
        }
        await enter();
        return;
      }
      if (m?.type === "info" && m.info && typeof m.info === "object") {
        me.info = { ...me.info, ...m.info };
        void touchDevice(me.device.id, me.info).catch(() => {});
        return devicesChanged();
      }
      if (m?.type === "result" && typeof m.id === "string") {
        const w = waiting.get(m.id);
        if (!w) return;
        waiting.delete(m.id);
        clearTimeout(w.timer);
        if (m.ok) w.resolve(m.data);
        else {
          const need = /^RUXSAT_(PAPKA|ILOVA)\|([\s\S]+)$/.exec(String(m.error ?? ""));
          w.reject(need ? new NeedRule(me.device.id, need[1] as "PAPKA" | "ILOVA", need[2].slice(0, 300)) : new Error(String(m.error ?? "Kompyuterda xato").slice(0, 400)));
        }
      }
    });
    ws.on("pong", () => me && (me.alive = true));
    ws.on("close", () => {
      clearTimeout(authTimer);
      if (me && conns.get(me.device.id) === me) {
        conns.delete(me.device.id);
        for (const [id, w] of waiting) if (w.dev === me.device.id) (clearTimeout(w.timer), w.reject(new Error(`«${me.device.name}» uzildi`)), waiting.delete(id));
        void touchDevice(me.device.id).catch(() => {});
        onChange(false, me.device.name, me.device.id);
        devicesChanged();
      }
    });
    ws.on("error", () => {});
  });

  // Eski agentlarni yangilash: yangi exe GitHub'da deploy'dan 2–3 daqiqa keyin paydo bo'ladi —
  // ulanish paytidagi so'rov "eng yangi" deb qaytishi mumkin. Shuning uchun har 3 daqiqada qayta so'raymiz.
  setInterval(() => {
    for (const c of conns.values()) sendUpdate(c);
  }, 3 * 60_000).unref();

  // jonlilik tekshiruvi
  setInterval(() => {
    for (const c of conns.values()) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
      // ilova darajasidagi "yurak urishi": agent 1.3.2+ shundan aloqa tirikligini biladi (jim uzilsa qayta ulanadi)
      if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify({ type: "ping", t: Date.now() }));
    }
  }, 25_000).unref();
}

/** Qurilma uzilganda (revoke) — faol ulanishni ham yopish */
export function dropDevice(id: number) {
  conns.get(id)?.ws.close(4003, "revoked");
  pendingConn.get(id)?.ws.close(4003, "revoked");
  pendingConn.delete(id);
  void refreshDevices().then(devicesChanged);
}
/** Nom o'zgarganda faol ulanishdagi nomni ham yangilash */
export async function renamedDevice(id: number, name: string) {
  const c = conns.get(id);
  if (c) c.device = { ...c.device, name };
  await refreshDevices();
}
