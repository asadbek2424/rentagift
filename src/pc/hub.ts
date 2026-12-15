/**
 * Kompyuter agenti bilan aloqa markazi.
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
import { deviceByToken, redeemPairCode, touchDevice, type PcDevice } from "./store.js";

type Conn = { ws: WebSocket; device: PcDevice; info: Record<string, unknown>; since: number; alive: boolean };
let conn: Conn | null = null; // 1-bosqich: bitta faol kompyuter (oxirgi ulangani)
const waiting = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

export const pcOnline = () => Boolean(conn && conn.ws.readyState === WebSocket.OPEN);
export const pcInfo = (): (Record<string, unknown> & { device: string; id: number; since: string }) | null =>
  conn ? { ...conn.info, device: conn.device.name, id: conn.device.id, since: new Date(conn.since).toISOString() } : null;

/** Kompyuterga buyruq yuborib natijani kutish */
export function pcCommand<T = any>(action: string, args: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
  if (!conn || conn.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Kompyuter ulanmagan (ARES Agent o'chiq yoki internet yo'q)"));
  const id = crypto.randomBytes(6).toString("hex");
  const ws = conn.ws;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error("Kompyuter javob bermadi (vaqt tugadi)"));
    }, timeoutMs);
    waiting.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ type: "cmd", id, action, args }));
  });
}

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

export function registerPcHub(onChange: (online: boolean, device: string) => void) {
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
    audit("pc", "Yangi kompyuter ulandi", { target: String(body?.name ?? ""), decision: "kod to'g'ri", detail: ip });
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
        if (conn && conn.ws !== ws) conn.ws.close(4000, "boshqa ulanish");
        me = conn = { ws, device: dev, info, since: Date.now(), alive: true };
        await touchDevice(dev.id, info).catch(() => {});
        ws.send(JSON.stringify({ type: "ready", name: dev.name }));
        void emitEvent("result", "computer", "core", `💻 Kompyuter ulandi: ${dev.name}`, undefined, `pc:${dev.id}`, { status: "ok" });
        onChange(true, dev.name);
        return;
      }
      if (m?.type === "result" && typeof m.id === "string") {
        const w = waiting.get(m.id);
        if (!w) return;
        waiting.delete(m.id);
        clearTimeout(w.timer);
        if (m.ok) w.resolve(m.data);
        else w.reject(new Error(String(m.error ?? "Kompyuterda xato").slice(0, 400)));
      }
    });
    ws.on("pong", () => me && (me.alive = true));
    ws.on("close", () => {
      clearTimeout(authTimer);
      if (me && conn === me) {
        conn = null;
        for (const [id, w] of waiting) (clearTimeout(w.timer), w.reject(new Error("Kompyuter uzildi")), waiting.delete(id));
        void touchDevice(me.device.id).catch(() => {});
        onChange(false, me.device.name);
      }
    });
    ws.on("error", () => {});
  });

  // jonlilik tekshiruvi
  setInterval(() => {
    if (!conn) return;
    if (!conn.alive) return conn.ws.terminate();
    conn.alive = false;
    conn.ws.ping();
  }, 25_000).unref();
}

/** Qurilma uzilganda (revoke) — faol ulanishni ham yopish */
export function dropDevice(id: number) {
  if (conn?.device.id === id) conn.ws.close(4003, "revoked");
}
