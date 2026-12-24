/**
 * MONITOR / OPS AI — tizim kuzatuvi (hammasi real ma'lumotdan):
 *  - ops_status: xizmatlar holati (real tekshiruvlar), oxirgi xatolar, AI sarfi va xarajat, limit xatolari, disk/xotira;
 *  - ops_errors: xatolar jurnali (manba bo'yicha guruhlangan);
 *  - fon kuzatuvi: xizmat ishdan chiqsa / tiklansa, xatolar ko'payib ketsa, kunlik xarajat chegaradan oshsa,
 *    Claude limitiga urilsa — egasiga Telegram'da ogohlantirish (bir xil ogohlantirish qayta-qayta yuborilmaydi).
 */
import fs from "node:fs";
import os from "node:os";
import type { Bot } from "grammy";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { sql, kvGet, kvSet } from "../db.js";
import { bus, emitEvent } from "../events.js";
import { healthAll, SERVICE_LABEL, type Health } from "../neural/health.js";
import { pulse } from "../neural/graph.js";

const TZ = "Asia/Tashkent";
const TODAY = `(date_trunc('day', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`;
const ERR_ALERT = Number(process.env.OPS_ERROR_ALERT ?? 20); // 15 daqiqada shuncha xato — ogohlantirish
const COST_ALERT = Number(process.env.OPS_COST_ALERT_USD ?? 5); // kunlik API xarajati (USD)

async function diskInfo(dir: string) {
  try {
    const s = await fs.promises.statfs(dir);
    return { free_gb: +((s.bavail * s.bsize) / 1e9).toFixed(2), total_gb: +((s.blocks * s.bsize) / 1e9).toFixed(2) };
  } catch {
    return null;
  }
}

export async function opsSnapshot() {
  const q = async (s: string, p: unknown[] = []) => sql(s, p).catch(() => [] as any[]);
  const services = healthAll().map((h) => ({ service: SERVICE_LABEL[h.service] ?? h.service, state: h.state, latency_ms: h.latency_ms, detail: h.detail }));
  const errors = await q(
    `SELECT source, left(message, 200) AS message, count(*)::int AS n, max(created_at) AS last FROM error_log WHERE created_at > now() - interval '24 hours' GROUP BY 1,2 ORDER BY n DESC LIMIT 10`
  );
  const usage = await q(
    `SELECT source, via, count(*)::int AS calls, sum(input_tokens + output_tokens)::int AS tokens, round(coalesce(sum(cost_usd),0)::numeric, 4) AS cost_usd
       FROM ai_usage WHERE created_at > ${TODAY} GROUP BY 1,2 ORDER BY tokens DESC`
  );
  const [week] = await q(`SELECT round(coalesce(sum(cost_usd),0)::numeric, 4) AS cost_usd, sum(input_tokens + output_tokens)::int AS tokens FROM ai_usage WHERE created_at > now() - interval '7 days'`);
  const [limits] = await q(`SELECT count(*)::int AS n, max(created_at) AS last FROM error_log WHERE created_at > now() - interval '24 hours' AND message ~* '(rate.?limit|429|usage limit|overloaded|529|quota)'`);
  const [tasks] = await q(
    `SELECT count(*) FILTER (WHERE status='failed')::int AS failed, count(*) FILTER (WHERE status='running')::int AS running, count(*)::int AS total FROM agent_tasks WHERE started_at > now() - interval '24 hours'`
  );
  const mem = process.memoryUsage();
  return {
    services,
    errors_24h: errors,
    ai_usage_today: usage,
    ai_cost_7d: week ?? null,
    limit_errors_24h: limits ?? null,
    tasks_24h: tasks ?? null,
    server: {
      rss_mb: Math.round(mem.rss / 1e6),
      heap_mb: Math.round(mem.heapUsed / 1e6),
      load: os.loadavg().map((x) => +x.toFixed(2)),
      uptime_h: +(process.uptime() / 3600).toFixed(1),
      disk: await diskInfo(process.env.DATA_DIR ?? "/data"),
    },
    thresholds: { error_alert_per_15min: ERR_ALERT, daily_cost_alert_usd: COST_ALERT },
  };
}

