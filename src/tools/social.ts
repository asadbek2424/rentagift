/**
 * SOCIAL MEDIA AI — kanallar va statistika (real API'lar), post joylash FAQAT egasining tasdig'i bilan.
 *  - Telegram kanallari: ARES admin qilib qo'shilgan kanallar (my_chat_member orqali o'zi ro'yxatga oladi) + HQ va Studio kanallari;
 *  - YouTube: ulangan kanal statistikasi (faqat o'qish);
 *  - Instagram: IG_USER_ID va IG_ACCESS_TOKEN bo'lsa — statistika va post (rasm vaqtinchalik ochiq havola orqali beriladi).
 *  Post qilish: tool egasiga ko'rinish + [✅ Joylash] [✖️ Bekor] yuboradi; faqat tugma bosilgach kanalga chiqadi.
 */
import { InlineKeyboard, InputFile, type Bot } from "grammy";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { sql } from "../db.js";
import { emitEvent } from "../events.js";
import { getHq } from "../hq/hq.js";
import { getStudioChannel } from "../studio/telegram.js";
import { getChannel, ytChannelStats } from "../studio/youtube.js";
import { resolveDeliverable } from "./files.js";
import { audit } from "../security/audit.js";
import { publicBase, sharePublicFile } from "../server.js";
import { denyText, getAutonomy } from "../autonomy.js";

let bot: Bot | null = null;
let OWNER = 0;
const IG_VER = "v21.0";
const igReady = () => Boolean(process.env.IG_USER_ID && process.env.IG_ACCESS_TOKEN);
const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);

export async function migrateSocial() {
  await sql(`
    CREATE TABLE IF NOT EXISTS social_channels (
      chat_id   BIGINT PRIMARY KEY,
      title     TEXT NOT NULL,
      username  TEXT,
      added_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      active    BOOLEAN NOT NULL DEFAULT true
    );
    CREATE TABLE IF NOT EXISTS social_posts (
      id          BIGSERIAL PRIMARY KEY,
      platform    TEXT NOT NULL,
      target      TEXT NOT NULL,
      text        TEXT,
      image       TEXT,
      status      TEXT NOT NULL DEFAULT 'pending',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      decided_at  TIMESTAMPTZ,
      result      TEXT
    );
  `);
}

async function allChannels() {
  const rows = await sql(`SELECT chat_id::text AS id, title, username FROM social_channels WHERE active`);
  const out = new Map<string, { id: string; title: string; username: string | null; role: string }>();
  for (const r of rows) out.set(r.id, { id: r.id, title: r.title, username: r.username, role: "kanal" });
  const hq = await getHq().catch(() => ({}) as any);
  if (hq?.channelId) out.set(String(hq.channelId), { id: String(hq.channelId), title: hq.channelTitle ?? "ARES HQ", username: null, role: "HQ kanali" });
  const st = await getStudioChannel().catch(() => null);
  if (st?.id) out.set(String(st.id), { id: String(st.id), title: st.title, username: null, role: "Studio kanali" });
  return [...out.values()];
}

async function igGet(p: string) {
  const r = await fetch(`https://graph.facebook.com/${IG_VER}/${p}${p.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(process.env.IG_ACCESS_TOKEN!)}`);
  const j: any = await r.json();
  if (!r.ok) throw new Error(j.error?.message ?? `Instagram HTTP ${r.status}`);
  return j;
}
async function igPost(p: string, params: Record<string, string>) {
  const r = await fetch(`https://graph.facebook.com/${IG_VER}/${p}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, access_token: process.env.IG_ACCESS_TOKEN! }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(j.error?.message ?? `Instagram HTTP ${r.status}`);
  return j;
}

/** Tasdiqlangan postni haqiqatan joylash */
async function publish(id: number): Promise<string> {
  const [p] = await sql(`UPDATE social_posts SET status='posting', decided_at=now() WHERE id=$1 AND status='pending' RETURNING *`, [id]);
  if (!p) return "Bu post allaqachon hal qilingan.";
  try {
    let result = "";
    if (p.platform === "telegram") {
      const chat = Number(p.target);
      if (p.image) {
        const m = await bot!.api.sendPhoto(chat, new InputFile(p.image), p.text ? { caption: p.text.slice(0, 1024) } : {});
        result = `xabar #${m.message_id}`;
      } else {
        const m = await bot!.api.sendMessage(chat, p.text);
        result = `xabar #${m.message_id}`;
      }
    } else if (p.platform === "instagram") {
      const url = sharePublicFile(p.image, 15 * 60_000);
      if (!url) throw new Error("PUBLIC_URL yo'q — Instagram rasmni ocha olmaydi");
      const c = await igPost(`${process.env.IG_USER_ID}/media`, { image_url: url, caption: p.text ?? "" });
      const pub = await igPost(`${process.env.IG_USER_ID}/media_publish`, { creation_id: c.id });
      result = `media ${pub.id}`;
    }
    await sql(`UPDATE social_posts SET status='posted', result=$2 WHERE id=$1`, [id, result]);
    audit("control", `Social post joylandi (${p.platform})`, { target: p.target, decision: "egasi tasdiqladi", detail: result });
    void emitEvent("result", "social", "core", `📣 Post joylandi: ${p.platform} ${p.target}`);
    return `✅ Joylandi (${p.platform}, ${result}).`;
  } catch (e: any) {
    await sql(`UPDATE social_posts SET status='failed', result=$2 WHERE id=$1`, [id, String(e?.message ?? e).slice(0, 500)]);
    void emitEvent("error", "social", "core", `Post xatosi: ${String(e?.message ?? e).slice(0, 150)}`);
    return `❌ Joylanmadi: ${e?.message ?? e}`;
  }
}

