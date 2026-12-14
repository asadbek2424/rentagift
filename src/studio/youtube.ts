/**
 * YouTube Data API v3 (OAuth 2.0, faqat sizning kanalingiz).
 *
 * Kerakli Railway Variables:
 *   YT_CLIENT_ID, YT_CLIENT_SECRET — Google Cloud → APIs & Services → Credentials → OAuth client (Web application)
 *   STUDIO_SECRET — kamida 32 belgili tasodifiy satr: refresh token bazada shu kalit bilan AES-256-GCM shifrlanadi
 * Redirect URI (Google Cloud'ga aynan shunday kiriting): <PUBLIC_URL>/studio/oauth/callback
 *
 * Qoidalar:
 *  - Video HAR DOIM private yuklanadi. Public faqat siz tasdiqlagandan keyin (approved_at) — kod buni tekshiradi.
 *  - Audit'dan o'tmagan Google loyihasidan yuklangan videolarni YouTube private holatda qulflaydi:
 *    bunday holda yt_status = "locked" bo'ladi va bu sizga aniq aytiladi.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { kvGet, kvSet, sql } from "../db.js";

const CLIENT_ID = process.env.YT_CLIENT_ID ?? "";
const CLIENT_SECRET = process.env.YT_CLIENT_SECRET ?? "";
const SECRET = process.env.STUDIO_SECRET ?? "";
const SCOPE = "https://www.googleapis.com/auth/youtube";
const CHUNK = 16 * 1024 * 1024; // 256 KB ga karrali bo'lishi shart

export const ytConfigured = () => Boolean(CLIENT_ID && CLIENT_SECRET && SECRET.length >= 32);
export function ytMissing(): string[] {
  const m: string[] = [];
  if (!CLIENT_ID) m.push("YT_CLIENT_ID");
  if (!CLIENT_SECRET) m.push("YT_CLIENT_SECRET");
  if (SECRET.length < 32) m.push("STUDIO_SECRET (≥ 32 belgi)");
  if (!publicBase()) m.push("PUBLIC_URL yoki Railway domeni");
  return m;
}

export function publicBase(): string | null {
  const b = process.env.PUBLIC_URL ?? (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : null);
  return b ? b.replace(/\/$/, "") : null;
}
export const redirectUri = () => `${publicBase()}/studio/oauth/callback`;

// ---------- Shifrlash (refresh token bazada ochiq turmaydi) ----------
const key = () => crypto.createHash("sha256").update("ares-studio:" + SECRET).digest();
function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}
function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split(".").map((s) => Buffer.from(s, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

type Channel = { id: string; title: string; connectedAt: string };
export const getChannel = () => kvGet<Channel | null>("yt_channel", null);

// ---------- OAuth ----------
/** Bir martalik state (CSRF himoyasi): faqat hash saqlanadi, 10 daqiqa amal qiladi. */
export async function authUrl(): Promise<string> {
  if (!ytConfigured() || !publicBase()) throw new Error(`Sozlanmagan: ${ytMissing().join(", ")}`);
  const state = crypto.randomBytes(24).toString("base64url");
  await kvSet("yt_oauth_state", { hash: crypto.createHash("sha256").update(state).digest("hex"), exp: Date.now() + 10 * 60_000 });
  const q = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export async function handleCallback(code: string, state: string): Promise<Channel> {
  const saved = await kvGet<{ hash: string; exp: number } | null>("yt_oauth_state", null);
  await kvSet("yt_oauth_state", null);
  const h = crypto.createHash("sha256").update(state || "").digest("hex");
  if (!saved || saved.exp < Date.now() || !crypto.timingSafeEqual(Buffer.from(saved.hash), Buffer.from(h))) throw new Error("state yaroqsiz yoki eskirgan");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: redirectUri(), grant_type: "authorization_code" }),
  });
  const j: any = await r.json();
  if (!r.ok || !j.refresh_token) throw new Error(`Token olinmadi: ${j.error_description ?? j.error ?? r.status}`);
  await kvSet("yt_token", { enc: encrypt(j.refresh_token) });
  accessCache = { token: j.access_token, exp: Date.now() + (Number(j.expires_in ?? 3600) - 60) * 1000 };
  const ch = await api("GET", "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true");
  const item = ch.items?.[0];
  if (!item) throw new Error("Bu Google hisobida YouTube kanal yo'q");
  const channel: Channel = { id: item.id, title: item.snippet?.title ?? "", connectedAt: new Date().toISOString() };
  await kvSet("yt_channel", channel);
  return channel;
}

