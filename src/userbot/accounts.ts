/**
 * QO'SHIMCHA TELEGRAM AKKAUNTLAR — egasining boshqa akkauntlarini botdan ulash va FAQAT O'QISH.
 *  - /telegram → «Ulash» → bir martalik sahifa (15 daqiqa): raqam → Telegram kodi → (bo'lsa) 2 bosqichli parol.
 *    Kod Telegram chatida so'ralmaydi: chatda yuborilgan kirish kodini Telegram o'zi bekor qiladi.
 *  - Sessiya bazada shifrlangan (secretbox). Parol va kod hech qayerga yozilmaydi.
 *  - Yashirin emas: ulangan akkauntning «Saqlangan xabarlar»iga xabar qoladi, Telegram → Qurilmalar'da ham ko'rinadi.
 *  - Yozish/o'chirish funksiyasi yo'q; Telegram'ning xizmat chati (777000 — kirish kodlari) hech qachon o'qilmaydi.
 */
import crypto from "node:crypto";
import type http from "node:http";
import { InlineKeyboard, type Bot } from "grammy";
import { Api, TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { computeCheck } from "telegram/Password.js";
import { kvGet, kvSet, sql } from "../db.js";
import { open, seal } from "../security/secretbox.js";
import { audit } from "../security/audit.js";
import { externalRoute, page, publicBase } from "../server.js";
import { quietly } from "../chat/context.js";
import { userbotClient } from "./userbot.js";

const secret = () => ((process.env.STUDIO_SECRET ?? "").length >= 32 ? process.env.STUDIO_SECRET! : (process.env.BOT_TOKEN ?? ""));
const SERVICE = new Set(["777000", "42777"]);
const LINK_TTL = 15 * 60_000;
const IDLE = 10 * 60_000;
const MAX_ACCOUNTS = 5;

type Row = { id: string; name: string; username: string | null; box: string };
type ApiKeys = { id: number; hash: string };

export async function migrateTgAccounts() {
  await sql(`CREATE TABLE IF NOT EXISTS tg_accounts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT, box TEXT NOT NULL, added_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
}

// ---------------------------------------------------------------- ulanish
/** Testlarda almashtiriladi */
export const _deps = {
  client: (session: string, k: ApiKeys): any => {
    const c = new TelegramClient(new StringSession(session), k.id, k.hash, { connectionRetries: 3, deviceModel: "ARES (faqat o'qish)", appVersion: "1.0" });
    c.setLogLevel("error" as any);
    return c;
  },
  check: computeCheck as (r: any, p: string) => Promise<any>,
};

async function apiKeys(): Promise<ApiKeys | null> {
  if (process.env.TG_API_ID && process.env.TG_API_HASH) return { id: Number(process.env.TG_API_ID), hash: process.env.TG_API_HASH };
  const s = await kvGet<{ id: number; box: string } | null>("tg_api", null);
  try {
    return s ? { id: s.id, hash: open(s.box, secret()) } : null;
  } catch {
    return null;
  }
}

const live = new Map<string, { c: any; timer: NodeJS.Timeout }>();
const opening = new Map<string, Promise<any>>();
const drop = (id: string) => {
  const l = live.get(id);
  live.delete(id);
  if (l) clearTimeout(l.timer), void Promise.resolve(l.c.destroy?.() ?? l.c.disconnect()).catch(() => {});
};
/** Kerak bo'lganda ulanadi, 10 daqiqa ishlatilmasa uziladi */
async function clientOf(row: Row): Promise<any> {
  if (!opening.has(row.id))
    opening.set(
      row.id,
      (async () => {
        const l = live.get(row.id);
        if (l) clearTimeout(l.timer);
        let c = l?.c;
        if (!c?.connected) {
          const k = await apiKeys();
          if (!k) throw new Error("api_id / api_hash yo'q — /telegram orqali qayta ulang");
          c = _deps.client(open(row.box, secret()), k);
          await c.connect();
          if (!(await c.checkAuthorization())) {
            await c.disconnect().catch(() => {});
            throw new Error(`«${row.name}» akkaunti ARES'ni qurilmalardan chiqargan — /telegram orqali qayta ulang`);
          }
        }
        live.set(row.id, { c, timer: setTimeout(() => drop(row.id), IDLE) });
        return c;
      })().finally(() => opening.delete(row.id))
    );
  return opening.get(row.id);
}

