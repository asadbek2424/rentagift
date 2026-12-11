import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { kvGet, kvSet } from "./db.js";
import { bus, snapshot, type AresEvent } from "./events.js";

/**
 * ARES dashboard serveri (Railway PORT):
 *   GET  /              → 3D dashboard (dashboard/dist)
 *   GET  /api/snapshot  → to'liq holat (token kerak)
 *   WS   /ws            → jonli hodisalar (token kerak)
 * Token: DASHBOARD_TOKEN yoki birinchi ishga tushishda avtomatik yaratiladi (/dashboard buyrug'i havola beradi).
 */

const DIST = path.resolve(process.env.DASHBOARD_DIST ?? "dashboard/dist");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

export async function dashboardToken(): Promise<string> {
  if (process.env.DASHBOARD_TOKEN) return process.env.DASHBOARD_TOKEN;
  let t = await kvGet<string | null>("dashboard_token", null);
  if (!t) {
    t = crypto.randomBytes(24).toString("base64url");
    await kvSet("dashboard_token", t);
  }
  return t;
}

export async function rotateDashboardToken(): Promise<string> {
  const t = crypto.randomBytes(24).toString("base64url");
  await kvSet("dashboard_token", t);
  return t;
}

export function dashboardUrl(token: string): string | null {
  const base =
    process.env.PUBLIC_URL ??
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : null);
  return base ? `${base.replace(/\/$/, "")}/?token=${token}` : null;
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function authorized(req: http.IncomingMessage): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://x");
  const given = url.searchParams.get("token") ?? req.headers.authorization?.replace(/^Bearer /, "") ?? "";
  if (!given) return false;
  if (process.env.DASHBOARD_TOKEN) return safeEqual(given, process.env.DASHBOARD_TOKEN);
  const t = await kvGet<string | null>("dashboard_token", null);
  return Boolean(t) && safeEqual(given, t!);
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse) {
  const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  let file = path.join(DIST, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(DIST)) return res.writeHead(403).end();
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
  if (!fs.existsSync(file)) {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    return res.end("ARES ishlayapti. Dashboard build qilinmagan (dashboard/ papkasida npm run build).");
  }
  const ext = path.extname(file);
  res.writeHead(200, {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  fs.createReadStream(file).pipe(res);
}

export function startServer() {
  const port = Number(process.env.PORT ?? 8080);

  const server = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url ?? "/", "http://x").pathname;
      if (pathname === "/health") return res.writeHead(200).end("ok");
      if (pathname === "/api/snapshot") {
        if (!(await authorized(req))) return res.writeHead(401).end("unauthorized");
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(JSON.stringify(await snapshot()));
      }
      if (req.method !== "GET") return res.writeHead(405).end();
      serveStatic(req, res);
    } catch (e) {
      console.error("HTTP:", e);
      res.writeHead(500).end();
    }
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", async (req, socket, head) => {
    if (new URL(req.url ?? "/", "http://x").pathname !== "/ws" || !(await authorized(req))) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (ws: WebSocket & { alive?: boolean }) => {
    ws.alive = true;
    ws.on("pong", () => (ws.alive = true));
    ws.send(JSON.stringify({ type: "hello", ts: new Date().toISOString() }));
  });

  const onEvent = (ev: AresEvent) => {
    const msg = JSON.stringify({ type: "event", event: ev });
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
  };
  bus.on("event", onEvent);

  // Heartbeat: o'lik ulanishlarni tozalash (Railway proxy idle timeout'dan himoya)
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

  server.listen(port, () => console.log(`🌌 ARES dashboard: http://localhost:${port}`));
  return server;
}
