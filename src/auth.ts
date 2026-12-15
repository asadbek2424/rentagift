import crypto from "node:crypto";
import type http from "node:http";
import { kvGet, kvSet, sql } from "./db.js";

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
    -- Kirish kodi (6 raqam, 5 daqiqa, 5 urinish) — faqat egasining Telegram'iga yuboriladi
    CREATE TABLE IF NOT EXISTS login_codes (
      hash       TEXT PRIMARY KEY,
      expires_at TIMESTAMPTZ NOT NULL,
      attempts   INT NOT NULL DEFAULT 0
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
  await sql(`DELETE FROM login_codes`);
}

// ---------- PAROL (6 belgi: harf + raqam + belgi; Telegram'da /parol bilan o'rnatiladi) ----------
type PwRecord = { salt: string; hash: string; set_at: string } | null;
const PW_KEY = "dashboard_password";
const scrypt = (pw: string, salt: string) =>
  new Promise<Buffer>((res, rej) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? rej(e) : res(k))));

/** Parol talablari: aynan 6 belgi, kamida 1 harf, 1 raqam, 1 belgi; bo'shliqsiz */
export function passwordProblem(pw: string): string | null {
  if ([...pw].length !== 6) return "Parol aynan 6 ta belgidan iborat bo'lsin.";
  if (/\s/.test(pw)) return "Parolda bo'shliq bo'lmasin.";
  if (!/\p{L}/u.test(pw)) return "Parolda kamida bitta harf bo'lsin.";
  if (!/\d/.test(pw)) return "Parolda kamida bitta raqam bo'lsin.";
  if (!/[^\p{L}\d\s]/u.test(pw)) return "Parolda kamida bitta belgi bo'lsin (masalan ! @ # $ % * - _).";
  return null;
}
export async function passwordSet(): Promise<boolean> {
  return Boolean(await kvGet<PwRecord>(PW_KEY, null));
}
export async function setPassword(pw: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = (await scrypt(pw, salt)).toString("hex");
  await kvSet(PW_KEY, { salt, hash, set_at: new Date().toISOString() });
}
/** Parolni tekshirish (vaqtga chidamli taqqoslash). To'g'ri bo'lsa — yangi sessiya tokeni. */
export async function loginWithPassword(pw: string, userAgent: string | undefined, temp = false): Promise<string | null> {
  const rec = await kvGet<PwRecord>(PW_KEY, null);
  if (!rec || typeof pw !== "string" || pw.length > 64) return null;
  const got = await scrypt(pw, rec.salt);
  const want = Buffer.from(rec.hash, "hex");
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  return newSession(userAgent, temp);
}

/** Umumiy himoya: soatiga 20 ta noto'g'ri parol (barcha IP'lardan) — parol bilan kirish 1 soatga yopiladi */
const pwFails: number[] = [];
let pwLockedUntil = 0;
export function passwordLocked(): number {
  return pwLockedUntil > Date.now() ? Math.ceil((pwLockedUntil - Date.now()) / 60000) : 0;
}
/** Noto'g'ri parol qayd etildi; qulflansa true qaytaradi */
export function recordPasswordFail(): boolean {
  const now = Date.now();
  pwFails.push(now);
  while (pwFails.length && now - pwFails[0] > 3_600_000) pwFails.shift();
  if (pwFails.length >= 20) {
    pwLockedUntil = now + 3_600_000;
    pwFails.length = 0;
    return true;
  }
  return false;
}

// ---------- KIRISH KODI ----------
const CODE_TTL_MIN = 5;
const CODE_MAX_ATTEMPTS = 5;

/** Begona qurilma (boshqa odamning telefoni) — sessiya 3 soat, cookie brauzer yopilganda o'chadi */
export const TEMP_SESSION_HOURS = 3;
async function newSession(userAgent: string | undefined, temp = false): Promise<string> {
  const s = newToken();
  await sql(`INSERT INTO sessions (hash, expires_at, user_agent) VALUES ($1, now() + ($2 || ' hours')::interval, $3)`, [
    hash(s),
    String(temp ? TEMP_SESSION_HOURS : SESSION_DAYS * 24),
    ((temp ? "[begona] " : "") + (userAgent ?? "")).slice(0, 200),
  ]);
  return s;
}

/** Yangi 6 xonali kod (eskisi bekor bo'ladi). Bazada faqat hash. */
export async function createLoginCode(): Promise<string> {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  await sql(`DELETE FROM login_codes`);
  await sql(`INSERT INTO login_codes (hash, expires_at) VALUES ($1, now() + ($2 || ' minutes')::interval)`, [hash(`code:${code}`), String(CODE_TTL_MIN)]);
  return code;
}

/** Kodni tekshirish: to'g'ri bo'lsa sessiya; noto'g'ri — urinish sanaladi, 5 tadan keyin kod bekor */
export async function consumeLoginCode(code: string, userAgent: string | undefined): Promise<string | null> {
  const c = String(code ?? "").replace(/\D/g, "");
  if (c.length !== 6) return null;
  const ok = await sql(`DELETE FROM login_codes WHERE hash=$1 AND expires_at > now() AND attempts < $2 RETURNING hash`, [hash(`code:${c}`), CODE_MAX_ATTEMPTS]);
  if (ok.length) return newSession(userAgent);
  await sql(`UPDATE login_codes SET attempts = attempts + 1`);
  await sql(`DELETE FROM login_codes WHERE attempts >= $1 OR expires_at < now()`, [CODE_MAX_ATTEMPTS]);
  return null;
}

/** Kod so'rash cheklovi (sahifadan): 60 soniyada 1 ta, soatiga 6 ta — egasini spam qilib bo'lmasin */
const codeReqs: number[] = [];
export function codeRequestAllowed(): boolean {
  const now = Date.now();
  while (codeReqs.length && now - codeReqs[0] > 3_600_000) codeReqs.shift();
  if (codeReqs.length >= 6 || (codeReqs.length && now - codeReqs[codeReqs.length - 1] < 60_000)) return false;
  codeReqs.push(now);
  return true;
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

export function sessionCookie(token: string, temp = false) {
  // begona qurilmada Max-Age yo'q — brauzer yopilsa cookie o'chadi (serverda baribir 3 soatda tugaydi)
  return `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/` + (temp ? "" : `; Max-Age=${SESSION_DAYS * 86400}`);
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
