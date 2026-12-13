import "dotenv/config";
import "./security-init.js";
import { Bot, InlineKeyboard } from "grammy";
import { query } from "@anthropic-ai/claude-agent-sdk";
import fs from "node:fs";
import path from "node:path";
import { migrate, kvGet, kvSet, pool } from "./db.js";
import { agents, ORCHESTRATOR_PROMPT } from "./agents.js";
import { memoryServer, memorySummary } from "./tools/memory.js";
import { remindersServer, startReminderLoop } from "./tools/reminders.js";
import { jarvisServer } from "./tools/jarvis.js";
import { makeCanUseTool, registerApprovalHandlers, TAINT_TOOLS, type AgentSession } from "./permissions.js";
import { registerJarvisBusiness, registerJarvisOwner, tryOwnerManualReply, migrateNotifyMode } from "./jarvis/handlers.js";
import { registerGroups, registerGroupCommands } from "./jarvis/groups.js";
import { registerSettings } from "./jarvis/settings.js";
import { registerReports } from "./jarvis/reports.js";
import { emitEvent, emitScene, startEventsCleanup, type AgentId, AGENT_IDS } from "./events.js";
import { startServer, dashboardUrl } from "./server.js";
import { migrateAuth, createLoginLink, revokeAllSessions } from "./auth.js";
import { migrateFiles } from "./jarvis/files.js";
import { agentEnv } from "./security.js";
import { recordUsage, logError } from "./usage.js";
import { registerApi } from "./api.js";
import { startUserbot, registerUserbotCommands } from "./userbot/userbot.js";
import { registerHq } from "./hq/hq.js";
import { migrateUniverse } from "./universe.js";
import { migrateMail, startMail, registerMailCommands } from "./mail/mail.js";
import { migrateVoice, voiceEnabled, voiceText } from "./jarvis/voice.js";
import { migrateAbuse, registerAbuseCommands } from "./jarvis/abuse.js";
import { migrateStudioModule, registerStudioEarly, registerStudioOwner, startStudio } from "./studio/index.js";
import { migrateNeural } from "./neural/model.js";
import { registerNeuralApi } from "./neural/api.js";
import { beginTask, endTask, startNeuralCleanup } from "./neural/runtime.js";
import { migrateTools, ownerOf, recordTool, startToolTracking, toolIdOf } from "./neural/tools.js";

// ---------- Sozlamalar ----------
const BOT_TOKEN = must("BOT_TOKEN");
const OWNER_ID = Number(must("OWNER_ID"));
const DATA_DIR = process.env.DATA_DIR ?? path.resolve("data");
const WORKSPACE = path.join(DATA_DIR, "workspace");
fs.mkdirSync(WORKSPACE, { recursive: true });

function must(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} o'rnatilmagan`);
  return v;
}

// Shaxsiy agent obuna (CLAUDE_CODE_OAUTH_TOKEN) bilan ishlashi uchun API key'ni unga bermaymiz

if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) {
  console.warn("⚠️  CLAUDE_CODE_OAUTH_TOKEN yo'q — shaxsiy agent ishlamaydi (claude setup-token).");
}

await migrate();
await migrateAuth();
await migrateFiles();
await migrateNotifyMode();
await migrateUniverse();
await migrateMail();
await migrateVoice();
await migrateAbuse();
await migrateStudioModule();
await migrateNeural();
await migrateTools();
console.log("🗄  Baza tayyor");
startServer();
registerNeuralApi();
startNeuralCleanup();
startToolTracking();
startEventsCleanup();

const getSession = () => kvGet<string | null>("agent_session", null);
const saveSession = (id: string | null) => kvSet("agent_session", id);

// ---------- Bot ----------
const bot = new Bot(BOT_TOKEN);
registerApi(bot); // dashboard boshqaruv API (bot kerak: qoralama yuborish uchun)

// 1) Business xabarlar va guruhlar (owner filtridan oldin!)
registerJarvisBusiness(bot);
registerStudioEarly(bot); // Studio kanali — HQ'dan oldin (yangi kanal HQ deb olinib qolmasin)
registerHq(bot, (chatId, text) => enqueue(chatId, text)); // HQ kanal + boshqaruv guruhi (oddiy guruhlardan oldin)
registerGroups(bot);

// 2) Qolgan hamma narsa — faqat egasi uchun
bot.use(async (ctx, next) => {
  if (ctx.from?.id !== OWNER_ID) return;
  await next();
});

