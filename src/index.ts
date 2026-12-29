import "dotenv/config";
import "./security-init.js";

// Agent SDK har topshiriqda "allowedTools canUseTool'ni chetlab o'tadi" deb ogohlantiradi — bu ataylab
// (Agent, WebSearch, memory/reminders/jarvis/studio MCP — ruxsatsiz). Logni to'ldirmasin; boshqa ogohlantirishlar qoladi.
process.removeAllListeners("warning");
process.on("warning", (w: Error & { code?: string }) => {
  if (w.code === "CLAUDE_SDK_CAN_USE_TOOL_SHADOWED") return;
  console.warn(w);
});
import { Bot, InlineKeyboard, InputFile } from "grammy";
import type { Message } from "grammy/types";
import fs from "node:fs";
import path from "node:path";
import { migrate, kvGet, kvSet, pool, sql } from "./db.js";
import { redact } from "./security.js";
import { chunks, toHtml } from "./chat/format.js";
import { fullMode, initCoreMode, registerCoreMode } from "./core-mode.js";
import { isAuthError, loadClaudeToken, registerClaudeTokenEarly, registerClaudeTokenOwner, TOKEN_HINT } from "./claude-token.js";
import { getAutonomy, initAutonomy, setAutonomy } from "./autonomy.js";
import { memorySummary } from "./tools/memory.js";
import { startReminderLoop } from "./tools/reminders.js";
import { registerApprovalHandlers } from "./permissions.js";
import { chatContext, clearChat, getChatSession, markSeen, quietly, remember, replyBlock, saveChatSession, trackOutgoing } from "./chat/context.js";
import { splitTables, tablePng, tableText, tableXlsx } from "./chat/tables.js";
import { downloadTelegramFile } from "./jarvis/files.js";
import { createCore, planText, type CoreSink } from "./core.js";
import { migrateWorkflows, registerWorkflowApi, startWorkflows } from "./workflows/engine.js";
import { migrateChat, registerChat, setBotOut, shareRun } from "./chat/chat.js";
import { registerMenu } from "./life/menu.js";
import { announce, cameOnline, migrateDevices, registerDevices } from "./devices/index.js";
import { migrateDeviceLog } from "./devices/log.js";
import { isStop, stopEverything } from "./life/stop.js";
import { migrateMemoryEngine } from "./memory/engine.js";
import { registerMemoryApi } from "./memory/api.js";
import { audit, migrateAudit, registerSecurityApi } from "./security/audit.js";
import { registerMiyaApi } from "./life/miya.js";
import { initSelf } from "./life/self.js";
import { migrateReflect } from "./life/reflect.js";
import { migrateApproval, registerApprovals } from "./life/approval.js";
import { initInner } from "./life/inner.js";
import { initPersona } from "./life/persona.js";
import { budget, initControl, onBudgetNotice, setLimit } from "./life/control.js";
import { migrateLife, startLife } from "./life/heartbeat.js";
import { registerHole } from "./life/hole.js";
import { runSinov, sinovAfterRestart } from "./life/sinov.js";
import { toolLabel } from "./life/labels.js";
import { migrateMind, registerMindApi, startMind } from "./mind/mind.js";
import { migrateSocial, registerSocial } from "./tools/social.js";
import { startOpsMonitor } from "./tools/ops.js";
import { migrateGithub, registerGithubBot, registerGithubHttp } from "./github/app.js";
import { getDefaultRepo, migrateDevChannel, registerDevChannel, setDefaultRepo } from "./github/devchannel.js";
import { registerLegalPages } from "./legal.js";
import { migrateGraph } from "./neural/graph.js";
import { seedSkills } from "./neural/skills.js";
import { registerHealthApi, startHealth } from "./neural/health.js";
import { registerJarvisBusiness, registerJarvisOwner, tryOwnerManualReply, migrateNotifyMode } from "./jarvis/handlers.js";
import { registerGroups, registerGroupCommands } from "./jarvis/groups.js";
import { registerSettings } from "./jarvis/settings.js";
import { registerReports } from "./jarvis/reports.js";
import { startEventsCleanup } from "./events.js";
import { api, startServer, dashboardUrl, publicBase, setAuthNotifier, setCodeSender } from "./server.js";
import { migrateAuth, createLoginCode, createLoginLink, passwordProblem, passwordSet, revokeAllSessions, setPassword } from "./auth.js";
import { migrateFiles } from "./jarvis/files.js";
import { logError } from "./usage.js";
import { registerApi } from "./api.js";
import { migrateTgAccounts, registerTgAccounts } from "./userbot/accounts.js";
import { startUserbot, registerUserbotCommands } from "./userbot/userbot.js";
import { registerHq } from "./hq/hq.js";
import { migrateUniverse } from "./universe.js";
import { migrateScenes, newProject, openProject } from "./life/scenes.js";
import { migrateMail, startMail, registerMailCommands } from "./mail/mail.js";
import { migrateVoice, voiceEnabled, voiceText } from "./jarvis/voice.js";
import { migrateAbuse, registerAbuseCommands } from "./jarvis/abuse.js";
import { migrateStudioModule, registerStudioEarly, registerStudioOwner, startStudio } from "./studio/index.js";
import { migrateStickersModule, registerStickersOwner, startStickers } from "./stickers/index.js";
import { migratePcModule, registerPcOwner, startPc } from "./pc/index.js";
import { migratePhone, startPhone } from "./phone/hub.js";
import { registerPhoneOwner } from "./phone/telegram.js";
import { registerWake } from "./phone/wake.js";
import { registerRoomsEarly, registerRoomsOwner, roomOf } from "./rooms.js";
import { registerMediaChannels, registerMediaOwner } from "./media/channels.js";
import { startCs2 } from "./cs2/cs2.js";
import { migrateNeural } from "./neural/model.js";
import { registerNeuralApi } from "./neural/api.js";
import { startNeuralCleanup } from "./neural/runtime.js";
import { migrateTools, startToolTracking } from "./neural/tools.js";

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
// AVTO REJIM: holat bazadan (standart — avto)
await initCoreMode(); // /model, /rejim
const tokenNote = await loadClaudeToken(); // Telegram'dan almashtirilgan Claude tokeni (bo'lsa)
await initAutonomy({ get: () => kvGet<string | null>("autonomy", null), set: (v) => kvSet("autonomy", v) });
await migrateAuth();
await migrateFiles();
await migrateNotifyMode();
await migrateUniverse();
await migrateScenes();
await migrateTgAccounts();
await migrateMail();
await migrateVoice();
await migrateAbuse();
await migrateStudioModule();
await migrateStickersModule();
await migratePcModule();
await migratePhone();
await migrateNeural();
await migrateTools();
await migrateChat();
await migrateDeviceLog();
await migrateDevices();
await migrateMemoryEngine();
await migrateAudit();
await migrateMind();
await migrateLife();
await initSelf(); // o'zlik: DATA_DIR/persona/self.json
await migrateReflect();
await migrateApproval();
await initPersona(); // shaxsiyat: DATA_DIR/persona/ARES.md, EGASI.md
await initControl(); // pauza, kunlik limit
await migrateSocial();
await migrateGithub();
await migrateDevChannel();
await migrateWorkflows();
await seedSkills().catch((e) => console.error("skills seed:", e));
await migrateGraph(); // TIRIK TARMOQ (birinchi marta — bazadagi tarixdan tiklanadi)
console.log("🗄  Baza tayyor");
startServer();
registerNeuralApi();
startNeuralCleanup();
startToolTracking();
startEventsCleanup();

