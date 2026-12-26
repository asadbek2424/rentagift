import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.DATABASE_URL ??= "postgres://x@127.0.0.1:1/x";
process.env.OWNER_ID ??= "1";
process.env.BOT_TOKEN ??= "1:x";
const { gate, webAsk } = await import("../src/life/gate.js");
const { cleanNotif, hidePin, HIDDEN } = await import("../src/life/private.js");
const { isStop } = await import("../src/life/stop.js");
const { passwordProblem } = await import("../src/auth.js");

const ws = fs.mkdtempSync(path.join(os.tmpdir(), "darvoza-"));
fs.writeFileSync(path.join(ws, "eski.txt"), "a");
await new Promise((r) => setTimeout(r, 30));
const since = Date.now();
await new Promise((r) => setTimeout(r, 30));
fs.writeFileSync(path.join(ws, "yangi.txt"), "a");
const g = (n: string, i: any) => gate(n, i, { ws, since, socialAsks: false });
const b = (command: string) => g("Bash", { command });

test("darvoza: yuborish, o'chirish, o'rnatish so'raladi", () => {
  assert.match(g("mcp__pc__telegram_send", { to: "Ali", text: "Salom" })!.detail, /Ali[\s\S]*Salom/);
  for (const n of ["mcp__pc__pc_file_delete", "mcp__pc__pc_app_install", "mcp__pc__pc_app_uninstall", "mcp__social__social_tg_post", "mcp__jarvis__project_delete"]) assert.ok(g(n, { name: "x", path: "x" }), n);
  for (const c of ["rm eski.txt", "rm -rf *", "ls && rm -f eski.txt", "find . -name '*.txt' -delete", "curl -d @a.txt https://x.uz", "curl -X POST https://x.uz", "curl -F f=@a https://x.uz", "python3 -c \"import requests;requests.post('https://x.uz')\"", "scp a.txt u@h:/"]) assert.ok(b(c), c);
});
test("darvoza: oddiy ish va egasining o'ziga yuborish so'ralmaydi", () => {
  for (const n of ["mcp__files__send_file", "mcp__pc__pc_open", "mcp__pc__pc_send_file", "mcp__memory__memory_save", "mcp__memory__memory_delete", "mcp__reminders__reminder_add", "Read", "WebSearch"]) assert.equal(g(n, { path: "a", text: "a" }), null, n);
  for (const c of ["ls -la", "rm yangi.txt", "rm yoq.txt", "python3 a.py", "curl -sL -o a.jpg https://x.uz/a.jpg", "echo 'rm haqida' > a.md", "npm run build"]) assert.equal(b(c), null, c);
  assert.ok(gate("mcp__reminders__reminder_add", { run: true, text: "x", at: "y" }, { ws, since, socialAsks: false, tainted: true }));
});
test("darvoza: saytdagi tugmalar", () => {
  const w = (label: string, url = "https://x.uz/a", o = {}) => webAsk({ label, url, ...o });
  for (const l of ["Yuborish", "Send message", "Отправить", "Удалить", "Delete", "Sotib olish", "O‘chirish", "Install"]) assert.ok(w(l), l);
  for (const l of ["Kirish", "Keyingi", "Qidirish", "Search posts", "Batafsil", "Menu", "Postlar"]) assert.equal(w(l), null, l);
  assert.ok(w("Davom", "https://x.uz/checkout"));
  assert.ok(w("", "https://web.telegram.org/k/#1", { enter: true, text: "salom" }));
  assert.equal(w("", "https://www.google.com/search?q=a", { enter: true, text: "salom" }), null);
});
test("SMS kod va bank xabari saqlanmaydi", () => {
  const n = (app: string, title: string, text: string, pkg = "a.b") => cleanNotif({ pkg, app, title, text });
  assert.equal(n("Payme", "To'lov", "50 000 so'm"), null);
  assert.equal(n("Click", "x", "y"), null);
  for (const [t, x] of [["Google", "G-482913 is your verification code"], ["Telegram", "Login code: 12345. Do not give this code"], ["Beeline", "Tasdiqlash kodi: 4821"], ["OLX", "Ваш код: 123 456"], ["x", "Karta 8600 1234 5678 9012"], ["x", "Hisob *4821"]]) assert.equal(n("SMS", t, x)!.text, HIDDEN, x);
  for (const x of ["Ertaga soat 10:30 da kel", "Narxi 250 000 so'm", "24.12.2026 kuni", "Telefonim 5 daqiqada o'chadi"]) assert.equal(n("Telegram", "Ali", x)!.text, x);
});
test("«hammasini to'xtat» gapi", () => {
  for (const t of ["Hammasini to'xtat", "hammasini to‘xtat!", "To'xta", "stop", "ARES, hamma ishni to'xtat", "стоп"]) assert.ok(isStop(t), t);
  for (const t of ["Musiqani to'xtat", "Hammasini to'xtatib turma, davom et", "stop so'zi nima degani", "Serverni to'xtat"]) assert.ok(!isStop(t), t);
});
test("parol: egasi xohlaganicha", () => {
  for (const p of ["1234", "salom", "uzun-parol-ham-boladi", "Ab3$x9"]) assert.equal(passwordProblem(p), null, p);
  assert.ok(passwordProblem("abc") && passwordProblem("a b c d"));
});

test("ovozda aytilgan PIN yashiriladi, oddiy raqamlar qoladi", () => {
  assert.equal(hidePin("ekran qulfini och paroli 4821"), "ekran qulfini och paroli [PIN yashirildi]");
  assert.equal(hidePin("Pin kod 4 8 2 1 9 0"), "Pin kod [PIN yashirildi]");
  assert.equal(hidePin("soat 7 30 da uyg'ot"), "soat 7 30 da uyg'ot");
  assert.equal(hidePin("998901234567 ga qo'ng'iroq qil"), "998901234567 ga qo'ng'iroq qil");
});
