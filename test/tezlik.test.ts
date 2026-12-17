import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x:x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { isFastLookup } = await import("../src/core.js");

test("oddiy savollar — tez yo'lak", () => {
  for (const q of [
    "dollar kursini bilib ber", "dollar kursi", "1 dollar qancha", "ob-havo qanday", "bugungi ob-havo",
    "fransiya poytaxti qaysi", "eng arzon telefon qaysi", "oxirgi yangiliklar nima", "bitcoin narxi",
    "ARES nima ma'nosi", "yevro kursi qancha?", "kim prezident?",
  ]) assert.equal(isFastLookup(q), true, q);
});

test("murakkab / ish topshiriqlari — to'liq yo'l", () => {
  for (const q of [
    "dollar kursini jadval qil", "kursni excelga yoz", "rentagiftga sahifa qo'sh", "mijozlarga xabar yubor",
    "kompyuterimda word och", "reelni tahlil qil va 3 ta g'oya ber", "oxirgi matchni tahlil qilib video yasa",
    "telegramda kim yozdi", "deploy qil", "faylni o'chir", "rasm top va slayd qil",
    "bu haftagi mijozlar ro'yxatini chiqar", "kim yozdi", "nechta mijoz yozdi", "menga kim xabar yubordi", "inbox", "oxirgi vazifalarim",
  ]) assert.equal(isFastLookup(q), false, q);
});

test("juda uzun yoki ko'p qatorli — to'liq yo'l", () => {
  assert.equal(isFastLookup("x".repeat(200)), false);
  assert.equal(isFastLookup("dollar kursi\nva yevro kursi"), false);
});
