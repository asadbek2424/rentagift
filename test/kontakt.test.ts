import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x:x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { match } = await import("../src/userbot/contacts.js");
const { toHtml, chunks } = await import("../src/chat/format.js");
const P = (id: string, name: string, saved = true) => ({ id, name, username: null, saved });
const ids = (l: { id: string }[]) => l.map((x) => x.id).join();

test("saqlangan nom: emoji, kirill, katta harf farqi yo'q", () => {
  for (const n of ["Ukam", "ukam ❤️", "Укам", "UKAM."]) assert.equal(ids(match("Ukam", [P("1", n), P("2", "Ali")]).sure), "1", n);
  assert.equal(ids(match("o'ktam aka", [P("1", "Ўктам ака")]).sure), "1");
});
test("bir nechta va o'xshash odamlar — taxmin qilinmaydi", () => {
  assert.equal(ids(match("Ali", [P("1", "Ali Valiyev"), P("2", "Ali aka")]).sure), "1,2");
  const m = match("Ali", [P("1", "Alisher")]);
  assert.equal(m.sure.length, 0);
  assert.equal(ids(m.maybe), "1");
  assert.equal(ids(match("ukam", [P("1", "Uka")]).maybe), "1");
  assert.deepEqual(match("ukam", [P("1", "Sardor")]), { sure: [], maybe: [] });
});
test("aniq nom qisman moslikdan, saqlangan kontakt begonadan ustun", () => {
  assert.equal(ids(match("ukam", [P("1", "Ukam ishi"), P("2", "Ukam")]).sure), "2");
  assert.equal(ids(match("ukam", [P("1", "Ukam", false), P("2", "Ukam")]).sure), "2");
});
test("Markdown → Telegram HTML", () => {
  assert.equal(toHtml("- **Ha bo'lsa:** \"ha\" deb yozing"), "• <b>Ha bo'lsa:</b> \"ha\" deb yozing");
  assert.equal(toHtml("## Natija\n`a<b` va 2*3*4 & <x>"), "<b>Natija</b>\n<code>a&lt;b</code> va 2*3*4 &amp; &lt;x&gt;");
  assert.equal(toHtml("[sayt](https://a.uz/x_y_z?a=1&b=2) @user_name_1"), '<a href="https://a.uz/x_y_z?a=1&amp;b=2">sayt</a> @user_name_1');
  assert.equal(toHtml("```js\nif (a < b) **x**\n```"), "<pre>if (a &lt; b) **x**</pre>");
  assert.equal(toHtml("**ochiq qoldi"), "**ochiq qoldi");
});
test("uzun javob bo'linadi, hech narsa yo'qolmaydi", () => {
  const t = Array.from({ length: 400 }, (_, i) => `qator ${i} ${"x".repeat(20)}`).join("\n");
  const c = chunks(t);
  assert.ok(c.length > 2 && c.every((x) => x.length <= 3510));
  assert.equal(c.join("\n"), t);
  assert.equal(chunks("a".repeat(9000)).join("").length, 9000);
  for (const x of chunks("```\n" + "k\n".repeat(4000) + "```")) assert.equal((x.match(/```/g) ?? []).length % 2, 0);
});
