/**
 * DEVOPS AI — deploy va zaxira (real):
 *  - devops_backup: PostgreSQL bazaning zaxira nusxasi (har jadval JSON qatorlar, gzip) → /data/backups (oxirgi 7 tasi);
 *    kirish sessiyalari, kodlar va parol saqlanmaydi.
 *  - devops_backups: mavjud zaxiralar ro'yxati;
 *  - devops_railway_status / devops_railway_logs: Railway Public API (RAILWAY_API_TOKEN bo'lsa);
 *  - devops_redeploy: xizmatni qayta deploy — HARAKAT, egasining ruxsati bilan (allowedTools'da emas).
 *  Railway'da Docker yo'q — Docker buyruqlari mavjud emas (shuni halol aytadi).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { sql } from "../db.js";
import { audit } from "../security/audit.js";

const DATA = process.env.DATA_DIR ?? "/data";
const BACKUPS = path.join(DATA, "backups");
const SKIP = new Set(["sessions", "login_links", "login_codes"]);
const RW = "https://backboard.railway.com/graphql/v2";
export const DEVOPS_ACTIONS = ["mcp__devops__devops_redeploy"];

const rwReady = () => Boolean(process.env.RAILWAY_API_TOKEN && process.env.RAILWAY_SERVICE_ID && process.env.RAILWAY_ENVIRONMENT_ID);
async function rw(query: string, variables: Record<string, unknown>) {
  const r = await fetch(RW, { method: "POST", headers: { authorization: `Bearer ${process.env.RAILWAY_API_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ query, variables }) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j.errors?.length) throw new Error(j.errors?.[0]?.message ?? `Railway HTTP ${r.status}`);
  return j.data;
}
const ids = () => ({ projectId: process.env.RAILWAY_PROJECT_ID, serviceId: process.env.RAILWAY_SERVICE_ID, environmentId: process.env.RAILWAY_ENVIRONMENT_ID });
async function deployments(n = 5) {
  const d = await rw(`query($input: DeploymentListInput!, $first: Int) { deployments(input: $input, first: $first) { edges { node { id status createdAt staticUrl } } } }`, { input: ids(), first: n });
  return (d.deployments?.edges ?? []).map((e: any) => e.node);
}

export async function backupDb(): Promise<{ file: string; tables: number; rows: number; size_kb: number }> {
  fs.mkdirSync(BACKUPS, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const file = path.join(BACKUPS, `ares-${stamp}.jsonl.gz`);
  const gz = zlib.createGzip();
  const ws = fs.createWriteStream(file);
  gz.pipe(ws);
  const tables = (await sql(`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name NOT LIKE '\\_bak%' ORDER BY 1`)).map((r: any) => r.table_name as string).filter((t) => !SKIP.has(t));
  let rows = 0;
  for (const t of tables) {
    let off = 0;
    for (;;) {
      const batch = await sql(`SELECT * FROM "${t.replace(/"/g, "")}" LIMIT 2000 OFFSET ${off}`);
      for (const r of batch) {
        const v = t === "kv" && String((r as any).key ?? "").includes("password") ? { ...r, value: "[yashirildi]" } : r;
        gz.write(JSON.stringify({ t, r: v }) + "\n");
      }
      rows += batch.length;
      off += batch.length;
      if (batch.length < 2000) break;
    }
  }
  gz.end();
  await new Promise<void>((res, rej) => (ws.on("finish", () => res()), ws.on("error", rej)));
  // oxirgi 7 tasi qoladi
  const all = fs.readdirSync(BACKUPS).filter((f) => f.startsWith("ares-") && f.endsWith(".jsonl.gz")).sort();
  for (const f of all.slice(0, Math.max(0, all.length - 7))) fs.unlinkSync(path.join(BACKUPS, f));
  return { file, tables: tables.length, rows, size_kb: Math.round(fs.statSync(file).size / 1024) };
}

export function createDevopsServer(workspace: string) {
  return createSdkMcpServer({
    name: "devops",
    version: "1.0.0",
    tools: [
      tool("devops_backup", "Bazaning to'liq zaxira nusxasi (JSON qatorlar, gzip). Nusxa workspace/output'ga ham qo'yiladi — Core uni send_file bilan yuborishi mumkin.", {}, async () => {
        try {
          const b = await backupDb();
          const copy = path.join(workspace, "output", path.basename(b.file));
          fs.mkdirSync(path.dirname(copy), { recursive: true });
          fs.copyFileSync(b.file, copy);
          audit("task", "Baza zaxirasi olindi (DevOps AI)", { target: path.basename(b.file), detail: `${b.tables} jadval, ${b.rows} qator, ${b.size_kb} KB` });
          return { content: [{ type: "text" as const, text: `✅ Zaxira: ${path.basename(b.file)} — ${b.tables} jadval, ${b.rows} qator, ${b.size_kb} KB. Nusxa: output/${path.basename(b.file)}` }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: `❌ Zaxira xatosi: ${e.message}` }], isError: true };
        }
      }),
      tool("devops_backups", "Mavjud zaxira nusxalari ro'yxati.", {}, async () => {
        const list = fs.existsSync(BACKUPS) ? fs.readdirSync(BACKUPS).filter((f) => f.endsWith(".jsonl.gz")).sort().reverse().map((f) => ({ file: f, size_kb: Math.round(fs.statSync(path.join(BACKUPS, f)).size / 1024) })) : [];
        return { content: [{ type: "text" as const, text: list.length ? JSON.stringify(list, null, 1) : "Hali zaxira yo'q." }] };
      }),
      tool("devops_railway_status", "Railway: oxirgi deploylar holati (SUCCESS/FAILED/BUILDING…).", {}, async () => {
        if (!rwReady()) return { content: [{ type: "text" as const, text: "❌ RAILWAY_API_TOKEN o'rnatilmagan (Railway → Account Settings → Tokens). Service/Environment ID'lari Railway'ning o'zi beradi." }], isError: true };
        try {
          return { content: [{ type: "text" as const, text: JSON.stringify(await deployments(5), null, 1) }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: `❌ Railway: ${e.message}` }], isError: true };
        }
      }),
      tool("devops_railway_logs", "Railway: oxirgi (yoki berilgan) deploy loglari.", { deployment_id: z.string().max(80).optional(), limit: z.number().int().min(10).max(300).optional(), filter: z.string().max(100).optional() }, async ({ deployment_id, limit, filter }) => {
        if (!rwReady()) return { content: [{ type: "text" as const, text: "❌ RAILWAY_API_TOKEN o'rnatilmagan." }], isError: true };
        try {
          const id = deployment_id ?? (await deployments(1))[0]?.id;
          if (!id) return { content: [{ type: "text" as const, text: "Deploy topilmadi." }] };
          const d = await rw(`query($id: String!, $limit: Int, $filter: String) { deploymentLogs(deploymentId: $id, limit: $limit, filter: $filter) { timestamp message severity } }`, { id, limit: limit ?? 80, filter: filter ?? null });
          const lines = (d.deploymentLogs ?? []).map((l: any) => `${l.timestamp} ${l.severity ?? ""} ${String(l.message).slice(0, 300)}`);
          return { content: [{ type: "text" as const, text: lines.join("\n").slice(-12000) || "Log bo'sh." }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: `❌ Railway: ${e.message}` }], isError: true };
        }
      }),
      tool("devops_redeploy", "Railway: xizmatni qayta deploy qilish. HARAKAT — egasining ruxsati bilan. ARES qisqa vaqt javob bermasligi mumkin.", { reason: z.string().min(3).max(300) }, async ({ reason }) => {
        if (!rwReady()) return { content: [{ type: "text" as const, text: "❌ RAILWAY_API_TOKEN o'rnatilmagan." }], isError: true };
        try {
          const { serviceId, environmentId } = ids();
          await rw(`mutation($serviceId: String!, $environmentId: String!) { serviceInstanceRedeploy(serviceId: $serviceId, environmentId: $environmentId) }`, { serviceId, environmentId });
          audit("control", "Railway qayta deploy (DevOps AI)", { decision: "egasi ruxsat bergan", detail: reason });
          return { content: [{ type: "text" as const, text: "✅ Qayta deploy boshlandi. 1-3 daqiqada yangilanadi." }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: `❌ Railway: ${e.message}` }], isError: true };
        }
      }),
    ],
  });
}
