/**
 * CS2 HIGHLIGHTS AI — 1-bosqich (server tomoni):
 *  - yangi matchlarni rasmiy Steam Web API orqali aniqlash (GetNextMatchSharingCode);
 *  - bajarilgan matchlar ro'yxati (bir match ikki marta ishlanmaydi);
 *  - lahzalarga ball berish (egasining jadvali bo'yicha);
 *  - "ARES · CS2" maxfiy Telegram kanali (egasining akkaunti — userbot orqali yaratiladi, ARES admin qilinadi);
 *  - Neural Universe'da agent tuguni.
 *
 * XAVFSIZLIK: kalitlar faqat Railway Variables'da (STEAM_WEB_API_KEY, CS2_AUTH_CODE …). Ular hech qachon
 * javobga, logga yoki xato matniga chiqmaydi. CS2 jarayoniga, Steam akkauntiga, skin/savdoga tegilmaydi.
 */
import type { Bot } from "grammy";
import { Api } from "telegram";
import { kvGet, kvSet } from "../db.js";
import { audit } from "../security/audit.js";
import { agentDef, observe } from "../neural/graph.js";
import { userbotClient } from "../userbot/userbot.js";
import { getRooms, openRoomClaim, postToRoom, setRoomIntro } from "../rooms.js";

const OWNER_ID = Number(process.env.OWNER_ID);

/** Kerakli sozlamalar (faqat NOMLARI ko'rsatiladi, qiymati hech qachon) */
export const CS2_ENV = {
  STEAM_WEB_API_KEY: "Steam Web API key — steamcommunity.com/dev/apikey",
  CS2_STEAM_ID: "SteamID64 (17 xonali raqam)",
  CS2_AUTH_CODE: "Game Authentication Code — help.steampowered.com → Counter-Strike 2 → match history",
  CS2_KNOWN_SHARE_CODE: "Oxirgi match sharing code (CSGO-xxxxx-…) — o'sha sahifadan",
} as const;
export const envState = () => Object.fromEntries(Object.keys(CS2_ENV).map((k) => [k, Boolean(process.env[k]?.trim())])) as Record<keyof typeof CS2_ENV, boolean>;

// ---------------------------------------------------------------- matchlar ro'yxati

export type Cs2Match = { code: string; found_at: string; status: "new" | "done" | "skipped"; done_at?: string; note?: string };
type Cs2State = { last_code: string | null; matches: Cs2Match[]; checked_at: string | null };
const KEY = "cs2_state";
export const loadState = () => kvGet<Cs2State>(KEY, { last_code: null, matches: [], checked_at: null });
const saveState = (s: Cs2State) => kvSet(KEY, { ...s, matches: s.matches.slice(-300) });

const SHARE = /^CSGO(-[A-Za-z0-9]{5}){5}$/;