export async function disconnect() {
  const t = await kvGet<{ enc: string } | null>("yt_token", null);
  if (t) {
    try {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decrypt(t.enc))}`, { method: "POST" });
    } catch {
      /* baribir o'chiramiz */
    }
  }
  await kvSet("yt_token", null);
  await kvSet("yt_channel", null);
  accessCache = null;
}

let accessCache: { token: string; exp: number } | null = null;
async function accessToken(): Promise<string> {
  if (accessCache && accessCache.exp > Date.now()) return accessCache.token;
  const t = await kvGet<{ enc: string } | null>("yt_token", null);
  if (!t) throw new Error("YouTube ulanmagan");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: decrypt(t.enc), grant_type: "refresh_token" }),
  });
  const j: any = await r.json();
  if (!r.ok) {
    if (j.error === "invalid_grant") {
      await kvSet("yt_channel", null);
      throw new Error("YouTube ruxsati bekor qilingan yoki eskirgan — Studio → YouTube'da qayta ulang");
    }
    throw new Error(`YouTube token xatosi: ${j.error_description ?? j.error ?? r.status}`);
  }
  accessCache = { token: j.access_token, exp: Date.now() + (Number(j.expires_in ?? 3600) - 60) * 1000 };
  return accessCache.token;
}

async function api(method: string, url: string, body?: unknown): Promise<any> {
  const r = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${await accessToken()}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  const j = text ? JSON.parse(text) : {};
  if (!r.ok) throw new YtError(r.status, j.error?.message ?? `HTTP ${r.status}`, j.error?.errors?.[0]?.reason);
  return j;
}

export class YtError extends Error {
  constructor(public status: number, msg: string, public reason?: string) {
    super(`YouTube: ${msg}`);
  }
}

export type YtMeta = { title: string; description: string; tags: string[]; language: string };
const snippet = (m: YtMeta) => ({
  title: m.title,
  description: m.description,
  tags: m.tags,
  categoryId: "20", // Gaming
  defaultLanguage: m.language,
  defaultAudioLanguage: m.language,
});

/**
 * Resumable yuklash (16 MB bo'laklar). session URL bazada saqlanadi — server qayta ishga tushsa davom etadi.
 * Har doim privacyStatus=private.
 */
export async function uploadVideo(o: {
  videoId: number;
  file: string;
  meta: YtMeta;
  session: string | null;
  onProgress: (p: number) => void;
}): Promise<string> {
  const size = fs.statSync(o.file).size;
  let session = o.session;
  let offset = 0;
  if (session) {
    // qayerda to'xtaganini so'raymiz
    const r = await fetch(session, { method: "PUT", headers: { authorization: `Bearer ${await accessToken()}`, "content-range": `bytes */${size}` } });
    if (r.status === 200 || r.status === 201) return ((await r.json()) as any).id;
    if (r.status === 308) {
      const range = r.headers.get("range");
      offset = range ? Number(range.split("-")[1]) + 1 : 0;
    } else session = null; // sessiya eskirgan — yangisini ochamiz
  }
  if (!session) {
    const r = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: {
        authorization: `Bearer ${await accessToken()}`,
        "content-type": "application/json; charset=UTF-8",
        "x-upload-content-type": "video/mp4",
        "x-upload-content-length": String(size),
      },
      body: JSON.stringify({
        snippet: snippet(o.meta),
        status: { privacyStatus: "private", selfDeclaredMadeForKids: false, embeddable: true },
      }),
    });
    if (!r.ok) {
      const j: any = await r.json().catch(() => ({}));
      throw new YtError(r.status, j.error?.message ?? `HTTP ${r.status}`, j.error?.errors?.[0]?.reason);
    }
    session = r.headers.get("location");
    if (!session) throw new Error("YouTube yuklash sessiyasi ochilmadi");
    await sql(`UPDATE studio_videos SET yt_session=$2 WHERE id=$1`, [o.videoId, session]);
    offset = 0;
  }
  const fd = fs.openSync(o.file, "r");
  try {
    while (offset < size) {
      const len = Math.min(CHUNK, size - offset);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, offset);
      let attempt = 0;
      for (;;) {
        const r = await fetch(session, {
          method: "PUT",
          headers: { authorization: `Bearer ${await accessToken()}`, "content-length": String(len), "content-range": `bytes ${offset}-${offset + len - 1}/${size}` },
          body: buf,
        });
        if (r.status === 308) {
          const range = r.headers.get("range");
          offset = range ? Number(range.split("-")[1]) + 1 : offset;
          break;
        }
        if (r.status === 200 || r.status === 201) {
          o.onProgress(1);
          return ((await r.json()) as any).id;
        }
        if (r.status >= 500 && attempt < 5) {
          await new Promise((res) => setTimeout(res, 2000 * 2 ** attempt++));
          continue;
        }
        const j: any = await r.json().catch(() => ({}));
        throw new YtError(r.status, j.error?.message ?? `HTTP ${r.status}`, j.error?.errors?.[0]?.reason);
      }
      o.onProgress(offset / size);
    }
  } finally {
    fs.closeSync(fd);
  }
  throw new Error("Yuklash tugamadi");
}

/** Maxsus thumbnail (kanal telefon bilan tasdiqlangan bo'lishi kerak). */
export async function setThumbnail(ytId: string, file: string) {
  const r = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(ytId)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "image/jpeg" },
    body: fs.readFileSync(file),
  });
  if (!r.ok) {
    const j: any = await r.json().catch(() => ({}));
    throw new YtError(r.status, j.error?.message ?? `HTTP ${r.status}`, j.error?.errors?.[0]?.reason);
  }
}

export async function videoStatus(ytId: string): Promise<{ privacy: string; upload: string; rejection?: string; processing?: string } | null> {
  const j = await api("GET", `https://www.googleapis.com/youtube/v3/videos?part=status,processingDetails&id=${encodeURIComponent(ytId)}`);
  const v = j.items?.[0];
  if (!v) return null;
  return { privacy: v.status?.privacyStatus, upload: v.status?.uploadStatus, rejection: v.status?.rejectionReason, processing: v.processingDetails?.processingStatus };
}

