import { audit } from "./security/audit.js";
import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { WebSocketServer, WebSocket } from "ws";
import { bus, snapshot, type AresEvent, type SceneEvent } from "./events.js";
import {
  clearCookie,
  clientIp,
  codeRequestAllowed,
  consumeLoginCode,
  consumeLoginLink,
  createLoginCode,
  checkPassword,
  passStep,
  stepNeed,
  stepCookie,
  STEP_COOKIE,
  passwordLocked,
  passwordSet,
  recordPasswordFail,
  isAuthed,
  isRateLimited,
  readCookie,
  recordFail,
  revokeSession,
  sameOrigin,
  sessionCookie,
} from "./auth.js";

/**
 * ARES dashboard serveri (Railway PORT):
 *   GET  /auth?t=…       → bir martalik havola → sessiya cookie → /
 *   GET  /               → 3D dashboard (sahifaning o'zida ma'lumot yo'q; login bo'lmasa kirish ekrani)
 *   GET  /api/*          → faqat sessiya bilan
 *   POST /api/*          → sessiya + Origin tekshiruvi + JSON
 *   WS   /ws             → sessiya + Origin tekshiruvi
 */

const DIST = path.resolve(process.env.DASHBOARD_DIST ?? "dashboard/dist");
const STARTED = Date.now();
export const serverStartedAt = STARTED;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; " +
    "connect-src 'self' wss: ws:; worker-src 'self' blob:; font-src 'self' data:; object-src 'none'; " +
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "permissions-policy": "camera=(), microphone=(self), geolocation=(), payment=()", // mikrofon — faqat o'z saytimiz (chat ovozli xabari)
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
};

/** Kirish kodini egasiga yetkazuvchi (index.ts o'rnatadi — Telegram) */
type CodeSender = (code: string, from: { ip: string; ua: string }) => Promise<void>;
let codeSender: CodeSender | null = null;
export function setCodeSender(fn: CodeSender) {
  codeSender = fn;
}
/** Vaqtinchalik ochiq fayl havolasi (masalan, Instagram rasmni yuklab olishi uchun): /pub/<tasodifiy token> */
const publicFiles = new Map<string, { file: string; exp: number }>();
export function sharePublicFile(file: string, ttlMs: number): string | null {
  const base = publicBase();
  if (!base) return null;
  const t = crypto.randomBytes(24).toString("base64url");
  publicFiles.set(t, { file, exp: Date.now() + ttlMs });
  return `${base}/pub/${t}/${encodeURIComponent(path.basename(file))}`;
}

/** GitHub webhook (xom tana — HMAC tekshiruvi uchun) */
type GhHook = (raw: Buffer, headers: http.IncomingHttpHeaders) => Promise<number>;
let ghHook: GhHook | null = null;
export function setGithubWebhook(fn: GhHook) {
  ghHook = fn;
}

/** Kirish hodisalari haqida egasiga xabar (index.ts o'rnatadi — Telegram) */
type AuthNotifier = (kind: "login" | "fail" | "locked", from: { ip: string; ua: string }) => Promise<void>;
let authNotifier: AuthNotifier | null = null;
export function setAuthNotifier(fn: AuthNotifier) {
  authNotifier = fn;
}
export const publicBase = () =>
  (process.env.PUBLIC_URL ?? (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "")).replace(/\/$/, "") || null;

export function dashboardUrl(loginToken: string): string | null {
  const base =
    process.env.PUBLIC_URL ??
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : null);
  return base ? `${base.replace(/\/$/, "")}/auth?t=${loginToken}` : null;
}

// ---------- API marshrutlari (boshqa modullar qo'shadi) ----------
type Handler = (ctx: { req: http.IncomingMessage; params: string[]; body: any; query: URLSearchParams }) => Promise<unknown>;
const routes: { method: "GET" | "POST"; re: RegExp; h: Handler }[] = [];
export function api(method: "GET" | "POST", re: RegExp, h: Handler) {
  routes.push({ method, re, h });
}
/** Xom (stream) marshrut: fayl yuklash/yuborish. Sessiya + (POST uchun) Origin tekshiruvi baribir ishlaydi. */
type RawHandler = (ctx: { req: http.IncomingMessage; res: http.ServerResponse; params: string[]; query: URLSearchParams }) => Promise<unknown>;
const rawRoutes: { method: "GET" | "POST"; re: RegExp; h: RawHandler }[] = [];
export function apiRaw(method: "GET" | "POST", re: RegExp, h: RawHandler) {
  rawRoutes.push({ method, re, h });
}
/**
 * Sessiyasiz TASHQI marshrut (cookie emas — o'z tokeni bilan himoyalangan bo'lishi SHART).
 * Masalan: kompyuter agenti (/pc/…) — qurilma tokeni bilan.
 */