// ---------- Bot ----------
const bot = new Bot(BOT_TOKEN);
const talkChats = new Set<number>([OWNER_ID]); // egasi ARES bilan gaplashadigan chatlar (boshqa chatlar jurnalga yozilmaydi)
trackOutgoing(bot, (id) => talkChats.has(id) || roomOf(id) !== null);
registerClaudeTokenEarly(bot, OWNER_ID, (id) => roomOf(id) !== null); // eng birinchi: tokenli xabar boshqa modullarga o'tmasin
if (tokenNote) void bot.api.sendMessage(OWNER_ID, `🔑 ${tokenNote}`).catch(() => {});
registerApi(bot); // dashboard boshqaruv API (bot kerak: qoralama yuborish uchun)
const core = createCore(bot, WORKSPACE); // markaziy orkestrator: Telegram va dashboard chat'i uchun umumiy
registerWorkflowApi(); // /api/workflows — avtomatlashtirish (trigger → agentlar → hisobot)
startWorkflows(core, bot, OWNER_ID);
registerChat(core, OWNER_ID); // ARES Neural Chat (dashboard)
registerMemoryApi(); // ARES MEMORY oynasi
registerHealthApi(bot, api); // TIRIK TARMOQ: tool'lar haqiqiy tekshiruvi
startHealth(bot);
startOpsMonitor(bot, OWNER_ID); // Monitor/Ops AI: xizmat ishdan chiqsa, xatolar ko'paysa, xarajat oshsa — ogohlantirish
registerSecurityApi(); // SECURITY CORE: kalitlar holati, amallar jurnali
registerLegalPages(); // /privacy va /terms — Google OAuth uchun ochiq sahifalar
await initInner(() => core.state());
registerMiyaApi(core, bot, OWNER_ID); // 3D MIYA: /miya/index.html
registerMindApi(); // ARES ONG: kundalik, maqsadlar, reja
// ARES ONG: kuniga belgilangan vaqtda o'zi fikrlaydi; rejaga BITTA ruxsat — Core butun rejani qayta so'ramasdan bajaradi
startMind({
  bot,
  ownerId: OWNER_ID,
  runApproved: async (prompt) => {
    let out = "";
    const base = telegramSink(OWNER_ID);
    const job = core.enqueue(prompt, {
      ...base,
      preApproved: true,
      // ONG rejasi alohida suhbatda — egasining asosiy suhbat konteksti aralashmaydi
      context: undefined,
      getSession: async () => null,
      saveSession: async () => {},
      onFinal: async (text, ok) => {
        out = text;
        await base.onFinal(`🧠 ONG rejasi bo'yicha hisobot:\n\n${text}`, ok);
      },
    });
    await job.done;
    return out;
  },
});

// 1) Business xabarlar va guruhlar (owner filtridan oldin!)
registerJarvisBusiness(bot);
registerGithubHttp(); // /github/setup, /github/manifest, /github/installed, /github/webhook (HMAC)
registerGithubBot(bot, OWNER_ID, { setDefault: setDefaultRepo, getDefault: getDefaultRepo });
registerSocial(bot, OWNER_ID); // Social Media AI: kanallar ro'yxati (keyingi handlerlarga o'tkazadi) + post tasdiqlari
// KOD KANALI: #site/#bot/#design @akk/repo → Planner → Developer → Critic → PR → [Merge] [Bekor]
registerDevChannel(bot, OWNER_ID, WORKSPACE, async (job, prompt, ghServer) => {
  let out = { text: "", ok: false };
  const j = core.enqueue(prompt, {
    source: "telegram",
    approvalChatId: OWNER_ID,
    getSession: async () => null, // har vazifa — alohida suhbat
    saveSession: async () => {},
    preApproved: true, // buyruqni egasi o'zi bergan; xavfli buyruqlar (tarmoq, kalitlar) baribir so'raladi
    timeoutMs: 30 * 60_000,
    mcp: { servers: { gh: ghServer }, allow: ["mcp__gh__*"] },
    extraSystem: `Bu kod kanali vazifasi #${job.id} (${job.repo}). Faqat mcp__gh__ tool'lari bilan shu repo'da ishla.`,
    onFinal: async (text, ok) => void (out = { text, ok }),
    onError: async (msg) => void (out = { text: msg, ok: false }),
  });
  await j.done;
  return out;
});
registerMediaChannels(bot); // «Yuklash» va «Ares musiqa» kanallari
registerRoomsEarly(bot); // Ish kanallari (Kompyuter, Stiker) — eng oldin: kanal postlari egasining buyrug'i sifatida
registerStudioEarly(bot); // Studio kanali — HQ'dan oldin (yangi kanal HQ deb olinib qolmasin)
registerHq(bot, (chatId, text, msg) => enqueue(chatId, text, msg)); // HQ kanal + boshqaruv guruhi (oddiy guruhlardan oldin)
registerGroups(bot);

