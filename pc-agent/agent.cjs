/**
 * ARES Agent — Windows kompyuterda ishlaydigan kichik dastur.
 * ARES serveriga o'zi ulanadi (port ochish shart emas) va egasining buyruqlarini bajaradi:
 *   ilova / sayt / hujjat ochish, ekran rasmi, papka ko'rish, ARES yasagan faylni yuklab ochish.
 *
 * XAVFSIZLIK: dastur/skript ishga tushirmaydi, fayl o'chirmaydi. Faqat bir martalik kalit bilan ulanadi.
 * Token faqat shu kompyuterda (%APPDATA%\ARES\agent.json) saqlanadi.
 *
 * Ishga tushirish:  ares-agent.exe            (birinchi marta — ulash kalitini so'raydi)
 *                   ares-agent.exe --reset    (ulanishni o'chirib, qaytadan ulash)
 *                   ares-agent.exe --hidden   (Windows yonganda yashirin rejim)
 */
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { spawn, execFile } = require("node:child_process");

const VERSION = "1.0.1";
const WIN = process.platform === "win32";
const ARGS = process.argv.slice(2);
const HIDDEN = ARGS.includes("--hidden");
const DRY = process.env.ARES_AGENT_DRYRUN === "1"; // sinov: hech narsa ochmaydi, faqat yozadi

if (ARGS.includes("--version")) {
  console.log(`ARES Agent ${VERSION}`);
  process.exit(0);
}

const HOME = os.homedir();
const DIR = WIN ? path.join(process.env.APPDATA || path.join(HOME, "AppData", "Roaming"), "ARES") : path.join(HOME, ".ares-agent");
const CONF = path.join(DIR, "agent.json");
const LOG = path.join(DIR, "agent.log");
fs.mkdirSync(DIR, { recursive: true });
process.title = "ARES Agent";

// ---------------------------------------------------------------- jurnal
function log(...a) {
  const line = `[${new Date().toLocaleString()}] ${a.join(" ")}`;
  if (!HIDDEN) console.log(line);
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 2 * 1024 * 1024) fs.renameSync(LOG, LOG + ".old");
    fs.appendFileSync(LOG, line + "\n");
  } catch {}
}

// ---------------------------------------------------------------- bitta nusxa
const LOCK = path.join(DIR, "agent.lock");
// Kompyuter yongan vaqt (daqiqa aniqligida) — qayta yongandan keyin eski qulf hisobga olinmaydi
const BOOT = Math.round((Date.now() - os.uptime() * 1000) / 60000);
function singleInstance() {
  fs.mkdirSync(DIR, { recursive: true });
  try {
    // qulf: {"pid":…, "boot":…}. Kompyuter qayta yonsa Windows eski PID'ni boshqa dasturga berishi mumkin —
    // shuning uchun faqat shu yonishdagi qulf haqiqiy hisoblanadi (eski versiyadagi raqamli qulf — eskirgan)
    let lk = {};
    try {
      lk = JSON.parse(fs.readFileSync(LOCK, "utf8"));
    } catch {}
    const pid = Number(lk && lk.pid);
    if (pid && pid !== process.pid && Math.abs(Number(lk.boot) - BOOT) <= 2) {
      try {
        process.kill(pid, 0);
        if (!HIDDEN) console.log("ARES Agent allaqachon ishlayapti. Bu oynani yopishingiz mumkin.");
        process.exit(0);
      } catch {}
    }
  } catch {}
  fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, boot: BOOT }));
  process.on("exit", () => {
    try {
      if (JSON.parse(fs.readFileSync(LOCK, "utf8")).pid === process.pid) fs.unlinkSync(LOCK);
    } catch {}
  });
}

// ---------------------------------------------------------------- sozlama
const readConf = () => {
  try {
    return JSON.parse(fs.readFileSync(CONF, "utf8"));
  } catch {
    return null;
  }
};
const writeConf = (c) => fs.writeFileSync(CONF, JSON.stringify(c, null, 1), { mode: 0o600 });

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((r) => rl.question(q, (a) => (rl.close(), r(a.trim()))));
}

