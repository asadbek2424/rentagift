import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x:x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { classify, hasSecret, tokensIn } = await import("../src/claude-token.js");
const { open, seal } = await import("../src/security/secretbox.js");
const T = "sk-ant-oat01-" + "aB3_-".repeat(19);

test("token xabardan ajratiladi", () => {
  assert.deepEqual(tokensIn(T).tokens, [T]);
  assert.deepEqual(tokensIn(`/token ${T}\n`).tokens, [T]);
  assert.deepEqual(tokensIn(`yangi token: ${T}, shuni qo'y`).tokens, [T]);
  assert.equal(tokensIn(T.slice(0, 70) + "\n  " + T.slice(70)).tokens[0], T); // qator bo'linib qolgan
});
test("noto'g'ri kalitlar rad etiladi", () => {
  assert.ok(hasSecret("sk-ant-api03-" + "x".repeat(40)));
  assert.match(tokensIn("sk-ant-api03-" + "x".repeat(90)).problem!, /obuna tokeni emas/);
  assert.match(tokensIn(T.slice(0, 30)).problem!, /to'liq emas/);
  assert.match(tokensIn(`${T} ${T}x`).problem!, /bir nechta/);
  assert.equal(hasSecret("tokenni qanday almashtiraman?"), false);
});
test("tekshiruv natijasi", () => {
  assert.equal(classify(true, "ok"), "ok");
  assert.equal(classify(false, "Failed to authenticate. API Error: 401 Invalid bearer token"), "bad");
  assert.equal(classify(false, "You've hit your weekly limit"), "limit");
  assert.equal(classify(false, "fetch failed"), "unknown");
});
test("bazada ochiq holda saqlanmaydi", () => {
  const b = seal(T, "s".repeat(40));
  assert.ok(!b.includes("oat01"));
  assert.equal(open(b, "s".repeat(40)), T);
  assert.throws(() => open(b, "z".repeat(40)));
});