async function askApproval(id: number, platform: string, where: string, text: string, image: string | null) {
  const kb = new InlineKeyboard().text("✅ Joylash", `social:ok:${id}`).text("✖️ Bekor", `social:no:${id}`);
  const head = `📣 <b>Social Media AI</b> — post #${id}\n${esc(platform)} → <b>${esc(where)}</b>\n\n`;
  if (image) await bot!.api.sendPhoto(OWNER, new InputFile(image), { caption: (head + esc(text)).slice(0, 1024), parse_mode: "HTML", reply_markup: kb });
  else await bot!.api.sendMessage(OWNER, (head + esc(text)).slice(0, 4000), { parse_mode: "HTML", reply_markup: kb });
}

/**
 * Post qaror: "sora" rejimda — egasiga tasdiq tugmasi; "avto" rejimda — tugmasiz, darhol joylanadi
 * (egasi o'zi so'ragan post). Begona matn o'qilgan sessiyada (tainted) avto post RAD etiladi.
 */
async function postOrAsk(id: number, platform: string, where: string, text: string, image: string | null, tainted: boolean): Promise<string> {
  if (getAutonomy() !== "avto") {
    await askApproval(id, platform, where, text, image);
    return `✅ Post #${id} tayyor va egasiga tasdiqqa yuborildi ("${where}"). Egasi "Joylash"ni bosgandagina chiqadi.`;
  }
  if (tainted) {
    await sql(`UPDATE social_posts SET status='rejected', decided_at=now(), result=$2 WHERE id=$1`, [id, "avto: tainted sessiya"]).catch(() => {});
    audit("control", `AVTO: social post rad etildi (${platform})`, { target: where, decision: "rad", detail: "begona matn o'qilgan sessiya" });
    return `❌ ${denyText("begona xabar yoki sayt o'qilgan sessiyada post — postni faqat egasining o'z buyrug'i bilan joyla")}`;
  }
  audit("control", `AVTO: social post (${platform})`, { target: where, decision: "ruxsat", detail: text.slice(0, 200) });
  return publish(id);
}