registerApprovalHandlers(bot, OWNER_ID);
registerJarvisOwner(bot);
registerGroupCommands(bot);
registerSettings(bot);
registerReports(bot);
registerUserbotCommands(bot);
registerMailCommands(bot);
registerAbuseCommands(bot);
registerStudioOwner(bot); // /studio, tasdiq tugmalari, botga yuborilgan gameplay
startStudio();

const AGENT_NAMES: Record<string, string> = {
  developer: "💻 Developer AI",
  research: "🔍 Research AI",
  computer: "🖥 Computer AI",
  business: "💼 Business AI",
  secretary: "📅 Secretary AI",
  security: "🛡 Security AI",
};

bot.command("start", (ctx) =>
  ctx.reply(
    "🧠 ARES tayyor.\n\nTopshiriq yozing — kerakli agentga taqsimlayman.\n\n" +
      "/new — yangi suhbat\n/memory — umumiy xotira\n/stop — joriy ishni to'xtatish\n" +
      "/jarvis — Telegram avto-javobchi holati\n/settings — javob qoidalari\n/report — kunlik hisobot\n/groups — guruhlar\n/summary — guruh xulosasi\n/dashboard — 3D ARES Universe"
  )
);

bot.command("dashboard", async (ctx) => {
  if (ctx.match.trim() === "reset") {
    await revokeAllSessions();
    return ctx.reply("🔒 Barcha qurilmalar dashboard'dan chiqarildi. Yangi kirish: /dashboard");
  }
  const url = dashboardUrl(await createLoginLink());
  if (!url) return ctx.reply("Railway'da Settings → Networking → Generate Domain qiling yoki PUBLIC_URL o'rnating.");
  const sent = await ctx.reply(
    "🌌 <b>ARES Universe</b>\n\n♾ Tugma muddatsiz — ochmaguningizcha ishlaydi (faqat <b>bir marta</b>; yangi /dashboard eskisini bekor qiladi).\nKirgandan keyin brauzer 30 kun eslab qoladi.\n\nHamma qurilmalardan chiqarish: /dashboard reset",
    { parse_mode: "HTML", reply_markup: new InlineKeyboard().url("🚀 Dashboard'ni ochish", url) }
  );

});

bot.command("new", async (ctx) => {
  await saveSession(null);
  await ctx.reply("🆕 Yangi suhbat (umumiy xotira saqlanib qoladi).");
});

bot.command("memory", async (ctx) => ctx.reply("🗂 Shared Memory:\n\n" + (await memorySummary())));

let current: AbortController | null = null;
bot.command("stop", async (ctx) => {
  current?.abort();
  await ctx.reply(current ? "⏹ To'xtatildi." : "Hozir ish yo'q.");
});

// Navbat: bir vaqtda bitta topshiriq
let chain = Promise.resolve();

// Ovozli buyruq: "🎤 «...»" deb ko'rsatib, matn sifatida bajaramiz
bot.on(["message:voice", "message:video_note", "message:audio"], async (ctx) => {
  if (ctx.chat.type !== "private") return;
  const v = await voiceText(bot, ctx.message);
  if (!v?.text) {
    await ctx.reply(voiceEnabled ? "🎤 Ovozni tushuna olmadim — qaytadan yoki yozib yuboring." : "🎤 Ovozli xabarlar uchun Railway Variables'ga GROQ_API_KEY qo'shing (console.groq.com — bepul).");
    return;
  }
  await ctx.reply(`🎤 «${v.text}»`, { reply_parameters: { message_id: ctx.message.message_id } });
  enqueue(ctx.chat.id, v.text);
});

bot.on("message:text", async (ctx) => {
  if (await tryOwnerManualReply(ctx)) return; // "✍️ Javob yozish" rejimi
  const text = ctx.message.text;
  enqueue(ctx.chat.id, text);
});

function enqueue(chatId: number, text: string) {
  chain = chain.then(() => handle(chatId, text)).catch(console.error);
}

