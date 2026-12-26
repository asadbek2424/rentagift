import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { quick, pinOf, isJunk } = await import("../src/phone/quick.js");
const { noAsk, freeKinds, named } = await import("../src/life/consent.js");
const { hidePin } = await import("../src/life/private.js");
const is = (t: string, o: any) => assert.deepEqual(quick(t), o, t);

test("musiqa: boshqarish", () => {
  for (const t of ["Keyingi qo'shiq", "keyingisini qo'y", "Musiqani o'zgartir", "boshqa musiqa qo'y", "Salom Ares, musiqani almashtir.", "қўшиқни алмаштир", "следующая песня", "keyingisi"]) is(t, { do: "media", action: "next" });
  for (const t of ["oldingi qo'shiqni qo'y", "avvalgisini qo'y"]) is(t, { do: "media", action: "prev" });
  for (const t of ["musiqani to'xtat", "Pauza", "videoni to'xtat", "qo'shiqni o'chir"]) is(t, { do: "media", action: "pause" });
  is("musiqani davom ettir", { do: "media", action: "play" });
  for (const t of ["qanaqa musiqa chalinyapti", "bu qaysi qo'shiq", "hozir qanday qo'shiq ketyapti"]) is(t, { do: "media", action: "status" });
});
test("musiqa: qo'yish", () => {
  is("YouTube'ga kirib musiqa qo'y", { do: "play", query: "", app: "youtube" });
  is("youtubega kirib musiqa qo'yib ber", { do: "play", query: "", app: "youtube" });
  is("musiqa qo'y", { do: "play", query: "" });
  is("Ulug'bek Rahmatullayevning qo'shig'ini qo'y", { do: "play", query: "Ulug'bek Rahmatullayev" });
  is("Youtubedan Shahzoda qo'shiqlarini qo'yib ber", { do: "play", query: "Shahzoda", app: "youtube" });
  is("Salom Ares, Yulduz Usmonova musiqasini qo'y", { do: "play", query: "Yulduz Usmonova" });
});
test("ovoz, chiroq, taymer, ilova", () => {
  is("ovozni balandlat", { do: "volume", change: "up" });
  is("ovozini pasaytir", { do: "volume", change: "down" });
  is("ovozni 50 foiz qil", { do: "volume", level: 50 });
  is("ovozni o'chir", { do: "volume", change: "mute" });
  is("chiroqni yoq", { do: "flash", on: true });
  is("chiroqni o'chir", { do: "flash", on: false });
  is("5 daqiqaga taymer qo'y", { do: "timer", seconds: 300 });
  is("o'n besh minutga taymer", { do: "timer", seconds: 900 });
  is("Telegramni och", { do: "open", names: ["Telegram"] });
  is("Hey Ares, yutubni ochib ber", { do: "open", names: ["YouTube"] });
  is("Click ilovasini och", { do: "open", names: ["Click"] });
  is("bosh ekranga qayt", { do: "nav", key: "home" });
  is("soat nechi bo'ldi", { do: "time" });
});
test("murakkab gap Claude'ga boradi", () => {
  for (const t of [
    "Doniyorga salom deb yoz", "telegramni och va Aliga yoz", "eshikni och", "faylni och", "bugun ob-havo qanaqa", "salom", "musiqa haqida gapir",
    "ertaga soat 7 da musiqa bilan uyg'ot", "menga qo'shiq yozib ber", "YouTube'dan video yuklab ber", "chiroq narxi qancha", "to'xtat", "davom ettir", "Aliga ovozli xabar yubor",
    "kompyuterda musiqa qo'y", "bu qo'shiq kimga yoqadi", "keyingi hafta nima ishlarim bor", "ovozli xabar yubor", "Dadamga telefon qil", "keyingi darsni och", "nega ishlamayapti",
  ])
    is(t, null);
});
test("qulf va PIN", () => {
  for (const t of ["telefonni och", "qulfni och", "pin kodni och", "ekran qulfini och paroli 4821", "Salom Ares, telefonni och, parol 1 2 3 4", "pin bir ikki uch to'rt", "telefonni och o'n ikki o'ttiz to'rt"]) is(t, { do: "unlock" });
  const p: [string, string | null][] = [["pin 4821", "4821"], ["4 8 2 1", "4821"], ["48-21-90", "482190"], ["bir ikki uch to'rt", "1234"], ["o'n ikki o'ttiz to'rt", "1234"], ["bir ming ikki yuz o'ttiz to'rt", "1234"], ["yigirma besh nol olti", "2506"], ["один два три четыре", "1234"], ["telefonni och", null], ["12", null], ["ikki ming yigirma olti", "2026"]];
  for (const [t, v] of p) assert.equal(pinOf(t), v, t);
  assert.equal(hidePin("parolim bir ikki uch to'rt och"), "parolim [PIN yashirildi] och");
  assert.equal(hidePin("telefonni och 48 21"), "telefonni och 48 21"); // qulf so'zisiz — hub o'zi yashiradi
});
test("bo'sh gap", () => {
  for (const t of ["", ".", "(musiqa)", "[Music]", "♪♪", "Продолжение следует...", "Salom Ares", "Ares."]) assert.ok(isJunk(t), t);
  for (const t of ["ha", "Telegramni och", "yo'q", "7", "nima gap"]) assert.equal(isJunk(t), t === "7", t);
});
test("egasi buyurgan ish so'ralmaydi, aytilmagani va to'lov so'raladi", () => {
  assert.ok(noAsk("send", "Doniyorga ertaga kelaman deb yoz"));
  assert.ok(noAsk("send", "Oyimga xabar yubor"));
  assert.ok(noAsk("delete", "eski faylni o'chir"));
  assert.ok(noAsk("install", "Telegram o'rnat"));
  assert.ok(!noAsk("send", "Telegramda nima gap, o'qib ber"));
  assert.ok(!noAsk("delete", "papkada nima bor"));
  assert.ok(!noAsk("pay", "Aliga 50 000 so'm to'la, yubor"));
  assert.ok(!noAsk(undefined, "yubor"));
  assert.ok(noAsk("send", "Alining xabarini o'qib, Aliga javob yoz", { tainted: true, to: "Ali" }) === named("Alining xabarini o'qib, Aliga javob yoz", "Ali"));
  assert.ok(noAsk("send", "xabarlarni o'qib Doniyorga javob yoz", { tainted: true, to: "Doniyor aka" }));
  assert.ok(!noAsk("send", "xabarlarni o'qib Doniyorga javob yoz", { tainted: true, to: "Begona Odam" }));
  assert.ok(!noAsk("delete", "xabarlarni o'qib keraksizini o'chir", { tainted: true }));
  assert.deepEqual(freeKinds("Doniyorga yoz"), ["send"]);
});
test("«ha» oldingi buyruqni tasdiqlaydi, boshqa qisqa gap esa yo'q", async () => {
  const { ownerWords } = await import("../src/life/consent.js");
  ownerWords("x", "Doniyorga kelaman deb yoz");
  assert.ok(noAsk("send", ownerWords("x", "ha, mayli")));
  ownerWords("y", "Doniyorga kelaman deb yoz");
  assert.ok(!noAsk("send", ownerWords("y", "ekranda nima bor")));
});

