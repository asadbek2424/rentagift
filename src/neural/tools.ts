/**
 * NEURAL ENGINE — agent tool'lari (koinotdagi kichik tugunlar).
 * Ro'yxat KODDAN olinadi (agents.ts dagi tools, MCP serverlar, Telegram va Studio modullari) — o'ylab topilgan tool yo'q.
 * Ishlatish hisoblagichlari faqat real chaqiruvlardan:
 *   - Agent SDK tool_use / tool_result (index.ts)
 *   - Studio ishlari (agent_tasks: beginTask / endTask, kind = job)
 *   - Telegram hodisalari (message_in, reply, spam, notify)
 * WS: { type: "tool", tool: { agent, tool, phase: "start" | "ok" | "error", at } }
 */
import { sql } from "../db.js";
import { servicesOf } from "./health.js";
import { agents } from "../agents.js";
import { bus, type AgentId, type AresEvent } from "../events.js";

export type ToolKind = "sdk" | "mcp" | "module";
export type ToolDef = {
  agent: AgentId;
  tool: string;
  label: string;
  kind: ToolKind;
  desc: string;
  /** ruxsat siyosati (permissions.ts bo'yicha) */
  policy: string;
};

const SDK: Record<string, [string, string, string]> = {
  Read: ["Read", "Faylni o'qish", "workspace ichida — ruxsatsiz; tashqarisi — tasdiq bilan"],
  Write: ["Write", "Fayl yozish / yaratish", "workspace ichida — ruxsatsiz; tashqarisi — tasdiq bilan"],
  Edit: ["Edit", "Faylni tahrirlash", "workspace ichida — ruxsatsiz; tashqarisi — tasdiq bilan"],
  Glob: ["Glob", "Fayllarni nom bo'yicha topish", "workspace ichida — ruxsatsiz"],
  Grep: ["Grep", "Fayllar ichidan qidirish", "workspace ichida — ruxsatsiz"],
  Bash: ["Bash", "Terminal buyrug'ini bajarish", "HAR DOIM Telegram'da tasdiq so'raydi"],
  WebSearch: ["WebSearch", "Internetdan qidirish", "ruxsatsiz"],
  WebFetch: ["WebFetch", "Web sahifani o'qish", "begona matn o'qilgan sessiyada — domen bo'yicha tasdiq"],
};

const MEMORY: [string, string][] = [
  ["memory_search", "Umumiy xotiradan qidirish"],
  ["memory_read", "Xotira yozuvini o'qish"],
  ["memory_save", "Xotiraga yozish"],
  ["memory_delete", "Xotira yozuvini o'chirish"],
];
const REMINDERS: [string, string][] = [
  ["reminder_add", "Eslatma qo'yish"],
  ["reminder_list", "Eslatmalar ro'yxati"],
  ["reminder_delete", "Eslatmani o'chirish"],
];
const TELEGRAM: [string, string, string][] = [
  ["tg_receive", "Qabul", "Telegram Business orqali kelgan xabarlarni qabul qilish"],
  ["tg_reply", "Javob", "ARES javobini yuborish (avto / qoralama tasdig'i)"],
  ["tg_notify", "Bildirish", "Muhim xabarni sizga yetkazish"],
  ["tg_spam", "Spam filtr", "Spam va chiqish filtri"],
];
const STUDIO: [string, string, string][] = [
  ["ingest_tg", "Qabul", "Telegram kanaldan gameplay videoni olish"],
  ["process", "Tahlil", "Videoni tahlil qilish: janglar, idle qismlar"],
  ["render", "Montaj", "Montaj, ovoz, 16:9 render"],
  ["thumb", "Thumbnail", "Thumbnail yaratish"],
  ["upload", "YouTube yuklash", "YouTube'ga PRIVATE yuklash"],
  ["publish", "Public qilish", "Siz tasdiqlagach public qilish"],
  ["studio_overview", "Holat (AI)", "Core uchun: Studio statistikasi va videolar ro'yxati (faqat o'qish)"],
];

/** SDK'dagi tool nomi → registrdagi id ("mcp__memory__memory_save" → "memory_save", jarvis — bitta guruh) */
export function toolIdOf(name: string): string {
  if (name.startsWith("mcp__jarvis__")) return "jarvis";
  const m = /^mcp__[a-z]+__(.+)$/.exec(name);
  return m ? m[1] : name;
}

