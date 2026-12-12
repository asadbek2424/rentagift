import crypto from "node:crypto";
import type http from "node:http";
import { sql } from "./db.js";

/**
 * Dashboard'ga kirish: bot /dashboard → muddatsiz, lekin BIR MARTA ishlaydigan havola (yangisi eskisini bekor qiladi) →
 * /auth uni tekshiradi → httpOnly + Secure + SameSite=Strict cookie (30 kun).
 * Bazada faqat tokenlarning SHA-256 hash'i saqlanadi.
 */

export const COOKIE = "ares_session";
// 0 — muddatsiz (ishlatilmaguncha amal qiladi). Yangi /dashboard eski ishlatilmagan havolani bekor qiladi.
const LINK_TTL_MIN = Number(process.env.DASHBOARD_LINK_TTL_MIN ?? 0);
const SESSION_DAYS = 30;

const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
const newToken = () => crypto.randomBytes(32).toString("base64url");

export async function migrateAuth() {
  await sql(`
    CREATE TABLE IF NOT EXISTS login_links (
      hash       TEXT PRIMARY KEY,
      expires_at TIMESTAMPTZ NOT NULL,
      used       BOOLEAN NOT NULL DEFAULT false
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash       TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      user_agent TEXT
    );
  `);
}

/** Bir martalik kirish havolasi uchun token. */
export async function createLoginLink(): Promise<string> {
  const t = newToken();
  // Faqat oxirgi havola amal qiladi: eskilari (chatda qolgan bo'lsa ham) bekor
  await sql(`DELETE FROM login_links WHERE expires_at < now() OR used OR NOT used`);
  await sql(`INSERT INTO login_links (hash, expires_at) VALUES ($1, now() + ($2 || ' minutes')::interval)`, [
    hash(t),
    String(LINK_TTL_MIN > 0 ? LINK_TTL_MIN : 60 * 24 * 365 * 10),
  ]);
  return t;
}

/** Havolani ishlatish: to'g'ri bo'lsa sessiya tokenini qaytaradi (havola shu zahoti yaroqsiz bo'ladi). */
export async function consumeLoginLink(t: string, userAgent: string | undefined): Promise<string | null> {
  if (!t || t.length > 100) return null;
  const rows = await sql(
    `UPDATE login_links SET used=true WHERE hash=$1 AND NOT used AND expires_at > now() RETURNING hash`,
    [hash(t)]
  );
  if (!rows.length) return null;
  const s = newToken();
  await sql(`INSERT INTO sessions (hash, expires_at, user_agent) VALUES ($1, now() + ($2 || ' days')::interval, $3)`, [
    hash(s),
    String(SESSION_DAYS),
    (userAgent ?? "").slice(0, 200),
  ]);
  return s;
}

export async function revokeAllSessions() {
  await sql(`DELETE FROM sessions`);
  await sql(`DELETE FROM login_links`);
}

export async function revokeSession(token: string) {
  await sql(`DELETE FROM sessions WHERE hash=$1`, [hash(token)]);
}

export function readCookie(req: http.IncomingMessage, name = COOKIE): string | null {
  const raw = req.headers.cookie ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export async function isAuthed(req: http.IncomingMessage): Promise<boolean> {
  const t = readCookie(req);
  if (!t || t.length > 100) return false;
  const rows = await sql(`SELECT 1 FROM sessions WHERE hash=$1 AND expires_at > now()`, [hash(t)]);
  return rows.length > 0;
}

export function sessionCookie(token: string) {
  return `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}`;
}
export const clearCookie = `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;

// ---------- Rate limit: bir IP'dan 15 daqiqada 5 ta muvaffaqiyatsiz urinish ----------
const fails = new Map<string, number[]>();
const WINDOW = 15 * 60_000;
const MAX_FAILS = 5;

export function clientIp(req: http.IncomingMessage): string {
  // Railway proksisi haqiqiy IP'ni X-Forwarded-For OXIRIGA qo'shadi; boshidagilarni mijoz o'zi yozishi mumkin
  const xff = String(req.headers["x-forwarded-for"] ?? "").split(",").map((x) => x.trim()).filter(Boolean).pop();
  return xff || req.socket.remoteAddress || "?";
}

export function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const list = (fails.get(ip) ?? []).filter((t) => now - t < WINDOW);
  fails.set(ip, list);
  return list.length >= MAX_FAILS;
}

export function recordFail(ip: string) {
  const list = fails.get(ip) ?? [];
  list.push(Date.now());
  fails.set(ip, list);
}

/** POST so'rovlari faqat o'z sahifamizdan kelsin (CSRF himoyasi, SameSite cookie'ga qo'shimcha). */
export function sameOrigin(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  const host = req.headers["x-forwarded-host"] ?? req.headers.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
