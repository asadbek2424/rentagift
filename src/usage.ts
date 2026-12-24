import { sql } from "./db.js";
import { redact } from "./security.js";
import { noteSpend } from "./life/control.js";
import { hqPost } from "./hq/hq.js";
import { emitEvent, emitScene } from "./events.js";
import { errorAgent, errorNode } from "./universe.js";

/**
 * AI sarfi va xatolar.
 * API key orqali: narx PRICE_INPUT_PER_MTOK / PRICE_OUTPUT_PER_MTOK ($ / 1M token) bo'yicha hisoblanadi
 * (berilmasa — faqat tokenlar). Pro obuna orqali: Claude Code qaytargan taxminiy qiymat
 * (bu pul emas — Pro limitidan qancha ishlatilganini ko'rsatadi).
 */

const PRICE_IN = Number(process.env.PRICE_INPUT_PER_MTOK ?? NaN);
const PRICE_OUT = Number(process.env.PRICE_OUTPUT_PER_MTOK ?? NaN);

export type UsageSource = "telegram" | "group" | "digest" | "report" | "agent" | "mail" | "studio" | "mind" | "stickers";

export async function recordUsage(o: {
  source: UsageSource;
  via: "api" | "pro";
  model?: string;
  input?: number;
  output?: number;
  costUsd?: number | null;
}) {
  const input = o.input ?? 0;
  const output = o.output ?? 0;
  let cost = o.costUsd ?? null;
  if (cost === null && o.via === "api" && Number.isFinite(PRICE_IN) && Number.isFinite(PRICE_OUT)) {
    cost = (input * PRICE_IN + output * PRICE_OUT) / 1_000_000;
  }
  await sql(
    `INSERT INTO ai_usage (source, via, model, input_tokens, output_tokens, cost_usd) VALUES ($1,$2,$3,$4,$5,$6)`,
    [o.source, o.via, o.model ?? null, input, output, cost]
  ).then(noteSpend).catch(() => {});
}

export async function logError(source: string, e: unknown) {
  const msg = redact(String((e as any)?.message ?? e)).slice(0, 1000);
  await sql(`INSERT INTO error_log (source, message) VALUES ($1,$2)`, [source, msg]).catch(() => {});
  await sql(`DELETE FROM error_log WHERE id < (SELECT max(id) - 500 FROM error_log)`).catch(() => {});
  void hqPost("ERRORS", `Xatolik: ${source}`, msg).catch(() => {}); // HQ kanali ulangan bo'lsa
  const a = errorAgent(source);
  void emitEvent("error", a, a, `🚨 ${source}: ${msg}`, undefined, errorNode(source)); // koinotda qizil pulsatsiya
  emitScene("error", a);
}

const TODAY = `date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'`;
const MONTH = `date_trunc('month', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'`;

export async function usageSummary() {
  const period = async (since: string) =>
    sql(
      `SELECT via, source, count(*)::int AS calls, sum(input_tokens)::int AS input, sum(output_tokens)::int AS output,
              sum(cost_usd)::float AS cost, bool_and(cost_usd IS NOT NULL) AS priced
         FROM ai_usage WHERE created_at > ${since} GROUP BY via, source ORDER BY via, source`
    );
  return {
    today: await period(TODAY),
    month: await period(MONTH),
    errors: await sql(`SELECT id, source, message, created_at FROM error_log ORDER BY id DESC LIMIT 20`),
    priced: Number.isFinite(PRICE_IN) && Number.isFinite(PRICE_OUT),
  };
}