const externalRoutes: { method: "GET" | "POST"; re: RegExp; h: RawHandler }[] = [];
export function externalRoute(method: "GET" | "POST", re: RegExp, h: RawHandler) {
  externalRoutes.push({ method, re, h });
}
/** Qo'shimcha WebSocket yo'li (o'z autentifikatsiyasi bilan), masalan /pc/ws */
type UpgradeHandler = (req: http.IncomingMessage, socket: import("node:stream").Duplex, head: Buffer) => void;
const wsRoutes = new Map<string, UpgradeHandler>();
export function wsRoute(pathname: string, h: UpgradeHandler) {
  wsRoutes.set(pathname, h);
}
/** Sessiyasiz sahifa (masalan, OAuth qaytishi — o'zi state bilan himoyalangan bo'lishi SHART). */
const pages = new Map<string, RawHandler>();
export function page(method: "GET", pathname: string, h: RawHandler) {
  pages.set(`${method} ${pathname}`, h);
}
export class HttpError extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

function send(res: http.ServerResponse, status: number, body: string, type = "application/json", extra: Record<string, string> = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, "content-type": type, "cache-control": "no-store", ...extra });
  res.end(body);
}

async function readJson(req: http.IncomingMessage): Promise<any> {
  if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "json kerak");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 64 * 1024) throw new HttpError(413, "juda katta");
    chunks.push(c as Buffer);
  }
  try {
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
  } catch {
    throw new HttpError(400, "noto'g'ri json");
  }
}

/** Ikkala bosqich ham o'tildi */
function entered(req: http.IncomingMessage, res: http.ServerResponse, r: { session: string; temp: boolean }) {
  const ua = String(req.headers["user-agent"] ?? "");
  audit("auth", "Dashboard'ga kirildi", { decision: "muvaffaqiyatli", detail: `${clientIp(req)} · ${ua.slice(0, 120)}` });
  void authNotifier?.("login", { ip: clientIp(req), ua: r.temp ? `🔒 ${ua}` : ua });
  res.setHeader("set-cookie", [sessionCookie(r.session, r.temp), stepCookie(null)]);
  return send(res, 200, JSON.stringify({ ok: true }));
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse) {
  const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  let file = path.resolve(DIST, "." + path.posix.normalize(urlPath));
  if (!file.startsWith(DIST + path.sep) && file !== DIST) return send(res, 403, "", "text/plain");
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
  if (!fs.existsSync(file)) return send(res, 200, "ARES ishlayapti. Dashboard build qilinmagan.", "text/plain; charset=utf-8");
  const ext = path.extname(file);
  // yangilanishdan keyin eski sahifa so'ragan yo'q fayl o'rniga bosh sahifa berilmasin
  if (ext === ".html" && /^\/(assets|miya)\/.+\.\w+$/.test(urlPath)) return send(res, 404, "", "text/plain");
  const headers = {
    ...SECURITY_HEADERS,
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
  };
  if (PACK.has(ext)) return void sendPacked(req, res, file, headers).catch(() => (res.headersSent ? res.destroy() : send(res, 500, "", "text/plain")));
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

/** Matnli fayllar siqib yuboriladi (miya 2,7 MB → ~1 MB). Brotli server yonganda fonda tayyorlanadi, unga qadar gzip */
const PACK = new Set([".js", ".css", ".html", ".svg", ".json"]);
const packed = new Map<string, { br?: Buffer; gz?: Promise<Buffer> }>();
const gzip = promisify(zlib.gzip), brotli = promisify(zlib.brotliCompress);
const slot = (f: string) => packed.get(f) ?? (packed.set(f, {}), packed.get(f)!);
async function warmStatic() {
  const list = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of fs.existsSync(DIST) ? list(DIST) : []) if (PACK.has(path.extname(f))) slot(f).br = await brotli(await fs.promises.readFile(f), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 10 } });
}
async function sendPacked(req: http.IncomingMessage, res: http.ServerResponse, file: string, headers: Record<string, string>) {
  const raw = await fs.promises.readFile(file);
  const accept = String(req.headers["accept-encoding"] ?? "");
  const s = slot(file);
  let body: Buffer = raw, enc = "";
  if (s.br && /\bbr\b/.test(accept)) (body = s.br), (enc = "br");
  else if (/\bgzip\b/.test(accept)) (body = await (s.gz ??= gzip(raw) as Promise<Buffer>)), (enc = "gzip");
  res.writeHead(200, { ...headers, vary: "accept-encoding", "x-raw-size": String(raw.length), "content-length": String(body.length), ...(enc ? { "content-encoding": enc } : {}) });
  res.end(body);
}

