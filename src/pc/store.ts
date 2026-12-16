/**
 * Kompyuter agenti — qurilmalar va ulash kodlari.
 * Qurilma tokeni bazada faqat SHA-256 xeshi bilan saqlanadi (token o'zi faqat kompyuterda).
 */
import crypto from "node:crypto";
import { sql } from "../db.js";
import { kvGet, kvSet } from "../db.js";

export type PcDevice = { id: number; name: string; created_at: Date; last_seen: Date | null; revoked: boolean; info: Record<string, unknown> | null };

export async function migratePc() {
  await sql(`
    CREATE TABLE IF NOT EXISTS pc_devices (
      id          SERIAL PRIMARY KEY,
      name        TEXT NOT NULL DEFAULT 'Kompyuter',
      token_hash  TEXT NOT NULL UNIQUE,
      info        JSONB,
      revoked     BOOLEAN NOT NULL DEFAULT false,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen   TIMESTAMPTZ
    );
  `);
}

const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

// ---------------------------------------------------------------- bir martalik ulash kodi (10 daqiqa)
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 0/O, 1/I adashmasin
const codes = new Map<string, number>(); // kod → muddati
export function newPairCode(): string {
  for (const [k, exp] of codes) if (exp < Date.now()) codes.delete(k);
  const b = crypto.randomBytes(8);
  const code = Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join("");
  codes.set(code, Date.now() + 10 * 60_000);
  return code;
}
// ---------------------------------------------------------------- umumiy (ko'p kompyuter) ulash kodi
type FleetCode = { code: string; exp: number };
/** Bitta kod — ko'p kompyuter shu bilan ulanadi (har biri alohida qurilma bo'ladi). Standart 7 kun. */
export async function newFleetCode(days = 7): Promise<string> {
  const b = crypto.randomBytes(8);
  const code = Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join("");
  await kvSet("pc:fleet_code", { code, exp: Date.now() + days * 86400_000 } as FleetCode);
  return code;
}
export async function clearFleetCode() {
  await kvSet("pc:fleet_code", null);
}
export async function fleetCodeInfo(): Promise<FleetCode | null> {
  const f = await kvGet<FleetCode | null>("pc:fleet_code", null);
  return f && f.code && f.exp > Date.now() ? f : null;
}

/** Kodni ishlatish (bir marta): to'g'ri bo'lsa yangi qurilma va uning tokeni */
export async function redeemPairCode(code: string, name: string, info: Record<string, unknown>): Promise<{ id: number; token: string } | null> {
  const c = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  let ok = false;
  const exp = codes.get(c);
  if (exp && exp >= Date.now()) {
    codes.delete(c); // bir martalik — ishlatilgач o'chadi
    ok = true;
  }
  if (!ok) {
    const fleet = await fleetCodeInfo(); // umumiy kod — ko'p marta ishlatiladi, o'chmaydi
    if (fleet && fleet.code === c) ok = true;
  }
  if (!ok) return null;
  const token = crypto.randomBytes(32).toString("base64url");
  const [r] = await sql<{ id: number }>(`INSERT INTO pc_devices (name, token_hash, info, last_seen) VALUES ($1,$2,$3,now()) RETURNING id`, [
    name.slice(0, 60) || "Kompyuter",
    hash(token),
    JSON.stringify(info ?? {}),
  ]);
  return { id: r.id, token };
}

export async function deviceByToken(token: string): Promise<PcDevice | null> {
  if (!token || token.length < 20) return null;
  const [r] = await sql<PcDevice>(`SELECT id, name, created_at, last_seen, revoked, info FROM pc_devices WHERE token_hash=$1`, [hash(token)]);
  return r && !r.revoked ? r : null;
}
export async function touchDevice(id: number, info?: Record<string, unknown>) {
  await sql(`UPDATE pc_devices SET last_seen=now()${info ? ", info=$2" : ""} WHERE id=$1`, info ? [id, JSON.stringify(info)] : [id]);
}
export async function listDevices(): Promise<PcDevice[]> {
  return sql<PcDevice>(`SELECT id, name, created_at, last_seen, revoked, info FROM pc_devices WHERE NOT revoked ORDER BY id DESC`);
}
export async function revokeDevice(id: number) {
  await sql(`UPDATE pc_devices SET revoked=true WHERE id=$1`, [id]);
}

/** Kompyuterga nom berish (masalan: Uy, Noutbuk). Takrorlanmas (katta-kichik harf farqsiz). */
export async function renameDevice(id: number, name: string): Promise<string> {
  const n = name.replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 30);
  if (n.length < 2) throw new Error("Nom kamida 2 harf bo'lsin");
  const [dup] = await sql<{ id: number }>(`SELECT id FROM pc_devices WHERE NOT revoked AND lower(name)=lower($1) AND id<>$2`, [n, id]);
  if (dup) throw new Error(`«${n}» nomi band — boshqa nom tanlang`);
  await sql(`UPDATE pc_devices SET name=$2 WHERE id=$1 AND NOT revoked`, [id, n]);
  return n;
}