/** Faqat tasdiqlangan video uchun chaqiriladi (pipeline tekshiradi). */
export async function makePublic(ytId: string): Promise<"public" | "locked"> {
  try {
    await api("PUT", "https://www.googleapis.com/youtube/v3/videos?part=status", {
      id: ytId,
      status: { privacyStatus: "public", selfDeclaredMadeForKids: false, embeddable: true },
    });
  } catch (e) {
    if (e instanceof YtError && e.status === 403) return "locked";
    throw e;
  }
  const st = await videoStatus(ytId);
  return st?.privacy === "public" ? "public" : "locked";
}

export async function updateSnippet(ytId: string, m: YtMeta) {
  await api("PUT", "https://www.googleapis.com/youtube/v3/videos?part=snippet", { id: ytId, snippet: snippet(m) });
}

/** Sog'liq tekshiruvi (kvota sarflamaydi): saqlangan refresh token bilan access token olinadimi */
/** Kanal statistikasi (Social Media AI uchun, faqat o'qish) */
export async function ytChannelStats(): Promise<{ title: string; subscribers: number | null; views: number; videos: number }> {
  const j = await api("GET", "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true");
  const c = j.items?.[0];
  if (!c) throw new Error("YouTube kanal topilmadi");
  const st = c.statistics ?? {};
  return { title: c.snippet?.title ?? "", subscribers: st.hiddenSubscriberCount ? null : Number(st.subscriberCount ?? 0), views: Number(st.viewCount ?? 0), videos: Number(st.videoCount ?? 0) };
}

export async function ytHealth(): Promise<{ ok: boolean; detail: string }> {
  if (ytMissing().length) return { ok: false, detail: `Sozlanmagan: ${ytMissing().join(", ")}` };
  const ch = await getChannel();
  if (!ch) return { ok: false, detail: "Kanal ulanmagan (Studio → YouTube)" };
  accessCache = null; // haqiqiy tekshiruv — keshdan emas
  try {
    await accessToken();
    return { ok: true, detail: `Token yangilandi · ${ch.title}` };
  } catch (e: any) {
    return { ok: false, detail: String(e?.message ?? e).slice(0, 160) };
  }
}