function sysInfo() {
  return {
    os: WIN ? `Windows ${os.release()}` : `${os.type()} ${os.release()}`,
    host: os.hostname(),
    user: os.userInfo().username,
    arch: os.arch(),
    ram_gb: Math.round(os.totalmem() / 1024 ** 3),
    agent: VERSION,
  };
}

/** Kalit: ARES-KOD@server.manzili */
function parseKey(k) {
  const m = String(k).trim().match(/^ARES-([A-Z0-9]{6,12})@([\w.-]+(?::\d+)?)\/?$/i);
  if (!m) return null;
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(m[2]);
  return { code: m[1].toUpperCase(), base: `${local ? "http" : "https"}://${m[2]}` };
}

async function pair(keyArg) {
  if (!HIDDEN) {
    console.log("\n  ╔══════════════════════════════════════╗");
    console.log("  ║          ARES Agent — ulash          ║");
    console.log("  ╚══════════════════════════════════════╝\n");
    console.log("  Telegram'da ARES botiga /kompyuter yozing → «Yangi kompyuter ulash».");
    console.log("  U bergan kalitni (ARES-…@…) shu yerga qo'ying va Enter bosing.\n");
  }
  for (let i = 0; i < 5; i++) {
    const raw = keyArg || (HIDDEN ? "" : await ask("  Kalit: "));
    keyArg = "";
    if (!raw) {
      if (HIDDEN) return null;
      continue;
    }
    const k = parseKey(raw);
    if (!k) {
      console.log("  ✗ Kalit ko'rinishi noto'g'ri. Masalan: ARES-K7Q29XP4@ares.up.railway.app\n");
      continue;
    }
    try {
      const r = await fetch(`${k.base}/pc/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: k.code, name: os.hostname(), info: sysInfo() }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.token) {
        console.log(`  ✗ ${d.error || `Server xatosi (${r.status})`}\n`);
        continue;
      }
      const conf = { server: k.base, token: d.token, name: os.hostname(), paired_at: new Date().toISOString() };
      writeConf(conf);
      console.log("  ✓ Ulandi!\n");
      return conf;
    } catch (e) {
      console.log(`  ✗ Serverga ulanib bo'lmadi: ${e.message}\n`);
    }
  }
  return null;
}

// ---------------------------------------------------------------- avtomatik ishga tushish
function startupFile() {
  return path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "ARES Agent.vbs");
}
async function offerAutostart() {
  const isExe = path.basename(process.execPath).toLowerCase() !== "node.exe" && path.basename(process.execPath).toLowerCase() !== "node";
  if (!WIN || !isExe || HIDDEN) return;
  const dstExe = path.join(process.env.LOCALAPPDATA || DIR, "ARES", "ares-agent.exe");
  if (fs.existsSync(startupFile()) && fs.existsSync(dstExe)) {
    // yangi versiya Yuklanmalar'dan ochilsa — avtomatik ishga tushadigan nusxani ham yangilaymiz
    if (path.resolve(dstExe).toLowerCase() !== path.resolve(process.execPath).toLowerCase()) {
      try {
        fs.copyFileSync(process.execPath, dstExe);
        log(`Avtomatik ishga tushadigan nusxa yangilandi (${VERSION}).`);
      } catch (e) {
        log("Nusxani yangilab bo'lmadi:", e.message);
      }
    }
    return;
  }
  if (conf && conf.autostart === false && !ARGS.includes("--autostart")) return;
  const a = (await ask("  Windows yonganda ARES Agent o'zi (yashirin) ishga tushsinmi? [H/y]: ")).toLowerCase();
  if (a && !["h", "ha", "y", "yes", "д", "да"].includes(a)) {
    if (conf) writeConf({ ...conf, autostart: false });
    console.log("  Keyin yoqish uchun: ares-agent.exe --autostart\n");
    return;
  }
  if (conf) writeConf({ ...conf, autostart: true });
  try {
    // dastur doimiy joyga ko'chiriladi (Yuklanmalar tozalansa ham ishlasin)
    const dst = path.join(process.env.LOCALAPPDATA || DIR, "ARES", "ares-agent.exe");
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (path.resolve(dst).toLowerCase() !== path.resolve(process.execPath).toLowerCase()) fs.copyFileSync(process.execPath, dst);
    const vbs = `CreateObject("WScript.Shell").Run """${dst}"" --hidden", 0, False\r\n`;
    fs.writeFileSync(startupFile(), vbs);
    console.log(`  ✓ Avtomatik ishga tushish yoqildi (${dst}).\n    O'chirish: ${startupFile()} faylini o'chiring.\n`);
  } catch (e) {
    console.log(`  ✗ Avtomatik ishga tushirishni yoqib bo'lmadi: ${e.message}\n`);
  }
}

