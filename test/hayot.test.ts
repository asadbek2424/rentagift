import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x:x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { verdict } = await import("../src/life/verify.js");
const { upsertLine } = await import("../src/life/persona.js");
const { costDelta } = await import("../src/life/control.js");
const { rank } = await import("../src/life/recall.js");
const { toolStep } = await import("../src/life/labels.js");
const ok = (name: string) => ({ name, ok: true }), no = (name: string) => ({ name, ok: false, error: "topilmadi" });

test("bajarilmagan ish «bajardim» deb o'tmaydi", () => {
  assert.match(verdict([], "Xabarni Aliga yubordim.")!, /birorta amal/);
  assert.match(verdict([ok("WebSearch")], "Eslatma qo'yildi.")!, /birorta amal/);
  assert.match(verdict([no("mcp__pc__telegram_send")], "Tayyor, hammasi joyida.")!, /telegram_send.*topilmadi/);
  assert.match(verdict([ok("Read"), ok("Edit")], "Tuzatdim.")!, /tekshirilmagan/);
});
test("halol va tekshirilgan javob to'xtatilmaydi", () => {
  assert.equal(verdict([], "Salom! Qalaysan?"), null);
  assert.equal(verdict([ok("mcp__pc__telegram_send")], "Yubordim."), null);
  assert.equal(verdict([no("mcp__pc__telegram_send")], "Yuborilmadi: kontakt topilmadi."), null);
  assert.equal(verdict([no("Bash"), ok("Bash")], "Bajardim."), null);
  assert.equal(verdict([ok("Write"), ok("Bash")], "Yaratdim va ishga tushirdim."), null);
  assert.equal(verdict([ok("WebSearch")], "Dollar 12 100 so'm."), null);
});
test("profil: eski qiymat almashadi, takrorlanmaydi", () => {
  let t = upsertLine("# Egasi haqida\n", "Ism", "Yusufbek");
  t = upsertLine(t, "ism", "Yusuf");
  assert.equal(t, "# Egasi haqida\n- ism: Yusuf\n");
  assert.equal(upsertLine(t, "ism", null), "# Egasi haqida\n");
});
test("xarajat: davom etgan suhbatda faqat farqi sanaladi", () => {
  assert.equal(costDelta("s", false, 1), 1);
  assert.equal(Math.round(costDelta("s", true, 1.25)! * 100), 25);
  assert.equal(costDelta("s", true, 0.1), 0.1); // SDK noldan sanagan bo'lsa
  assert.equal(costDelta("s", true, undefined), null);
});
test("so'z bo'yicha zaxira qidiruv qo'shimchalarni tushunadi", () => {
  const m = (id: string, title: string) => ({ id, title, text: "", region: "facts" as const, date: "2026", weight: 0.5 });
  assert.deepEqual(rank("narxi qancha", [m("1", "Narx siyosati"), m("2", "Dizayn")]).map((x) => x.id), ["1"]);
});
test("qadam yozuvi tushunarli", () => assert.equal(toolStep("WebSearch", { query: "dollar kursi" }), "Internetdan qidiryapman: dollar kursi"));
