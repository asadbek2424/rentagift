/**
 * Userbot uchun TG_SESSION olish — FAQAT o'z kompyuteringizda ishga tushiring:
 *   npm run tg:login
 * Telefon raqam, Telegram yuborgan kod va (bo'lsa) 2FA parolni so'raydi, oxirida sessiya qatorini chiqaradi.
 * ⚠️ Bu qator akkauntingizga TO'LIQ kirish kaliti: hech kimga bermang, chatlarga yozmang,
 *    faqat Railway → Variables → TG_SESSION ga qo'ying.
 */
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";

const rl = readline.createInterface({ input: stdin, output: stdout });
const apiId = Number(process.env.TG_API_ID || (await rl.question("api_id (my.telegram.org): ")));
const apiHash = process.env.TG_API_HASH || (await rl.question("api_hash: "));

const client = new TelegramClient(new StringSession(""), apiId, apiHash.trim(), { connectionRetries: 3 });
client.setLogLevel("error" as any);
await client.start({
  phoneNumber: async () => (await rl.question("Telefon raqam (+998...): ")).trim(),
  phoneCode: async () => (await rl.question("Telegram yuborgan kod: ")).trim(),
  password: async () => (await rl.question("2FA parol (bo'lmasa Enter): ")).trim(),
  onError: (e) => console.error("Xato:", e.message),
});
const me: any = await client.getMe();
console.log(`\n✅ Kirildi: ${me.firstName ?? ""} (id ${me.id}) — OWNER_ID shu raqam bilan bir xil bo'lishi kerak.\n`);
console.log("TG_SESSION (Railway Variables'ga qo'ying, hech kimga bermang):\n");
console.log(client.session.save());
await client.disconnect();
rl.close();
process.exit(0);