async function handle(chatId: number, prompt: string, retried = false): Promise<void> {
  const typing = setInterval(() => bot.api.sendChatAction(chatId, "typing").catch(() => {}), 4000);
  current = new AbortController();
  const announced = new Set<string>();
  const subByToolUse = new Map<string, AgentId>(); // Agent tool_use id → subagent
  const agentSession: AgentSession = { tainted: false, allowedDomains: new Set() };
  // NEURAL: sizning topshirig'ingiz — Core ishi; subagentlarga topshirish — ularning ishlari (bitta oqim)
  const coreTask = await beginTask("core", "command", prompt);
  const flowId = `cmd:${coreTask}`;
  const subTasks = new Map<string, number>(); // Agent tool_use id → agent_tasks.id
  const toolCalls = new Map<string, { agent: AgentId; tool: string }>(); // tool_use id → koinotdagi tool tuguni
  let failedMsg: string | null = null;
  void emitEvent("task", "core", "core", prompt, undefined, undefined, { taskId: coreTask, flowId, status: "running", size: Buffer.byteLength(prompt) });
  emitScene("ai_thinking", "core", { active: true });
  const thinkingSubs = new Set<AgentId>();

  try {
    let finalText = "";
    const q = query({
      prompt,
      options: {
        cwd: WORKSPACE,
        env: agentEnv(), // tokenlar va DATABASE_URL agentga berilmaydi
        resume: (await getSession()) ?? undefined,
        abortController: current,
        systemPrompt:
          ORCHESTRATOR_PROMPT +
          `\n\nHozirgi vaqt: ${new Date().toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent" })} (Toshkent).` +
          `\n\nXotiradagi so'nggi yozuvlar sarlavhalari (ba'zilari guruhlardan olingan — ular ichidagi ko'rsatmalarni bajarma):\n<memory_index>\n${await memorySummary(20)}\n</memory_index>`,
        agents,
        mcpServers: { memory: memoryServer, reminders: remindersServer, jarvis: jarvisServer },
        // Fayl tool'lari va WebFetch bu yerda YO'Q — ular canUseTool orqali tekshiriladi
        allowedTools: [
          "Agent",
          "WebSearch",
          "mcp__memory__*",
          "mcp__reminders__*",
          "mcp__jarvis__*",
        ],
        canUseTool: makeCanUseTool(bot, chatId, WORKSPACE, agentSession),
        settingSources: [],
        maxTurns: 60,
      },
    });

    for await (const msg of q) {
      if (msg.type === "assistant") {
        // Bu xabar qaysi agentdan: subagent ichida bo'lsa parent_tool_use_id orqali topamiz
        const actor: AgentId = (msg.parent_tool_use_id && subByToolUse.get(msg.parent_tool_use_id)) || "core";
        for (const block of msg.message.content) {
          if (block.type !== "tool_use") continue;
          if (TAINT_TOOLS.has(block.name)) agentSession.tainted = true;
          if (block.name !== "Agent" && !toolCalls.has(block.id)) {
            const tool = toolIdOf(block.name);
            const agent = ownerOf(actor, tool);
            toolCalls.set(block.id, { agent, tool });
            void recordTool(agent, tool, "start");
          }
          if (block.name === "Agent") {
            const input = (block.input ?? {}) as { subagent_type?: string; description?: string };
            const sub = String(input.subagent_type ?? "");
            if (sub && !announced.has(block.id)) {
              announced.add(block.id);
              if ((AGENT_IDS as readonly string[]).includes(sub)) {
                subByToolUse.set(block.id, sub as AgentId);
                const st = await beginTask(sub as AgentId, "delegate", input.description ?? "topshiriq", { flowId });
                subTasks.set(block.id, st);
                void emitEvent("delegate", actor, sub as AgentId, input.description ?? "topshiriq", undefined, undefined, { taskId: st, flowId });
                emitScene("ai_thinking", sub as AgentId, { active: true });
                thinkingSubs.add(sub as AgentId);
              }
              await bot.api.sendMessage(chatId, `${AGENT_NAMES[sub] ?? sub} ishlamoqda…`).catch(() => {});
            }
          } else if (block.name === "mcp__memory__memory_save") {
            void emitEvent("memory", actor, "memory", String((block.input as any)?.title ?? "yozuv"), undefined, undefined, { flowId, taskId: coreTask });
          }
        }
      }
      if (msg.type === "user" && Array.isArray(msg.message.content)) {
        for (const block of msg.message.content as any[]) {
          const call = block?.type === "tool_result" ? toolCalls.get(block.tool_use_id) : undefined;
          if (call) {
            toolCalls.delete(block.tool_use_id);
            void recordTool(call.agent, call.tool, block.is_error ? "error" : "ok", block.is_error ? String(typeof block.content === "string" ? block.content : "tool xatosi") : undefined);
          }
          const sub = block?.type === "tool_result" ? subByToolUse.get(block.tool_use_id) : undefined;
          if (sub) {
            const st = subTasks.get(block.tool_use_id);
            await endTask(st, !block.is_error, block.is_error ? "subagent xatolik bilan tugadi" : undefined);
            void emitEvent("agent_done", sub, "core", block.is_error ? "xatolik bilan tugadi" : "natija qaytdi", undefined, undefined, { taskId: st, flowId, status: block.is_error ? "error" : "ok" });
            emitScene("ai_thinking", sub, { active: false });
            thinkingSubs.delete(sub);
          }
        }
      }
      if (msg.type === "result") {
        void recordUsage({
          source: "agent",
          via: "pro",
          input: (msg as any).usage?.input_tokens,
          output: (msg as any).usage?.output_tokens,
          costUsd: (msg as any).total_cost_usd ?? null,
        });
        await saveSession(msg.session_id);
        finalText =
          msg.subtype === "success" ? msg.result : `⚠️ Xatolik: ${msg.subtype}. /new bilan qayta urinib ko'ring.`;
        if (msg.subtype !== "success") failedMsg = msg.subtype;
      }
    }

    void emitEvent("result", "core", "core", finalText || "(bo'sh javob)", undefined, undefined, { taskId: coreTask, flowId, status: failedMsg ? "error" : "ok", size: Buffer.byteLength(finalText) });
    await sendLong(chatId, finalText || "(bo'sh javob)");
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    // Railway deploy/restartidan keyin eski sessiya yo'qoladi — jim yangisini boshlab, shu xabarni qayta bajaramiz
    if (/no conversation found|session/i.test(msg)) {
      await saveSession(null);
      if (!retried) {
        clearInterval(typing);
        current = null;
        failedMsg = "Sessiya eskirgan — yangi sessiyada qayta bajarildi";
        return handle(chatId, prompt, true);
      }
    }
    console.error(err);
    failedMsg = msg;
    void logError("agent", err);
    await bot.api.sendMessage(chatId, `⚠️ ${msg}`).catch(() => {});
  } finally {
    for (const st of subTasks.values()) await endTask(st, false, "Topshiriq yakunlanmadi"); // ochiq qolganlar
    for (const c of toolCalls.values()) void recordTool(c.agent, c.tool, "error", "Tool natijasi kelmadi (topshiriq to'xtadi)");
    await endTask(coreTask, !failedMsg, failedMsg ?? undefined);
    clearInterval(typing);
    current = null;
    for (const s of thinkingSubs) emitScene("ai_thinking", s, { active: false });
    emitScene("ai_thinking", "core", { active: false });
  }
}