export const opsServer = createSdkMcpServer({
  name: "ops",
  version: "1.0.0",
  tools: [
    tool(
      "ops_status",
      "Tizimning REAL holati: xizmatlar (Telegram API, PostgreSQL, Claude…), 24 soatlik xatolar, bugungi AI sarfi va xarajat, limit xatolari, vazifalar, server xotirasi va diski.",
      {},
      async () => ({ content: [{ type: "text", text: JSON.stringify(await opsSnapshot(), null, 1) }] })
    ),
    tool(
      "ops_errors",
      "Xatolar jurnali: oxirgi N soat (standart 24), ixtiyoriy manba bo'yicha filtr.",
      { hours: z.number().int().min(1).max(168).optional(), source: z.string().max(40).optional() },
      async ({ hours, source }) => {
        const rows = await sql(
          `SELECT source, left(message, 400) AS message, created_at FROM error_log
            WHERE created_at > now() - ($1 || ' hours')::interval AND ($2::text IS NULL OR source = $2) ORDER BY id DESC LIMIT 40`,
          [String(hours ?? 24), source ?? null]
        );
        return { content: [{ type: "text", text: rows.length ? JSON.stringify(rows, null, 1) : "Bu davrda xato yo'q." }] };
      }
    ),
  ],
});

const DOWN_WAIT = Number(process.env.OPS_DOWN_WAIT_MS ?? 120_000);
/** Fon kuzatuvi — real hodisalarga qarab ogohlantirish */
export function startOpsMonitor(bot: Bot, ownerId: number) {
  const send = async (text: string, key: string, everyMin: number) => {
    const last = await kvGet<number>(`ops_alert_${key}`, 0);
    if (Date.now() - last < everyMin * 60_000) return;
    await kvSet(`ops_alert_${key}`, Date.now());
    pulse(["agent:ops", "core"], "error");
    void emitEvent("error", "ops", "core", text.replace(/<[^>]+>/g, "").slice(0, 200));
    await bot.api.sendMessage(ownerId, `📟 <b>Monitor/Ops AI</b>\n${text}`, { parse_mode: "HTML" }).catch(() => {});
  };
  const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);

  // Xizmat holati o'zgarishi (real tekshiruvlardan)
  // Bitta uzilish — signal emas: 2 daqiqadan keyin ham ishlamasa yoziladi, «tiklandi» ham faqat signal berilgan bo'lsa
  const prev = new Map<string, string>();
  const told = new Set<string>();
  const detail = new Map<string, string>();
  bus.on("health", (h: Health) => {
    const before = prev.get(h.service);
    prev.set(h.service, h.state);
    detail.set(h.service, h.detail);
    if (!before || before === h.state) return;
    const name = SERVICE_LABEL[h.service] ?? h.service;
    if (h.state === "down")
      setTimeout(() => {
        if (prev.get(h.service) !== "down" || told.has(h.service)) return;
        told.add(h.service);
        void send(`🔴 <b>${esc(name)}</b> ishlamay qoldi.\n${esc(detail.get(h.service) ?? h.detail)}`, `down_${h.service}`, 30);
      }, DOWN_WAIT).unref();
    else if (h.state === "ok" && told.delete(h.service)) void send(`🟢 <b>${esc(name)}</b> qayta ishlayapti${h.latency_ms != null ? ` (${h.latency_ms} ms)` : ""}.`, `up_${h.service}`, 5);
  });

  setInterval(async () => {
    try {
      const [e] = await sql(`SELECT count(*)::int AS n FROM error_log WHERE created_at > now() - interval '15 minutes'`);
      if (e?.n >= ERR_ALERT) {
        const top = await sql(`SELECT source, left(message, 120) AS m, count(*)::int AS n FROM error_log WHERE created_at > now() - interval '15 minutes' GROUP BY 1,2 ORDER BY n DESC LIMIT 3`);
        await send(`⚠️ Oxirgi 15 daqiqada <b>${e.n}</b> ta xato.\n${top.map((t: any) => `• ${esc(t.source)}: ${esc(t.m)} (${t.n}×)`).join("\n")}`, "errors", 60);
      }
      const [lim] = await sql(`SELECT count(*)::int AS n FROM error_log WHERE created_at > now() - interval '15 minutes' AND message ~* '(rate.?limit|429|usage limit|overloaded|529|quota)'`);
      if (lim?.n > 0) await send(`⏳ Claude/API limitiga urildi (${lim.n} marta, 15 daqiqada). Ba'zi javoblar kechikishi mumkin.`, "limits", 120);
      const [c] = await sql(`SELECT coalesce(sum(cost_usd),0)::float AS usd FROM ai_usage WHERE created_at > ${TODAY}`);
      if (COST_ALERT > 0 && c?.usd >= COST_ALERT) {
        const day = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
        if ((await kvGet<string>("ops_cost_day", "")) !== day) {
          await kvSet("ops_cost_day", day);
          await send(`💸 Bugungi API xarajati <b>$${c.usd.toFixed(2)}</b> — chegara $${COST_ALERT} dan oshdi.`, "cost", 1);
        }
      }
    } catch (err) {
      console.error("Ops monitor:", err);
    }
  }, 5 * 60_000).unref();
}
