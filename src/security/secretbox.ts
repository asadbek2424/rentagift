/** Maxfiy qiymatlarni (GitHub tokeni, App kaliti) bazada AES-256-GCM bilan shifrlash — kalit STUDIO_SECRET'dan */
import crypto from "node:crypto";

const key = (s = process.env.STUDIO_SECRET ?? "") => {
  if (s.length < 32) throw new Error("STUDIO_SECRET (kamida 32 belgi) o'rnatilmagan — maxfiy qiymatni shifrlab bo'lmaydi");
  return crypto.createHash("sha256").update("ares-secretbox:" + s).digest();
};
export const secretboxReady = () => (process.env.STUDIO_SECRET ?? "").length >= 32;
export function seal(plain: string, secret?: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(secret), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}
export function open(blob: string, secret?: string): string {
  const [iv, tag, enc] = blob.split(".").map((s) => Buffer.from(s, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", key(secret), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
