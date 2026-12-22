/**
 * SECURITY CORE — muhim amallar jurnali (security_audit) va kalitlar/integratsiyalar holati.
 * Jurnalga: ruxsat so'rovlari va javoblari, ARES qoidalari rad etgan urinishlar, dashboard'ga kirish,
 * sessiyalarni bekor qilish, avto-javobni yoqish/o'chirish, videoni public qilish, xotirani o'chirish,
 * chatga fayl yuklash, vazifani qayta bajarish. Maxfiy qiymatlar (kalit, token, parol) HECH QACHON yozilmaydi.
 */
import { tokenChangedAt } from "../claude-token.js";
import { sql } from "../db.js";
import { api, HttpError } from "../server.js";
import { kvGet } from "../db.js";
import { revokeAllSessions } from "../auth.js";
import { userbotClient, userbotConfigured } from "../userbot/userbot.js";
import { getChannel, ytMissing } from "../studio/youtube.js";
import { voiceEnabled } from "../jarvis/voice.js";
import { ffmpegAvailable } from "../studio/ffmpeg.js";

export type AuditKind = "pc" | "permission" | "policy" | "auth" | "control" | "studio" | "stickers" | "memory" | "chat" | "task" | "phone";

export async function migrateAudit() {
  await sql(`
    CREATE TABLE IF NOT EXISTS security_audit (
      id       BIGSERIAL PRIMARY KEY,
      at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      kind     TEXT NOT NULL,
      action   TEXT NOT NULL,
      target   TEXT,
      decision TEXT,
      detail   TEXT
    );
    CREATE INDEX IF NOT EXISTS security_audit_at ON security_audit (at DESC);
  `);
  // 90 kundan eski yozuvlar tozalanadi
  await sql(`DELETE FROM security_audit WHERE at < now() - interval '90 days'`);
}

/** Jurnalga yozish (xato bo'lsa — jim; asosiy amalni to'xtatmaydi). Maxfiy qiymat uzatmang. */
export function audit(kind: AuditKind, action: string, o: { target?: string | null; decision?: string | null; detail?: string | null } = {}) {
  const clean = (s?: string | null) => (s ? s.replace(/(sk-ant-[\w-]{6})[\w-]+/g, "$1…").replace(/\b\d{8,}:[\w-]{30,}\b/g, "[bot-token]").slice(0, 500) : null);
  void sql(`INSERT INTO security_audit (kind, action, target, decision, detail) VALUES ($1,$2,$3,$4,$5)`, [
    kind,
    action.slice(0, 200),
    clean(o.target),
    o.decision ?? null,
    clean(o.detail),
  ]).catch(() => {});
}

type KeyState = { id: string; name: string; state: "ok" | "warn" | "error" | "off"; detail: string; required: boolean };