/** Egasining asosiy akkaunti /telegram orqali ulangan bo'lsa — kontakt nomlarini o'qish uchun */
export async function ownerAccountClient(): Promise<any | null> {
  const [r] = await sql<Row>(`SELECT id, name, username, box FROM tg_accounts WHERE id=$1`, [String(Number(process.env.OWNER_ID))]);
  return r ? clientOf(r) : null;
}

const rowsAll = () => sql<Row>(`SELECT id, name, username, box FROM tg_accounts ORDER BY added_at`);
const norm = (s: string) => s.toLowerCase().replace(/[\s\-_/.@'`‘’]+/g, "");

export async function accountList(): Promise<{ name: string; username: string | null; asosiy?: true }[]> {
  const main = userbotClient() ? [{ name: "Asosiy", username: null, asosiy: true as const }] : [];
  return [...main, ...(await rowsAll()).map((r) => ({ name: r.name, username: r.username }))];
}
async function pick(account: string): Promise<{ c: any; name: string }> {
  const rows = await rowsAll();
  const q = norm(account);
  const main = userbotClient();
  if (main && (q === "asosiy" || (!q && !rows.length))) return { c: main, name: "Asosiy" };
  const hit = q ? (rows.find((r) => norm(r.username ?? "") === q || norm(r.name) === q || r.id === account) ?? rows.find((r) => norm(r.name).includes(q))) : rows.length === 1 ? rows[0] : undefined;
  if (hit) return { c: await clientOf(hit), name: hit.name };
  const names = (await accountList()).map((a) => a.name).join(", ");
  throw new Error(names ? `Qaysi akkaunt? Ulanganlar: ${names}` : "Qo'shimcha akkaunt ulanmagan — botda /telegram → Ulash");
}

// ---------------------------------------------------------------- faqat o'qish
const when = (sec: number) => new Date(sec * 1000).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const nameOf = (u: any) => (u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || u.title || u.username || "Noma'lum" : "Noma'lum");
const bodyOf = (m: any) =>
  String(m?.message || (m?.voice ? "[ovozli xabar]" : m?.videoNote ? "[dumaloq video]" : m?.photo ? "[rasm]" : m?.video ? "[video]" : m?.sticker ? "[stiker]" : m?.document ? "[fayl]" : m?.media ? "[media]" : ""));
const service = (d: any) => SERVICE.has(String(d?.id ?? ""));
const row = (m: any) => ({ vaqt: when(m.date), kim: m.out ? "Siz" : nameOf(m.sender ?? m.chat), matn: bodyOf(m).slice(0, 1000) });

export async function accountChats(account: string, query = "", unreadOnly = false, limit = 30) {
  const { c, name } = await pick(account);
  const q = norm(query);
  const ds = (await c.getDialogs({ limit: 300 })).filter((d: any) => !service(d) && (!unreadOnly || d.unreadCount > 0) && (!q || norm(d.title ?? "").includes(q) || norm(d.entity?.username ?? "") === q));
  return {
    akkaunt: name,
    jami: ds.length,
    chatlar: ds.slice(0, limit).map((d: any) => ({
      id: String(d.id), nom: d.title ?? "", username: d.entity?.username ?? undefined, tur: d.isUser ? "shaxsiy" : d.isGroup ? "guruh" : "kanal",
      oqilmagan: d.unreadCount || undefined, oxirgi: d.message ? { vaqt: when(d.message.date), matn: bodyOf(d.message).slice(0, 160) } : undefined,
    })),
  };
}
async function findDialog(c: any, chat: string) {
  const ds = (await c.getDialogs({ limit: 400 })).filter((d: any) => !service(d));
  const q = norm(chat);
  const eq = ds.filter((d: any) => String(d.id) === chat.trim() || norm(d.entity?.username ?? "") === q || norm(d.title ?? "") === q);
  const part = eq.length ? eq : ds.filter((d: any) => q && norm(d.title ?? "").includes(q));
  if (part.length === 1) return part[0];
  if (!part.length) throw new Error(`«${chat}» chati topilmadi`);
  throw new Error(`Bir nechta chat mos keldi: ${part.slice(0, 10).map((d: any) => `${d.title} (id ${d.id})`).join(", ")}`);
}
export async function accountRead(account: string, chat: string, limit = 50) {
  const { c, name } = await pick(account);
  const d = await findDialog(c, chat);
  const ms = await c.getMessages(d.inputEntity ?? d.entity, { limit });
  return { akkaunt: name, chat: d.title, xabarlar: [...ms].reverse().filter((m: any) => bodyOf(m)).map(row) };
}
export async function accountSearch(account: string, query: string, chat = "", limit = 40) {
  const { c, name } = await pick(account);
  const d = chat ? await findDialog(c, chat) : null;
  const ms = await c.getMessages(d ? (d.inputEntity ?? d.entity) : undefined, { search: query, limit });
  return {
    akkaunt: name,
    topildi: [...ms].filter((m: any) => !SERVICE.has(String(m.chatId ?? "")) && bodyOf(m)).map((m: any) => ({ chat: d?.title ?? nameOf(m.chat), ...row(m) })),
  };
}

// ---------------------------------------------------------------- ulash sahifasi
type Flow = { exp: number; step: "phone" | "code" | "password" | "busy" | "done"; tries: number; keys?: ApiKeys; c?: any; phone?: string; hash?: string };
const flows = new Map<string, Flow>();
const endFlow = (t: string) => {
  const f = flows.get(t);
  flows.delete(t);
  if (f?.c) void Promise.resolve(f.c.destroy?.() ?? f.c.disconnect()).catch(() => {});
};
export function newLink(): string | null {
  for (const t of flows.keys()) endFlow(t); // yangi havola eskisini bekor qiladi
  const t = crypto.randomBytes(32).toString("base64url");
  flows.set(t, { exp: Date.now() + LINK_TTL, step: "phone", tries: 0 });
  setTimeout(() => endFlow(t), LINK_TTL).unref();
  const base = publicBase();
  return base ? `${base}/tg/connect#${t}` : null; // # — kalit server logiga va referrer'ga tushmaydi
}

const ERR: [RegExp, string][] = [
  [/PHONE_NUMBER_INVALID/, "Raqam noto'g'ri. +998… ko'rinishida yozing."],
  [/PHONE_NUMBER_(BANNED|UNOCCUPIED)|SignUp/, "Bu raqamda Telegram akkaunti yo'q yoki u bloklangan."],
  [/PHONE_CODE_INVALID|PHONE_CODE_EMPTY/, "Kod noto'g'ri. Qayta kiriting."],
  [/PHONE_CODE_EXPIRED/, "Kod eskirgan. Botda /telegram bosib, boshidan boshlang. Kodni hech qaysi chatga yubormang — Telegram uni bekor qiladi."],
  [/PASSWORD_HASH_INVALID/, "Parol noto'g'ri. Qayta kiriting."],
  [/API_ID_INVALID|API_ID_PUBLISHED/, "api_id yoki api_hash noto'g'ri."],
];
const human = (e: any) => {
  const s = String(e?.errorMessage ?? e?.message ?? e);
  if (e?.seconds) return `Telegram ko'p urinish uchun kutishni so'radi: ${Math.ceil(e.seconds / 60)} daqiqadan keyin qayta urining.`;
  return ERR.find(([re]) => re.test(s))?.[1] ?? "Telegram javob bermadi. Birozdan keyin qayta urining.";
};

let onLinked: (r: { name: string; username: string | null }) => void = () => {};
async function finish(f: Flow) {
  const me = await f.c.getMe();
  const id = String(me.id);
  const n = await sql(`SELECT id FROM tg_accounts WHERE id<>$1`, [id]);
  if (n.length >= MAX_ACCOUNTS) {
    await f.c.invoke(new Api.auth.LogOut()).catch(() => {});
    throw new Error("LIMIT");
  }
  // Oshkoralik: akkaunt egasi ARES ulanganini ko'rib tursin. Yuborib bo'lmasa — ulanmaydi.
  try {
    await f.c.sendMessage("me", {
      message: "🔗 Bu akkaunt ARES AI yordamchisiga ulandi. U chatlarni faqat O'QIYDI, hech narsa yozmaydi.\n\nBuni siz qilmagan bo'lsangiz yoki uzmoqchi bo'lsangiz: Sozlamalar → Qurilmalar → «ARES (faqat o'qish)» → Seansni tugatish.",
    });
  } catch (e) {
    await f.c.invoke(new Api.auth.LogOut()).catch(() => {});
    throw e;
  }
  const r = { name: nameOf(me), username: me.username ?? null };
  if (!process.env.TG_API_ID || !process.env.TG_API_HASH) await kvSet("tg_api", { id: f.keys!.id, box: seal(f.keys!.hash, secret()) });
  await sql(`INSERT INTO tg_accounts (id, name, username, box) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET name=$2, username=$3, box=$4`, [id, r.name, r.username, seal(String(f.c.session.save()), secret())]);
  drop(id);
  audit("auth", "Qo'shimcha Telegram akkaunt ulandi", { target: r.username ?? r.name, decision: "faqat o'qish" });
  onLinked(r);
  return r;
}

/** Sahifaning bitta qadami. Qaytaradi: keyingi qadam yoki xato */
export async function connectStep(t: string, b: any): Promise<{ step?: string; error?: string; needApi?: boolean; name?: string; hint?: string }> {
  const f = flows.get(t);
  if (!f || f.exp < Date.now()) return { step: "expired" };
  const str = (v: unknown, n = 200) => String(v ?? "").trim().slice(0, n);
  if (b?.do === "status") return { step: f.step, needApi: !(await apiKeys()) };
  if (f.step === "busy") return { error: "Oldingi so'rov hali bajarilyapti." };
  if (++f.tries > 12) return endFlow(t), { step: "expired" };
  const at = f.step;
  f.step = "busy";
  try {
    if (at === "phone") {
      const phone = "+" + str(b.phone, 30).replace(/\D/g, "");
      if (phone.length < 9) return (f.step = at), { error: "Raqamni to'liq yozing: +998…" };
      const k = (await apiKeys()) ?? { id: Number(str(b.api_id, 12)), hash: str(b.api_hash, 64) };
      if (!Number.isInteger(k.id) || k.id <= 0 || !/^[a-f0-9]{32}$/i.test(k.hash)) return (f.step = at), { error: "api_id (raqam) va api_hash (32 belgi) ni to'g'ri kiriting." };
      if (f.c) await f.c.disconnect().catch(() => {});
      f.keys = k;
      f.c = _deps.client("", k);
      await f.c.connect();
      const r = await f.c.sendCode({ apiId: k.id, apiHash: k.hash }, phone);
      f.phone = phone;
      f.hash = r.phoneCodeHash;
      f.step = "code";
      return { step: "code", hint: r.isCodeViaApp ? "Kod o'sha akkauntning Telegram ilovasiga keldi («Telegram» chati)." : "Kod SMS orqali keladi." };
    }
    if (at === "code") {
      try {
        const r = await f.c.invoke(new Api.auth.SignIn({ phoneNumber: f.phone!, phoneCodeHash: f.hash!, phoneCode: str(b.code, 12).replace(/\D/g, "") }));
        if (r?.className === "auth.AuthorizationSignUpRequired") throw new Error("SignUp");
      } catch (e: any) {
        if (e?.errorMessage !== "SESSION_PASSWORD_NEEDED") throw e;
        f.step = "password";
        return { step: "password" };
      }
    } else if (at === "password") {
      const srp = await f.c.invoke(new Api.account.GetPassword());
      await f.c.invoke(new Api.auth.CheckPassword({ password: await _deps.check(srp, String(b.password ?? "").slice(0, 300)) }));
    } else return { step: "expired" };
    try {
      const r = await finish(f);
      return { step: "done", name: r.name };
    } catch (e: any) {
      return { step: "failed", error: e?.message === "LIMIT" ? `Ko'pi bilan ${MAX_ACCOUNTS} ta akkaunt ulanadi.` : "Akkauntga kirildi, lekin ulashni tugatib bo'lmadi. Botda /telegram bosib, qayta urining." };
    } finally {
      endFlow(t);
    }
  } catch (e: any) {
    f.step = at;
    console.warn("tg ulash:", String(e?.errorMessage ?? e?.message ?? e).slice(0, 120));
    return { error: human(e) };
  }
}

const HTML = (nonce: string) => `<!doctype html><html lang="uz"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ARES — Telegram ulash</title>
<style nonce="${nonce}">
body{margin:0;background:#05060f;color:#e8f1ff;font:17px/1.5 system-ui;padding:28px 20px}main{max-width:420px;margin:0 auto}h1{font-size:22px;margin:0 0 6px}
p{color:#a9b6d3;margin:0 0 18px}label{display:block;margin:0 0 14px;font-size:15px}input{box-sizing:border-box;width:100%;margin-top:6px;padding:14px;font-size:18px;border-radius:12px;border:1px solid #2c3a63;background:#0c1022;color:#fff}
button{width:100%;padding:15px;font-size:17px;font-weight:600;border:0;border-radius:12px;background:#4a6bff;color:#fff}button:disabled{opacity:.5}
#err{color:#ff9a9a;min-height:1.5em;margin:12px 0 0}a{color:#8fb0ff}[hidden]{display:none}.note{font-size:14px;margin-top:22px}</style>
<main><h1 id="h">Telegram akkaunt ulash</h1><p id="d">Yuklanmoqda…</p><form id="f" autocomplete="off" hidden>
<div data-s="phone"><div id="api" hidden><p>Bir martalik sozlama: <a href="https://my.telegram.org/apps" target="_blank" rel="noopener noreferrer">my.telegram.org</a> ga kirib, «API development tools» dan ikkita qiymatni ko'chiring.</p>
<label>api_id<input name="api_id" inputmode="numeric"></label><label>api_hash<input name="api_hash" autocapitalize="off"></label></div>
<label>Ulanadigan akkaunt raqami<input name="phone" type="tel" placeholder="+998 90 123 45 67"></label></div>
<div data-s="code" hidden><label>Telegram kodi<input name="code" inputmode="numeric" autocomplete="one-time-code"></label></div>
<div data-s="password" hidden><label>2 bosqichli tekshiruv paroli<input name="password" type="password"></label></div>
<button id="b">Davom etish</button></form><p id="err" role="alert"></p>
<p class="note">Faqat o'zingizning akkauntingizni ulang. ARES chatlarni faqat o'qiydi. Ulangan akkauntning «Saqlangan xabarlar»iga bu haqda yozib qo'yiladi.</p></main>
<script nonce="${nonce}">
const t=location.hash.slice(1),$=i=>document.getElementById(i),f=$("f");let step="";
const D={phone:"Raqamni yozing — Telegram kirish kodini yuboradi.",password:"Bu akkauntda qo'shimcha parol yoqilgan. U saqlanmaydi.",expired:"Havola eskirgan. Botda /telegram bosib, yangisini oling.",failed:"",busy:"Kuting va sahifani yangilang.",code:"Telegram yuborgan kodni shu yerga yozing. Uni hech qaysi chatga yubormang."};
function show(r){step=r.step;$("api").hidden=!r.needApi;if(step==="done"){$("h").textContent="✅ Ulandi";$("d").textContent=r.name+" ulandi. Endi botga qaytib, masalan «"+r.name+" akkauntimda kim yozdi?» deb so'rang.";f.hidden=true;return}
$("d").textContent=(r.hint?r.hint+" ":"")+(D[step]??"");f.hidden=!["phone","code","password"].includes(step);f.querySelectorAll("[data-s]").forEach(e=>e.hidden=e.dataset.s!==step);f.querySelector('[data-s="'+step+'"] input:not([hidden])')?.focus()}
async function go(b){$("b").disabled=true;$("err").textContent="";try{const r=await(await fetch("/tg/connect/step",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({t,...b})})).json();if(r.step)show(r);if(r.error)$("err").textContent=r.error}catch{$("err").textContent="Internet uzildi. Qayta bosing."}$("b").disabled=false}
f.addEventListener("submit",e=>{e.preventDefault();go(Object.fromEntries(new FormData(f)))});go({do:"status"});
</script></html>`;

async function body(req: http.IncomingMessage) {
  let s = "";
  for await (const c of req) if ((s += c).length > 4096) throw new Error("katta");
  return JSON.parse(s);
}

export function registerTgAccounts(bot: Bot, ownerId: number) {
  page("GET", "/tg/connect", async ({ res }) => {
    const nonce = crypto.randomBytes(16).toString("base64");
    res.setHeader("content-security-policy", `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(HTML(nonce));
  });
  externalRoute("POST", /^\/tg\/connect\/step$/, async ({ req, res }) => {
    const b = await body(req).catch(() => null);
    const r = b ? await connectStep(String(b.t ?? ""), b) : { error: "Noto'g'ri so'rov" };
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(r));
  });
  onLinked = (r) => void quietly(() => bot.api.sendMessage(ownerId, `✅ Telegram akkaunt ulandi: ${r.name}${r.username ? ` (@${r.username})` : ""}\n\nEndi so'rashingiz mumkin: «${r.name} akkauntimda kim yozdi?»\nBu siz bo'lmasangiz yoki uzmoqchi bo'lsangiz: /telegram`)).catch(() => {});

  bot.command(["telegram", "akkaunt"], async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const rows = await rowsAll();
    const kb = new InlineKeyboard();
    for (const r of rows) kb.text(`🗑 Uzish: ${r.name}`.slice(0, 60), `tga:del:${r.id}`).row();
    kb.text("➕ Akkaunt ulash", "tga:add");
    await quietly(() =>
      ctx.reply(
        `📲 Qo'shimcha Telegram akkauntlar: ${rows.length ? `\n${rows.map((r) => `• ${r.name}${r.username ? ` (@${r.username})` : ""}`).join("\n")}` : "hali yo'q"}\n\n` +
          "Ulangan akkauntning chatlarini ARES faqat o'qiydi: kim yozdi, nima gap, o'qilmaganlar, qidiruv. Faqat o'zingizning akkauntingizni ulang.",
        { reply_markup: kb }
      )
    );
  });
  bot.callbackQuery("tga:add", async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    await ctx.answerCallbackQuery();
    const url = newLink();
    await quietly(() =>
      url
        ? ctx.reply("🔐 Havola 15 daqiqa ishlaydi, uni hech kimga bermang.\n\nOchilgan sahifada raqam va kodni kiriting. Kodni shu chatga yozmang — Telegram uni bekor qiladi.", { reply_markup: new InlineKeyboard().url("📲 Ulash sahifasi", url) })
        : ctx.reply("Railway'da PUBLIC_URL yo'q — sahifa ochib bo'lmaydi.")
    );
  });
  bot.callbackQuery(/^tga:del:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    const [r] = await sql<Row>(`SELECT id, name, username, box FROM tg_accounts WHERE id=$1`, [ctx.match![1]]);
    if (!r) return ctx.answerCallbackQuery("Allaqachon uzilgan");
    await ctx.answerCallbackQuery("Uzilyapti…");
    const out = await clientOf(r).then((c) => c.invoke(new Api.auth.LogOut())).then(() => true, () => false);
    drop(r.id);
    await sql(`DELETE FROM tg_accounts WHERE id=$1`, [r.id]);
    audit("auth", "Qo'shimcha Telegram akkaunt uzildi", { target: r.username ?? r.name, decision: "telegram" });
    await quietly(() => ctx.reply(`🗑 «${r.name}» uzildi, kaliti o'chirildi.${out ? "" : "\n⚠️ Telegram'dagi seansni tugata olmadim — o'sha akkauntda Sozlamalar → Qurilmalar dan «ARES» ni o'zingiz chiqarib yuboring."}`));
  });
}
