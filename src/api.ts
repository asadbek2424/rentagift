import { audit } from "./security/audit.js";
import type { Bot } from "grammy";
import { api, HttpError, serverStartedAt } from "./server.js";
import { sql, kvGet, kvSet } from "./db.js";
import { getMode, getReplyMode, rejectDraftById, sendDraftById } from "./jarvis/handlers.js";
import { hasApiKey, hasSubscription } from "./jarvis/brain.js";
import { usageSummary } from "./usage.js";
import { emitEvent } from "./events.js";
import { buildUniverse } from "./universe.js";

/**
 * Dashboard boshqaruv API'si. Hammasi server.ts da sessiya + (POST uchun) Origin tekshiruvidan o'tadi.
 *   GET  /api/control                  — kill switch va javob rejimi
 *   POST /api/control                  — { enabled?, replyMode? }
 *   GET  /api/queue                    — navbat: tasdiq kutayotgan qoralamalar + javob kutayotgan xabarlar
 *   POST /api/queue/:id/send           — { text? } (text — tahrirlangan variant)
 *   POST /api/queue/:id/reject
 *   POST /api/escalations/:id/done
 *   GET  /api/contacts?q=
 *   GET  /api/contacts/:chatId         — to'liq suhbat
 *   POST /api/contacts/:chatId         — { reply_mode?, kind?, custom_rule?, is_spam? }
 *   GET  /api/universe                 — koinot: haqiqiy yulduzlar (agent, loyiha, xotira, vazifa, integratsiya)
 *   GET  /api/status                   — sarf, xatolar, uptime, ulanish
 */

const id = (s: string) => {
  const n = Number(s);
  if (!Number.isSafeInteger(n)) throw new HttpError(400, "id");
  return n;
};

