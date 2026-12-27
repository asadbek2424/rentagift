import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x:x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { isPhoneCommand, isPilotTask, gaveUp } = await import("../src/core.js");

test("telefon buyruqlari — tez yo'lak", () => {
  for (const q of [
    "chiroqni yoq", "musiqa qo'y", "keyingi qo'shiq", "ovozni balandlat", "ertalab 7 ga budilnik qo'y", "5 daqiqaga taymer",
    "onamga qo'ng'iroq qil", "Doniyorga telegramda salom deb yoz", "youtube ni och", "yorqinlikni pasaytir", "qayerdaman",
    "batareya qancha", "musiqani to'xtat",
  ])
    assert.equal(isPhoneCommand(q), true, q);
});

test("og'ir ishlar — to'liq yo'l", () => {
  for (const q of ["sun'iy intellekt haqida slayd tayyorla va telefonga yubor", "kompyuterimda wordni och", "dollar kursi jadvalini excelga yoz", "salom", "bugun nima qildik?"])
    assert.equal(isPhoneCommand(q), false, q);
});

test("AI-uchuvchi: qolgan har qanday telefon ishi", () => {
  for (const q of ["telegramda mavzuni qorong'i qil", "nega osmon ko'k", "instagramda oxirgi rasmimga nechta layk tushgan", "bu yozuvni kattaroq qil"]) assert.equal(isPilotTask(q), true, q);
  for (const q of ["eslab qol: mashina raqami 777", "kompyuterimda wordni och", "yozib qo'y: sut olish kerak", "xayrli tong"]) assert.equal(isPilotTask(q), false, q);
});
test("uddalay olmagan javob taniladi, egasi kerak bo'lsa — yo'q", () => {
  for (const t of ["KATTA", "Kechirasiz, bajarolmadim", "Bu tugmani topolmadim", "Buni o'zingiz bosing"]) assert.equal(gaveUp(t), true, t);
  for (const t of ["Yoqdim", "Telefon qulfda, ochilmadi, bajarolmadim", "Qaysi biri: Ali ishdagi yoki Ali qo'shni?", "To'lovni o'zim qila olmayman"]) assert.equal(gaveUp(t), false, t);
});
