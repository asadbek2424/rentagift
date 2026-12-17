/**
 * ARES HQ: maxfiy kanal (bo'limlar #hashtag bilan) va boshqaruv guruhi (buyruqlar).
 *
 * Sozlash:
 *  1) Maxfiy kanal oching → ARES'ni ADMIN qilib qo'shing (xabar yozish huquqi bilan) → ARES o'zi ulanadi.
 *  2) Yopiq guruh oching → ARES'ni qo'shib admin qiling → guruhda /hq yozing.
 * Faqat OWNER_ID qo'shgan kanal/guruh qabul qilinadi, guruhda faqat sizning buyruqlaringiz bajariladi.
 */
import { Bot, Context } from "grammy";
import { kvGet, kvSet, sql } from "../db.js";
import { voiceEnabled, voiceText } from "../jarvis/voice.js";

const OWNER_ID = Number(process.env.OWNER_ID);

export const SECTIONS = {
  PROJECTS: { icon: "📁", desc: "Barcha loyihalar va ularning holati" },
  WEBSITES: { icon: "🌐", desc: "Saytlar, domenlar, hosting" },
  BOTS: { icon: "🤖", desc: "Botlar, token holati, xatolar" },
  GITHUB: { icon: "🐙", desc: "Kod, commit, pull request" },
  DOCUMENTS: { icon: "📄", desc: "Texnik hujjatlar, PDF, fayllar" },
  ERRORS: { icon: "🚨", desc: "Xatolar va diagnostika" },
  IDEAS: { icon: "💡", desc: "Startup va yangi g'oyalar" },
  TASKS: { icon: "✅", desc: "Vazifalar va bajarilish holati" },
} as const;
export type Section = keyof typeof SECTIONS;
export const SECTION_IDS = Object.keys(SECTIONS) as Section[];

type HqConf = { channelId?: number; channelTitle?: string; groupId?: number; groupTitle?: string };
let conf: HqConf | null = null;
let botRef: Bot | null = null;