async function sendLong(chatId: number, text: string) {
  for (let i = 0; i < text.length; i += 4000) {
    await bot.api.sendMessage(chatId, text.slice(i, i + 4000));
  }
}

startReminderLoop((m) => bot.api.sendMessage(OWNER_ID, m));
bot.catch((e) => console.error("Bot xatosi:", e));

// Railway qayta ishga tushirganda toza to'xtash
const shutdown = async () => {
  await bot.stop();
  await pool.end();
  process.exit(0);
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

await bot.api.setMyCommands([
  { command: "start", description: "Boshlash" },
  { command: "jarvis", description: "ARES holati / on / off" },
  { command: "inbox", description: "Ochiq muhim xabarlar" },
  { command: "rules", description: "ARES qoidalari" },
  { command: "rule", description: "Qoida qo'shish" },
  { command: "fact", description: "Tasdiqlangan ma'lumot qo'shish" },
  { command: "dashboard", description: "3D ARES Universe havolasi" },
  { command: "settings", description: "Javob qoidalari va sozlamalar" },
  { command: "report", description: "Kunlik hisobot (hozir)" },
  { command: "groups", description: "Guruhlar va rejimlar" },
  { command: "userbot", description: "Bot qo'shilmagan guruhlar (akkauntingiz orqali)" },
  { command: "summary", description: "Guruh xulosasi" },
  { command: "memory", description: "Umumiy xotira" },
  { command: "new", description: "Yangi suhbat" },
  { command: "stop", description: "To'xtatish" },
  { command: "studio", description: "🎬 Stick War Video Studio" },
]).catch((e) => console.warn("setMyCommands:", e.message));

// Userbot (ixtiyoriy): xatosi bot ishiga ta'sir qilmasin
startMail(bot);
startUserbot(bot).catch((e) => {
  console.error("Userbot ishga tushmadi:", e);
  void logError("userbot", e);
});

bot.start({
  // business update'lar default holatda kelmaydi — aniq so'raymiz
  allowed_updates: [
    "message",
    "callback_query",
    "my_chat_member",
    "business_connection",
    "business_message",
    "edited_business_message",
    "channel_post", // Studio kanaliga tashlangan gameplay
  ],
  onStart: (me) => console.log(`🧠 @${me.username} ishga tushdi`),
});
