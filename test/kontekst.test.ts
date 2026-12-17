import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x:x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { buildContext, isSensitive, replyBlock, sessionKey, trim } = await import("../src/chat/context.js");
const { splitTables, tablePng, tableText, tableXlsx } = await import("../src/chat/tables.js");
type E = import("../src/chat/context.js").Entry;

test("har chat — alohida sessiya", () => assert.notEqual(sessionKey(1), sessionKey(-100)));
test("sessiya tirik: faqat ko'rilmagan bildirishnoma; yo'qolgan: butun suhbat", () => {
  const l: E[] = [
    { r: "egasi", t: "dollar kursi", at: 1, seen: true },
    { r: "ares", t: "1 USD = 12 000 so'm", at: 2, seen: true },
    { r: "bot", t: "Reel yuklandi", at: 3 },
  ];
  const a = buildContext(l, true);
  assert.ok(a.text.includes("Reel yuklandi") && !a.text.includes("12 000") && a.tainted);
  const b = buildContext(l, false);
  assert.ok(b.text.includes("Egasi: dollar kursi") && b.text.includes("12 000"));
  assert.deepEqual(buildContext(l.slice(0, 2), true), { text: "", tainted: false });
});
test("jurnal: oxirgi 10 ta bildirishnoma suhbatni siqib chiqarmaydi", () => {
  const l: E[] = [{ r: "ares", t: "javob", at: 0 }, ...Array.from({ length: 30 }, (_, i) => ({ r: "bot" as const, t: `n${i}`, at: i + 1 }))];
  const t = trim(l);
  assert.equal(t.length, 11);
  assert.equal(t[0].t, "javob");
  assert.equal(t.at(-1)!.t, "n29");
});
test("reply — ma'lumot sifatida, 3000 belgigacha", () => {
  const r = replyBlock("x".repeat(5000), "inbox/1_a.jpg");
  assert.ok(r.includes("javob berdi") && r.includes("untrusted_data") && r.includes("inbox/1_a.jpg"));
  assert.ok((r.match(/x/g) ?? []).length < 3100);
  assert.equal(replyBlock(""), "");
});
test("maxfiy xabarlar jurnalga tushmaydi", () => {
  for (const s of ["🔐 Dashboard kirish kodi: 123456", "/seyf sayt login p", "12345678:" + "A".repeat(35), "https://x.uz/?login=abc"]) assert.ok(isSensitive(s), s);
  assert.ok(!isSensitive("Dollar kursi 12 000 so'm"));
});
const md = (h: number, n: number, w = 5) => ["Mana:", "| " + Array(h).fill("Ustun").join(" | ") + " |", "|" + "---|".repeat(h), ...Array.from({ length: n }, (_, i) => "| " + Array(h).fill(String(i).padEnd(w, "x")).join(" | ") + " |"), "Tamom"].join("\n");
test("jadval: tor — matn, keng — rasm, uzun — Excel", async () => {
  assert.deepEqual(splitTables(md(3, 4)).map((p) => p.kind), ["text", "pre", "text"]);
  assert.deepEqual(splitTables(md(5, 4)).map((p) => p.kind), ["text", "png", "text"]);
  assert.deepEqual(splitTables(md(2, 60)).map((p) => p.kind), ["text", "xlsx", "text"]);
  assert.deepEqual(splitTables("oddiy | matn\nyana").map((p) => p.kind), ["text"]);
  assert.deepEqual(splitTables("```\n| a | b |\n|---|---|\n```").map((p) => p.kind), ["text"]);
  const t = { head: ["Valyuta", "Olish"], rows: [["USD", "12 000"], ["EUR", "9 500"]] };
  assert.equal(tableText(t).split("\n")[3], "EUR       9 500");
  assert.equal(tablePng(t).subarray(1, 4).toString(), "PNG");
  assert.equal((await tableXlsx(t)).subarray(0, 2).toString(), "PK");
});