const loginPage = (msg: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ARES</title>` +
  `<body style="background:#02030a;color:#e8f1ff;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0">` +
  `<div style="text-align:center;max-width:360px"><h2 style="letter-spacing:.3em">ARES</h2><p>${msg}</p>` +
  `<p style="color:#8b9bb8">Telegram botga <b>/dashboard</b> yozing — yangi bir martalik havola keladi.</p></div>`;

export function startServer() {
  const port = Number(process.env.PORT ?? 8080);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://x");
      const p = url.pathname;

      if (p === "/health") return send(res, 200, "ok", "text/plain");
      if (p === "/github/webhook" && req.method === "POST") {
        if (!ghHook) return send(res, 404, "{}");
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of req) {
          size += (c as Buffer).length;
          if (size > 2 * 1024 * 1024) return send(res, 413, "{}");
          chunks.push(c as Buffer);
        }
        const code = await ghHook(Buffer.concat(chunks), req.headers).catch((e) => (console.error("GitHub webhook:", e), 500));
        return send(res, code, "{}");
      }
      if (p.startsWith("/pub/") && req.method === "GET") {
        const t = p.split("/")[2] ?? "";
        const f = publicFiles.get(t);
        for (const [k, v] of publicFiles) if (v.exp < Date.now()) publicFiles.delete(k);
        if (!f || f.exp < Date.now() || !fs.existsSync(f.file)) return send(res, 404, "not found", "text/plain");
        const ext = path.extname(f.file).toLowerCase();
        res.writeHead(200, { "content-type": ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg", "cache-control": "no-store", "x-content-type-options": "nosniff" });
        return void fs.createReadStream(f.file).pipe(res);
      }

      // PAROL BILAN KIRISH
      if (p === "/auth/status" && req.method === "GET") return send(res, 200, JSON.stringify({ passwordSet: await passwordSet(), step: stepNeed(readCookie(req, STEP_COOKIE)) }));
      if (p === "/auth/password" && req.method === "POST") {
        if (!sameOrigin(req)) return send(res, 403, JSON.stringify({ error: "origin" }));
        const ip = clientIp(req);
        const ua = String(req.headers["user-agent"] ?? "");
        const lockMin = passwordLocked();
        if (lockMin) return send(res, 423, JSON.stringify({ error: `Juda ko'p noto'g'ri urinish — parol bilan kirish ${lockMin} daqiqaga yopildi. Telegram'da /parol bilan yangisini qo'ying.` }));
        if (isRateLimited(ip)) return send(res, 429, JSON.stringify({ error: "Juda ko'p noto'g'ri urinish. 15 daqiqadan keyin qayta urining." }));
        if (!(await passwordSet())) return send(res, 409, JSON.stringify({ error: "Parol hali o'rnatilmagan — Telegram botga /parol yozing." }));
        const body = await readJson(req).catch(() => ({}));
        const temp = body?.temp === true;
        const good = await checkPassword(String(body?.password ?? ""));
        audit("auth", "Dashboard'ga kirish (parol bosqichi)", { decision: good ? "to'g'ri" : "rad etildi — parol noto'g'ri", detail: `${ip} · ${ua.slice(0, 120)}` });
        if (!good) {
          recordFail(ip);
          const locked = recordPasswordFail();
          void authNotifier?.(locked ? "locked" : "fail", { ip, ua });
          return send(res, 401, JSON.stringify({ error: "Parol noto'g'ri" }));
        }
        const r = await passStep(readCookie(req, STEP_COOKIE), "pw", ua, temp);
        if ("session" in r) return entered(req, res, r);
        // parol to'g'ri — ikkinchi bosqich: kod egasining Telegram'iga
        const sent = codeSender && codeRequestAllowed() ? await codeSender(await createLoginCode(), { ip, ua }).then(() => true, () => false) : false;
        return send(res, 200, JSON.stringify({ step: r.need, sent }), "application/json", { "set-cookie": stepCookie(r.ticket) });
      }

      // KIRISH KODI: sahifadan so'rash (kod faqat egasining Telegram'iga boradi) va kiritish
      if (p === "/auth/code/request" && req.method === "POST") {
        if (!sameOrigin(req)) return send(res, 403, JSON.stringify({ error: "origin" }));
        const ip = clientIp(req);
        if (isRateLimited(ip)) return send(res, 429, JSON.stringify({ error: "Juda ko'p urinish. 15 daqiqadan keyin." }));
        if (!codeSender) return send(res, 503, JSON.stringify({ error: "Bot hali tayyor emas" }));
        if (!codeRequestAllowed()) return send(res, 429, JSON.stringify({ error: "Kod yaqinda yuborilgan — Telegram'ni tekshiring yoki 1 daqiqadan keyin qayta so'rang." }));
        await codeSender(await createLoginCode(), { ip, ua: String(req.headers["user-agent"] ?? "") });
        audit("auth", "Kirish kodi so'raldi (sahifadan)", { decision: "yuborildi", detail: `${ip} · ${String(req.headers["user-agent"] ?? "").slice(0, 120)}` });
        return send(res, 200, JSON.stringify({ ok: true }));
      }
      if (p === "/auth/code" && req.method === "POST") {
        if (!sameOrigin(req)) return send(res, 403, JSON.stringify({ error: "origin" }));
        const ip = clientIp(req);
        if (isRateLimited(ip)) return send(res, 429, JSON.stringify({ error: "Juda ko'p noto'g'ri urinish. 15 daqiqadan keyin." }));
        const body = await readJson(req).catch(() => ({}));
        const session = await consumeLoginCode(String(body?.code ?? ""));
        audit("auth", "Dashboard'ga kirish (kod)", { decision: session ? "muvaffaqiyatli" : "rad etildi — kod noto'g'ri", detail: `${ip} · ${String(req.headers["user-agent"] ?? "").slice(0, 120)}` });
        if (!session) {
          recordFail(ip);
          return send(res, 401, JSON.stringify({ error: "Kod noto'g'ri yoki eskirgan" }));
        }
        const r = await passStep(readCookie(req, STEP_COOKIE), "tg", req.headers["user-agent"], body?.temp === true ? true : undefined);
        if ("session" in r) return entered(req, res, r);
        return send(res, 200, JSON.stringify({ step: r.need }), "application/json", { "set-cookie": stepCookie(r.ticket) });
      }

      // Bir martalik havola → sessiya
      if (p === "/auth") {
        const ip = clientIp(req);
        if (isRateLimited(ip)) return send(res, 429, loginPage("Juda ko'p urinish. 15 daqiqadan keyin qayta urining."), "text/html; charset=utf-8");
        const session = await consumeLoginLink(url.searchParams.get("t") ?? "");
        audit("auth", "Dashboard'ga kirish (login havola)", { decision: session ? "muvaffaqiyatli" : "rad etildi — havola yaroqsiz", detail: String(req.headers["user-agent"] ?? "").slice(0, 160) });
        if (!session) {
          recordFail(ip);
          return send(res, 401, loginPage("Havola eskirgan yoki allaqachon ishlatilgan."), "text/html; charset=utf-8");
        }
        const r = await passStep(null, "tg", req.headers["user-agent"]);
        // parol o'rnatilgan bo'lsa — havola faqat birinchi bosqich, sahifa parolni so'raydi
        return send(res, 302, "", "text/plain", { location: "/", "set-cookie": "session" in r ? sessionCookie(r.session) : stepCookie(r.ticket) });
      }

      for (const r of externalRoutes) {
        if (r.method !== req.method) continue;
        const m = p.match(r.re);
        if (!m) continue;
        for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
        return await r.h({ req, res, params: m.slice(1), query: url.searchParams });
      }

      if (p.startsWith("/api/")) {
        if (!(await isAuthed(req))) return send(res, 401, JSON.stringify({ error: "unauthorized" }));
        if (req.method === "POST" && !sameOrigin(req)) return send(res, 403, JSON.stringify({ error: "origin" }));

        if (p === "/api/me") return send(res, 200, JSON.stringify({ ok: true }));
        if (p === "/api/snapshot" && req.method === "GET") return send(res, 200, JSON.stringify(await snapshot()));
        if (p === "/api/logout" && req.method === "POST") {
          const t = readCookie(req);
          if (t) await revokeSession(t);
          return send(res, 200, "{}", "application/json", { "set-cookie": clearCookie });
        }
        for (const r of rawRoutes) {
          if (r.method !== req.method) continue;
          const m = p.match(r.re);
          if (!m) continue;
          for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
          return await r.h({ req, res, params: m.slice(1), query: url.searchParams });
        }
        for (const r of routes) {
          if (r.method !== req.method) continue;
          const m = p.match(r.re);
          if (!m) continue;
          const body = req.method === "POST" ? await readJson(req) : undefined;
          const out = await r.h({ req, params: m.slice(1), body, query: url.searchParams });
          return send(res, 200, JSON.stringify(out ?? {}));
        }
        return send(res, 404, JSON.stringify({ error: "not found" }));
      }

      if (/^\/miya(\/(index\.html)?)?$/.test(p)) return send(res, 302, "", "text/plain", { location: "/" }); // miya — bosh sahifa

      const pg = pages.get(`${req.method} ${p}`);
      if (pg) {
        for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
        return await pg({ req, res, params: [], query: url.searchParams });
      }

      if (req.method !== "GET") return send(res, 405, "", "text/plain");
      serveStatic(req, res);
    } catch (e: any) {
      if (res.headersSent) return void res.destroy();
      if (e instanceof HttpError) return send(res, e.status, JSON.stringify({ error: e.message }));
      console.error("HTTP:", e);
      send(res, 500, JSON.stringify({ error: "server" }));
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  server.on("upgrade", async (req, socket, head) => {
    const p = new URL(req.url ?? "/", "http://x").pathname;
    const extra = wsRoutes.get(p);
    if (extra) return extra(req, socket, head);
    if (p !== "/ws" || !sameOrigin(req) || !(await isAuthed(req))) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (ws: WebSocket & { alive?: boolean }) => {
    ws.alive = true;
    ws.on("pong", () => (ws.alive = true));
    ws.on("message", () => {}); // mijozdan buyruq qabul qilinmaydi
    ws.send(JSON.stringify({ type: "hello", ts: new Date().toISOString() }));
  });

  const onEvent = (ev: AresEvent) => {
    const msg = JSON.stringify({ type: "event", event: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  };
  bus.on("event", onEvent);
  bus.on("scene", (ev: SceneEvent) => {
    const msg = JSON.stringify({ type: "scene", event: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  });

  // NEURAL ENGINE: agent holati o'zgarishi (status, current_task, hisoblagichlar)
  bus.on("agent", (ev: unknown) => {
    const msg = JSON.stringify({ type: "agent", agent: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  });

  // NEURAL CHAT: javob oqimi va bosqichlari
  bus.on("chat", (ev: unknown) => {
    const msg = JSON.stringify({ type: "chat", chat: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  });

  // NEURAL ENGINE: tool chaqiruvi (start / ok / error)
  bus.on("tool", (ev: unknown) => {
    const msg = JSON.stringify({ type: "tool", tool: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  });

  // TIRIK TARMOQ: graf o'sishi (yangi tugun/bog'lanish), impulslar, o'chgan tugunlar
  bus.on("graph", (ev: unknown) => {
    const msg = JSON.stringify({ type: "graph", graph: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  });

  // MIYA: ARES hozir o'qigan xotira yozuvlari (faqat id)
  bus.on("miya", (ev: unknown) => {
    const msg = JSON.stringify({ type: "miya", miya: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  });

  // TIRIK TARMOQ: xizmatlar sog'lig'i (tool'lar haqiqatan ulanganmi)
  bus.on("health", (ev: unknown) => {
    const msg = JSON.stringify({ type: "health", health: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  });

  // STICK WAR STUDIO: jonli progress (bazaga yozilmaydi)
  bus.on("stickers", (ev: unknown) => {
    const msg = JSON.stringify({ type: "stickers", event: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  });
  bus.on("studio", (ev: unknown) => {
    const msg = JSON.stringify({ type: "studio", event: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  });

  setInterval(() => {
    for (const c of wss.clients as Set<WebSocket & { alive?: boolean }>) {
      if (!c.alive) {
        c.terminate();
        continue;
      }
      c.alive = false;
      c.ping();
    }
  }, 25_000);

  void warmStatic().catch((e) => console.error("siqish:", e));
  server.listen(port, () => console.log(`🌌 ARES dashboard porti: ${port}`));
  return server;
}