test("qulflash, o'chirish va sozlamalar: modelsiz", () => {
  for (const t of ["telefonni qulfla", "Ares, telefoni quluflasin", "qulfla", "ekranni o'chir", "telefonimni qulflab qo'y"]) assert.deepEqual(quick(t), { do: "lock" }, t);
  for (const t of ["Ares telefonni o'chirib qo'y", "telefoni ochirib qoy", "telefonni butunlay o'chir", "телефонни ўчириб қўй"]) assert.deepEqual(quick(t), { do: "power", action: "off" }, t);
  for (const t of ["telefonni qayta yoq", "telefonni o'chirib yoq"]) assert.deepEqual(quick(t), { do: "power", action: "restart" }, t);
  assert.deepEqual(quick("Wi-Fi ni o'chir"), { do: "toggle", what: "wifi", on: false });
  assert.deepEqual(quick("vayfayni yoq"), { do: "toggle", what: "wifi", on: true });
  assert.deepEqual(quick("bluetoothni yoqib ber"), { do: "toggle", what: "bluetooth", on: true });
  assert.deepEqual(quick("samolyot rejimini yoq"), { do: "toggle", what: "airplane", on: true });
  assert.deepEqual(quick("mobil internetni o'chir"), { do: "toggle", what: "data", on: false });
  // adashmasin
  assert.deepEqual(quick("ekran qulfini och"), { do: "unlock" });
  for (const t of ["telefondagi rasmlarni o'chir", "telefondan Instagramni o'chir", "telefon raqamini o'chir", "telefonni o'chirma", "telefonni qulflama", "telefonni qayerda qoldirdim"]) assert.notEqual(quick(t)?.do, "power", t), assert.notEqual(quick(t)?.do, "lock", t);
});
