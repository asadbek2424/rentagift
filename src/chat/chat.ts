/**
 * ARES NEURAL CHAT — dashboard'dagi markaziy chat. Har bir xabar Telegram'dagi kabi UMUMIY Core'dan o'tadi
 * (src/core.ts): haqiqiy routing, subagentlar, tool'lar, ruxsatlar (tasdiq — Telegram tugmasi orqali).
 *
 * Baza: chat_conversations (har birining o'z Agent SDK sessiyasi — suhbatni davom ettirish), chat_messages (tarix + bosqichlar).
 * WS: { type: "chat", chat: { op, conv, msg, ... } }
 *   op: status | start | delta | step | final | error
 * API (faqat egasining sessiyasi; POST — Origin tekshiruvi server.ts'da):
 *   GET  /api/chat/conversations                 — suhbatlar
 *   GET  /api/chat/conversations/:id             — xabarlar
 *   POST /api/chat/send                          — { conversation_id?, text, attachments? }
 *   POST /api/chat/stop                          — { message_id }
 *   POST /api/chat/conversations/:id/delete
 *   POST /api/chat/upload?name=&kind=            — fayl (≤ 25 MB) → workspace/chat/...
 *   POST /api/chat/voice                         — ovoz (≤ 10 MB) → matn (GROQ_API_KEY yoki OPENAI_API_KEY)
 *   GET  /api/chat/meta                          — ovoz yoqilganmi, navbat holati
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type http from "node:http";
import { sql } from "../db.js";
import { api, apiRaw, HttpError } from "../server.js";
import { bus, type AgentId } from "../events.js";
import { voiceEnabled, transcribe } from "../jarvis/voice.js";
import { audit } from "../security/audit.js";
import { chatContext, getChatSession, markSeen, remember, saveChatSession } from "./context.js";
import { isStop, stopEverything } from "../life/stop.js";
import type { CoreSink, CoreJob } from "../core.js";

type Core = { enqueue(prompt: string, sink: CoreSink): CoreJob; state(): { running: number; queued: number }; stopAll(keep?: boolean): number };

const DATA_DIR = process.env.DATA_DIR ?? path.resolve("data");
const WORKSPACE = path.join(DATA_DIR, "workspace");
const UPLOAD_DIR = path.join(WORKSPACE, "chat-uploads");
const TIMEOUT_MS = Number(process.env.CHAT_TIMEOUT_MIN ?? 15) * 60_000;
const MAX_TEXT = 12_000;

export type Step =
  | { t: "agent"; agent: AgentId; title: string; phase: "start" | "ok" | "error"; at: string }
  | { t: "tool"; id: string; agent: AgentId; by: AgentId; tool: string; name: string; phase: "start" | "ok" | "error"; detail?: string; at: string }
  | { t: "perm"; title: string; state: "waiting" | "allowed" | "denied"; at: string }
  | { t: "memory"; items: { id: string; title: string; category: string; action: string }[]; at: string }
  | { t: "verify"; ok: boolean; issues: string[]; retry: boolean; attempt: number; at: string }
  | { t: "plan"; goal: string; reasoning: string; steps: { agent: string; task: string; group: number }[]; at: string };

export async function migrateChat() {
  await sql(`
    CREATE TABLE IF NOT EXISTS chat_conversations (
      id          SERIAL PRIMARY KEY,
      title       TEXT NOT NULL,
      sdk_session TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      id          SERIAL PRIMARY KEY,
      conv_id     INT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
      role        TEXT NOT NULL CHECK (role IN ('user','assistant')),
      content     TEXT NOT NULL DEFAULT '',
      status      TEXT NOT NULL DEFAULT 'done',
      steps       JSONB NOT NULL DEFAULT '[]',
      attachments JSONB NOT NULL DEFAULT '[]',
      error       TEXT,
      task_id     INT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      finished_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS chat_messages_conv ON chat_messages (conv_id, id);
    -- BITTA SUHBAT: bot, sayt, miya va telefondagi gaplar shu yerda uchrashadi
    ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS shared BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS via TEXT;
  `);
  // server qayta ishga tushgan bo'lsa — yarim qolgan javoblar
  await sql(
    `UPDATE chat_messages SET status='error', error='Server qayta ishga tushdi — javob yakunlanmadi', finished_at=now()
      WHERE status IN ('queued','running')`
  );
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const [m] = await sql(`SELECT id FROM chat_conversations WHERE shared LIMIT 1`);
  mainId = (m ?? (await sql(`INSERT INTO chat_conversations (title, shared) VALUES ('Asosiy suhbat (bot bilan bitta)', true) RETURNING id`))[0]).id;
}

// ---------------------------------------------------------------- BITTA SUHBAT (bot = sayt = miya = telefon)
let mainId = 0;
export type Via = "bot" | "sayt" | "miya" | "telefon";
type Live = { key: number; via: Via; q: string; text: string; done: boolean; ok: boolean; ids: string[] };
let toBot: ((q: string, text: string, via: Via) => Promise<unknown>) | null = null;
/** Saytda berilgan buyruqning javobi botga ham boradi */
export const setBotOut = (f: typeof toBot) => void (toBot = f);
/** Miyada jonli ko'rinish: javob yozilayotganda va tugaganda (SSE «live») */
function announcer(key: () => number, via: Via, q: string, device?: string) {
  bus.emit("via", { via, device });
  const a: Live = { key: 0, via, q: q.slice(0, 300), text: "", done: false, ok: true, ids: [] };
  let seg = -1, t: NodeJS.Timeout | null = null;
  const out = () => ((t = null), (a.key = key()), bus.emit("live", { ...a, text: a.text.slice(0, 6000) }));
  return {
    ids: (ids: string[]) => void (a.ids = ids),
    part(delta: string, segment: number) {
      if (segment !== seg) (seg = segment), (a.text = "");
      a.text += delta;
      t ??= setTimeout(() => a.done || out(), 150);
    },
    end(text: string, ok: boolean) {
      if (t) clearTimeout(t);
      Object.assign(a, { text, ok, done: true });
      out();
      if (ok && (via === "sayt" || via === "miya")) void toBot?.(q, text, via).catch((e) => console.warn("botga javob:", e?.message ?? e));
    },
  };
}
/** Bot, miya yoki telefondan kelgan ish: saytdagi asosiy suhbatda ham jonli ko'rinadi. Navbat tartibi buzilmaydi (yozish fonda) */
export function shareRun(via: Via, said: string, sink: CoreSink, device?: string): { sink: CoreSink; bind(job: CoreJob): CoreJob } {
  let id = 0;
  const files: Attachment[] = [];
  const row = (async () => {
    const cols = "id, role, content, status, steps, attachments, via, created_at";
    const [user] = await sql(`INSERT INTO chat_messages (conv_id, role, content, status, via) VALUES ($1,'user',$2,'done',$3) RETURNING ${cols}`, [mainId, said, via]);
    const [assistant] = await sql(`INSERT INTO chat_messages (conv_id, role, content, status, via) VALUES ($1,'assistant','','queued',$2) RETURNING ${cols}`, [mainId, via]);
    id = assistant.id;
    await sql(`UPDATE chat_conversations SET updated_at=now() WHERE id=$1`, [mainId]);
    push(mainId, id, "new", { user, assistant });
  })().catch((e) => console.warn("umumiy suhbat:", e?.message ?? e));
  const say = announcer(() => id, via, said, device);
  const end = async (status: string, text: string, error: string | null) => {
    await row;
    if (!id) return;
    jobs.delete(id);
    await sql(`UPDATE chat_messages SET status=$2, content=$3, error=$4, finished_at=now() WHERE id=$1`, [id, status, text, error]).catch(() => {});
    push(mainId, id, status === "done" || status === "error" ? "final" : "error", status === "done" || status === "error" ? { content: text, ok: status === "done" } : { kind: status, message: error });
  };
  return {
    sink: {
      ...sink,
      onStart: async (i) => {
        void row.then(async () => {
          await sql(`UPDATE chat_messages SET status='running', task_id=$2 WHERE id=$1 AND status='queued'`, [id, i.taskId]).catch(() => {});
          push(mainId, id, "start", i);
        });
        await sink.onStart?.(i);
      },
      onRecall: (ids) => (say.ids(ids), sink.onRecall?.(ids)),
      onText: (delta, segment) => {
        say.part(delta, segment);
        if (id) push(mainId, id, "delta", { text: delta, segment });
        sink.onText?.(delta, segment);
      },
      onPermission: (ev) => {
        if (id) push(mainId, id, "step", { step: { t: "perm", title: ev.title, state: ev.state, at: new Date().toISOString() } });
        sink.onPermission?.(ev);
      },
      onFile: sink.onFile && (async (f) => {
        const err = await sink.onFile!(f);
        if (!err) {
          await row;
          const a: Attachment = { path: f.rel, name: f.name, kind: /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name) ? "image" : "file", size: f.size };
          files.push(a);
          await sql(`UPDATE chat_messages SET attachments=$2 WHERE id=$1`, [id, JSON.stringify(files)]).catch(() => {});
          push(mainId, id, "file", { attachment: a });
        }
        return err;
      }),
      onFinal: async (text, ok) => {
        await end(ok ? "done" : "error", text, ok ? null : text);
        say.end(text, ok);
        await sink.onFinal(text, ok);
      },
      onError: async (m, kind) => {
        await end(kind === "error" ? "error" : kind, kind === "error" ? m : "", m);
        say.end(kind === "aborted" ? "To'xtatildi." : m, false);
        await sink.onError(m, kind);
      },
    },
    bind: (job) => (void row.then(() => job.done).then(() => jobs.delete(id)), void row.then(() => id && jobs.set(id, job)), job),
  };
}