// ---------------------------------------------------------------- xavfsizlik (server bilan bir xil ro'yxat — ikki qavat himoya)
const BLOCKED = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|pif|cpl|hta|jar|reg|lnk|url|inf|dll|sys|appx|msix|appref-ms|application|gadget|ps2|chm|iso|img|vhd|vhdx)$/i;
const blocked = (p) => BLOCKED.test(String(p).trim().replace(/["'\s.]+$/, ""));
const APP_OK = /^(winword|powerpnt|excel|outlook|chrome|msedge|firefox|notepad|calc|mspaint|explorer|code|taskmgr|tg:\/\/|ms-settings:)$/i;

function expand(p) {
  let s = String(p).trim().replace(/^["']|["']$/g, "");
  s = s.replace(/%([^%]+)%/g, (_, k) => process.env[k] ?? process.env[k.toUpperCase()] ?? `%${k}%`);
  if (s === "~" || s.startsWith("~/") || s.startsWith("~\\")) s = path.join(HOME, s.slice(1));
  return s;
}

function run(cmd, args, verbatim = false) {
  if (DRY) return log("DRY:", cmd, JSON.stringify(args)), Promise.resolve();
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: verbatim });
    p.on("error", reject);
    p.unref();
    setTimeout(resolve, 300);
  });
}
const openWithDefault = (target) => (WIN ? run("rundll32.exe", ["url.dll,FileProtocolHandler", target]) : run("xdg-open", [target]));

let folderCache = null;
function psRun(script, env = {}) {
  return new Promise((resolve, reject) => {
    const enc = Buffer.from(script, "utf16le").toString("base64");
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc], { windowsHide: true, timeout: 25000, env: { ...process.env, ...env } }, (err, out, errOut) =>
      err ? reject(new Error((errOut || err.message).toString().slice(0, 300))) : resolve(String(out).trim())
    );
  });
}
async function knownFolder(name) {
  const n = String(name).trim().toLowerCase();
  const map = { desktop: "Desktop", "ish stoli": "Desktop", documents: "MyDocuments", hujjatlar: "MyDocuments", pictures: "MyPictures", rasmlar: "MyPictures", music: "MyMusic", videos: "MyVideos" };
  if (n === "downloads" || n === "yuklanmalar") return path.join(HOME, "Downloads");
  if (!map[n]) return null;
  if (!WIN) return path.join(HOME, map[n] === "MyDocuments" ? "Documents" : map[n].replace(/^My/, ""));
  folderCache = folderCache || {};
  if (!folderCache[n]) folderCache[n] = await psRun(`[Environment]::GetFolderPath('${map[n]}')`).catch(() => path.join(HOME, "Desktop"));
  return folderCache[n];
}

