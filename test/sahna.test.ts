import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { heat, projectIn, sceneOf } = await import("../src/life/scenes.js");

test("matndagi loyiha topiladi, shubhalisi bog'lanmaydi", () => {
  const l = [{ id: 1, name: "Rentagift" }, { id: 2, name: "Repoly" }, { id: 3, name: "Repoly sayt" }, { id: 4, name: "AI" }];
  assert.equal(projectIn("Rentagift’ga to‘lov qo'shish", l)?.id, 1);
  assert.equal(projectIn("rentagiftning narxlari", l)?.id, 1);
  assert.equal(projectIn("Repoly sayt dizayni", l)?.id, 3); // uzunroq nom ustun
  assert.equal(projectIn("Rentagift va Repoly sayt", l)?.id, 3);
  assert.equal(projectIn("ai haqida gap", l), null); // juda qisqa nom
  assert.equal(projectIn("Uyga non olish", l), null);
  assert.equal(projectIn("Alfa va Beta", [{ id: 1, name: "Alfa" }, { id: 2, name: "Beta" }]), null); // ikkitasi teng
});
test("«issiqlik»: faol va yangisi yuqori", () => {
  const now = Date.now(), ago = (d: number) => new Date(now - d * 86400000);
  assert.equal(heat("active", ago(0), now), 1);
  assert.ok(heat("active", ago(60), now) < 0.1);
  assert.ok(heat("paused", ago(1), now) < heat("active", ago(10), now));
});
test("sahna ochish gapi", () => {
  for (const t of ["Loyihalarimni ko'rsat", "loyihalarimni ko‘rsat", "galaktikani och", "Ares, loyihalarimni ko'rsatib ber"]) assert.equal(sceneOf(t), "galaktika", t);
  assert.equal(sceneOf("miyani och"), "miya");
  for (const t of ["Yangi loyiha qo'sh", "loyiha haqida yoz", "telegramni och", "loyihalarimni ko'rsatib, hisobotini Aliga yubor", "salom"]) assert.equal(sceneOf(t), null, t);
});

test("qora tuynuk: gap, qolgan kun va sabab", async () => {
  for (const t of ["nimalarni unutding", "Ares, nimani unutding?", "qora tuynukni och", "eskirgan xotiralarni ko'rsat"]) assert.equal(sceneOf(t), "tuynuk", t);
  for (const t of ["kalitni unutdim", "nimani unutmasligim kerak"]) assert.equal(sceneOf(t), null, t);
  const { daysLeft, whyText, erase } = await import("../src/life/hole.js");
  const now = Date.now(), d = (n: number) => new Date(now + n * 86400000);
  assert.deepEqual([daysLeft(d(30), now), daysLeft(d(0.4), now), daysLeft(d(-5), now)], [30, 1, 0]);
  assert.match(whyText("takror → abc", "Asosiy"), /Takror.*Asosiy/);
  assert.match(whyText("yangilandi"), /Eskirgan/);
  await assert.rejects(() => erase(1, undefined), /tasdiq/); // tasdiqsiz o'chmaydi
});

test("yangi loyiha ochish gapi", async () => {
  const { newProject } = await import("../src/life/scenes.js");
  assert.deepEqual(newProject("Yangi loyiha och: Kino bot"), { name: "Kino bot", about: "" });
  assert.deepEqual(newProject("Ares, yangi loyiha och: kino bot, telegramda kino topadi"), { name: "Kino bot", about: "telegramda kino topadi" });
  assert.equal(newProject("yangi loyiha qo‘sh «Repoly»")?.name, "Repoly");
  for (const t of ["yangi loyiha haqida o'yla", "loyihani och", "yangi loyiha och", "yangi vazifa qo'sh: non olish"]) assert.equal(newProject(t), null, t);
});
test("shaxsiy ma'lumot belgilari", async () => {
  const { PERSONAL } = await import("../src/life/hole.js");
  const re = new RegExp(PERSONAL);
  for (const t of ["mening ismim yusufbek", "uyim chilonzorda", "onam tug'ilgan kuni", "raqami +998901234567"]) assert.ok(re.test(t), t);
  for (const t of ["hosting narxi 5 dollar", "domen dekabrda tugaydi"]) assert.ok(!re.test(t), t);
});