/** Kalitlar va integratsiyalar holati — faqat bor/yo'q/ishlayapti, qiymatlarsiz */
async function keysStatus(): Promise<KeyState[]> {
  const env = (k: string) => Boolean(process.env[k]?.trim());
  const errs = await sql(
    `SELECT source, max(created_at) AS at, (array_agg(message ORDER BY created_at DESC))[1] AS message
       FROM error_log WHERE created_at > greatest(now() - interval '6 hours', $1::timestamptz) GROUP BY source`,
    [tokenChangedAt()]
  ).catch(() => [] as any[]);
  const errOf = (re: RegExp) => errs.find((e: any) => re.test(String(e.message ?? "")));
  const authErr = errOf(/401|403|authenticat|oauth|invalid.*(key|token)|credit balance|billing/i);
  const out: KeyState[] = [];
  out.push({
    id: "claude_sub",
    name: "Claude obunasi (CLAUDE_CODE_OAUTH_TOKEN)",
    required: true,
    ...(env("CLAUDE_CODE_OAUTH_TOKEN")
      ? authErr
        ? { state: "error" as const, detail: `Oxirgi 6 soatda autentifikatsiya xatosi: ${String(authErr.message).slice(0, 120)}` }
        : { state: "ok" as const, detail: "O'rnatilgan — Core va subagentlar ishlaydi" }
      : { state: "error" as const, detail: "Yo'q — subagentlar ishlamaydi" }),
  });
  out.push({
    id: "claude_api",
    name: "Claude API kaliti (JARVIS_ANTHROPIC_API_KEY)",
    required: false,
    ...(env("JARVIS_ANTHROPIC_API_KEY") ? { state: "ok" as const, detail: "O'rnatilgan — Telegram AI javoblari API orqali" } : { state: "off" as const, detail: "Ixtiyoriy — yo'q bo'lsa obuna ishlatiladi" }),
  });
  out.push({ id: "bot", name: "Telegram bot (BOT_TOKEN)", required: true, ...(env("BOT_TOKEN") ? { state: "ok" as const, detail: "Bot ishlayapti" } : { state: "error" as const, detail: "Yo'q" }) });
  const conn = await kvGet<{ enabled: boolean; canReply: boolean } | null>("business_connection", null);
  out.push({
    id: "business",
    name: "Telegram Business ulanishi",
    required: false,
    ...(conn?.enabled ? { state: (conn.canReply ? "ok" : "warn") as "ok" | "warn", detail: conn.canReply ? "Ulangan, javob yozish ruxsati bor" : "Ulangan, lekin javob yozish ruxsati yo'q" } : { state: "off" as const, detail: "Ulanmagan" }),
  });
  out.push({
    id: "userbot",
    name: "Userbot (TG_SESSION)",
    required: false,
    ...(!userbotConfigured()
      ? { state: "off" as const, detail: "Sozlanmagan — guruhlar va 20 MB+ videolar ishlamaydi" }
      : userbotClient()
        ? { state: "ok" as const, detail: "Ulangan" }
        : { state: "error" as const, detail: "Sozlangan, lekin ulanmagan — TG_SESSION eskirgan bo'lishi mumkin (npm run tg:login)" }),
  });
  const yt = await getChannel().catch(() => null);
  const ytMiss = ytMissing();
  out.push({
    id: "youtube",
    name: "YouTube (Studio)",
    required: false,
    ...(ytMiss.length
      ? { state: "off" as const, detail: `Sozlanmagan: ${ytMiss.join(", ")}` }
      : yt
        ? { state: "ok" as const, detail: `Ulangan: ${yt.title}` }
        : { state: "warn" as const, detail: "Kalitlar bor, kanal ulanmagan (Studio → YouTube Manager)" }),
  });
  const ss = process.env.STUDIO_SECRET ?? "";
  out.push({
    id: "studio_secret",
    name: "STUDIO_SECRET (YouTube tokenini shifrlash)",
    required: false,
    ...(ss.length >= 32 ? { state: "ok" as const, detail: "O'rnatilgan (≥ 32 belgi)" } : ss ? { state: "warn" as const, detail: "Juda qisqa — kamida 32 belgi bo'lsin" } : { state: "off" as const, detail: "Yo'q — YouTube ulab bo'lmaydi" }),
  });
  out.push({ id: "voice", name: "Ovoz (GROQ_API_KEY / OPENAI_API_KEY)", required: false, ...(voiceEnabled ? { state: "ok" as const, detail: "Ovozli xabarlar ishlaydi" } : { state: "off" as const, detail: "Yo'q — ovozli kiritish o'chiq" }) });
  out.push({ id: "ffmpeg", name: "ffmpeg (Studio montaji)", required: false, ...(ffmpegAvailable() ? { state: "ok" as const, detail: "Serverda bor" } : { state: "error" as const, detail: "Serverda yo'q" }) });
  return out;
}

export function registerSecurityApi() {
  api("GET", /^\/api\/security\/status$/, async () => {
    const [sess] = await sql(`SELECT count(*)::int AS n FROM sessions WHERE expires_at > now()`).catch(() => [{ n: null }]);
    const [a24] = await sql(
      `SELECT count(*) FILTER (WHERE kind='policy')::int AS policy, count(*) FILTER (WHERE kind='permission' AND decision='so''raldi')::int AS asked,
              count(*) FILTER (WHERE kind='permission' AND decision='rad etildi')::int AS denied, count(*) FILTER (WHERE kind='auth')::int AS auth
         FROM security_audit WHERE at > now() - interval '24 hours'`
    );
    return { keys: await keysStatus(), sessions: sess?.n ?? null, last24h: a24 };
  });

  api("GET", /^\/api\/security\/audit$/, async ({ query }) => {
    const kind = query.get("kind");
    return sql(
      `SELECT id, at, kind, action, target, decision, detail FROM security_audit
        WHERE ($1::text IS NULL OR kind = $1) ORDER BY id DESC LIMIT 200`,
      [kind && /^[a-z]+$/.test(kind) ? kind : null]
    );
  });

  // Barcha dashboard sessiyalarini bekor qilish (shu jumladan joriysi) — yangi kirish: Telegram'da /login
  api("POST", /^\/api\/security\/revoke-sessions$/, async ({ body }) => {
    if (body?.confirm !== true) throw new HttpError(400, "Tasdiq kerak");
    await revokeAllSessions();
    audit("auth", "Barcha sessiyalar bekor qilindi (dashboard)", { decision: "bajarildi" });
    return { ok: true };
  });
}