// ---------------------------------------------------------------- buyruqlar
const SHOT_PS = `
Add-Type 'using System;using System.Runtime.InteropServices;public class AresDpi{[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();}'
[AresDpi]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b=[System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height
$g=[System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size)
$g.Dispose()
$max=1920
if($bmp.Width -gt $max){$nh=[int]($bmp.Height*$max/$bmp.Width);$s=New-Object System.Drawing.Bitmap $bmp,$max,$nh;$bmp.Dispose();$bmp=$s}
$enc=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|Where-Object{$_.MimeType -eq 'image/jpeg'}
$p=New-Object System.Drawing.Imaging.EncoderParameters 1
$p.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality),([long]72)
$bmp.Save($env:ARES_SHOT,$enc,$p)
Write-Output ("{0}x{1}" -f $bmp.Width,$bmp.Height)
$bmp.Dispose()`;

let conf = null;
const actions = {
  async info() {
    return sysInfo();
  },

  async open({ kind, target }) {
    if (kind === "url") {
      if (!/^https?:\/\//i.test(target)) throw new Error("Faqat http/https");
      await openWithDefault(target);
      return { opened: target };
    }
    if (kind === "app") {
      if (!APP_OK.test(target)) throw new Error("Bu ilova ruxsat etilganlar ro'yxatida yo'q");
      if (/:/.test(target)) await openWithDefault(target);
      // nom yuqorida ro'yxatdan tekshirilgan (faqat harf) — cmd'ga so'zma-so'z uzatish xavfsiz
      else if (WIN) await run("cmd.exe", ["/d", "/c", `start "" ${target}`], true);
      else await run(target, []);
      return { opened: target };
    }
    if (kind === "file") {
      let p = expand(target);
      const kf = await knownFolder(p);
      if (kf) p = kf;
      if (blocked(p)) throw new Error("Dastur/skript fayllari ochilmaydi");
      if (!fs.existsSync(p)) throw new Error(`Topilmadi: ${p}`);
      if (fs.statSync(p).isDirectory()) await (WIN ? run("explorer.exe", [p]) : openWithDefault(p));
      else await openWithDefault(p);
      return { opened: p };
    }
    throw new Error("Noma'lum tur");
  },

  async screenshot() {
    if (!WIN) throw new Error("Ekran rasmi faqat Windows'da");
    const file = path.join(os.tmpdir(), `ares-shot-${process.pid}.jpg`);
    const size = await psRun(SHOT_PS, { ARES_SHOT: file });
    const data = fs.readFileSync(file);
    fs.unlinkSync(file);
    const [w, h] = size.split("x").map(Number);
    return { mime: "image/jpeg", data: data.toString("base64"), width: w || 0, height: h || 0 };
  },

  async list({ path: p }) {
    let dir = expand(p || "desktop");
    const kf = await knownFolder(dir);
    if (kf) dir = kf;
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Papka topilmadi: ${dir}`);
    const items = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => !/^(desktop\.ini|thumbs\.db|\$.*|~\$.*)$/i.test(d.name));
    const entries = [];
    for (const d of items.slice(0, 300)) {
      try {
        const st = fs.statSync(path.join(dir, d.name));
        entries.push({ name: d.name, dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, modified: st.mtime.toISOString() });
      } catch {}
    }
    entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    return { path: dir, entries };
  },

  async save({ url, name, open }) {
    const safe = String(name || "fayl").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 120);
    if (blocked(safe)) throw new Error("Dastur/skript fayli qabul qilinmaydi");
    if (!/^\/pc\/file\/[\w-]+$/.test(url)) throw new Error("Noto'g'ri manzil");
    const r = await fetch(conf.server + url, { headers: { authorization: `Bearer ${conf.token}` } });
    if (!r.ok) throw new Error(`Yuklab bo'lmadi (${r.status})`);
    const buf = Buffer.from(await r.arrayBuffer());
    const dir = path.join(HOME, "Downloads", "ARES");
    fs.mkdirSync(dir, { recursive: true });
    let dst = path.join(dir, safe);
    for (let i = 1; fs.existsSync(dst) && i < 100; i++) {
      const ext = path.extname(safe);
      dst = path.join(dir, `${path.basename(safe, ext)} (${i})${ext}`);
    }
    fs.writeFileSync(dst, buf);
    log(`📥 Fayl saqlandi: ${dst}`);
    if (open !== false) await openWithDefault(dst);
    return { path: dst, size: buf.length };
  },
};

// ---------------------------------------------------------------- server bilan aloqa
let backoff = 2000;
function connect() {
  const wsUrl = conf.server.replace(/^http/, "ws") + "/pc/ws";
  let ws;
  try {
    ws = new WebSocket(wsUrl);
  } catch (e) {
    log("Ulanib bo'lmadi:", e.message);
    return setTimeout(connect, backoff);
  }
  let ready = false;
  ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "auth", token: conf.token, info: sysInfo() })));
  ws.addEventListener("message", async (ev) => {
    let m;
    try {
      m = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (m.type === "ready") {
      ready = true;
      backoff = 2000;
      log(`✓ ARES'ga ulandi (${conf.server}). Buyruqlarni kutyapman… (chiqish: oynani yoping)`);
      return;
    }
    if (m.type === "auth_failed") {
      log("✗", m.error || "Ulanish bekor qilingan.");
      try {
        fs.unlinkSync(CONF);
      } catch {}
      if (!HIDDEN) await ask("Qayta ulash uchun dasturni qayta ishga tushiring. Enter…");
      process.exit(2);
    }
    if (m.type === "cmd") {
      const fn = actions[m.action];
      log(`→ ${m.action} ${m.args && (m.args.target || m.args.path || m.args.name || "")}`);
      try {
        if (!fn) throw new Error(`Noma'lum buyruq: ${m.action}`);
        const data = await fn(m.args || {});
        ws.send(JSON.stringify({ type: "result", id: m.id, ok: true, data }));
      } catch (e) {
        log(`  ✗ ${e.message}`);
        ws.send(JSON.stringify({ type: "result", id: m.id, ok: false, error: e.message }));
      }
    }
  });
  ws.addEventListener("close", async (ev) => {
    if (ev.code === 4003) {
      // egasi Telegram'da "Kompyuterni uzish" bosdi — token endi yaroqsiz
      log("✗ Bu kompyuter ARES'dan uzildi. Qayta ulash uchun dasturni qayta ishga tushiring.");
      try {
        fs.unlinkSync(CONF);
      } catch {}
      if (!HIDDEN) await ask("Enter…");
      return process.exit(2);
    }
    if (ev.code === 4000) {
      // boshqa kompyuter ulandi (bir vaqtda bittasi faol) — bir-birini itarmaslik uchun kech qaytamiz
      log("Boshqa kompyuter ulandi — 5 daqiqadan keyin qayta urinaman.");
      return setTimeout(connect, 5 * 60000);
    }
    if (ready) log(`Aloqa uzildi (${ev.code}). Qayta ulanaman…`);
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 60000);
  });
  ws.addEventListener("error", () => {});
}

async function main() {
  singleInstance();
  if (ARGS.includes("--reset")) {
    try {
      fs.unlinkSync(CONF);
    } catch {}
    log("Ulanish o'chirildi.");
  }
  const keyIdx = ARGS.indexOf("--key");
  conf = readConf();
  if (!conf || !conf.token) {
    conf = await pair(keyIdx >= 0 ? ARGS[keyIdx + 1] : "");
    if (!conf) {
      log("Ulanmadi. Dasturni qayta ishga tushiring.");
      if (!HIDDEN) await ask("Enter…");
      process.exit(1);
    }
  }
  await offerAutostart();
  if (!HIDDEN) console.log(`  ARES Agent ${VERSION} · ${conf.name} · ${conf.server}\n  Bu oyna ochiq tursa — ARES kompyuteringizda buyruq bajara oladi.\n`);
  connect();
}

process.on("uncaughtException", (e) => log("Xato:", e && e.stack ? e.stack : e));
process.on("unhandledRejection", (e) => log("Xato:", e && e.stack ? e.stack : e));
main();