// 2) Qolgan hamma narsa — faqat egasi uchun
bot.use(async (ctx, next) => {
  if (ctx.from?.id !== OWNER_ID) return;
  await next();
});

registerApprovalHandlers(bot, OWNER_ID);
registerClaudeTokenOwner(bot); // /token
registerApprovals(bot, OWNER_ID); // o'zlik takliflari
registerHole(bot, OWNER_ID); // muddati tugagan xotiralar: o'chirishdan oldin so'raydi
registerCoreMode(bot, OWNER_ID); // /model, /rejim
registerTgAccounts(bot, OWNER_ID); // /telegram — qo'shimcha akkauntlar (faqat o'qish)
registerJarvisOwner(bot);
registerGroupCommands(bot);
registerSettings(bot);
registerReports(bot);
registerUserbotCommands(bot);
registerMailCommands(bot);
registerAbuseCommands(bot);
registerMediaOwner(bot);
registerRoomsOwner(bot); // /kanal — ish kanallarini ulash/uzish
startCs2(bot); // CS2 Highlights AI: tugun, maxfiy kanal (bir marta), /cs2kanal
registerStudioOwner(bot); // /studio, tasdiq tugmalari, botga yuborilgan gameplay
startStudio();
registerStickersOwner(bot); // /stiker: matndan animatsiya, rasmdan video stiker, paket
startStickers();
registerPcOwner(bot); // /kompyuter, /ochish, /ekran — Windows kompyuterdagi ARES Agent
startPc(bot);
registerWake(bot, OWNER_ID); // /uygotish — «Ares» sozlamalari
registerPhoneOwner(bot); // /telefon — Android ilova: ulash, holat
startPhone(core, bot, OWNER_ID, (id, name, ip) => void announce("phone", id, name, ip), (id, name) => void cameOnline("phone", id, name));
registerDevices(bot, OWNER_ID, (t) => enqueue(OWNER_ID, t), (via) => void stopEverything(core, via)); // ulash, tasdiq, navbat, qoidalar

registerMenu(bot, core); // /ulash /qurilmalar /holat /vazifalar /xotira /tarix

bot.command("start", (ctx) =>
  quietly(() =>
    ctx.reply(
      "🧠 ARES tayyor. Oddiy gap bilan yozing yoki ovozli xabar yuboring, rasm va fayl ham bo'ladi.\n\n" +
        "Masalan:\n• Kompyuterda Chrome'ni och\n• Ali chegirma so'raganini eslab qol\n• Har kuni soat 9 da vazifalarimni yoz\n\n" +
        "/ulash — qurilma qo'shish\n/qurilmalar — ulangan qurilmalar\n/holat — hozir nima qilyapman\n/vazifalar — vazifa va eslatmalar\n/xotira — nimalarni bilaman\n/tarix — oxirgi ishlar\n" +
        "/stop — hammasini to'xtatish\n/davom — to'xtaganini davom ettirish\n/miya — saytdagi miya\n\nBotda boshlagan ishni saytda ham davom ettirasiz."
    )
  )
);

// KIRISH KODI: sahifadagi "Kod yuborish" — kod faqat egasining shaxsiy chatiga keladi
setCodeSender(async (code, from) => {
  const dev = /iPhone|iPad/.test(from.ua) ? "iPhone/iPad" : /Android/.test(from.ua) ? "Android" : /Windows/.test(from.ua) ? "Windows" : /Mac OS/.test(from.ua) ? "Mac" : /Linux/.test(from.ua) ? "Linux" : "noma'lum qurilma";
  await bot.api.sendMessage(
    OWNER_ID,
    `🔐 <b>Dashboard kirish kodi:</b> <code>${code}</code>\n\n5 daqiqa amal qiladi, bir marta ishlaydi.\nSo'radi: ${dev} · IP ${from.ip.replace(/[<>&]/g, "")}\n\n⚠️ Agar siz so'ramagan bo'lsangiz — kodni hech kimga bermang. Hamma qurilmalardan chiqarish: /dashboard reset`,
    { parse_mode: "HTML" }
  );
});

// PAROL: /parol — o'rnatish/almashtirish (xabar darhol o'chiriladi, barcha qurilmalar chiqariladi)
const devName = (ua: string) =>
  /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "noma'lum qurilma";