/** Tool qaysi agent tugunida chiziladi (xotira — Memory'da, jarvis — Telegram'da, eslatmalar — Secretary'da) */
export function ownerOf(actor: AgentId, toolId: string): AgentId {
  if (toolId.startsWith("memory_")) return "memory";
  if (toolId === "jarvis" || toolId === "telegram_send") return "telegram";
  if (toolId.startsWith("reminder_")) return "secretary";
  if (toolId.startsWith("studio_")) return "studio";
  if (toolId.startsWith("pc_")) return "pc";
  if (toolId.startsWith("sticker_")) return "stickers";
  if (toolId.startsWith("repo_")) return "developer";
  if (toolId === "plan") return "planner";
  if (toolId === "gh_verdict") return "critic";
  if (toolId.startsWith("gh_")) return "developer";
  if (toolId.startsWith("ops_")) return "ops";
  if (toolId.startsWith("social_")) return "social";
  if (toolId.startsWith("browser_")) return "browser";
  if (toolId.startsWith("devops_")) return "devops";
  if (toolId.startsWith("cs2_")) return "cs2";
  if (toolId.startsWith("image_")) return "research";
  if (toolId.startsWith("media_")) return "social";
  return actor;
}

/** Yangi agentlar tool'lari: [label, tavsif, siyosat] */
const EXTRA: Record<string, [string, string, string]> = {
  image_search: ["Rasm qidirish", "Wikipedia va Wikimedia Commons'dan rasm (litsenziya, muallif bilan)", "ruxsatsiz (faqat o'qish)"],
  image_from_page: ["Sahifadagi rasm", "Veb-sahifaning asosiy rasmlari (og:image, img)", "ruxsatsiz (ichki tarmoq taqiqlangan)"],
  image_download: ["Rasm yuklash", "Rasmni output/images ga yuklaydi, keyin Telegramga yuboriladi", "ruxsatsiz: faqat image/*, 15 MB gacha, ichki tarmoq taqiqlangan"],
  media_download: ["Video yuklash", "TikTok/Instagram/YouTube havolasidan video yoki mp3 → output/media, keyin Telegramga", "ruxsatsiz: faqat ro'yxatdagi saytlar, login'siz, 48 MB dan kattasi siqiladi"],
  plan: ["Reja (ARES BRAIN)", "Topshiriqni agentlarga bo'lib reja tuzish (mcp__brain__plan)", "ruxsatsiz"],
  ops_status: ["Tizim holati", "Xizmatlar, xatolar, AI sarfi, xarajat, limitlar, server", "faqat o'qish"],
  ops_errors: ["Xatolar jurnali", "error_log bo'yicha so'nggi xatolar", "faqat o'qish"],
  social_channels: ["Kanallar", "ARES admin bo'lgan Telegram kanallari", "faqat o'qish"],
  social_stats: ["Statistika", "Telegram, YouTube, Instagram ko'rsatkichlari", "faqat o'qish"],
  social_tg_post: ["Telegram post", "Kanalga post — egasining tasdig'i bilan", "faqat egasi tasdiqlasa joylanadi"],
  social_ig_post: ["Instagram post", "Instagram'ga rasm post — egasining tasdig'i bilan", "faqat egasi tasdiqlasa joylanadi"],
  browser_open: ["Sahifa ochish", "Haqiqiy brauzerda sahifa: matn va elementlar", "ruxsatsiz (ichki tarmoq taqiqlangan)"],
  browser_extract: ["Ma'lumot yig'ish", "Selektor yoki jadvallar bo'yicha matn", "ruxsatsiz"],
  browser_screenshot: ["Skrinshot", "Sahifa rasmi → output/*.png", "ruxsatsiz"],
  browser_click: ["Bosish", "Sahifadagi elementni bosish", "egasining ruxsati bilan"],
  browser_fill: ["Yozish", "Formaga matn yozish (parol taqiqlangan)", "egasining ruxsati bilan"],
  browser_select: ["Tanlash", "Ro'yxatdan qiymat tanlash", "egasining ruxsati bilan"],
  browser_press: ["Klavisha", "Enter/Tab va h.k.", "egasining ruxsati bilan"],
  devops_backup: ["Zaxira olish", "Baza zaxirasi (JSON, gzip) /data/backups", "ruxsatsiz"],
  devops_backups: ["Zaxiralar", "Mavjud zaxiralar ro'yxati", "faqat o'qish"],
  devops_railway_status: ["Deploy holati", "Railway: oxirgi deploylar", "faqat o'qish (RAILWAY_API_TOKEN)"],
  devops_railway_logs: ["Deploy loglari", "Railway: deploy loglari", "faqat o'qish (RAILWAY_API_TOKEN)"],
  devops_redeploy: ["Qayta deploy", "Railway xizmatini qayta deploy", "egasining ruxsati bilan"],
  gh_clone: ["Repo olish", "Kod kanali: vazifa repo'sini workspace'ga clone qilish", "faqat ulangan akkauntlar"],
  gh_diff: ["O'zgarishlar", "git diff (kod kanali)", "faqat o'qish"],
  gh_open_pr: ["PR ochish", "Yangi branch + Pull Request (main'ga to'g'ridan-to'g'ri emas)", "Critic PASS bo'lsagina"],
  gh_verdict: ["QA hukmi", "Critic: PASS/FAIL qayd etish", "faqat Critic"],
};

