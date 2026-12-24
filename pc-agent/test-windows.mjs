// HAQIQIY WINDOWS'DA SINOV (GitHub Actions windows-latest): agent soxta serverga ulanadi, amallar chinakam bajariladi.
// node pc-agent/test-windows.mjs   (oldin: npm i --no-save ws)
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { WebSocketServer } from "ws";

const T = fs.mkdtempSync(path.join(os.tmpdir(), "ares-sinov-"));
const DIR = path.join(T, "ARES");
fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(path.join(DIR, "agent.json"), JSON.stringify({ server: "http://127.0.0.1:5610", token: "t".repeat(32), name: "ci", autostart: false }));
const docs = execFileSync("powershell", ["-NoProfile", "-Command", "[Environment]::GetFolderPath('MyDocuments')"]).toString().trim();
fs.mkdirSync(docs, { recursive: true });
fs.writeFileSync(path.join(docs, "Hisobot dekabr.txt"), "salom hisobot");
const out = path.join(T, "tashqari");
fs.mkdirSync(out);
fs.writeFileSync(path.join(out, "a.txt"), "x");

const srv = http.createServer().listen(5610);
let ws, hello;
const waits = new Map();
new WebSocketServer({ server: srv }).on("connection", (w) => {
  ws = w;
  w.on("message", (m) => {
    m = JSON.parse(String(m));
    if (m.type === "auth") (hello = m), w.send('{"type":"ready","name":"ci"}');
    else if (m.type === "result") waits.get(m.id)?.(m);
  });
});
const agent = spawn(process.execPath, ["pc-agent/agent.cjs", "--hidden", "--bg", "--foreground"], { env: { ...process.env, APPDATA: T, ARES_UPDATE_URL: "http://127.0.0.1:1/x" } });
let logs = "";
agent.stdout.on("data", (d) => (logs += d));
agent.stderr.on("data", (d) => (logs += d));
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0, bad = 0;
const cmd = (action, args = {}, ms = 90_000) =>
  new Promise((ok) => {
    const id = "c" + ++n;
    const t = setTimeout(() => ok({ ok: false, error: "VAQT TUGADI" }), ms);
    waits.set(id, (m) => (clearTimeout(t), ok(m)));
    ws.send(JSON.stringify({ type: "cmd", id, action, args }));
  });
const ck = (name, v, info) => {
  if (!v) bad++;
  console.log(v ? "OK  " : "XATO", name, v ? "" : JSON.stringify(info)?.slice(0, 600));
};
const policy = (folders, apps) => ws.send(JSON.stringify({ type: "policy", folders, apps }));

for (let i = 0; i < 100 && !hello; i++) await nap(200);
ck("ulandi " + hello?.info?.agent, !!hello, logs);

let r = await cmd("file_search", { query: "hisobot" });
ck("fayl topildi", r.ok && r.data.results.some((x) => /Hisobot dekabr/.test(x.name)), r);
r = await cmd("file_get", { path: r.data?.results?.find((x) => /Hisobot/.test(x.name))?.path });
ck("fayl olindi", r.ok && Buffer.from(r.data.data, "base64").toString() === "salom hisobot", r);
r = await cmd("file_get", { path: path.join(out, "a.txt") });
ck("tanlanmagan papka: ruxsat so'raladi", !r.ok && /^RUXSAT_PAPKA\|/.test(r.error), r);
r = await cmd("list", { path: "C:\\Windows" });
ck("tizim papkasi ko'rsatilmaydi", !r.ok, r);
policy(["documents", out], null);
await nap(300);
r = await cmd("file_get", { path: path.join(out, "a.txt") });
ck("ruxsatdan keyin olindi", r.ok, r);
r = await cmd("list", { path: "downloads" });
ck("olib tashlangan papka yopildi", !r.ok && /RUXSAT_PAPKA/.test(r.error), r);
ck("qoida diskda saqlandi", JSON.parse(fs.readFileSync(path.join(DIR, "agent.json"), "utf8")).policy.folders.length === 2);