const push = (conv: number, msg: number, op: string, data: Record<string, unknown> = {}) => bus.emit("chat", { op, conv, msg, ...data });

const jobs = new Map<number, CoreJob>(); // assistant message id → Core ishi

type Attachment = { path: string; name: string; kind: string; size: number };

function cleanAttachments(list: unknown): Attachment[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 8).map((a: any) => {
    const rel = String(a?.path ?? "");
    const abs = path.resolve(WORKSPACE, rel);
    if (!abs.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(abs)) throw new HttpError(400, "Biriktirma topilmadi");
    return { path: path.relative(WORKSPACE, abs), name: String(a?.name ?? path.basename(abs)).slice(0, 120), kind: String(a?.kind ?? "file"), size: fs.statSync(abs).size };
  });
}

function sinkFor(conv: number, msg: number, ownerId: number, said = ""): CoreSink {
  const main = conv === mainId;
  const live = main ? announcer(() => msg, "sayt", said) : null;
  let seen = 0;
  const steps: Step[] = [];
  const outFiles: Attachment[] = []; // agent yaratgan fayllar — javobga biriktiriladi, yuklab olinadi
  let text = "";
  let segment = 0;
  let flushT: NodeJS.Timeout | null = null;
  const now = () => new Date().toISOString();
  const saveSteps = () => {
    if (flushT) return;
    flushT = setTimeout(() => {
      flushT = null;
      void sql(`UPDATE chat_messages SET steps=$2 WHERE id=$1`, [msg, JSON.stringify(steps)]).catch(() => {});
    }, 400);
  };
  const step = (s: Step, key?: (x: Step) => boolean) => {
    const i = key ? steps.findIndex(key) : -1;
    if (i >= 0) steps[i] = s;
    else steps.push(s);
    push(conv, msg, "step", { step: s });
    saveSteps();
  };
  const finish = async (status: string, content: string, error: string | null) => {
    if (flushT) clearTimeout(flushT);
    flushT = null;
    jobs.delete(msg);
    await sql(`UPDATE chat_messages SET status=$2, content=$3, error=$4, steps=$5, finished_at=now() WHERE id=$1`, [msg, status, content, error, JSON.stringify(steps)]);
    await sql(`UPDATE chat_conversations SET updated_at=now() WHERE id=$1`, [conv]);
  };
  return {
    source: "web",
    approvalChatId: ownerId,
    timeoutMs: TIMEOUT_MS,
    owner: true,
    extraSystem:
      "JAVOB KANALI: ARES dashboard chat'i (Neural Chat). Markdown ishlat: sarlavhalar, ro'yxatlar, **qalin**, `kod`, ```til ... ``` bloklar, jadvallar. " +
      "Telegram uzunlik cheklovi yo'q, lekin aniq va tuzilgan yoz. Ruxsat kerak bo'lgan amallar uchun tasdiq Yusufbekning Telegram'iga tugma bo'lib boradi — kerak bo'lsa shuni ayt.",
    ...(main ? { context: async (resumed: boolean) => ((seen = Date.now()), chatContext(ownerId, resumed)) } : {}),
    onRecall: (ids) => live?.ids(ids),
    getSession: async () => main ? getChatSession(ownerId) : ((await sql(`SELECT sdk_session FROM chat_conversations WHERE id=$1`, [conv]))[0]?.sdk_session as string | null) ?? null,
    saveSession: async (id) => main ? saveChatSession(ownerId, id) : void (await sql(`UPDATE chat_conversations SET sdk_session=$2 WHERE id=$1`, [conv, id])),
    onStart: async ({ taskId, flowId }) => {
      await sql(`UPDATE chat_messages SET status='running', task_id=$2 WHERE id=$1`, [msg, taskId]);
      push(conv, msg, "start", { taskId, flowId });
    },
    onAgent: ({ agent, title, phase }) => {
      if (agent === "core") return;
      const prev = [...steps].reverse().find((s) => s.t === "agent" && s.agent === agent && s.phase === "start") as Extract<Step, { t: "agent" }> | undefined;
      if (phase === "start") step({ t: "agent", agent, title, phase, at: now() });
      else if (prev) {
        const i = steps.lastIndexOf(prev);
        steps[i] = { ...prev, phase, at: now() };
        push(conv, msg, "step", { step: steps[i], index: i });
        saveSteps();
      }
    },
    onTool: (ev) => step({ t: "tool", ...ev, detail: ev.detail?.slice(0, 600), at: now() }, (x) => x.t === "tool" && x.id === ev.id),
    onMemory: (items) => step({ t: "memory", items, at: now() }, (x) => x.t === "memory"),
    onVerify: (v) => step({ t: "verify", ...v, at: now() }, (x) => x.t === "verify"),
    onPlan: (p) => step({ t: "plan", goal: p.goal, reasoning: p.reasoning, steps: p.steps, at: now() }, (x) => x.t === "plan"),
    onPermission: (ev) =>
      step({ t: "perm", title: ev.title, state: ev.state, at: now() }, (x) => x.t === "perm" && x.title === ev.title && x.state === "waiting"),
    onText: (delta, seg) => {
      if (seg !== segment) {
        segment = seg;
        text = "";
      }
      text += delta;
      live?.part(delta, seg);
      push(conv, msg, "delta", { text: delta, segment: seg });
    },
    onFile: async (f) => {
      const kind = /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name) ? "image" : /\.(pptx?|pdf|docx?|xlsx?|csv|odt|odp|ods|md|txt)$/i.test(f.name) ? "doc" : "file";
      const a: Attachment = { path: f.rel, name: f.name, kind, size: f.size };
      outFiles.push(a);
      await sql(`UPDATE chat_messages SET attachments=$2 WHERE id=$1`, [msg, JSON.stringify(outFiles)]);
      push(conv, msg, "file", { attachment: a });
      audit("chat", "Fayl yuborildi (dashboard)", { target: f.rel, detail: `${Math.round(f.size / 1024)} KB` });
      return null;
    },
    onNotice: async (notice) => {
      const [r] = await sql(`UPDATE chat_messages SET content = content || $2 WHERE id=$1 RETURNING content`, [msg, `\n\n${notice}`]);
      if (r) push(conv, msg, "final", { content: r.content, ok: true });
    },
    onFinal: async (content, ok) => {
      await finish(ok ? "done" : "error", content, ok ? null : content);
      push(conv, msg, "final", { content, ok });
      if (main) {
        live!.end(content, ok);
        await remember(ownerId, "egasi", said, true);
        await remember(ownerId, "ares", content, true);
        if (seen) await markSeen(ownerId, seen);
      }
    },
    onError: async (message, kind) => {
      live?.end(kind === "aborted" ? "To'xtatildi." : message, false);
      const status = kind === "timeout" ? "timeout" : kind === "aborted" ? "aborted" : "error";
      await finish(status, text, message);
      push(conv, msg, "error", { kind: status, message });
    },
  };
}