/** Yangi matchlarni rasmiy Steam Web API'dan olish. Xato matnida kalit yoki URL bo'lmaydi. */
export async function checkMatches(): Promise<{ ok: boolean; found: string[]; error?: string; pending: number }> {
  const env = envState();
  const missing = Object.entries(env).filter(([, v]) => !v).map(([k]) => k);
  const st = await loadState();
  if (missing.length && !(missing.length === 1 && missing[0] === "CS2_KNOWN_SHARE_CODE" && st.last_code)) {
    return { ok: false, found: [], error: `Railway Variables'da yo'q: ${missing.join(", ")}`, pending: st.matches.filter((m) => m.status === "new").length };
  }
  let known = st.last_code ?? process.env.CS2_KNOWN_SHARE_CODE!.trim();
  if (!SHARE.test(known)) return { ok: false, found: [], error: "CS2_KNOWN_SHARE_CODE formati noto'g'ri (CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx bo'lishi kerak)", pending: 0 };
  const found: string[] = [];
  let error: string | undefined;
  for (let i = 0; i < 20; i++) {
    const u = new URL("https://api.steampowered.com/ICSGOPlayers_730/GetNextMatchSharingCode/v1");
    u.searchParams.set("key", process.env.STEAM_WEB_API_KEY!.trim());
    u.searchParams.set("steamid", process.env.CS2_STEAM_ID!.trim());
    u.searchParams.set("steamidkey", process.env.CS2_AUTH_CODE!.trim());
    u.searchParams.set("knowncode", known);
    let r: Response;
    try {
      r = await fetch(u, { signal: AbortSignal.timeout(15_000) });
    } catch {
      error = "Steam API'ga ulanib bo'lmadi (tarmoq)";
      break;
    }
    if (r.status === 403) {
      error = "Steam rad etdi (403): Web API key yoki Game Authentication Code noto'g'ri";
      break;
    }
    if (r.status === 412) {
      error = "Steam rad etdi (412): match sharing code bu akkauntga tegishli emas yoki eskirgan";
      break;
    }
    if (r.status === 429) {
      error = "Steam so'rovlar chegarasi (429) — keyinroq urinib ko'ring";
      break;
    }
    const j: any = await r.json().catch(() => null);
    const next = j?.result?.nextcode;
    if (r.status === 202 || !next || next === "n/a") break; // yangi match yo'q
    if (!r.ok || !SHARE.test(next)) {
      error = `Steam kutilmagan javob berdi (HTTP ${r.status})`;
      break;
    }
    found.push(next);
    known = next;
  }
  const have = new Set(st.matches.map((m) => m.code));
  const now = new Date().toISOString();
  for (const c of found) if (!have.has(c)) st.matches.push({ code: c, found_at: now, status: "new" });
  st.last_code = known;
  st.checked_at = now;
  await saveState(st);
  if (found.length) {
    audit("task", "CS2: yangi match topildi", { target: `${found.length} ta`, decision: "auto" });
    void observe({ nodes: [agentDef("cs2")], pulse: ["core", "agent:cs2"], pulseKind: "flow" });
  }
  return { ok: !error, found, error, pending: st.matches.filter((m) => m.status === "new").length };
}

export async function markMatch(code: string, status: "done" | "skipped", note?: string) {
  const st = await loadState();
  const m = st.matches.find((x) => x.code === code);
  if (!m) return false;
  m.status = status;
  m.done_at = new Date().toISOString();
  if (note) m.note = note.slice(0, 300);
  await saveState(st);
  return true;
}

// ---------------------------------------------------------------- lahzalarga ball

export type Moment = {
  round: number;
  time?: string;
  kills: number;
  /** clutch: nechta raqibga qarshi yolg'iz qolgan (1v2 → 2); clutch bo'lmasa 0 */
  clutch_vs?: number;
  clutch_won?: boolean;
  noscope?: number;
  wallbang?: number;
  through_smoke?: number;
  round_won?: boolean;
  what?: string;
};

/** Egasining jadvali: ACE 10 · 1v3+ clutch 9 · 4K 8 · 1v2 clutch 7 · 3K 6 · noscope/wallbang/tutun +2 · raund yutildi +1 */
export function scoreMoment(m: Moment): number {
  let base = 0;
  if (m.kills >= 5) base = 10;
  const cv = m.clutch_won ? (m.clutch_vs ?? 0) : 0;
  if (cv >= 3) base = Math.max(base, 9);
  if (m.kills === 4) base = Math.max(base, 8);
  if (cv === 2) base = Math.max(base, 7);
  if (m.kills === 3) base = Math.max(base, 6);
  const special = (m.noscope ?? 0) + (m.wallbang ?? 0) + (m.through_smoke ?? 0);
  return base + special * 2 + (m.round_won ? 1 : 0);
}

// ---------------------------------------------------------------- Telegram kanal va tugun

const CHANNEL_TITLE = "ARES · CS2";
const intro = () =>
  `🎮 <b>ARES · CS2 Highlights</b>\n\n` +
  `Bu kanal — CS2 matchlaringiz uchun: har matchdan keyingi hisobot (xarita, hisob, K/D/A, ADR, HS%, KAST), ` +
  `kuchli tomonlar, xatolar va mashqlar, eng zo'r lahzalar jadvali va video holati.\n\n` +
  `Bu yerga yozsangiz — ARES javob beradi (masalan: «yangi match bormi?», «oxirgi matchni tahlil qil»).\n` +
  `🔒 Kanal maxfiy: faqat siz va ARES. Video YouTube'ga faqat sizning «ha» javobingizdan keyin, private holatda yuklanadi.`;