function build(): ToolDef[] {
  const out: ToolDef[] = [];
  const seen = new Set<string>();
  const add = (d: ToolDef) => {
    const k = `${d.agent}:${d.tool}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(d);
  };
  for (const [id, def] of Object.entries(agents)) {
    for (const raw of def.tools ?? []) {
      const tool = toolIdOf(raw);
      const owner = ownerOf(id as AgentId, tool);
      if (owner !== id) continue; // xotira/jarvis/eslatma — o'z agentida
      const s = SDK[tool] ?? EXTRA[tool];
      add({ agent: id as AgentId, tool, label: s?.[0] ?? tool, kind: SDK[tool] ? "sdk" : "mcp", desc: s?.[1] ?? tool, policy: s?.[2] ?? "ruxsatsiz" });
    }
  }
  add({ agent: "developer", tool: "gh_open_pr", label: EXTRA.gh_open_pr[0], kind: "mcp", desc: EXTRA.gh_open_pr[1], policy: EXTRA.gh_open_pr[2] });
  add({ agent: "planner", tool: "plan", label: EXTRA.plan[0], kind: "mcp", desc: EXTRA.plan[1], policy: EXTRA.plan[2] });
  for (const [tool, desc] of REMINDERS) add({ agent: "secretary", tool, label: tool, kind: "mcp", desc, policy: "ruxsatsiz (faqat o'z eslatmalaringiz)" });
  for (const [tool, desc] of MEMORY) add({ agent: "memory", tool, label: tool, kind: "mcp", desc, policy: "ruxsatsiz; guruhdan olingan yozuvlar ishonchsiz deb belgilanadi" });
  add({ agent: "telegram", tool: "jarvis", label: "Telegram CRM", kind: "mcp", desc: "mcp__jarvis__*: inbox, suhbatlar, qoidalar, vazifalar, loyihalar, statistika", policy: "Core va Business AI uchun; begona matnli natijalar ishonchsiz deb belgilanadi" });
  for (const [tool, label, desc] of TELEGRAM) add({ agent: "telegram", tool, label, kind: "module", desc, policy: tool === "tg_reply" ? "javob rejimi bo'yicha: avto / qoralama / faqat eslatma" : "avtomatik" });
  for (const [tool, label, desc] of STUDIO)
    add({
      agent: "studio",
      tool,
      label,
      kind: tool.startsWith("studio_") ? "mcp" : "module",
      desc,
      policy: tool === "publish" ? "faqat sizning tasdig'ingiz bilan" : tool === "upload" ? "har doim PRIVATE" : tool.startsWith("studio_") ? "faqat o'qish" : "avtomatik",
    });
  // KOMPYUTER AGENTI — egasining kompyuterlari (ARES Agent orqali)
  for (const [tool, label, desc, policy] of PC) add({ agent: "pc", tool, label, kind: "mcp", desc, policy });
  // STICKER STUDIO
  for (const [tool, label, desc] of STICKERS) add({ agent: "stickers", tool, label, kind: "mcp", desc, policy: "ruxsatsiz" });
  return out;
}

const PC: [string, string, string, string][] = [
  ["pc_status", "Kompyuterlar", "Uy, Noutbuk…: qaysi biri onlayn, asosiy, Windows, agent versiyasi", "faqat o'qish"],
  ["pc_rename", "Nom berish", "Kompyuterga nom (Uy, Noutbuk) va ⭐ asosiy qilish", "ruxsatsiz"],
  ["pc_open", "Ochish", "Ilova (Word, PowerPoint…), sayt yoki hujjatni kompyuterda ochish", "dastur/skript ochilmaydi"],
  ["pc_screenshot", "Ekran", "Kompyuter ekranining rasmi", "faqat o'qish"],
  ["pc_list", "Papka", "Ish stoli, Yuklanmalar va boshqa papkalar ichi", "faqat o'qish"],
  ["pc_send_file", "Fayl yuborish", "ARES yasagan hujjatni kompyuterga tushirib ochish", "maxfiy fayllar va dasturlar taqiqlangan"],
  ["pc_browser_open", "Chrome: ochish", "Kompyuterdagi Chrome'da sayt/qidiruv (alohida ARES profili)", "faqat http/https"],
  ["pc_browser_read", "Chrome: o'qish", "Sahifa matni va raqamlangan elementlar", "faqat o'qish"],
  ["pc_browser_click", "Chrome: bosish", "Element raqami bo'yicha bosish", "to'lov/yuborishdan oldin egasining tasdig'i"],
  ["pc_browser_type", "Chrome: yozish", "Maydonga matn yozish", "parol/karta maydoniga yozilmaydi"],
  ["pc_browser_key", "Chrome: tugma", "Enter, Tab, PageDown…", "ruxsatsiz"],
  ["pc_browser_scroll", "Chrome: aylantirish", "Sahifani pastga/yuqoriga", "ruxsatsiz"],
  ["pc_browser_back", "Chrome: orqaga", "Oldingi sahifa", "ruxsatsiz"],
  ["pc_browser_tabs", "Chrome: tablar", "Tablar ro'yxati va o'tish", "ruxsatsiz"],
  ["pc_browser_screenshot", "Chrome: rasm", "Sahifa rasmi", "faqat o'qish"],
  ["pc_browser_login", "Chrome: kirish", "Login/parolni kompyuterdagi seyfdan to'ldirish", "faqat seyfdagi saytning o'zida (https); parol AI'ga ko'rinmaydi"],
  ["pc_vault_list", "Seyf", "Seyfdagi saytlar ro'yxati", "parollar ko'rsatilmaydi"],
  ["pc_analyze", "Tahlil", "Kompyuterni to'liq tekshirish: disk, xotira, himoya, xatolar", "faqat o'qish; shaxsiy fayllar yig'ilmaydi"],
  ["pc_fix", "Tuzatish", "Tahlildan keyingi xavfsiz tuzatishlar (tozalash, DNS, antivirus, SFC)", "faqat ro'yxatdagilar; admin kerak bo'lsa kompyuterda UAC"],
  ["pc_fix_all", "To'liq tuzatish", "Tahlil + mos tuzatishlarni ketma-ket bajarish", "faqat xavfsiz amallar"],
  ["pc_admin", "Admin rejim", "Tuzatishlar UAC so'ramasligi uchun admin task", "yoqishda bir marta UAC"],
  ["pc_activate", "Aktivatsiya", "Windows'ni qonuniy kalit bilan aktivatsiya", "faqat egasi bergan kalit; KMS/crack yo'q"],
  ["pc_file", "Fayl", "Nusxa / ko'chirish / nom o'zgartirish", "tizim papkalariga tegmaydi"],
  ["pc_file_delete", "O'chirish", "Faylni savatga tashlash (qaytarib olsa bo'ladi)", "butunlay o'chirmaydi; egasi so'raganida"],
  ["pc_folder_new", "Papka", "Yangi papka yaratish", "foydalanuvchi papkalarida"],
  ["pc_lock", "Qulflash", "Ekranni qulflash (parol so'raydigan holatga)", "hech kimni tashqarida qoldirmaydi"],
  ["pc_open_passwords", "Parollar", "Brauzer parol menejerini ochish", "parollar o'qilmaydi/uzatilmaydi; Windows himoyasi"],
  ["pc_power", "Quvvat", "O'chirish / qayta yoqish / uyqu / chiqish", "egasi aniq so'raganida"],
  ["pc_app_install", "Dastur o'rnatish", "winget orqali dastur o'rnatish", "begona kompyuterda UAC so'rashi mumkin"],
  ["pc_app_search", "Dastur qidirish", "winget'da dastur nomi/id topish", "faqat o'qish"],
  ["pc_app_uninstall", "Dastur o'chirish", "winget orqali dasturni o'chirish", "egasi aniq so'raganida"],
  ["pc_app_list", "O'rnatilganlar", "Kompyuterdagi dasturlar ro'yxati", "faqat o'qish"],
  ["pc_app_upgrade", "Yangilash", "Dasturlarni yangilash (bittasi yoki hammasi)", "winget"],
  ["pc_proc_list", "Jarayonlar", "Ishlayotgan dasturlar ro'yxati", "faqat o'qish"],
  ["pc_proc_kill", "Dasturni yopish", "Qotgan/kerakmas dasturni yopish", "tizim jarayonlari himoyalangan"],
  ["pc_file_search", "Fayl qidirish", "Faylni nomi bo'yicha topish", "faqat o'qish; foydalanuvchi papkalari"],
  ["pc_message", "Ekran xabari", "Ekranga oyna-xabar chiqarish", "o'sha kompyuterdagi odamga"],
  ["pc_clipboard", "Nusxa-xotira", "Clipboard o'qish/yozish", "egasi so'raganida"],
  ["pc_media", "Ovoz/media", "Ovoz balandligi, pauza/ijro", "—"],
];
const STICKERS: [string, string, string][] = [
  ["sticker_overview", "Holat", "Stikerlar, paketlar va havolalar"],
  ["sticker_create", "Yasash", "Matndan animatsiyali stiker yoki custom emoji"],
  ["sticker_batch", "Seriya", "Mavzu bo'yicha butun paket avtomatik"],
];

export const TOOLS: ToolDef[] = build();
const KEYS = new Set(TOOLS.map((t) => `${t.agent}:${t.tool}`));
export const hasTool = (agent: string, tool: string) => KEYS.has(`${agent}:${tool}`);

const running = new Map<string, number>();

export async function migrateTools() {
  await sql(`
    CREATE TABLE IF NOT EXISTS neural_tool_usage (
      agent_id   TEXT NOT NULL,
      tool_id    TEXT NOT NULL,
      calls      INT NOT NULL DEFAULT 0,
      errors     INT NOT NULL DEFAULT 0,
      last_at    TIMESTAMPTZ,
      last_error TEXT,
      PRIMARY KEY (agent_id, tool_id)
    );
    -- Har bir real chaqiruv: kim chaqirdi, nima berildi, nima qaytdi, qancha vaqt (oxirgi ~3000 tasi saqlanadi)
    CREATE TABLE IF NOT EXISTS neural_tool_calls (
      id          BIGSERIAL PRIMARY KEY,
      agent_id    TEXT NOT NULL,
      tool_id     TEXT NOT NULL,
      name        TEXT NOT NULL,
      by_agent    TEXT NOT NULL,
      status      TEXT NOT NULL DEFAULT 'running',
      input       TEXT,
      result      TEXT,
      duration_ms INT,
      started_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS neural_tool_calls_tool ON neural_tool_calls (agent_id, tool_id, id DESC);
  `);
  await sql(`UPDATE neural_tool_calls SET status='interrupted' WHERE status='running'`);
}

/** Maxfiy qiymatlarni yashirish (jurnalga kalit/token tushmasin) */
const mask = (s: string) =>
  s
    .replace(/(sk-ant-[\w-]{6})[\w-]+/g, "$1…")
    .replace(/\b\d{8,}:[\w-]{30,}\b/g, "[bot-token]")
    .replace(/((?:token|secret|password|api[_-]?key|session)["'\s:=]+)([^\s"',}]{8,})/gi, "$1[yashirildi]");

/** Chaqiruv boshlandi — jurnal yozuvi id'si */
export async function logToolStart(o: { agent: string; tool: string; name: string; by: string; input: unknown }): Promise<number | null> {
  if (!hasTool(o.agent, o.tool) && o.agent !== "core") return null;
  const inp = mask(typeof o.input === "string" ? o.input : JSON.stringify(o.input ?? {})).slice(0, 1500);
  const [r] = await sql(`INSERT INTO neural_tool_calls (agent_id, tool_id, name, by_agent, input) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [o.agent, o.tool, o.name, o.by, inp]).catch(() => [null]);
  return r?.id ?? null;
}
export async function logToolEnd(id: number | null, ok: boolean, result: string) {
  if (!id) return;
  await sql(
    `UPDATE neural_tool_calls SET status=$2, result=$3, duration_ms=(EXTRACT(EPOCH FROM now()-started_at)*1000)::int WHERE id=$1`,
    [id, ok ? "ok" : "error", mask(result).slice(0, 1500)]
  ).catch(() => {});
  if (Number(id) % 200 === 0) void sql(`DELETE FROM neural_tool_calls WHERE id < $1`, [Number(id) - 3000]).catch(() => {});
}
export async function toolCalls(agent: string, tool: string, limit = 15) {
  return sql(
    `SELECT id, name, by_agent, status, input, result, duration_ms, started_at FROM neural_tool_calls WHERE agent_id=$1 AND tool_id=$2 ORDER BY id DESC LIMIT $3`,
    [agent, tool, limit]
  );
}

/** Real chaqiruvni yozish va dashboardga uzatish. start → ok/error (bir martalik hodisalar to'g'ridan-to'g'ri ok/error). */
export async function recordTool(agent: AgentId, tool: string, phase: "start" | "ok" | "error", error?: string) {
  if (!hasTool(agent, tool)) return;
  const k = `${agent}:${tool}`;
  if (phase === "start") running.set(k, (running.get(k) ?? 0) + 1);
  else if (running.get(k)) running.set(k, running.get(k)! - 1);
  bus.emit("tool", { agent, tool, phase, at: new Date().toISOString() });
  if (phase === "start") return;
  await sql(
    `INSERT INTO neural_tool_usage (agent_id, tool_id, calls, errors, last_at, last_error) VALUES ($1,$2,1,$3,now(),$4)
     ON CONFLICT (agent_id, tool_id) DO UPDATE SET calls = neural_tool_usage.calls + 1, errors = neural_tool_usage.errors + $3,
       last_at = now(), last_error = COALESCE($4, neural_tool_usage.last_error)`,
    [agent, tool, phase === "error" ? 1 : 0, phase === "error" ? (error ?? "xato").slice(0, 300) : null]
  ).catch(() => {});
}

export async function toolList() {
  const rows = await sql(`SELECT agent_id, tool_id, calls, errors, last_at, last_error FROM neural_tool_usage`);
  const m = new Map(rows.map((r: any) => [`${r.agent_id}:${r.tool_id}`, r]));
  return TOOLS.map((t) => {
    const r: any = m.get(`${t.agent}:${t.tool}`);
    return { ...t, services: servicesOf(t.agent, t.tool), calls: r?.calls ?? 0, errors: r?.errors ?? 0, last_at: r?.last_at ?? null, last_error: r?.last_error ?? null, running: running.get(`${t.agent}:${t.tool}`) ?? 0 };
  });
}

/** Telegram moduli: hodisa turi → tool (hodisa allaqachon bazada — bu yerda faqat hisob va jonli signal) */
function telegramTool(ev: AresEvent): string | null {
  if (ev.kind === "message_in" && ev.from === "telegram") return "tg_receive";
  if (ev.kind === "reply" && ev.to === "telegram") return "tg_reply";
  if (ev.kind === "notify") return "tg_notify";
  if (ev.kind === "spam") return "tg_spam";
  if (ev.kind === "process" && ev.to === "telegram" && ev.status === "error") return "tg_reply";
  return null;
}

export function startToolTracking() {
  bus.on("event", (ev: AresEvent) => {
    const t = telegramTool(ev);
    if (t) void recordTool("telegram", t, ev.status === "error" ? "error" : "ok", ev.status === "error" ? ev.text : undefined);
  });
}