let lastFailNote = 0;
setAuthNotifier(async (kind, from) => {
  const temp = from.ua.startsWith("🔒");
  const who = `${devName(from.ua)} · IP ${from.ip.replace(/[<>&]/g, "")}${temp ? "\n🔒 Begona qurilma rejimi: 3 soatda yoki brauzer yopilganda o'zi chiqadi" : ""}`;
  if (kind === "fail" && Date.now() - lastFailNote < 10 * 60_000) return; // 10 daqiqada bir marta
  if (kind === "fail") lastFailNote = Date.now();
  const text =
    kind === "login"
      ? `✅ Dashboard'ga kirildi\n${who}\n\nSiz bo'lmasangiz: /parol bilan parolni almashtiring va /dashboard reset yozing.`
      : kind === "locked"
        ? `🚨 Dashboard'ga juda ko'p noto'g'ri parol kiritildi — parol bilan kirish 1 soatga yopildi.\nOxirgi urinish: ${who}\n\nParolni almashtirish: /parol`
        : `⚠️ Dashboard'ga noto'g'ri parol kiritildi\n${who}`;
  await bot.api.sendMessage(OWNER_ID, text).catch(() => {});
});

bot.command("parol", async (ctx) => {
  if (ctx.from?.id !== OWNER_ID || ctx.chat.type !== "private") return;
  const pw = ctx.match.trim();
  if (!pw) {
    const has = await passwordSet();
    return ctx.reply(
      `🔑 Dashboard paroli: ${has ? "o'rnatilgan" : "hali o'rnatilmagan"}\n\n` +
        `O'rnatish yoki almashtirish:\n<code>/parol yangi_parol</code>\n\n` +
        `Xohlaganingizcha tanlang: kamida 4 ta belgi, bo'shliqsiz.\n` +
        `Parol qo'ysangiz, saytga kirishda parol ham, botga keladigan kod ham so'raladi. Qo'ymasangiz, kodning o'zi yetadi.\n` +
        `Xabaringiz darhol o'chiriladi, parol bazada faqat shifrlangan (hash) holda saqlanadi. Almashtirilganda hamma qurilmalar chiqariladi.`,
      { parse_mode: "HTML" }
    );
  }
  await ctx.deleteMessage().catch(() => {}); // parol chatda qolmasin
  const bad = passwordProblem(pw);
  if (bad) return ctx.reply(`❌ ${bad}\nQayta urining: /parol <yangi parol>`);
  await setPassword(pw);
  await revokeAllSessions();
  audit("auth", "Dashboard paroli o'rnatildi/almashtirildi", { decision: "telegram" });
  const base = publicBase();
  await ctx.reply(`✅ Yangi parol o'rnatildi. Endi kirishda parol va botdagi kod so'raladi. Xabaringiz o'chirildi, barcha qurilmalar chiqarildi.${base ? `\n\nKirish: ${base}` : ""}`);
});

bot.command("kod", async (ctx) => {
  if (ctx.from?.id !== OWNER_ID) return;
  const code = await createLoginCode();
  audit("auth", "Kirish kodi so'raldi (/kod)", { decision: "telegram" });
  const base = publicBase();
  await ctx.reply(`🔐 Kirish kodi: <code>${code}</code>\n5 daqiqa amal qiladi, bir marta ishlaydi.${base ? `\n\nSayt: ${base}` : ""}`, { parse_mode: "HTML" });
});

bot.command("dashboard", async (ctx) => {
  if (ctx.match.trim() === "reset") {
    await revokeAllSessions();
    audit("auth", "Barcha sessiyalar bekor qilindi (/dashboard reset)", { decision: "telegram" });
    return ctx.reply("🔒 Barcha qurilmalar dashboard'dan chiqarildi. Yangi kirish: /dashboard");
  }
  const url = dashboardUrl(await createLoginLink());
  if (!url) return ctx.reply("Railway'da Settings → Networking → Generate Domain qiling yoki PUBLIC_URL o'rnating.");
  const sent = await ctx.reply(
    "🧠 <b>ARES</b>\n\n♾ Tugma muddatsiz — ochmaguningizcha ishlaydi (faqat <b>bir marta</b>; yangi /dashboard eskisini bekor qiladi).\nKirgandan keyin brauzer 30 kun eslab qoladi.\n\nHamma qurilmalardan chiqarish: /dashboard reset",
    { parse_mode: "HTML", reply_markup: new InlineKeyboard().url("🚀 Dashboard'ni ochish", url) }
  );

});

// BOSHQARUV: /pauza, /davom, /limit, /sinov
bot.command("pauza", async (ctx) => {
  const had = await core.pause();
  await quietly(() => ctx.reply(`⏸ To'xtadim.${had ? " Boshlangan ish esimda, davom ettirsam bo'ladi." : ""} Yangi buyruqlar navbatda kutadi.\nDavom ettirish: /davom · Butunlay bekor qilish: /stop`));
});
bot.command("davom", async (ctx) => {
  const had = await core.resume();
  await quietly(() => ctx.reply(had ? "▶️ To'xtagan ishni davom ettiryapman." : "▶️ Davom etyapman."));
});
bot.command("limit", async (ctx) => {
  const v = Number(ctx.match.trim().replace(",", ".").replace("$", ""));
  if (ctx.match.trim() && Number.isFinite(v) && v >= 0) await setLimit(v);
  const b = await budget();
  await quietly(() => ctx.reply(`💵 Bugun: ${b.spent.toFixed(2)} $ / ${b.limit ? `${b.limit} $` : "limitsiz"}\n(Obunada bu haqiqiy pul emas, taxminiy sarf.)\n\nO'zgartirish: /limit 10 · Limitsiz: /limit 0`));
});
bot.command("sinov", async (ctx) => {
  if (ctx.chat.type !== "private") return;
  await quietly(() => ctx.reply("🧪 Haqiqiy Claude bilan 9 ta sinov boshlandi. 4–6 daqiqa ketadi, tugagach natijasini yozaman. Miyani ochib tursangiz, jonli ko'rasiz."));
  void runSinov(core, OWNER_ID, WORKSPACE, (t) => quietly(() => bot.api.sendMessage(OWNER_ID, t))).catch((e) => console.error("sinov:", e));
});

