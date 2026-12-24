import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x:x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { apply } = await import("../src/life/inner.js");
const { isSafe, fiveSentences } = await import("../src/mind/mind.js");
const { clean, PROTECTED } = await import("../src/life/self.js");
const { verdict } = await import("../src/life/verify.js");
const { important } = await import("../src/life/reflect.js");

test("ichki holat faqat voqeadan, bir xil voqea — bir xil natija, 0–100 ichida", () => {
  const s = { ishonch: 60, qiziqish: 50 };
  assert.ok(apply(s, "bajarildi").ishonch > 60 && apply(s, "xato").ishonch < 60 && apply(s, "yangi_mavzu").qiziqish > 50);
  assert.deepEqual(apply(s, "xato"), apply(s, "xato"));
  let hi = s, lo = s;
  for (let i = 0; i < 300; i++) (hi = apply(hi, "bajarildi")), (lo = apply(lo, "xato"));
  assert.ok(hi.ishonch <= 100 && hi.ishonch > 95 && lo.ishonch >= 0 && lo.ishonch < 5);
});
test("tashabbus: tashqariga ta'sir qiladigan ish ruxsatsiz bajarilmaydi, model «safe» desa ham", () => {
  const p = (agent: string, action: string, kind = "safe") => isSafe({ agent, action, kind });
  assert.ok(p("research", "Dollar kursi o'zgarishini tahlil qil") && p("memory", "Loyihalar haqidagi yozuvlarni umumlashtir"));
  assert.ok(!p("telegram", "Xabarlarni ko'rib chiq") && !p("core", "Aliga javob yoz") && !p("memory", "Eski yozuvlarni o'chir") && !p("research", "Tahlil qil", "message") && !p("data", "Natijani kanalga joyla"));
});
test("kundalik 5 gapdan oshmaydi", () => {
  assert.equal(fiveSentences("Bir. Ikki! Uch? To'rt. Besh. Olti. Yetti."), "Bir. Ikki! Uch? To'rt. Besh.");
  assert.equal(fiveSentences("repoly.pro ishladi. Narx 1.5 $ bo'ldi."), "repoly.pro ishladi. Narx 1.5 $ bo'ldi.");
});
test("o'zlik: buzuq fayl ham to'g'rilanadi, muhim qismlar himoyada", () => {
  const s = clean({ ism: "", cheklovlar: "buzuq", qadriyatlar: ["a", ""] });
  assert.ok(s.ism === "ARES" && s.cheklovlar.length > 2 && s.qadriyatlar.length === 1);
  assert.deepEqual([...PROTECTED], ["ism", "qadriyatlar", "cheklovlar"]);
});
test("ishonch past — har amal alohida tekshiriladi yoki egasidan so'raladi", () => {
  const send = { name: "mcp__pc__telegram_send", ok: true };
  assert.equal(verdict([send], "Yubordim."), null);
  assert.match(verdict([send], "Yubordim.", true)!, /ishonch past/);
  assert.equal(verdict([send, { name: "mcp__pc__telegram_chat", ok: true }], "Yubordim.", true), null);
  assert.equal(verdict([send], "Yubordim. Yana kimga yuboray?", true), null);
});
test("xulosa faqat muhim ishdan keyin", () => {
  assert.ok(!important([], false) && !important([{ name: "WebSearch", ok: true }], false));
  assert.ok(important([{ name: "Bash", ok: true }], false) && important([], true));
});

test("fayl yuborib bo'lmaydigan kanal — ishning xatosi emas, lekin yolg'on «yubordim» o'tmaydi", async () => {
  const { verdict, NO_FILE_CHANNEL } = await import("../src/life/verify.js");
  const calls = [{ name: "Bash", ok: true }, { name: "mcp__files__send_file", ok: false, error: `❌ Yuborilmadi: ${NO_FILE_CHANNEL}.` }];
  assert.equal(verdict(calls, "Fayl yaratildi va tekshirildi."), null);
  assert.ok(verdict(calls, "Faylni yubordim."));
  assert.ok(verdict([calls[0], { ...calls[1], error: "Telegram 400" }], "Fayl yaratildi."));
});

test("sinov qoldig'i o'chadi, egasining haqiqiy yozuviga tegilmaydi", async () => {
  const { isLeftover, cleanLine } = await import("../src/life/sinov.js");
  assert.ok(isLeftover("Sinov laqabi", "Yusufbekning sinov laqabi j96osi"));
  assert.ok(isLeftover("Laqab", "Egasining laqabi: j96osi", "j96osi"));
  assert.ok(!isLeftover("Laqab", "Egasining laqabi: Yusufcha", "j96osi"));
  assert.ok(!isLeftover("Rentagift", "Sinov rejimida to'lov ishlamadi"));
  assert.ok(!isLeftover("Kun xulosasi", "Sinov laqabi j96osi. " + "Mijoz bilan gaplashdi. ".repeat(20), "j96osi"));
  assert.equal(cleanLine("- sinov laqabi: j96osi"), null);
  assert.equal(cleanLine("- laqab: j96osi", "j96osi"), null);
  assert.equal(cleanLine("- laqab: Yusufcha", "j96osi"), "- laqab: Yusufcha");
  assert.equal(cleanLine("- ism: Yusufbek (sinov laqabi j96osi)", "j96osi"), "- ism: Yusufbek");
  assert.equal(cleanLine("- shahar: Toshkent"), "- shahar: Toshkent");
});