/** Kanal yaratish: egasining akkaunti (userbot) bilan maxfiy kanal ochiladi va ARES bot admin qilinadi. Bir marta. */
export async function createCs2Channel(bot: Bot): Promise<{ ok: boolean; text: string }> {
  const rooms = await getRooms();
  if (rooms.cs2) return { ok: true, text: `Kanal allaqachon ulangan: ${rooms.cs2.title}` };
  const ub = userbotClient() as any;
  if (!ub) return { ok: false, text: "Userbot ulanmagan — kanalni qo'lda oching: /kanal → «CS2 kanalini ulash»" };
  const me = bot.botInfo?.username ?? (await bot.api.getMe()).username;
  openRoomClaim("cs2"); // bot admin bo'lganda rooms moduli kanalni avtomatik ulaydi
  const res: any = await ub.invoke(new Api.channels.CreateChannel({ title: CHANNEL_TITLE, about: "ARES — CS2 match tahlili va highlight videolar", broadcast: true }));
  const ch = res?.chats?.[0];
  if (!ch) throw new Error("Telegram kanal yaratish javobida kanal yo'q");
  await ub.invoke(
    new Api.channels.EditAdmin({
      channel: ch,
      userId: me,
      adminRights: new Api.ChatAdminRights({ postMessages: true, editMessages: true, deleteMessages: true, changeInfo: true, inviteUsers: false, pinMessages: true }),
      rank: "ARES",
    })
  );
  audit("control", "CS2 kanali yaratildi", { target: CHANNEL_TITLE, decision: "telegram" });
  // kanal tuguni: agent ostida
  void observe({ nodes: [agentDef("cs2"), { id: `service:tg-cs2`, type: "service", label: "Telegram kanal · ARES CS2", parent: "agent:cs2" }], edges: [["agent:cs2", "service:tg-cs2", "use"]] });
  return { ok: true, text: `Kanal yaratildi: ${CHANNEL_TITLE}` };
}

/** Ishga tushganda: tugun (yadro → CS2 agenti) va kanal (bir marta, userbot ulangach) */
export function startCs2(bot: Bot) {
  setRoomIntro("cs2", async () => ({ html: intro() }));
  // baza migratsiyalari tugagach: yadro → CS2 agenti tuguni (bor bo'lsa — faqat "ko'rildi")
  setTimeout(() => void observe({ nodes: [agentDef("cs2")], edges: [["core", "agent:cs2", "delegate"]] }), 15_000);
  let tries = 0;
  const tick = async () => {
    const flag = await kvGet<{ at: string; result: string } | null>("cs2_channel_auto", null);
    if (flag) return; // bir marta: muvaffaqiyatsiz bo'lsa ham qayta urinmaydi (egasi /cs2kanal bilan qayta urinadi)
    if (!userbotClient()) {
      if (++tries < 20) setTimeout(tick, 30_000);
      return;
    }
    let result: string;
    try {
      const r = await createCs2Channel(bot);
      result = r.text;
    } catch (e: any) {
      result = `Xato: ${String(e?.message ?? e).slice(0, 200)}`;
    }
    await kvSet("cs2_channel_auto", { at: new Date().toISOString(), result });
    await bot.api.sendMessage(OWNER_ID, `🎮 CS2 agenti: ${result}\n${result.startsWith("Xato") ? "Qayta urinish: /cs2kanal yoki qo'lda: /kanal" : "Hisobotlar shu kanalga chiqadi."}`).catch(() => {});
  };
  setTimeout(tick, 20_000);

  bot.command("cs2kanal", async (ctx) => {
    if (ctx.from?.id !== OWNER_ID) return;
    try {
      const r = await createCs2Channel(bot);
      await ctx.reply(`🎮 ${r.text}`);
    } catch (e: any) {
      await ctx.reply(`⚠️ Kanalni yaratib bo'lmadi: ${String(e?.message ?? e).slice(0, 200)}\nQo'lda: /kanal → «CS2 kanalini ulash».`);
    }
  });
}

/** Hisobotni CS2 kanaliga (bo'lmasa — egasiga shaxsan) */
export async function postCs2(bot: Bot, html: string) {
  if (await postToRoom("cs2", html)) return "kanal";
  await bot.api.sendMessage(OWNER_ID, html, { parse_mode: "HTML" });
  return "shaxsiy chat";
}