bot.command("miya", async (ctx) => {
  if (ctx.chat.type !== "private") return;
  const url = dashboardUrl(await createLoginLink());
  if (!url) return ctx.reply("Railway'da PUBLIC_URL o'rnatilmagan.");
  await quietly(() => ctx.reply("🧠 ARES miyasi: xotira, o'ylar va jonli oqim.\n\nHavola bir marta ishlaydi, keyin brauzer 30 kun eslab qoladi.", { reply_markup: new InlineKeyboard().url("🧠 Miyani ochish", url) }));
});

bot.command("new", async (ctx) => {
  await clearChat(ctx.chat.id);
  await quietly(() => ctx.reply("🆕 Shu chatda yangi suhbat (boshqa chatlar va umumiy xotira saqlanib qoladi)."));
});

bot.command("stop", async (ctx) => {
  const r = stopEverything(core, "bot");
  await quietly(() => ctx.reply(r.text));
});

// AVTO REJIM: /avto on | off — ruxsat so'ralmasin (avto) yoki har xavfli amalda so'ralsin (sora)
bot.command("avto", async (ctx) => {
  const arg = String(ctx.match ?? "").trim().toLowerCase();
  if (arg === "on" || arg === "off") {
    const v = arg === "on" ? "avto" : "sora";
    await setAutonomy(v);
    audit("control", `Avto rejim: ${v === "avto" ? "yoqildi" : "o'chirildi"}`, { decision: v });
    return ctx.reply(
      v === "avto"
        ? "🤖 AVTO REJIM yoqildi. O'zingiz buyurgan ishni so'ramasdan bajaradi: yuborish, o'chirish, o'rnatish ham. To'lovdan oldin va siz aytmagan narsada «Ruxsat / Rad etish» so'raydi.\n/jurnal — oxirgi avtomatik amallar"
        : "🔐 SO'RA rejimi: xavfli amallardan oldin Telegram'da ruxsat tugmasi keladi."
    );
  }
  return ctx.reply(`Hozirgi rejim: ${getAutonomy() === "avto" ? "🤖 AVTO" : "🔐 SO'RA"}\n/avto on — ruxsat so'ramasin\n/avto off — har xavfli amalda so'rasin`);
});

// /jurnal — oxirgi 20 ta avtomatik amal (audit logdan)
bot.command("jurnal", async (ctx) => {
  const rows = await sql<{ at: Date; action: string; decision: string | null; detail: string | null }>(
    `SELECT at, action, decision, detail FROM security_audit WHERE action LIKE 'AVTO%' ORDER BY id DESC LIMIT 20`
  ).catch(() => []);
  if (!rows.length) return ctx.reply("Jurnal bo'sh — hali avtomatik amal bo'lmagan.");
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const icon = (d: string | null) => (d === "rad" ? "⛔" : "✅");
  const lines = rows.map((r) => {
    const t = new Date(r.at).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
    return `${icon(r.decision)} <b>${t}</b> ${esc(r.action.replace(/^AVTO:\s*/, ""))}${r.detail ? `\n   <i>${esc(r.detail.slice(0, 160))}</i>` : ""}`;
  });
  await ctx.reply(`📒 <b>Oxirgi ${rows.length} ta avtomatik amal</b>\n\n${lines.join("\n")}`.slice(0, 4000), { parse_mode: "HTML" });
});

// Ovozli buyruq: "🎤 «...»" deb ko'rsatib, matn sifatida bajaramiz
bot.on(["message:voice", "message:video_note", "message:audio"], async (ctx) => {
  if (ctx.chat.type !== "private" && !roomOf(ctx.chat.id)) return;
  const v = await voiceText(bot, ctx.message);
  if (!v?.text) {
    await ctx.reply(voiceEnabled ? "🎤 Ovozni tushuna olmadim — qaytadan yoki yozib yuboring." : "🎤 Ovozli xabarlar uchun Railway Variables'ga GROQ_API_KEY qo'shing (console.groq.com — bepul).");
    return;
  }
  await ctx.reply(`🎤 «${v.text}»`, { reply_parameters: { message_id: ctx.message.message_id } });
  enqueue(ctx.chat.id, v.text, ctx.message);
});

bot.on("message:text", async (ctx) => {
  if (await tryOwnerManualReply(ctx)) return; // "✍️ Javob yozish" rejimi
  const text = ctx.message.text;
  enqueue(ctx.chat.id, text, ctx.message);
});

// RASM va FAYL: izohi — topshiriq. Albom bitta ish bo'lib boradi. (Stiker, fon rasmi va Studio handlerlari oldinroq ko'rib chiqadi)
const albums = new Map<string, { files: string[]; caption: string; msg: Message; timer?: NodeJS.Timeout }>();
bot.on(["message:photo", "message:document", "message:video", "message:animation"], async (ctx) => {
  if (ctx.chat.type !== "private" && !roomOf(ctx.chat.id)) return;
  const m = ctx.message;
  const f = m.photo?.at(-1) ?? m.document ?? m.video ?? m.animation;
  if (!f) return;
  const key = `${ctx.chat.id}:${m.media_group_id ?? m.message_id}`;
  const a = albums.get(key) ?? { files: [], caption: "", msg: m };
  albums.set(key, a);
  if (m.caption) a.caption = m.caption;
  clearTimeout(a.timer);
  try {
    if ((f.file_size ?? 0) > 20 * 1024 * 1024) throw new Error("20 MB dan katta — Telegram botga bunday faylni bermaydi");
    const file = await saveInbox(f.file_id, m, m.document?.file_name ?? m.video?.file_name ?? (m.photo ? `rasm_${m.message_id}.jpg` : `video_${m.message_id}.mp4`));
    a.files.push(file);
  } catch (e: any) {
    await quietly(() => ctx.reply(`⚠️ Faylni ololmadim: ${redact(String(e?.message ?? e))}`));
  }
  clearTimeout(a.timer);
  a.timer = setTimeout(() => {
    albums.delete(key);
    if (!a.files.length) return;
    const said = a.caption || "Shuni ko'rib chiq";
    enqueue(ctx.chat.id, `${said}\n\n[Egasi yuborgan fayllar — Read bilan och:\n${a.files.map((x) => `- ${x}`).join("\n")}]`, a.msg, `${said} [fayl: ${a.files.join(", ")}]`);
  }, m.media_group_id ? 1500 : 0);
});