async function readBody(req: http.IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new HttpError(413, `Maksimal hajm ${Math.round(max / 1024 / 1024)} MB`);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

const json = (res: http.ServerResponse, o: unknown) => {
  res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(o));
};

let coreRef: Core | null = null;
let ownerRef = 0;

/** Chatda yangi suhbat ochib, topshiriqni Core'ga yuborish (Task Engine "Qayta bajarish" uchun) */
export async function startChatRun(text: string, title: string): Promise<{ conversation_id: number; message_id: number }> {
  if (!coreRef) throw new HttpError(503, "Core tayyor emas");
  const [c] = await sql(`INSERT INTO chat_conversations (title) VALUES ($1) RETURNING id`, [title.slice(0, 70)]);
  await sql(`INSERT INTO chat_messages (conv_id, role, content, status) VALUES ($1,'user',$2,'done')`, [c.id, text]);
  const [asst] = await sql(`INSERT INTO chat_messages (conv_id, role, content, status) VALUES ($1,'assistant','','queued') RETURNING id`, [c.id]);
  const job = coreRef.enqueue(text, sinkFor(c.id, asst.id, ownerRef));
  jobs.set(asst.id, job);
  push(c.id, asst.id, "status", { status: "queued", queue: coreRef.state() });
  return { conversation_id: c.id, message_id: asst.id };
}

