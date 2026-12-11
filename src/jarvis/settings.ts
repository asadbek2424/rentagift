import { InlineKeyboard, type Bot, type Context } from "grammy";
import { kvGet, kvSet } from "../db.js";

/**
 * Avtomatik javob qoidalari (/settings):
 *
 * | Sozlama                    | Standart  |
 * |----------------------------|-----------|
 * | Shaxsiy chatlar            | yoqilgan (/jarvis on|off)  |
 * | Tanishlarga (do'stlar)     | qoralama  |
 * | Muhim xabarlarda tasdiq    | yoqilgan — avto rejimda ham muhim/tushunarsiz xabar qoralama bo'ladi |
 * | Spamga javob               | hech qachon |
 * | Tarjima                    | yoqilgan  |
 * | Vazifa ajratish            | yoqilgan  |
 * | Kunlik hisobot             | 21:00     |
 */

export type Settings = {
  friends: "auto" | "draft" | "off";
  importantConfirm: boolean;
  translate: boolean;
  tasks: boolean;
  reportHour: number | null; // null — o'chiq
};

const DEFAULTS: Settings = { friends: "draft", importantConfirm: true, translate: true, tasks: true, reportHour: 21 };

export async function getSettings(): Promise<Settings> {
  return { ...DEFAULTS, ...(await kvGet<Partial<Settings>>("settings", {})) };
}

async function update(patch: Partial<Settings>) {
  await kvSet("settings", { ...(await getSettings()), ...patch });
}

const FRIENDS_LABEL = { auto: "⚡ avto", draft: "📝 qoralama", off: "⏹ javob bermaydi" } as const;
const onoff = (b: boolean) => (b ? "✅" : "⬜️");

function view(s: Settings) {
  const text =
    `⚙️ ARES sozlamalari\n\n` +
    `👥 Tanishlarga: ${FRIENDS_LABEL[s.friends]}\n` +
    `⚠️ Muhim xabarda tasdiq: ${onoff(s.importantConfirm)}\n` +
    `🌐 Tarjima: ${onoff(s.translate)}\n` +
    `📌 Vazifa ajratish: ${onoff(s.tasks)}\n` +
    `📊 Kunlik hisobot: ${s.reportHour === null ? "o'chiq" : `${String(s.reportHour).padStart(2, "0")}:00`}\n` +
    `🚫 Spamga javob: hech qachon\n\n` +
    `Mijozlar va noma'lumlar uchun rejim: /jarvis draft | /jarvis auto`;
  const kb = new InlineKeyboard()
    .text(`👥 Tanishlarga: ${FRIENDS_LABEL[s.friends]}`, "s:friends")
    .row()
    .text(`${onoff(s.importantConfirm)} Muhimda tasdiq`, "s:important")
    .text(`${onoff(s.translate)} Tarjima`, "s:translate")
    .row()
    .text(`${onoff(s.tasks)} Vazifalar`, "s:tasks")
    .text(`📊 Hisobot: ${s.reportHour === null ? "o'chiq" : `${s.reportHour}:00`}`, "s:report");
  return { text, kb };
}

export function registerSettings(bot: Bot) {
  bot.command("settings", async (ctx) => {
    const { text, kb } = view(await getSettings());
    await ctx.reply(text, { reply_markup: kb });
  });

  bot.callbackQuery(/^s:(friends|important|translate|tasks|report)$/, async (ctx: Context) => {
    const s = await getSettings();
    switch (ctx.match![1]) {
      case "friends":
        await update({ friends: s.friends === "draft" ? "auto" : s.friends === "auto" ? "off" : "draft" });
        break;
      case "important":
        await update({ importantConfirm: !s.importantConfirm });
        break;
      case "translate":
        await update({ translate: !s.translate });
        break;
      case "tasks":
        await update({ tasks: !s.tasks });
        break;
      case "report": {
        const cycle = [21, 9, 18, null] as const;
        const i = cycle.indexOf(s.reportHour as any);
        await update({ reportHour: cycle[(i + 1) % cycle.length] });
        break;
      }
    }
    const { text, kb } = view(await getSettings());
    await ctx.editMessageText(text, { reply_markup: kb }).catch(() => {});
    await ctx.answerCallbackQuery();
  });
}