/** Telegram faylini workspace/inbox ga saqlash → nisbiy yo'l */
async function saveInbox(fileId: string, m: Message, rawName: string): Promise<string> {
  const name = rawName.replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^\.+/, "").slice(-80) || "fayl";
  const file = path.join("inbox", `${m.message_id}_${name}`);
  fs.mkdirSync(path.join(WORKSPACE, "inbox"), { recursive: true });
  fs.writeFileSync(path.join(WORKSPACE, file), await downloadTelegramFile(bot, fileId));
  return file;
}

/** Telegram'dan kelgan topshiriq — umumiy Core navbatiga (javob shu chatga) */
function enqueue(chatId: number, text: string, msg?: Message, said = text) {
  talkChats.add(chatId);
  // Kompyuter kanalidagi har gap — egasining kompyuterida bajariladigan buyruq
  if (roomOf(chatId) === "pc") {
    // Kanalда odam odatda "/yusufbe ..." deb yozadi — boshidagi "/" ni olib tashlaymiz (bu buyruq emas, gap)
    text = text.replace(/^\/(?=\S)/, "");
    text = `[Kompyuter kanalidan: egasining kompyuterida bajar] ${text}`;
  }
  if (isStop(said)) return void quietly(() => bot.api.sendMessage(chatId, stopEverything(core, "bot").text)).catch(() => {});
  const np = chatId === OWNER_ID ? newProject(said) : null; // «Yangi loyiha och: …» — modelsiz
  if (np) return void openProject(np).then((t) => bot.api.sendMessage(chatId, `✨ ${t}`)).catch((e) => console.error("yangi loyiha:", e));
  const st = core.state();
  if (st.running + st.queued) void quietly(() => bot.api.sendMessage(chatId, "⏳ Navbatga qo'ydim — hozirgi ish tugashi bilan boshlayman. Hammasini to'xtatish: /stop")).catch(() => {});
  const sink = telegramSink(chatId, said, msg);
  if (chatId !== OWNER_ID) return void core.enqueue(text, sink); // ish kanallari — alohida suhbat
  const shared = shareRun("bot", said, sink);
  shared.bind(core.enqueue(text, shared.sink));
}
// Saytda (chat yoki miya) berilgan buyruq va javobi botda ham ko'rinadi
setBotOut(async (q, text) => {
  await quietly(() => bot.api.sendMessage(OWNER_ID, `🌐 Saytdan: «${q.replace(/\s+/g, " ").slice(0, 300)}»`, { disable_notification: true }));
  await quietly(() => sendAnswer(OWNER_ID, text));
});


/** Reply qilingan xabar: matni va (bo'lsa) rasmi/fayli workspace/inbox ga */
async function replied(msg?: Message): Promise<string> {
  const r = msg?.reply_to_message;
  if (!r) return "";
  const text = msg.quote?.text ? `${msg.quote.text}\n\n(to'liq xabar:)\n${r.text ?? r.caption ?? ""}` : (r.text ?? r.caption ?? "");
  const f = r.photo?.at(-1) ?? r.document ?? null;
  let file: string | null = null;
  if (f && (f.file_size ?? 0) <= 20 * 1024 * 1024) {
    try {
      file = await saveInbox(f.file_id, r as Message, r.document?.file_name ?? `rasm_${r.message_id}.jpg`);
    } catch (e: any) {
      console.warn("reply fayli:", e?.message ?? e);
      file = null;
    }
  }
  return replyBlock(text, file);
}


const AGENT_NAMES: Record<string, string> = {
  developer: "💻 Developer AI",
  research: "🔍 Research AI",
  computer: "🖥 Computer AI",
  business: "💼 Business AI",
  secretary: "📅 Secretary AI",
  planner: "🧭 Planner AI",
  critic: "🔍 Critic/QA AI",
  ops: "📟 Monitor/Ops AI",
  social: "📣 Social Media AI",
  data: "📊 Data/Analyst AI",
  browser: "🌐 Browser AI",
  devops: "🚀 DevOps AI",
  telegram: "✈️ Telegram AI",
  security: "🛡 Security AI",
};