export function registerApi(bot: Bot) {
  // ---------- Dynamic Neural Universe: bazadagi haqiqiy yulduzlar ----------
  api("GET", /^\/api\/universe$/, async () => buildUniverse());

  // ---------- Kill switch ----------
  api("GET", /^\/api\/control$/, async () => ({
    enabled: (await getMode()) === "on",
    replyMode: await getReplyMode(),
    canAuto: hasApiKey || hasSubscription,
  }));

  api("POST", /^\/api\/control$/, async ({ body }) => {
    if (typeof body.enabled === "boolean") {
      await kvSet("jarvis_mode", body.enabled ? "on" : "off");
      audit("control", body.enabled ? "Avto-javob yoqildi" : "Avto-javob o'chirildi", { decision: "dashboard" });
      void emitEvent("notify", "core", "telegram", body.enabled ? "▶️ Avto-javob YOQILDI (dashboard)" : "⏹ Avto-javob O'CHIRILDI (dashboard)");
    }
    if (body.replyMode === "auto" || body.replyMode === "draft" || body.replyMode === "notify") {
      if (body.replyMode === "auto" && !hasApiKey && !hasSubscription) throw new HttpError(400, "AI token yo'q");
      await kvSet("reply_mode", body.replyMode);
    }
    return { enabled: (await getMode()) === "on", replyMode: await getReplyMode() };
  });

  // ---------- Navbat ----------
  api("GET", /^\/api\/queue$/, async () => {
    const drafts = await sql(`
      SELECT d.id, d.chat_id, d.text AS reply, d.category, d.created_at, c.name, c.username, e.summary,
             (SELECT string_agg(m.text, E'\\n' ORDER BY m.id) FROM messages m
               WHERE m.chat_id=d.chat_id AND m.direction='in' AND m.created_at <= d.created_at
                 AND m.created_at > coalesce((SELECT max(created_at) FROM messages WHERE chat_id=d.chat_id AND direction<>'in' AND created_at <= d.created_at), 'epoch')) AS incoming
        FROM drafts d LEFT JOIN contacts c ON c.chat_id=d.chat_id LEFT JOIN escalations e ON e.id=d.esc_id
       WHERE d.status IN ('pending','editing') ORDER BY d.id DESC LIMIT 100`);
    const waiting = await sql(`
      SELECT e.id, e.chat_id, e.category, e.summary, e.created_at, c.name, c.username,
             (SELECT text FROM messages WHERE chat_id=e.chat_id AND direction='in' ORDER BY id DESC LIMIT 1) AS incoming
        FROM escalations e LEFT JOIN contacts c ON c.chat_id=e.chat_id
       WHERE e.status='open' AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.esc_id=e.id AND d.status IN ('pending','editing'))
       ORDER BY e.id DESC LIMIT 100`);
    return { drafts, waiting };
  });

  api("POST", /^\/api\/queue\/(\d+)\/send$/, async ({ params, body }) => {
    const text = typeof body.text === "string" ? body.text.slice(0, 4000) : undefined;
    const r = await sendDraftById(bot, id(params[0]), text);
    if (!r.ok) throw new HttpError(409, r.error);
    return r;
  });

  api("POST", /^\/api\/queue\/(\d+)\/reject$/, async ({ params }) => {
    const r = await rejectDraftById(id(params[0]));
    if (!r.ok) throw new HttpError(409, r.error);
    return r;
  });

  api("POST", /^\/api\/escalations\/(\d+)\/done$/, async ({ params }) => {
    await sql(`UPDATE escalations SET status='done' WHERE id=$1`, [id(params[0])]);
    return { ok: true };
  });

  // ---------- Kontaktlar ----------
  api("GET", /^\/api\/contacts$/, async ({ query }) => {
    const q = (query.get("q") ?? "").trim().slice(0, 50);
    return sql(
      `SELECT c.chat_id, c.name, c.username, c.kind, c.reply_mode, c.is_spam, c.notes, c.custom_rule, c.language, c.last_seen,
              (SELECT count(*)::int FROM messages m WHERE m.chat_id=c.chat_id) AS msgs
         FROM contacts c
        WHERE c.name IS NOT NULL AND ($1 = '' OR c.name ILIKE '%'||$1||'%' OR c.username ILIKE '%'||$1||'%')
        ORDER BY c.last_seen DESC LIMIT 200`,
      [q]
    );
  });

  api("GET", /^\/api\/contacts\/(-?\d+)$/, async ({ params }) => {
    const chatId = id(params[0]);
    const [contact] = await sql(`SELECT * FROM contacts WHERE chat_id=$1`, [chatId]);
    if (!contact) throw new HttpError(404, "topilmadi");
    const messages = (
      await sql(`SELECT id, direction, text, category, created_at FROM messages WHERE chat_id=$1 ORDER BY id DESC LIMIT 500`, [chatId])
    ).reverse();
    const tasks = await sql(`SELECT id, text, due_at, status FROM tasks WHERE chat_id=$1 ORDER BY id DESC LIMIT 20`, [chatId]);
    return { contact, messages, tasks };
  });

  api("POST", /^\/api\/contacts\/(-?\d+)$/, async ({ params, body }) => {
    const chatId = id(params[0]);
    if ("reply_mode" in body) {
      const m = body.reply_mode;
      if (m !== null && m !== "auto" && m !== "draft" && m !== "never") throw new HttpError(400, "reply_mode");
      await sql(`UPDATE contacts SET reply_mode=$2 WHERE chat_id=$1`, [chatId, m]);
    }
    if ("kind" in body) {
      if (!["friend", "client", "unknown"].includes(body.kind)) throw new HttpError(400, "kind");
      await sql(`UPDATE contacts SET kind=$2 WHERE chat_id=$1`, [chatId, body.kind]);
    }
    if ("custom_rule" in body) {
      const r = body.custom_rule === null ? null : String(body.custom_rule).slice(0, 500) || null;
      await sql(`UPDATE contacts SET custom_rule=$2 WHERE chat_id=$1`, [chatId, r]);
    }
    if (typeof body.is_spam === "boolean") await sql(`UPDATE contacts SET is_spam=$2 WHERE chat_id=$1`, [chatId, body.is_spam]);
    const [c] = await sql(`SELECT chat_id, name, kind, reply_mode, is_spam, custom_rule FROM contacts WHERE chat_id=$1`, [chatId]);
    return c ?? {};
  });

  // ---------- Holat va sarf ----------
  api("GET", /^\/api\/status$/, async () => {
    const conn = await kvGet<{ enabled: boolean; canReply: boolean } | null>("business_connection", null);
    let botOk = true;
    try {
      await bot.api.getMe();
    } catch {
      botOk = false;
    }
    return {
      uptimeSec: Math.round((Date.now() - serverStartedAt) / 1000),
      telegram: { bot: botOk, business: Boolean(conn?.enabled), canReply: Boolean(conn?.canReply) },
      ai: { apiKey: hasApiKey, subscription: hasSubscription },
      usage: await usageSummary(),
    };
  });
}