export function createSocialServer(workspace: string, opts: { tainted?: () => boolean } = {}) {
  const img = (p?: string) => {
    if (!p) return null;
    const f = resolveDeliverable(workspace, p);
    if (typeof f === "string") throw new Error(f);
    if (!/\.(png|jpe?g|webp)$/i.test(f.name)) throw new Error("Rasm .png/.jpg/.webp bo'lsin");
    return f.abs;
  };
  return createSdkMcpServer({
    name: "social",
    version: "1.0.0",
    tools: [
      tool("social_channels", "ARES admin bo'lgan Telegram kanallari (real ro'yxat, a'zolar soni bilan).", {}, async () => {
        const list = await allChannels();
        const out = await Promise.all(list.map(async (c) => ({ ...c, members: await bot?.api.getChatMemberCount(Number(c.id)).catch(() => null) })));
        return { content: [{ type: "text", text: out.length ? JSON.stringify(out, null, 1) : "Hali kanal yo'q — ARES'ni kanalga admin qilib qo'shing (u o'zi ro'yxatga oladi)." }] };
      }),
      tool("social_stats", "Ijtimoiy tarmoqlar statistikasi: Telegram kanallari a'zolari, YouTube kanal (obunachi, ko'rishlar, videolar), Instagram (ulangan bo'lsa).", {}, async () => {
        const tg = await Promise.all((await allChannels()).map(async (c) => ({ title: c.title, members: await bot?.api.getChatMemberCount(Number(c.id)).catch(() => null) })));
        const yt = (await getChannel()) ? await ytChannelStats().catch((e) => ({ error: e.message })) : { status: "YouTube ulanmagan" };
        const ig = igReady() ? await igGet(`${process.env.IG_USER_ID}?fields=username,followers_count,media_count`).catch((e) => ({ error: e.message })) : { status: "Instagram ulanmagan (IG_USER_ID, IG_ACCESS_TOKEN yo'q)" };
        return { content: [{ type: "text", text: JSON.stringify({ telegram: tg, youtube: yt, instagram: ig }, null, 1) }] };
      }),
      tool(
        "social_tg_post",
        "Telegram kanaliga post: avto rejimda darhol joylaydi (faqat egasi o'zi so'ragan post), so'ra rejimida egasiga tasdiqqa yuboradi. channel — social_channels dagi id. image — ixtiyoriy, workspace ichidagi rasm.",
        { channel: z.string().regex(/^-?\d+$/), text: z.string().min(1).max(4000), image: z.string().max(400).optional() },
        async ({ channel, text, image }) => {
          if (!bot) return { content: [{ type: "text", text: "❌ Bot tayyor emas" }], isError: true };
          const ch = (await allChannels()).find((c) => c.id === channel);
          if (!ch) return { content: [{ type: "text", text: "❌ Bu kanal ro'yxatda yo'q (social_channels'ni ko'r)." }], isError: true };
          let abs: string | null;
          try {
            abs = img(image);
          } catch (e: any) {
            return { content: [{ type: "text", text: `❌ ${e.message}` }], isError: true };
          }
          const [p] = await sql(`INSERT INTO social_posts (platform, target, text, image) VALUES ('telegram',$1,$2,$3) RETURNING id`, [channel, text, abs]);
          return { content: [{ type: "text", text: await postOrAsk(p.id, "Telegram", ch.title, text, abs, opts.tainted?.() ?? false) }] };
        }
      ),
      tool(
        "social_ig_post",
        "Instagram'ga rasm post: avto rejimda darhol joylaydi (faqat egasi o'zi so'ragan post), so'ra rejimida egasiga tasdiqqa yuboradi. image — workspace ichidagi .jpg/.png, caption — matn.",
        { image: z.string().min(1).max(400), caption: z.string().max(2200) },
        async ({ image, caption }) => {
          if (!igReady()) return { content: [{ type: "text", text: "❌ Instagram ulanmagan: Railway'ga IG_USER_ID va IG_ACCESS_TOKEN qo'yish kerak." }], isError: true };
          if (!publicBase()) return { content: [{ type: "text", text: "❌ PUBLIC_URL yo'q — Instagram rasmni olishi uchun ochiq manzil kerak." }], isError: true };
          let abs: string | null;
          try {
            abs = img(image);
          } catch (e: any) {
            return { content: [{ type: "text", text: `❌ ${e.message}` }], isError: true };
          }
          const [p] = await sql(`INSERT INTO social_posts (platform, target, text, image) VALUES ('instagram',$1,$2,$3) RETURNING id`, [process.env.IG_USER_ID, caption, abs]);
          return { content: [{ type: "text", text: await postOrAsk(p.id, "Instagram", "akkaunt", caption, abs, opts.tainted?.() ?? false) }] };
        }
      ),
    ],
  });
}

/** Bot: kanalga admin qilib qo'shilganda ro'yxatga olish + tasdiq tugmalari. Boshqa handlerlardan OLDIN chaqiriladi. */
export function registerSocial(b: Bot, ownerId: number) {
  bot = b;
  OWNER = ownerId;
  b.on("my_chat_member", async (ctx, next) => {
    const chat = ctx.myChatMember.chat;
    if (chat.type === "channel") {
      const st = ctx.myChatMember.new_chat_member.status;
      if (st === "administrator" && ctx.myChatMember.from.id === ownerId) {
        await sql(
          `INSERT INTO social_channels (chat_id, title, username) VALUES ($1,$2,$3) ON CONFLICT (chat_id) DO UPDATE SET title=EXCLUDED.title, username=EXCLUDED.username, active=true`,
          [chat.id, chat.title ?? "kanal", (chat as any).username ?? null]
        ).catch(() => {});
      } else if (st === "left" || st === "kicked") {
        await sql(`UPDATE social_channels SET active=false WHERE chat_id=$1`, [chat.id]).catch(() => {});
      }
    }
    return next();
  });
  b.callbackQuery(/^social:(ok|no):(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    const [, a, id] = ctx.match!;
    await ctx.answerCallbackQuery(a === "ok" ? "Joylanmoqda…" : "Bekor qilindi");
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    if (a === "no") {
      await sql(`UPDATE social_posts SET status='rejected', decided_at=now() WHERE id=$1 AND status='pending'`, [Number(id)]);
      audit("control", "Social post rad etildi", { target: `post #${id}`, decision: "egasi" });
      return ctx.reply("✖️ Post bekor qilindi.");
    }
    await ctx.reply(await publish(Number(id)));
  });
}