function telegramSink(chatId: number, said = "", msg?: Message): CoreSink {
  const say = (t: string) => quietly(() => bot.api.sendMessage(chatId, t)); // jarayon xabarlari — kontekst jurnaliga yozilmaydi
  let seenUpTo = 0;
  let typing: NodeJS.Timeout | null = null;
  const stopTyping = () => {
    if (typing) clearInterval(typing);
    typing = null;
  };
  // TO'LIQ REJIM: bitta xabar ish davomida yangilanib turadi, javob kelganda o'chiriladi
  const full = said !== "" && fullMode();
  const live = { id: 0, did: [] as string[], note: "", act: "", shown: "", ended: false, timer: null as NodeJS.Timeout | null, last: Promise.resolve() };
  const draw = () => {
    live.timer = null;
    live.last = live.last.then(async () => {
      const text = `${live.note ? `${live.note.slice(0, 500)}\n\n` : ""}${[...live.did.slice(-4).map((x) => `✓ ${x}`), `${live.act || "Ishlayapman"}…`].join("\n")}`;
      if (live.ended || text === live.shown) return;
      live.shown = text;
      if (live.id) await bot.api.editMessageText(chatId, live.id, text);
      else live.id = (await quietly(() => bot.api.sendMessage(chatId, text, { disable_notification: true }))).message_id;
    }).catch(() => {});
  };
  const tick = () => void (live.ended || (live.timer ??= setTimeout(draw, live.id ? 3000 : 1500)));
  const endLive = async () => {
    live.ended = true;
    if (live.timer) clearTimeout(live.timer);
    await live.last;
    if (live.id) await bot.api.deleteMessage(chatId, live.id).catch(() => {});
  };
  return {
    source: "telegram",
    owner: said !== "",
    said,
    onProgress: (t) => ((live.note = t), tick()),
    onTool: full
      ? (ev) => {
          const l = toolLabel(ev.name);
          if (ev.phase === "start") live.act = l;
          else if (ev.phase === "ok" && live.did.at(-1) !== l) live.did.push(l), (live.act = "O'ylayapman");
          else if (ev.phase === "error") live.act = "Boshqa yo'l qidiryapman";
          tick();
        }
      : undefined,
    approvalChatId: chatId,
    getSession: () => getChatSession(chatId),
    saveSession: (id) => saveChatSession(chatId, id),
    context: async (resumed) => {
      seenUpTo = Date.now();
      const [c, r] = [await chatContext(chatId, resumed), await replied(msg)];
      return { text: [c.text, r].filter(Boolean).join("\n\n"), tainted: c.tainted || !!r };
    },
    onStart: () => {
      void bot.api.sendChatAction(chatId, "typing").catch(() => {});
      typing = setInterval(() => bot.api.sendChatAction(chatId, "typing").catch(() => {}), 4000);
    },
    // ARES BRAIN: bir nechta qadamli reja — Telegram'da qisqa ko'rinadi
    onPlan: async (plan) => {
      if (plan.steps.length >= 2) await say(`🧭 Reja: ${planText(plan)}`.slice(0, 1000)).catch(() => {});
    },
    // TASK ENGINE: reja to'liq bajarilmagan bo'lsa — qayta urinish haqida xabar
    onVerify: async (v) => {
      if (v.retry) await say(`🔁 Tekshiruv: ${v.issues.join("; ")} — qayta urinilmoqda`.slice(0, 1000)).catch(() => {});
    },
    onMemory: async (items) => {
      await say(`🧠 Eslab qolindi: ${items.map((m) => m.title).join("; ")}`.slice(0, 600)).catch(() => {});
    },
    onAgent: async ({ agent, phase }) => {
      if (!full && phase === "start" && AGENT_NAMES[agent]) await say(`${AGENT_NAMES[agent]} ishlamoqda…`).catch(() => {});
    },
    onFinal: async (text) => {
      stopTyping();
      await endLive();
      await quietly(() => sendAnswer(chatId, text));
      if (text.length < 400 && /API Error: 401|failed to authenticate|run \/login|invalid bearer/i.test(text)) await say(TOKEN_HINT).catch(() => {});
      // said bo'sh — ONG hisoboti: bu chatning sessiyasida yo'q, keyingi topshiriqqa qo'shiladi
      if (said) await remember(chatId, "egasi", said, true);
      await remember(chatId, "ares", text, !!said);
      if (said && seenUpTo) await markSeen(chatId, seenUpTo);
    },
    // Agent yaratgan fayl (slayd, PDF, …) — shu chatga hujjat bo'lib boradi
    onFile: async (f) => {
      if (f.size > 50 * 1024 * 1024) return `fayl ${Math.round(f.size / 1024 / 1024)} MB — Telegram bot 50 MB dan kattasini yubora olmaydi (dashboard chat'idan yuklab oling)`;
      try {
        void bot.api.sendChatAction(chatId, "upload_document").catch(() => {});
        await quietly(() => bot.api.sendDocument(chatId, new InputFile(f.abs, f.name), f.caption ? { caption: f.caption.slice(0, 1000) } : {}));
        audit("chat", "Fayl yuborildi (Telegram)", { target: f.rel, detail: `${Math.round(f.size / 1024)} KB` });
        return null;
      } catch (e: any) {
        return String(e?.description ?? e?.message ?? e).slice(0, 200);
      }
    },
    onNotice: async (text) => void (await say(text.slice(0, 3900)).catch(() => {})),
    onError: async (msg, kind) => {
      stopTyping();
      await endLive();
      if (kind !== "aborted") await say(`⚠️ ${msg}${isAuthError(msg) ? `\n\n${TOKEN_HINT}` : ""}`).catch(() => {});
    },
  };
}

/** Yakuniy javob: oddiy matn + telefonga moslangan jadvallar */
async function sendAnswer(chatId: number, text: string) {
  for (const p of splitTables(text)) {
    if (p.kind === "text") await sendLong(chatId, p.text);
    else if (p.kind === "pre") await bot.api.sendMessage(chatId, `<pre>${tableText(p.table).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`, { parse_mode: "HTML" });
    else {
      try {
        if (p.kind === "png") await bot.api.sendPhoto(chatId, new InputFile(tablePng(p.table), "jadval.png"));
        else await bot.api.sendDocument(chatId, new InputFile(await tableXlsx(p.table), "jadval.xlsx"), { caption: `📊 ${p.table.rows.length} qator` });
      } catch (e: any) {
        console.warn("jadval:", e?.message ?? e);
        await sendLong(chatId, [p.table.head, ...p.table.rows].map((r) => r.join(" · ")).join("\n"));
      }
    }
  }
}