export function registerChat(core: Core, ownerId: number) {
  coreRef = core;
  ownerRef = ownerId;
  api("GET", /^\/api\/chat\/meta$/, async () => ({ voice: voiceEnabled, queue: core.state(), timeoutMin: TIMEOUT_MS / 60_000 }));

  api("GET", /^\/api\/chat\/conversations$/, async () =>
    sql(
      `SELECT c.id, c.title, c.shared, c.created_at, c.updated_at,
              (SELECT count(*)::int FROM chat_messages m WHERE m.conv_id=c.id) AS messages,
              (SELECT status FROM chat_messages m WHERE m.conv_id=c.id AND m.role='assistant' ORDER BY id DESC LIMIT 1) AS last_status
         FROM chat_conversations c ORDER BY c.shared DESC, c.updated_at DESC LIMIT 100`
    )
  );

  api("GET", /^\/api\/chat\/conversations\/(\d+)$/, async ({ params }) => {
    const [c] = await sql(`SELECT id, title, created_at, updated_at FROM chat_conversations WHERE id=$1`, [Number(params[0])]);
    if (!c) throw new HttpError(404, "Suhbat topilmadi");
    const messages = await sql(
      `SELECT id, role, content, status, steps, attachments, error, task_id, via, created_at, finished_at
         FROM chat_messages WHERE conv_id=$1 ORDER BY id DESC LIMIT 200`,
      [c.id]
    );
    return { conversation: c, messages: messages.reverse() };
  });

  api("POST", /^\/api\/chat\/send$/, async ({ body }) => {
    const text = String(body?.text ?? "").trim();
    if (!text) throw new HttpError(400, "Xabar bo'sh");
    if (text.length > MAX_TEXT) throw new HttpError(413, `Xabar juda uzun (≤ ${MAX_TEXT} belgi)`);
    const attachments = cleanAttachments(body?.attachments);
    let convId = body?.conversation_id ? Number(body.conversation_id) : null;
    if (convId) {
      const [c] = await sql(`SELECT id FROM chat_conversations WHERE id=$1`, [convId]);
      if (!c) throw new HttpError(404, "Suhbat topilmadi");
    } else {
      const [c] = await sql(`INSERT INTO chat_conversations (title) VALUES ($1) RETURNING id`, [text.replace(/\s+/g, " ").slice(0, 70)]);
      convId = c.id as number;
    }
    const [user] = await sql(
      `INSERT INTO chat_messages (conv_id, role, content, status, attachments) VALUES ($1,'user',$2,'done',$3) RETURNING id, role, content, status, steps, attachments, created_at`,
      [convId, text, JSON.stringify(attachments)]
    );
    const [asst] = await sql(
      `INSERT INTO chat_messages (conv_id, role, content, status) VALUES ($1,'assistant','','queued') RETURNING id, role, content, status, steps, attachments, created_at`,
      [convId]
    );
    await sql(`UPDATE chat_conversations SET updated_at=now() WHERE id=$1`, [convId]);
    if (isStop(text)) {
      const r = stopEverything(core, "sayt chati");
      const [done] = await sql(`UPDATE chat_messages SET status='done', content=$2, finished_at=now() WHERE id=$1 RETURNING id, role, content, status, steps, attachments, created_at`, [asst.id, r.text]);
      return { conversation_id: convId, user, assistant: done, queue: core.state() };
    }
    const prompt = attachments.length
      ? `${text}\n\n[Biriktirilgan fayllar — ARES workspace ichida (Read bilan o'qiladi):\n${attachments.map((a) => `- ${a.path} (${a.kind}, ${a.name})`).join("\n")}]`
      : text;
    const job = core.enqueue(prompt, sinkFor(convId!, asst.id, ownerId, text));
    jobs.set(asst.id, job);
    push(convId!, asst.id, "status", { status: "queued", queue: core.state() });
    return { conversation_id: convId, user, assistant: asst, queue: core.state() };
  });

  api("POST", /^\/api\/chat\/stop$/, async ({ body }) => {
    const id = Number(body?.message_id);
    const job = jobs.get(id);
    if (!job) throw new HttpError(404, "Bu javob allaqachon tugagan");
    job.cancel();
    return { ok: true };
  });

  api("POST", /^\/api\/chat\/conversations\/(\d+)\/delete$/, async ({ params }) => {
    const id = Number(params[0]);
    if (id === mainId) throw new HttpError(400, "Asosiy suhbat bot bilan bitta, u o'chirilmaydi. Yangidan boshlash: botda /new");
    const [busy] = await sql(`SELECT id FROM chat_messages WHERE conv_id=$1 AND status IN ('queued','running') LIMIT 1`, [id]);
    if (busy) throw new HttpError(409, "Suhbatda javob hali yozilyapti — avval to'xtating");
    await sql(`DELETE FROM chat_conversations WHERE id=$1`, [id]);
    return { ok: true };
  });

  // Fayl biriktirish: workspace/chat-uploads/YYYY-MM-DD/<tasodifiy>-<nom>
  apiRaw("POST", /^\/api\/chat\/upload$/, async ({ req, res, query }) => {
    const name = (query.get("name") ?? "fayl").replace(/[^\w.\- ]+/g, "_").slice(0, 80) || "fayl";
    const kind = ["file", "image", "code", "doc"].includes(query.get("kind") ?? "") ? query.get("kind")! : "file";
    const buf = await readBody(req, 25 * 1024 * 1024);
    if (!buf.length) throw new HttpError(400, "Fayl bo'sh");
    const day = new Date().toISOString().slice(0, 10);
    const dir = path.join(UPLOAD_DIR, day);
    fs.mkdirSync(dir, { recursive: true });
    const abs = path.join(dir, `${crypto.randomBytes(4).toString("hex")}-${name}`);
    fs.writeFileSync(abs, buf);
    audit("chat", "Chatga fayl yuklandi", { target: name, detail: `${kind}, ${Math.round(buf.length / 1024)} KB` });
    json(res, { path: path.relative(WORKSPACE, abs), name, kind, size: buf.length });
  });

  // Agent yaratgan (yoki yuklangan) faylni yuklab olish — faqat chat xabarlariga biriktirilgan fayllar
  apiRaw("GET", /^\/api\/chat\/file$/, async ({ res, query }) => {
    const rel = String(query.get("path") ?? "");
    const [ok] = await sql(`SELECT 1 FROM chat_messages WHERE attachments @> $1::jsonb LIMIT 1`, [JSON.stringify([{ path: rel }])]);
    if (!ok) throw new HttpError(404, "Fayl topilmadi");
    const abs = path.resolve(WORKSPACE, rel);
    if (!abs.startsWith(path.resolve(WORKSPACE) + path.sep) || !fs.existsSync(abs)) throw new HttpError(404, "Fayl serverda yo'q");
    const name = path.basename(abs);
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": String(fs.statSync(abs).size),
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    });
    fs.createReadStream(abs).pipe(res);
  });

  // Ovozli xabar → matn
  apiRaw("POST", /^\/api\/chat\/voice$/, async ({ req, res }) => {
    if (!voiceEnabled) throw new HttpError(503, "Ovoz uchun Railway'da GROQ_API_KEY (yoki OPENAI_API_KEY) kerak");
    const mime = String(req.headers["content-type"] ?? "audio/webm").split(";")[0];
    const buf = await readBody(req, 10 * 1024 * 1024);
    if (buf.length < 1000) throw new HttpError(400, "Ovoz juda qisqa");
    const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") || mime.includes("m4a") ? "m4a" : "webm";
    const text = (await transcribe(buf, `voice.${ext}`, mime)).trim();
    json(res, { text });
  });
}