// sinov oynasi: matn, parol, tugma
const form = path.join(T, "form.ps1"), res = path.join(T, "natija.txt");
fs.writeFileSync(
  form,
  `Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$f=New-Object Windows.Forms.Form; $f.Text='ARES sinov oynasi'; $f.StartPosition='Manual'; $f.Location='100,100'; $f.Size='500,400'; $f.TopMost=$true
$t=New-Object Windows.Forms.TextBox; $t.Location='20,20'; $t.Size='400,30'; $t.AccessibleName='Matn'
$p=New-Object Windows.Forms.TextBox; $p.Location='20,80'; $p.Size='400,30'; $p.UseSystemPasswordChar=$true; $p.AccessibleName='Parol'
$b=New-Object Windows.Forms.Button; $b.Location='20,140'; $b.Size='200,60'; $b.Text='Yuborish'
$b.Add_Click({ [IO.File]::WriteAllText('${res.replace(/\\/g, "\\\\")}', $t.Text) })
$f.Controls.AddRange(@($t,$p,$b)); [IO.File]::WriteAllText('${path.join(T, "tayyor").replace(/\\/g, "\\\\")}','1'); [void]$f.ShowDialog()`
);
// powershell buyruq oynasi sifatida taqiqlangan — sinov uchun boshqa nomda ishga tushiramiz
const sys = path.join(process.env.WINDIR, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const host = path.join(T, "sinovoyna.exe");
fs.copyFileSync(sys, host);
const win = spawn(host, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-File", form], { windowsHide: false });
let werr = "";
win.stderr.on("data", (d) => (werr += d));
for (let i = 0; i < 100 && !fs.existsSync(path.join(T, "tayyor")); i++) await nap(200);
await nap(2500);
r = await cmd("mouse", { x: 1, y: 1 });
ck("skrinshotsiz bosilmaydi", !r.ok && /skrinshot/.test(r.error), r);
r = await cmd("screenshot");
ck("skrinshot " + r.data?.width + "x" + r.data?.height, r.ok && r.data.data.length > 5000, r.error ?? werr);
if (r.ok) fs.writeFileSync("ekran.jpg", Buffer.from(r.data.data, "base64"));
r = await cmd("probe", { x: 200, y: 160 });
ck("tanlanmagan dastur: ruxsat so'raladi", !r.ok && /^RUXSAT_ILOVA\|sinovoyna/i.test(r.error), [r, werr]);
policy(null, ["notepad", "sinovoyna", "chrome"]);
await nap(300);
r = await cmd("probe", { x: 200, y: 160 });
ck("nishon: matn maydoni", r.ok && !r.data.password && r.data.proc === "sinovoyna", r);
r = await cmd("mouse", { x: 200, y: 160 });
ck("bosildi", r.ok, r);
r = await cmd("keys", { text: "Salom O‘zbek (100%) + ёлка {a}" });
ck("yozildi", r.ok, r);
r = await cmd("mouse", { x: 200, y: 220 });
ck("parol maydoni bosilmaydi", !r.ok && /Parol maydon/.test(r.error), r);
r = await cmd("probe", { x: 200, y: 290 });
ck("tugma nomi o'qildi (ruxsat uchun)", r.ok && r.data.name === "Yuborish", r);
await cmd("mouse", { x: 200, y: 290 });
await nap(800);
const got = fs.existsSync(res) ? fs.readFileSync(res, "utf8") : null;
ck("tugma chinakam bosildi, matn to'g'ri", got === "Salom O‘zbek (100%) + ёлка {a}", got);
r = await cmd("mouse", { x: 200, y: 160 });
await cmd("keys", { combo: "home" });
r = await cmd("keys", { combo: "shift+end" });
await cmd("keys", { text: "ikkinchi" });
await cmd("mouse", { x: 200, y: 290 });
await nap(800);
ck("birikma ishladi (shift+end)", fs.readFileSync(res, "utf8") === "ikkinchi", fs.readFileSync(res, "utf8"));
r = await cmd("keys", { combo: "win+r" });
ck("win tugmasi rad etiladi", !r.ok, r);
r = await cmd("keys", { text: "x", proc: "boshqa" });
ck("oyna o'zgargan bo'lsa yozmaydi", !r.ok && /o'zgardi/.test(r.error), r);
// fokus parol maydonida bo'lsa — yozilmaydi
await cmd("mouse", { x: 200, y: 160 });
await cmd("keys", { combo: "tab" });
r = await cmd("keys", { text: "sir" });
ck("parol maydoniga yozilmaydi", !r.ok && /Parol maydon/.test(r.error), r);
win.kill();

policy(null, null);
await nap(300);
r = await cmd("app_start", { name: "PowerShell" });
ck("buyruq oynasi ochilmaydi", !r.ok && /tegmaydi|topilmadi/.test(r.error), r);
r = await cmd("app_start", { name: "Zzz yo'q" });
ck("yo'q ilova: aniq xato", !r.ok && /topilmadi/.test(r.error), r);
r = await cmd("open", { kind: "app", target: "notepad" });
await nap(2500);
const list = execFileSync("tasklist").toString().toLowerCase();
ck("Bloknot ochildi", r.ok && list.includes("notepad"), r);
r = await cmd("app_start", { name: "Paint" });
ck("Start menyusidagi ilova: ochildi yoki ruxsat so'radi", r.ok || /RUXSAT_ILOVA|topilmadi/.test(r.error), r);

// /stop: uzoq amal
const slow = cmd("analyze");
await nap(3000);
const t0 = Date.now();
ws.send('{"type":"cancel"}');
r = await slow;
ck(`to'xtatish: ${Date.now() - t0} ms`, !r.ok && /to'xtat/.test(r.error) && Date.now() - t0 < 1500, r);
r = await cmd("version");
ck("keyin ham ishlaydi", r.ok && r.data.version === hello.info.agent, r);
console.log(bad ? `XATO ${bad}\n${logs.slice(-1500)}` : "HAMMASI OTDI");
agent.kill();
process.exit(bad ? 1 : 0);
