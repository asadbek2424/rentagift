import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x:x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { isPhoneCommand } = await import("../src/core.js");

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