export async function getHq(): Promise<HqConf> {
  if (!conf) conf = await kvGet<HqConf>("hq", {});
  return conf!;
}
async function setHq(patch: Partial<HqConf>) {
  conf = { ...(await getHq()), ...patch };
  for (const k of Object.keys(conf) as (keyof HqConf)[]) if (conf[k] === undefined) delete conf[k];
  await kvSet("hq", conf);
}
export async function isHqGroup(chatId: number) {
  return (await getHq()).groupId === chatId;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---- Kanalga yozish (spamdan himoya: bir xil xabar 30 daqiqada bir marta, soatiga 30 ta) ----
const recent = new Map<string, number>();
let hourStart = Date.now();
let hourCount = 0;

export async function hqPost(section: Section, title: string, body = ""): Promise<boolean> {
  const { channelId } = await getHq();
  if (!botRef || !channelId) return false;
  const key = `${section}:${title}:${body.slice(0, 200)}`;
  const now = Date.now();
  if ((recent.get(key) ?? 0) > now - 30 * 60_000) return false;
  if (now - hourStart > 3600_000) (hourStart = now), (hourCount = 0);
  if (++hourCount > 30) return false;
  recent.set(key, now);
  if (recent.size > 500) recent.delete(recent.keys().next().value!);

  const s = SECTIONS[section];
  const time = new Date().toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const text = `${s.icon} #${section} · ${time}\n<b>${esc(title.slice(0, 200))}</b>${body ? "\n\n" + esc(body.slice(0, 3500)) : ""}`;
  try {
    await botRef.api.sendMessage(channelId, text, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    return true;
  } catch (e: any) {
    console.error("[hq] kanalga yozilmadi:", e?.message);
    return false;
  }
}

async function postIndex(bot: Bot, channelId: number) {
  const lines = SECTION_IDS.map((id) => `${SECTIONS[id].icon} #${id} — ${SECTIONS[id].desc}`).join("\n");
  const msg = await bot.api.sendMessage(
    channelId,
    `🛰 <b>ARES HQ</b>\nBu yerga barcha muhim ma'lumotlar, hujjatlar va loyihalar tarixi tushadi.\n\n<b>Bo'limlar</b> (hashtagni bosing — faqat o'sha bo'lim chiqadi):\n${lines}`,
    { parse_mode: "HTML" }
  );
  await bot.api.pinChatMessage(channelId, msg.message_id, { disable_notification: true }).catch(() => {});
}

/**
 * registerGroups'dan OLDIN ulanadi: HQ guruhi oddiy guruh sifatida ishlanmasligi kerak.
 * onCommand — egasining guruhdagi matnini ARES orkestratoriga yuboradi.
 */
export function registerHq(bot: Bot, onCommand: (chatId: number, text: string, msg: Context["message"]) => void) {
  botRef = bot;

  // Kanal: ARES admin qilib qo'shilganda o'zi ulanadi
  bot.on("my_chat_member", async (ctx, next) => {
    const chat = ctx.myChatMember.chat;
    const status = ctx.myChatMember.new_chat_member.status;
    const hq = await getHq();
    if (chat.type !== "channel") {
      if (chat.id !== hq.groupId) return next();
      // HQ guruhi esda qoladi: chiqarib qayta qo'shsangiz ham HQ bo'lib qoladi (oddiy guruhga aylanmaydi)
      if (status === "left" || status === "kicked") {
        await bot.api
          .sendMessage(OWNER_ID, "🛰 ARES boshqaruv guruhidan chiqarildi. Qayta qo'shsangiz — HQ o'zi tiklanadi (meni admin qilishni unutmang).")
          .catch(() => {});
        return;
      }
      if (ctx.myChatMember.from.id !== OWNER_ID) return next(); // begona qo'shgan — oddiy himoya ishlaydi
      await sql(`DELETE FROM groups WHERE chat_id=$1`, [chat.id]);
      const admin = status === "administrator";
      await bot.api
        .sendMessage(
          chat.id,
          admin
            ? "🛰 ARES HQ qayta ulandi. Yozavering — bajaraman."
            : "🛰 ARES HQ qayta ulandi.\n⚠️ Meni guruhda ADMIN qiling — hozir oddiy xabarlaringiz menga kelmaydi (faqat /buyruqlar keladi)."
        )
        .catch(() => {});
      return;
    }
    if (status === "left" || status === "kicked") {
      if (chat.id === hq.channelId) {
        await setHq({ channelId: undefined, channelTitle: undefined });
        await bot.api.sendMessage(OWNER_ID, "🛰 ARES HQ kanalidan chiqarildi — kanal uzildi.").catch(() => {});
      }
      return;
    }
    if (ctx.myChatMember.from.id !== OWNER_ID) {
      await bot.api.leaveChat(chat.id).catch(() => {});
      await bot.api
        .sendMessage(OWNER_ID, `🛡 Kimdir (${esc(ctx.myChatMember.from.first_name)}) ARES'ni "${esc(chat.title ?? "")}" kanaliga qo'shdi — chiqib ketdim.`, { parse_mode: "HTML" })
        .catch(() => {});
      return;
    }
    if (status !== "administrator") return; // admin bo'lmasa yoza olmaydi
    const first = hq.channelId !== chat.id;
    await setHq({ channelId: chat.id, channelTitle: chat.title });
    if (first) {
      await postIndex(bot, chat.id).catch(() => {});
      await bot.api
        .sendMessage(OWNER_ID, `🛰 HQ kanali ulandi: <b>${esc(chat.title ?? "")}</b>\nXatolar, vazifalar, g'oyalar va hujjatlar endi shu yerga bo'limlar bilan tushadi.`, { parse_mode: "HTML" })
        .catch(() => {});
    }
  });

  // Boshqaruv guruhi
  bot.on("message", async (ctx: Context, next) => {
    const chat = ctx.chat!;
    if (chat.type !== "group" && chat.type !== "supergroup") return next();
    const m = ctx.message!;
    const isOwner = m.from?.id === OWNER_ID;
    const text = m.text ?? "";

    // /hq — shu guruhni boshqaruv guruhi qilish
    if (/^\/hq(@\w+)?(\s|$)/.test(text)) {
      if (!isOwner) return;
      await setHq({ groupId: chat.id, groupTitle: chat.title });
      await sql(`DELETE FROM groups WHERE chat_id=$1`, [chat.id]); // oddiy guruh rejimidan chiqaramiz
      const me = await bot.api.getMe();
      const member = await bot.api.getChatMember(chat.id, me.id).catch(() => null);
      const isAdmin = member?.status === "administrator";
      const hq = await getHq();
      await ctx.reply(
        `🛰 <b>ARES HQ boshqaruv guruhi ulandi.</b>\n\n` +
          `Shu yerga yozing — men bajaraman:\n` +
          `• ARES, barcha loyihalarim holatini ayt\n• ARES, bugungi xatolarni tahlil qil\n• ARES, yangi g'oyamni IDEAS'ga qo'sh\n\n` +
          `Hujjat (fayl) tashlasangiz — kanaldagi #DOCUMENTS bo'limiga saqlayman.\n` +
          `Buyruqlar ham ishlaydi: /jarvis, /report, /settings…\n\n` +
          (hq.channelId ? `📡 Kanal: ${esc(hq.channelTitle ?? "")}` : `📡 Kanal hali ulanmagan: maxfiy kanal oching va meni admin qilib qo'shing.`) +
          (isAdmin || me.can_read_all_group_messages ? "" : `\n\n⚠️ Meni guruhda <b>admin</b> qiling — aks holda oddiy xabarlaringizni ko'rmayman.`),
        { parse_mode: "HTML" }
      );
      return;
    }

    if (!(await isHqGroup(chat.id))) return next();

    // HQ guruhida: boshqa odamlar e'tiborsiz, buyruqlar (/...) egasi uchun odatdagidek ishlaydi
    if (!isOwner || m.from?.is_bot) return;
    if (text.startsWith("/")) return next();

    if (m.document || m.photo) {
      const { channelId } = await getHq();
      if (channelId) {
        await bot.api.copyMessage(channelId, chat.id, m.message_id, {
          caption: `📄 #DOCUMENTS\n${m.caption ?? m.document?.file_name ?? ""}`.slice(0, 1000),
        });
        await ctx.reply("📄 Kanalga saqlandi (#DOCUMENTS).", { reply_parameters: { message_id: m.message_id } });
      } else await ctx.reply("📡 Kanal hali ulanmagan — avval maxfiy kanalga meni admin qilib qo'shing.");
      if (!m.caption) return;
    }

    let spoken = "";
    if (m.voice || m.video_note || m.audio) {
      const v = await voiceText(bot, m);
      if (!v?.text) {
        await ctx.reply(voiceEnabled ? "🎤 Ovozni tushuna olmadim — qaytadan yoki yozib yuboring." : "🎤 Ovozli buyruq uchun Railway'ga GROQ_API_KEY qo'shing.");
        return;
      }
      spoken = v.text;
      await ctx.reply(`🎤 «${spoken}»`, { reply_parameters: { message_id: m.message_id } });
    }
    const cmd = (spoken || text || m.caption || "").replace(/^\s*ares[\s,:!]*/i, "").trim();
    if (cmd) onCommand(chat.id, cmd, m);
  });

  bot.command("hqstatus", async (ctx) => {
    if (ctx.from?.id !== OWNER_ID) return;
    const hq = await getHq();
    await ctx.reply(
      `🛰 ARES HQ\n📡 Kanal: ${hq.channelTitle ?? "ulanmagan"}\n💬 Boshqaruv guruhi: ${hq.groupTitle ?? "ulanmagan"}\n\n` +
        `Ulash: kanalga meni admin qiling; guruhga qo'shib /hq yozing.`
    );
  });
}