async function sendLong(chatId: number, text: string) {
  for (const part of chunks(text)) {
    try {
      await bot.api.sendMessage(chatId, toHtml(part), { parse_mode: "HTML" });
    } catch (e: any) {
      if (!/can't parse|too long/i.test(String(e?.description ?? ""))) throw e;
      await bot.api.sendMessage(chatId, part.replace(/\*\*/g, "")); // format yaramasa ham javob yetib borsin
    }
  }
}

onBudgetNotice((t) => void quietly(() => bot.api.sendMessage(OWNER_ID, t)).catch(() => {}));
startLife((prompt) => core.enqueue(prompt, telegramSink(OWNER_ID, "(ARES o'zi uyg'ondi)")));
setTimeout(() => void sinovAfterRestart(core, OWNER_ID, (t) => quietly(() => bot.api.sendMessage(OWNER_ID, t))).catch((e) => console.error("sinov:", e)), 15_000).unref();
startReminderLoop((m) => bot.api.sendMessage(OWNER_ID, m), (t) => enqueue(OWNER_ID, `[Egasi oldindan buyurgan ish, vaqti keldi. Hozir bajar, natijasini yoz.] ${t}`, undefined, `⏰ ${t}`));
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
  { command: "ulash", description: "🔗 Qurilma ulash" },
  { command: "qurilmalar", description: "📟 Ulangan qurilmalar" },
  { command: "uygotish", description: "🎙 «Ares» sozlamalari" },
  { command: "holat", description: "🧠 Hozir nima qilyapti" },
  { command: "vazifalar", description: "📌 Vazifa va eslatmalar" },
  { command: "xotira", description: "🗂 Nimalarni biladi" },
  { command: "tarix", description: "🕘 Oxirgi ishlar" },
  { command: "stop", description: "⏹ Hammasini to'xtatish" },
  { command: "davom", description: "▶️ Davom ettirish" },
  { command: "miya", description: "🧠 Saytdagi 3D miya" },
  { command: "dashboard", description: "🌐 Saytga kirish havolasi" },
  { command: "jarvis", description: "ARES holati / on / off" },
  { command: "inbox", description: "Ochiq muhim xabarlar" },
  { command: "rules", description: "ARES qoidalari" },
  { command: "rule", description: "Qoida qo'shish" },
  { command: "fact", description: "Tasdiqlangan ma'lumot qo'shish" },
  { command: "settings", description: "Javob qoidalari va sozlamalar" },
  { command: "report", description: "Kunlik hisobot (hozir)" },
  { command: "github_add", description: "🐙 GitHub akkaunt ulash" },
  { command: "github_list", description: "🐙 Ulangan GitHub akkauntlar" },
  { command: "devkanal", description: "🛠 Kod kanalini ulash" },
  { command: "parol", description: "🔑 Dashboard parolini o'rnatish/almashtirish" },
  { command: "kod", description: "🔐 Dashboard kirish kodi (5 daqiqa)" },
  { command: "ong", description: "🧠 ARES ONG: hozir o'ylab, reja tuzsin" },
  { command: "groups", description: "Guruhlar va rejimlar" },
  { command: "userbot", description: "Bot qo'shilmagan guruhlar (akkauntingiz orqali)" },
  { command: "summary", description: "Guruh xulosasi" },
  { command: "new", description: "Shu chatda yangi suhbat" },
  { command: "pauza", description: "⏸ To'xtatib turish" },
  { command: "limit", description: "💵 Kunlik xarajat limiti" },
  { command: "sinov", description: "🧪 O'zini haqiqiy Claude bilan tekshirish" },
  { command: "model", description: "🧠 Model va rejimni tanlash" },
  { command: "telegram", description: "📲 Boshqa Telegram akkauntni ulash (o'qish)" },
  { command: "token", description: "🔑 Claude tokenini almashtirish" },
  { command: "avto", description: "🤖 Avto rejim: on / off" },
  { command: "jurnal", description: "📒 Oxirgi 20 ta avtomatik amal" },
  { command: "studio", description: "🎬 Stick War Video Studio" },
  { command: "stiker", description: "🎨 Animatsiyali stiker yasash" },
  { command: "emoji", description: "😀 Animatsiyali custom emoji" },
  { command: "seriya", description: "📦 Avto: butun emoji/stiker paketi" },
  { command: "uslub", description: "🎯 Stikerlar uchun yagona uslub" },
  { command: "kompyuter", description: "💻 Kompyuterni ulash va boshqarish" },
  { command: "telefon", description: "📱 Telefonni ulash (ARES ilovasi)" },
  { command: "kanal", description: "📢 Kanallar: Yuklash, Ares musiqa, Kompyuter, Stiker" },
  { command: "cs2kanal", description: "🎮 CS2 kanalini yaratish (maxfiy)" },
  { command: "ochish", description: "💻 Kompyuterda ilova/sayt ochish" },
  { command: "ekran", description: "📸 Kompyuter ekrani" },
  { command: "tahlil", description: "🔍 Kompyuterni to'liq tekshirish (disk, xotira, himoya, xatolar)" },
  { command: "tuzat", description: "🛠 Kompyuterni to'liq tuzatish (tahlil + mos tuzatishlar)" },
  { command: "admin", description: "🛡 Admin rejim (tuzatishlar UAC so'ramasligi uchun)" },
  { command: "qulfla", description: "🔒 Kompyuter ekranini qulflash" },
  { command: "fon", description: "🖼 Kompyuter fon rasmini o'zgartirish (rasm yuboring)" },
  { command: "xabar", description: "🔔 Kompyuter yonishi/o'chishi xabarlarini yoqish/o'chirish" },
  { command: "ochir", description: "⏻ Kompyuterni o'chirish (/qaytayoq, /uxlat, /ochirbekor)" },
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
