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
 *                   ares-agent.exe --hidden   (Windows yonganda yashirin rejim — o'zini oynasiz qayta ishga tushiradi)
 *                   ares-agent.exe --autostart / --no-autostart
 * Avtomatik yangilanish (1.3.0+): ishga tushganda va har 6 soatda Releases'dagi version.json tekshiriladi;
 * yangi versiya bo'lsa yuklab olinadi, SHA-256 va --version bilan tekshiriladi, almashtirilib qayta ishga tushadi.
 * 1.6.9+: version.json ed25519 imzo bilan tekshiriladi (UPDATE_PUBKEY). Imzo noto'g'ri bo'lsa yangilanish bekor —
 * repo/reliz buzilsa ham kompyuterlarga begona kod yubora olmaydi (private key faqat egasida).
 * Avtomatik ishga tushish: HKCU\...\CurrentVersion\Run "ARES Agent" (1.2.0 dan; eski Startup .vbs o'chiriladi —
 * antivirus yashirin VBS ishga tushirgichni troyan deb belgilashi mumkin edi).
 */
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { spawn, execFile: rawExecFile, execFileSync } = require("node:child_process");
// EGASI /stop BOSSA: ishga tushirilgan yordamchi jarayonlar yopiladi, kutishlar uziladi, buyruq shu yerda tugaydi
const kids = new Set();
function execFile(...a) {
  // to'xtatilgan jarayonning javobi qaytarilmaydi: ko'p qadamli ishning keyingi qadami boshlanib ketmasin
  const cb = a.at(-1);
  if (typeof cb === "function") a[a.length - 1] = (...r) => c.aresStopped || cb(...r);
  const c = rawExecFile(...a);
  kids.add(c);
  c.once("close", () => kids.delete(c));
  c.once("error", () => kids.delete(c));
  return c;
}
const stoppers = new Set(); // bajarilayotgan buyruqlar va ularning kutishlari
function stopAllCommands() {
  const n = stoppers.size;
  for (const f of [...stoppers]) f(new Error("Egasi to'xtatdi"));
  for (const c of kids) {
    c.aresStopped = true;
    try {
      if (process.platform === "win32" && c.pid) spawn("taskkill", ["/PID", String(c.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      else c.kill("SIGKILL");
    } catch {}
  }
  return n;
}
const crypto = require("node:crypto");

const VERSION = "1.8.0";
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
// ---- kod-faqat yangilanish (87 MB o'rniga bir necha KB) ----
// RUNTIME — exe ichidagi Node+bootstrap versiyasi. Faqat exe qayta qurilganda (Node yangilansa) oshadi.
// Oddiy o'zgarishlarda exe o'sha qoladi, faqat kichik kod fayli yuklab olinadi.
const RUNTIME = "3"; // SEA createRequire tuzatishi — 1.6.0-1.6.2 agentlar to'liq exe yangilanishi orqali shu versiyaga o'tadi
const CODE_DIR = path.join(process.env.LOCALAPPDATA || DIR, "ARES", "code");
const CODE_FILE = path.join(CODE_DIR, "agent.cjs");
const CODE_META = path.join(CODE_DIR, "code.json");
const CODE_TRIES = path.join(CODE_DIR, "tries.json");
function delHotCode() {
  for (const f of [CODE_FILE, CODE_META, CODE_TRIES]) {
    try { fs.unlinkSync(f); } catch {}
  }
}
function clearCodeTries() {
  try { fs.unlinkSync(CODE_TRIES); } catch {}
}
// Yangiroq yuklab olingan kod bo'lsa — SHA tekshirib ishga tushiramiz; buzuq yoki 2 marta qulasa — baked kodga qaytamiz.
function maybeHotCode() {
  if (process.env.ARES_CODE) return null; // biz allaqachon hot kodmiz
  if (!WIN || !IS_EXE) return null; // faqat o'rnatilgan Windows exe
  let meta;
  try { meta = JSON.parse(fs.readFileSync(CODE_META, "utf8")); } catch { return null; }
  if (!meta || !meta.version || !/^[a-f0-9]{64}$/.test(String(meta.sha256))) return null;
  if (verN(meta.version) <= verN(VERSION)) {
    delHotCode(); // baked kod yangiroq — eski hot kod keraksiz
    return null;
  }
  let buf;
  try { buf = fs.readFileSync(CODE_FILE); } catch { return null; }
  if (crypto.createHash("sha256").update(buf).digest("hex") !== String(meta.sha256)) {
    delHotCode();
    return null;
  }
  let tries = {};
  try { tries = JSON.parse(fs.readFileSync(CODE_TRIES, "utf8")); } catch {}
  const count = tries.version === meta.version ? Number(tries.count) || 0 : 0;
  if (count >= 2) {
    try { log(`Yangi kod (${meta.version}) beqaror — eski kodga qaytildi.`); } catch {}
    delHotCode();
    return null;
  }
  try {
    fs.mkdirSync(CODE_DIR, { recursive: true });
    fs.writeFileSync(CODE_TRIES, JSON.stringify({ version: meta.version, count: count + 1 }));
  } catch {}
  process.env.ARES_CODE = meta.version;
  process.env.ARES_RUNTIME = RUNTIME;
  return CODE_FILE;
}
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
      // EPERM — jarayon BOR, lekin u administrator huquqida (admin rejim) va biz uni tekshira olmaymiz.
      // Oldin bu "o'lik" deb hisoblanib, ikkinchi nusxa ishga tushardi va ikkalasi bir-birini serverdan itarardi.
      let alive = false;
      try {
        process.kill(pid, 0);
        alive = true;
      } catch (e) {
        alive = Boolean(e && e.code === "EPERM");
      }
      if (alive) {
        if (HIDDEN) process.exit(0);
        return pid; // interaktiv: main() so'raydi — eskisini almashtiraymi?
      }
    }
  } catch {}
  fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, boot: BOOT, version: VERSION }));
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
  // stdin yo'q bo'lsa (orqa fon, oynasiz) savolda abadiy qotib qolmaslik: bo'sh javob = standart tanlov
  if (!process.stdin || process.stdin.destroyed || !process.stdin.isTTY) return Promise.resolve("");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((r) => {
    let done = false;
    const fin = (a) => (done ? null : ((done = true), rl.close(), r(String(a || "").trim())));
    rl.question(q, fin);
    rl.on("close", () => fin(""));
  });
}

function sysInfo() {
  return {
    os: WIN ? `Windows ${os.release()}` : `${os.type()} ${os.release()}`,
    host: os.hostname(),
    user: os.userInfo().username,
    arch: os.arch(),
    ram_gb: Math.round(os.totalmem() / 1024 ** 3),
    agent: VERSION,
    ...(laptop === null ? {} : { laptop }),
  };
}
let liveWs = null;
let laptop = null; // noutbukmi (batareyasi bor) — miyadagi shakli uchun
async function detectLaptop() {
  if (!WIN) return;
  try {
    laptop = (await psRun("@(Get-CimInstance Win32_Battery).Count", {}, 20_000)).trim() !== "0";
    if (online && liveWs) liveWs.send(JSON.stringify({ type: "info", info: { laptop } }));
  } catch {}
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
      console.log("  ✓ Kod to'g'ri. Endi Telegram botda yoki saytda «Ha, meniki» ni bosing.\n");
      return conf;
    } catch (e) {
      console.log(`  ✗ Serverga ulanib bo'lmadi: ${e.message}\n`);
    }
  }
  return null;
}

// ---------------------------------------------------------------- avtomatik ishga tushish
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_NAME = "ARES Agent";
const IS_EXE = !/^node(\.exe)?$/i.test(path.basename(process.execPath));
const autoExe = () => path.join(process.env.LOCALAPPDATA || DIR, "ARES", "ares-agent.exe");
/** 1.1.0 gacha ishlatilgan Startup\ARES Agent.vbs (endi ishlatilmaydi) */
const legacyVbs = () => path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "ARES Agent.vbs");
function regHas() {
  try {
    execFileSync("reg.exe", ["query", RUN_KEY, "/v", RUN_NAME], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}
function regSet(exe) {
  execFileSync("reg.exe", ["add", RUN_KEY, "/v", RUN_NAME, "/t", "REG_SZ", "/d", `"${exe}" --hidden`, "/f"], { stdio: "ignore", windowsHide: true });
}
function regDel() {
  try {
    execFileSync("reg.exe", ["delete", RUN_KEY, "/v", RUN_NAME, "/f"], { stdio: "ignore", windowsHide: true });
  } catch {}
}

// ---------------------------------------------------------------- admin rejim (scheduled task, eng yuqori huquq)
const ADMIN_TASK = "ARES Agent Admin";
let _isAdmin;
function isAdmin() {
  if (_isAdmin !== undefined) return _isAdmin;
  _isAdmin = false;
  try {
    const o = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"], { timeout: 12000, windowsHide: true }).toString();
    _isAdmin = /true/i.test(o);
  } catch {}
  return _isAdmin;
}
function hasAdminTask() {
  try {
    execFileSync("schtasks", ["/Query", "/TN", ADMIN_TASK], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}
function createAdminTask(exe) {
  // har logonda eng yuqori huquq bilan ishga tushadi (UAC'siz, chunki task "highest" bilan yaratilgan)
  execFileSync("schtasks", ["/Create", "/TN", ADMIN_TASK, "/TR", `"${exe}" --hidden --bg`, "/SC", "ONLOGON", "/RL", "HIGHEST", "/F"], { windowsHide: true });
}
function removeAdminTask() {
  try {
    execFileSync("schtasks", ["/Delete", "/TN", ADMIN_TASK, "/F"], { stdio: "ignore", windowsHide: true });
  } catch {}
}
// "Internetdan yuklangan" belgisi (Mark of the Web / Zone.Identifier) — bo'lsa, har ishga tushganda
// "The publisher could not be verified" ogohlantirishi chiqadi. Belgini olib tashlaymiz (fayl mazmuniga tegmaydi).
function unblock(file) {
  if (!WIN || !file) return false;
  let had = false;
  for (const ads of [file + ":Zone.Identifier", file + ":Zone.Identifier:$DATA"]) {
    try {
      fs.accessSync(ads);
      had = true;
    } catch {
      continue;
    }
    try {
      fs.rmSync(ads, { force: true });
    } catch {}
  }
  if (had) {
    // tekshirish: hali ham qolgan bo'lsa — PowerShell bilan (ishonchli)
    try {
      fs.accessSync(file + ":Zone.Identifier");
      execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `Unblock-File -LiteralPath "${file}"`], { stdio: "ignore", windowsHide: true, timeout: 15000 });
    } catch {}
  }
  return had;
}
/** Boshqa exe'ning versiyasi (o'qib bo'lmasa — "0") */
function exeVersion(file) {
  try {
    const m = execFileSync(file, ["--version"], { timeout: 20000, windowsHide: true }).toString().match(/(\d+\.\d+\.\d+)/);
    return m ? m[1] : "0";
  } catch {
    return "0";
  }
}
const verN = (v) => String(v || "0").split(".").reduce((a, x) => a * 1000 + (Number(x) || 0), 0);
function installCopy() {
  const dst = autoExe();
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (path.resolve(dst).toLowerCase() !== path.resolve(process.execPath).toLowerCase()) {
    // eski yuklab olingan faylni ochganda — yangiroq (o'zi yangilangan) nusxani eskisi bilan almashtirmaymiz
    if (fs.existsSync(dst) && verN(exeVersion(dst)) >= verN(VERSION)) return dst;
    fs.copyFileSync(process.execPath, dst);
    unblock(dst);
  }
  return dst;
}

async function offerAutostart() {
  if (!WIN || !IS_EXE || DRY) return;
  // admin rejim yoqilgan va task mavjud bo'lsa — autostart'ni task boshqaradi, Run-key shart emas
  if (conf && conf.admin && hasAdminTask()) {
    try {
      if (path.resolve(autoExe()).toLowerCase() !== path.resolve(process.execPath).toLowerCase() && fs.existsSync(autoExe())) {
        if (verN(exeVersion(autoExe())) < verN(VERSION)) installCopy();
      } else installCopy();
    } catch {}
    return;
  }
  // eski VBS ishga tushirgichni olib tashlaymiz
  let hadLegacy = false;
  try {
    if (fs.existsSync(legacyVbs())) {
      fs.unlinkSync(legacyVbs());
      hadLegacy = true;
      log("Eski Startup VBS ishga tushirgich o'chirildi (endi registr orqali).");
    }
  } catch {}
  if (ARGS.includes("--no-autostart")) {
    regDel();
    if (conf) writeConf({ ...conf, autostart: false });
    return log("Avtomatik ishga tushish o'chirildi.");
  }
  const wanted = hadLegacy || (conf && conf.autostart === true) || ARGS.includes("--autostart");
  if (HIDDEN) {
    // yashirin rejimda savol yo'q: oldin rozi bo'lingan bo'lsa — registrni tiklaymiz
    if (wanted && fs.existsSync(autoExe()) && !regHas()) {
      try {
        regSet(autoExe());
      } catch {}
    }
    return;
  }
  if (regHas() && fs.existsSync(autoExe())) {
    // yangi versiya Yuklanmalar'dan ochilsa — avtomatik nusxani ham yangilaymiz
    try {
      if (path.resolve(autoExe()).toLowerCase() !== path.resolve(process.execPath).toLowerCase()) {
        const before = exeVersion(autoExe());
        installCopy();
        if (verN(before) < verN(VERSION)) log(`Avtomatik ishga tushadigan nusxa yangilandi (${VERSION}).`);
      }
    } catch (e) {
      log("Nusxani yangilab bo'lmadi:", e.message);
    }
    return;
  }
  if (!wanted) {
    if (conf && conf.autostart === false) return;
    const a = (await ask("  Windows yonganda ARES Agent o'zi (yashirin) ishga tushsinmi? [H/y]: ")).toLowerCase();
    if (a && !["h", "ha", "y", "yes", "д", "да"].includes(a)) {
      if (conf) writeConf({ ...conf, autostart: false });
      console.log("  Keyin yoqish uchun: ares-agent.exe --autostart\n");
      return;
    }
  }
  try {
    const dst = installCopy();
    regSet(dst);
    if (conf) writeConf({ ...conf, autostart: true });
    console.log(`  ✓ Windows yonganda o'zi ishga tushadi (${dst}).\n    O'chirish: ares-agent.exe --no-autostart\n`);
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

// hide=true faqat konsol dasturlar uchun (cmd oynasi ko'rinmasin). Oynali dasturlarni hide bilan ochma:
// Windows "yashir" belgisini ochilgan dasturga o'tkazadi — Telegram kabi ilovalar ko'rinmas holda ochilib qoladi.
function run(cmd, args, verbatim = false, hide = true) {
  if (DRY) return log("DRY:", cmd, JSON.stringify(args)), Promise.resolve();
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: hide, windowsVerbatimArguments: verbatim });
    p.on("error", reject);
    p.unref();
    setTimeout(resolve, 300);
  });
}
const openWithDefault = (target) => (WIN ? run("rundll32.exe", ["url.dll,FileProtocolHandler", target], false, false) : run("xdg-open", [target]));

let folderCache = null;
// PowerShell xatosi ba'zan CLIXML (XML) ko'rinishida keladi — undan o'qiladigan matnni ajratamiz
function cleanPsErr(s) {
  s = String(s || "");
  if (/CLIXML|<Objs/.test(s)) {
    const parts = [...s.matchAll(/<S\s+S="Error">([\s\S]*?)<\/S>/g)].map((m) => m[1]);
    s = (parts.join(" ") || s)
      .replace(/_x000D_|_x000A_/g, " ")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return s.slice(0, 300) || "PowerShell xatosi";
}
function psRun(script, env = {}, timeout = 25000) {
  return new Promise((resolve, reject) => {
    const enc = Buffer.from(script, "utf16le").toString("base64");
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-OutputFormat", "Text", "-EncodedCommand", enc], { windowsHide: true, timeout, env: { ...process.env, ...env } }, (err, out, errOut) =>
      err ? reject(new Error(cleanPsErr(errOut || err.message))) : resolve(String(out).trim())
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
# C# kompilyatsiya (csc.exe) YO'Q — antivirus bloklamasligi uchun. Faqat tayyor .NET assemblylar yuklanadi.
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

// ---------------------------------------------------------------- Chrome boshqaruvi (CDP)
// ARES alohida "ARES" Chrome profilida ishlaydi (sizning asosiy profilingiz, parollaringiz tegilmaydi).
// Port faqat 127.0.0.1 da ochiladi. Parol maydoniga oddiy yozish taqiqlangan — faqat seyfdan (browser_login), o'sha saytning o'zida.
const CDP_PORT = Number(process.env.ARES_CDP_PORT || 39222);
const CHROME_PROFILE = path.join(WIN ? process.env.LOCALAPPDATA || DIR : DIR, "ARES", "chrome-profile");
const nap = (ms) => new Promise((r) => setTimeout(r, ms)); // fon ishlari uchun — to'xtatilmaydi
const sleep = (ms) =>
  new Promise((ok, no) => {
    const end = (f, v) => (clearTimeout(t), stoppers.delete(stop), f(v));
    const stop = (e) => end(no, e);
    const t = setTimeout(() => end(ok), ms);
    stoppers.add(stop);
  });

function findBrowser() {
  if (process.env.ARES_CHROME) return process.env.ARES_CHROME;
  const c = WIN
    ? [
        path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
        path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
        path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
        path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
      ]
    : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/opt/pw-browsers/chromium"];
  return c.find((p) => p && fs.existsSync(p)) || null;
}

async function cdpJson(p, method = "GET") {
  const r = await fetch(`http://127.0.0.1:${CDP_PORT}${p}`, { method, signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`CDP ${r.status}`);
  return r.json();
}

// Windows orqa fondagi dasturga oynani oldinga chiqarishga ruxsat bermaydi (vazifalar panelida faqat sariq yonadi).
// ARES Chrome oynasini topib (bizning profil bilan ishlayotgan asosiy jarayon), yoyib, oldinga chiqaramiz.
const FRONT_PS = `
Add-Type @'
using System; using System.Runtime.InteropServices;
public class AresWin {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool c);
}
'@
$h = [IntPtr]::Zero
$prof = $env:ARES_PROFILE
$ids = Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($prof) -and -not $_.CommandLine.Contains('--type=') } | ForEach-Object { $_.ProcessId }
foreach ($id in $ids) { $pr = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($pr -and $pr.MainWindowHandle -ne 0) { $h = $pr.MainWindowHandle; break } }
if ($h -eq [IntPtr]::Zero -and $env:ARES_TITLE) {
  $pr = Get-Process chrome,msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle.Contains($env:ARES_TITLE) } | Select-Object -First 1
  if ($pr) { $h = $pr.MainWindowHandle }
}
if ($h -eq [IntPtr]::Zero) { Write-Output 'NOWIN'; exit }
if ([AresWin]::IsIconic($h)) { [AresWin]::ShowWindow($h, 9) | Out-Null } else { [AresWin]::ShowWindow($h, 5) | Out-Null }
# Klaviaturaga tegmasdan oldinga chiqaramiz (ALT hiylasi ALT ni tiqilib qoldirardi)
$fg = [AresWin]::GetForegroundWindow()
$p1 = 0; $p2 = 0
$tFg = [AresWin]::GetWindowThreadProcessId($fg, [ref]$p1)
$tTg = [AresWin]::GetWindowThreadProcessId($h, [ref]$p2)
$att = $false
if ($tFg -ne $tTg) { $att = [AresWin]::AttachThreadInput($tFg, $tTg, $true) }
[AresWin]::BringWindowToTop($h) | Out-Null
[AresWin]::SetForegroundWindow($h) | Out-Null
if ($att) { [AresWin]::AttachThreadInput($tFg, $tTg, $false) | Out-Null }
Write-Output 'OK'`;
let fronting = null;
/** ARES Chrome oynasini ekranda oldinga chiqarish (kutmasdan — amallarni sekinlashtirmaydi) */
function bringBrowserToFront(title) {
  if (!WIN || DRY || process.env.ARES_AGENT_HEADLESS || fronting) return;
  fronting = psRun(FRONT_PS, { ARES_PROFILE: CHROME_PROFILE, ARES_TITLE: String(title || "").slice(0, 40) })
    .then((r) => r.includes("OK") || log("Chrome oynasini oldinga chiqarib bo'lmadi"))
    .catch((e) => log("Chrome oynasi:", e.message))
    .finally(() => (fronting = null));
}

async function ensureBrowser() {
  try {
    return await cdpJson("/json/version");
  } catch {}
  const exe = findBrowser();
  if (!exe) throw new Error("Chrome yoki Edge topilmadi — kompyuterga Google Chrome o'rnating");
  fs.mkdirSync(CHROME_PROFILE, { recursive: true });
  const args = [
    `--remote-debugging-port=${CDP_PORT}`,
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${CHROME_PROFILE}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--start-maximized",
  ];
  if (process.env.ARES_AGENT_HEADLESS) args.push("--headless=new", "--no-sandbox", "--window-size=1366,900");
  args.push("about:blank");
  const p = spawn(exe, args, { detached: true, stdio: "ignore", windowsHide: false });
  p.on("error", (e) => log("Brauzer xatosi:", e.message));
  p.unref();
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      return await cdpJson("/json/version");
    } catch {}
  }
  throw new Error("Brauzer ishga tushmadi");
}

/** Bitta sahifaga ulanish (WebSocket) */
class Page {
  constructor(target) {
    this.id = target.id;
    this.seq = 0;
    this.wait = new Map();
    this.events = [];
    this.ws = new WebSocket(target.webSocketDebuggerUrl);
    this.opened = new Promise((res, rej) => {
      this.ws.addEventListener("open", res);
      this.ws.addEventListener("error", () => rej(new Error("Sahifaga ulanib bo'lmadi")));
    });
    this.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && this.wait.has(m.id)) {
        const w = this.wait.get(m.id);
        this.wait.delete(m.id);
        m.error ? w.rej(new Error(m.error.message)) : w.res(m.result);
      } else if (m.method) this.events.push(m.method);
    });
    this.ws.addEventListener("close", () => {
      this.closed = true;
      for (const w of this.wait.values()) w.rej(new Error("Sahifa yopildi"));
      this.wait.clear();
    });
  }
  send(method, params = {}, timeout = 20000) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      this.wait.set(id, { res, rej });
      setTimeout(() => this.wait.has(id) && (this.wait.delete(id), rej(new Error(`${method}: vaqt tugadi`))), timeout);
    });
  }
  async eval(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] || "JS xatosi");
    return r.result.value;
  }
}

let page = null;
let knownTargets = new Set();
async function pages() {
  return (await cdpJson("/json/list")).filter((t) => t.type === "page" && !String(t.url).startsWith("devtools://"));
}
async function attach(t) {
  if (page && page.id === t.id && !page.closed) return page;
  try {
    page && page.ws.close();
  } catch {}
  page = new Page(t);
  await page.opened;
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await cdpJson(`/json/activate/${t.id}`).catch(() => {});
  return page;
}
/** Joriy sahifa: yangi ochilgan tab bo'lsa — o'shanga o'tamiz */
async function current() {
  await ensureBrowser();
  const list = await pages();
  if (!list.length) {
    const t = await cdpJson("/json/new?about:blank", "PUT");
    knownTargets.add(t.id);
    return attach(t);
  }
  const fresh = list.find((t) => !knownTargets.has(t.id));
  list.forEach((t) => knownTargets.add(t.id));
  if (fresh && page) return attach(fresh);
  if (page && !page.closed && list.some((t) => t.id === page.id)) return page;
  return attach(list[0]);
}

async function settle(p, ms = 8000) {
  const t0 = Date.now();
  await sleep(300);
  while (Date.now() - t0 < ms) {
    const st = await p.eval("document.readyState").catch(() => "loading");
    if (st === "complete") break;
    await sleep(250);
  }
  await sleep(400);
}

// Sahifadagi ko'rinadigan elementlarni raqamlaydi: [12] tugma "Qidirish"
const SNAPSHOT_JS = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && (+s.opacity > 0.05 || e.tagName === 'INPUT') &&
      r.bottom > -50 && r.top < innerHeight * 2.5; };
  document.querySelectorAll('[data-ares]').forEach((e) => e.removeAttribute('data-ares'));
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[role=combobox],[role=searchbox],[contenteditable=true],[onclick],summary,label[for]';
  const out = []; let n = 0;
  for (const e of document.querySelectorAll(sel)) {
    if (n >= 160) break; if (!vis(e)) continue;
    const id = ++n; e.setAttribute('data-ares', id);
    const tag = e.tagName.toLowerCase(); const type = (e.getAttribute('type') || '').toLowerCase();
    let kind = tag === 'a' ? 'havola' : tag === 'button' || e.getAttribute('role') === 'button' ? 'tugma' :
      tag === 'select' ? 'tanlov' : tag === 'textarea' || e.isContentEditable ? 'matn-maydon' :
      tag === 'input' ? (['checkbox','radio'].includes(type) ? type : ['submit','button'].includes(type) ? 'tugma' : 'maydon' + (type && type !== 'text' ? ':' + type : '')) : (e.getAttribute('role') || tag);
    let label = (e.getAttribute('aria-label') || e.innerText || e.value || e.getAttribute('placeholder') || e.getAttribute('title') || e.getAttribute('alt') || e.getAttribute('name') || '').replace(/\\s+/g, ' ').trim();
    if (type === 'password') label = '(parol)';
    if (!label && tag === 'a') label = (e.getAttribute('href') || '').slice(0, 60);
    if (!label) { const img = e.querySelector('img[alt]'); if (img) label = img.alt; }
    out.push('[' + id + '] ' + kind + ' "' + label.slice(0, 80) + '"' + (tag === 'input' && e.value && type !== 'password' ? ' = "' + String(e.value).slice(0, 40) + '"' : ''));
  }
  const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').trim();
  return { url: location.href, title: document.title, elements: out.join('\\n'), text: text.slice(0, 7000), more: text.length > 7000,
    scroll: Math.round(scrollY) + '/' + Math.max(0, document.documentElement.scrollHeight - innerHeight) };
})()`;

async function snapshot(p) {
  const s = await p.eval(SNAPSHOT_JS);
  return s;
}
async function elementBox(p, id) {
  const r = await p.eval(`(() => { const e = document.querySelector('[data-ares="${Number(id)}"]'); if (!e) return null;
    e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, pw: (e.getAttribute('type') || '').toLowerCase() === 'password' || /password|parol|пароль|cvv|cvc/i.test(e.getAttribute('autocomplete') + ' ' + e.name + ' ' + e.id) }; })()`);
  if (!r) throw new Error(`[${id}] element topilmadi — avval browser_read qiling (sahifa o'zgargan bo'lishi mumkin)`);
  return r;
}
async function clickAt(p, x, y) {
  await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
const KEYS = {
  Enter: [13, "\r"], Tab: [9, "\t"], Escape: [27, ""], Backspace: [8, ""], ArrowDown: [40, ""], ArrowUp: [38, ""],
  ArrowLeft: [37, ""], ArrowRight: [39, ""], PageDown: [34, ""], PageUp: [33, ""], Home: [36, ""], End: [35, ""], Space: [32, " "],
};
async function pressKey(p, key) {
  const k = KEYS[key];
  if (!k) throw new Error(`Noma'lum tugma: ${key}`);
  const base = { key: key === "Space" ? " " : key, code: key === "Space" ? "Space" : key, windowsVirtualKeyCode: k[0], nativeVirtualKeyCode: k[0] };
  await p.send("Input.dispatchKeyEvent", { type: k[1] ? "keyDown" : "rawKeyDown", ...base, text: k[1] || undefined });
  await p.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
async function afterAction(p) {
  await sleep(700);
  const cur = await current();
  await settle(cur, 6000);
  const s = await snapshot(cur);
  return { ...s, switched: cur !== p ? "Yangi tab ochildi — o'shanga o'tildi" : undefined };
}

const browserActions = {
  async browser_open({ url }) {
    let u = String(url || "").trim();
    if (!/^https?:\/\//i.test(u)) {
      if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(u)) u = "https://" + u;
      else throw new Error("Faqat http/https manzil");
    }
    const p = await current();
    await p.send("Page.navigate", { url: u });
    await settle(p);
    await cdpJson(`/json/activate/${p.id}`).catch(() => {});
    const snap = await snapshot(p);
    bringBrowserToFront(snap && snap.title);
    return snap;
  },
  async browser_read() {
    const p = await current();
    return snapshot(p);
  },
  async browser_click({ id }) {
    const p = await current();
    const b = await elementBox(p, id);
    await sleep(150);
    await clickAt(p, b.x, b.y);
    return afterAction(p);
  },
  async browser_type({ id, text, enter, clear }) {
    const p = await current();
    const b = await elementBox(p, id);
    if (b.pw) throw new Error("Parol/karta maydoniga ARES yozmaydi — buni o'zingiz kiriting");
    await clickAt(p, b.x, b.y);
    await p.eval(`(() => { const e = document.querySelector('[data-ares="${Number(id)}"]'); e && e.focus(); })()`);
    if (clear !== false) {
      await p.eval(`(() => { const e = document.activeElement; if (!e) return;
        if ('value' in e) { e.select && e.select(); } else { const r = document.createRange(); r.selectNodeContents(e); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } })()`);
      await pressKey(p, "Backspace");
    }
    await p.send("Input.insertText", { text: String(text ?? "") });
    if (enter) await pressKey(p, "Enter");
    return afterAction(p);
  },
  async browser_key({ key }) {
    const p = await current();
    await pressKey(p, String(key));
    return afterAction(p);
  },
  async browser_scroll({ direction }) {
    const p = await current();
    const dy = direction === "up" ? -0.85 : 0.85;
    await p.eval(`window.scrollBy(0, innerHeight * ${dy})`);
    await sleep(500);
    return snapshot(p);
  },
  async browser_back() {
    const p = await current();
    await p.eval("history.back()");
    return afterAction(p);
  },
  async browser_screenshot() {
    const p = await current();
    const r = await p.send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
    return { mime: "image/jpeg", data: r.data };
  },
  async browser_tabs({ index }) {
    await ensureBrowser();
    const list = await pages();
    if (index !== undefined && index !== null) {
      const t = list[Number(index)];
      if (!t) throw new Error("Bunday tab yo'q");
      await attach(t);
      await sleep(300);
      bringBrowserToFront();
      return snapshot(page);
    }
    return { tabs: list.map((t, i) => `${i}: ${t.title || "(nomsiz)"} — ${t.url}`).join("\n") };
  },
};


// ---------------------------------------------------------------- Telegram Desktop: egasi nomidan xabar
const tgTarget = (to) => {
  const t = String(to || "").trim().replace(/^https?:\/\/(t|telegram)\.me\//i, "").replace(/^@/, "");
  if (/^\+?\d[\d\s-]{6,}$/.test(t)) return `tg://resolve?phone=${t.replace(/\D/g, "")}`;
  if (/^[a-zA-Z][\w]{3,31}$/.test(t)) return `tg://resolve?domain=${t}`;
  return null;
};
const TG_WIN_CS = `
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class AresTgW {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool c);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  // Telegram'ning asosiy oynasi — yashirin (ko'rinmas) bo'lsa ham topiladi
  public static IntPtr Find() {
    var ids = new List<uint>();
    foreach (var p in System.Diagnostics.Process.GetProcessesByName("Telegram")) ids.Add((uint)p.Id);
    if (ids.Count == 0) return IntPtr.Zero;
    IntPtr best = IntPtr.Zero, any = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (!ids.Contains(pid) || GetWindow(h, 4) != IntPtr.Zero) return true;
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256); var t = sb.ToString();
      if (t.StartsWith("Telegram")) { best = h; return false; }
      if (t.Length > 0 && any == IntPtr.Zero) any = h;
      return true;
    }, IntPtr.Zero);
    return best != IntPtr.Zero ? best : any;
  }
  public static bool Front(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9); else ShowWindow(h, 5); // 5 = SW_SHOW: yashirin oynani ham ko'rsatadi
    for (int i = 0; i < 5; i++) {
      // Klaviaturaga tegmasdan oldinga chiqaramiz (ALT hiylasi emas — u ALT ni tiqilib qoldirardi)
      IntPtr fg = GetForegroundWindow();
      uint p1, p2;
      uint tFg = GetWindowThreadProcessId(fg, out p1);
      uint tTg = GetWindowThreadProcessId(h, out p2);
      bool att = (tFg != tTg) && AttachThreadInput(tFg, tTg, true);
      BringWindowToTop(h); SetForegroundWindow(h);
      if (att) AttachThreadInput(tFg, tTg, false);
      System.Threading.Thread.Sleep(200);
      if (GetForegroundWindow() == h) return true;
    }
    return false;
  }
}
'@
`;
const TG_SEND_PS = TG_WIN_CS + `
$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:ARES_TEXT))
$h = [AresTgW]::Find()
if ($h -eq [IntPtr]::Zero) { Write-Output 'NOWIN'; exit }
if (-not [AresTgW]::Front($h)) { Write-Output 'NOFOCUS'; exit }
$old = $null; try { $old = Get-Clipboard -Raw } catch {}
Set-Clipboard -Value $t
Start-Sleep -Milliseconds 300
# yozish oldidan yana tekshiramiz: oldinda aynan Telegram (boshqa oynaga yozib yubormaslik)
if ([AresTgW]::GetForegroundWindow() -ne $h) { if ($old) { Set-Clipboard -Value $old }; Write-Output 'NOFOCUS'; exit }
$w = New-Object -ComObject WScript.Shell
$w.SendKeys('^v'); Start-Sleep -Milliseconds 400
if ([AresTgW]::GetForegroundWindow() -ne $h) { if ($old) { Set-Clipboard -Value $old }; Write-Output 'NOFOCUS'; exit }
$w.SendKeys('{ENTER}'); Start-Sleep -Milliseconds 400
if ($old) { Set-Clipboard -Value $old }
Write-Output 'OK'`;
// Telegram Desktop oynasini (chat ochilgan holda) ekranda oldinga chiqarish — hech narsa yozmaydi
const TG_FRONT_PS = TG_WIN_CS + `
$h = [IntPtr]::Zero
foreach ($i in 1..10) { $h = [AresTgW]::Find(); if ($h -ne [IntPtr]::Zero) { break }; Start-Sleep -Milliseconds 500 }
if ($h -eq [IntPtr]::Zero) { Write-Output 'NOWIN'; exit }
if ([AresTgW]::Front($h)) { Write-Output 'OK' } else { Write-Output 'NOFOCUS' }`;
// ---------------------------------------------------------------- Microsoft Word: ochib, ko'z oldida yozish
const WORD_PS = `
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices;
public class AresWd {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool c);
}
'@
$in = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:ARES_DOC)) | ConvertFrom-Json
$w = $null; $app = ''
# MS Word yoki WPS Writer (WPS o'zini KWPS.Application deb ro'yxatdan o'tkazadi; API Word bilan bir xil)
foreach ($pid2 in @('Word.Application', 'KWPS.Application', 'WPS.Application')) {
  try { $w = New-Object -ComObject $pid2; $app = $pid2; break } catch {}
}
if (-not $w) { Write-Output 'NOWORD'; exit }
$w.Visible = $true
$d = $w.Documents.Add()
try { $w.WindowState = 1 } catch {}
$h = [IntPtr]::Zero
try { $h = [IntPtr]$d.ActiveWindow.Hwnd } catch {}
if ($h -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 800; $pr = Get-Process WINWORD, wps -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($pr) { $h = $pr.MainWindowHandle } }
if ($h -ne [IntPtr]::Zero) {
  [AresWd]::ShowWindow($h, 3) | Out-Null
  $fg = [AresWd]::GetForegroundWindow(); $p1 = 0; $p2 = 0
  $tFg = [AresWd]::GetWindowThreadProcessId($fg, [ref]$p1); $tTg = [AresWd]::GetWindowThreadProcessId($h, [ref]$p2)
  $att = $false; if ($tFg -ne $tTg) { $att = [AresWd]::AttachThreadInput($tFg, $tTg, $true) }
  [AresWd]::BringWindowToTop($h) | Out-Null; [AresWd]::SetForegroundWindow($h) | Out-Null
  if ($att) { [AresWd]::AttachThreadInput($tFg, $tTg, $false) | Out-Null }
}
try { $w.Activate() } catch {}
$s = $w.Selection
$delay = [int]$in.delay
function Put([string]$t) {
  if ($delay -gt 0) { foreach ($x in [regex]::Split($t, '(?<=\\s)')) { if ($x) { $s.TypeText($x); Start-Sleep -Milliseconds $delay } } }
  else { $s.TypeText($t) }
}
function StyleOf([int]$id) { try { $s.Style = $d.Styles.Item($id) } catch {} }
if ($in.title) { StyleOf -63; Put $in.title; $s.TypeParagraph() }
foreach ($p in $in.paragraphs) {
  $t = [string]$p
  if ($t.StartsWith('## ')) { StyleOf -3; Put $t.Substring(3) }
  elseif ($t.StartsWith('# ')) { StyleOf -2; Put $t.Substring(2) }
  else { StyleOf -1; Put $t }
  $s.TypeParagraph()
}
StyleOf -1
$dir = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'ARES'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$path = Join-Path $dir ($in.name + '.docx')
$i = 2; while (Test-Path $path) { $path = Join-Path $dir ($in.name + ' (' + $i + ').docx'); $i++ }
try { $d.SaveAs2($path) } catch { $d.SaveAs($path) }
Write-Output ('OK|' + $app + '|' + $path)`;
const wordActions = {
  async word_write({ title, paragraphs, name, typing }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const paras = (Array.isArray(paragraphs) ? paragraphs : []).map((x) => String(x)).filter((x) => x.trim()).slice(0, 400);
    if (!paras.length) throw new Error("Matn bo'sh");
    const words = paras.join(" ").split(/\s+/).length + String(title || "").split(/\s+/).length;
    // ko'z oldida yozish: jami ~60 soniyadan oshmasin
    const delay = typing === false ? 0 : Math.max(8, Math.min(70, Math.round(60000 / Math.max(words, 1))));
    const safe = String(name || title || "ARES hujjat").replace(/[\\/:*?"<>|\r\n]+/g, " ").trim().slice(0, 80) || "ARES hujjat";
    const doc = Buffer.from(JSON.stringify({ title: String(title || ""), paragraphs: paras, name: safe, delay }), "utf8").toString("base64");
    if (DRY) return { dry: true, words };
    log(`📝 Word: «${safe}» yozilmoqda (${paras.length} paragraf)…`);
    const r = await psRun(WORD_PS, { ARES_DOC: doc }, 6 * 60_000);
    if (r.includes("NOWORD")) throw new Error("Word ham, WPS ham topilmadi (COM orqali ochilmadi)");
    const m = r.match(/OK\|([^|]*)\|(.+)$/m);
    if (!m) throw new Error(`Word: ${r.slice(-200)}`);
    const app = /KWPS|WPS/i.test(m[1]) ? "WPS Writer" : "Microsoft Word";
    log(`📝 ${app}: saqlandi ${m[2]}`);
    return { path: m[2].trim(), app, paragraphs: paras.length, words };
  },
};

const tgActions = {
  // Chatni kompyuterdagi Telegram'da ochib ko'rsatish (xabar API orqali yuborilgandan keyin)
  async tg_open({ to }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const url = tgTarget(to);
    if (!url) throw new Error("Qabul qiluvchi: @username, t.me/havola yoki +telefon bo'lsin");
    if (DRY) return { opened: url, dry: true };
    await openWithDefault(url);
    await sleep(1500);
    const r = await psRun(TG_FRONT_PS);
    if (r.includes("NOWIN")) throw new Error("Telegram Desktop ochilmadi (o'rnatilmagan bo'lishi mumkin)");
    log(`💬 Telegram'da chat ochildi: ${to}`);
    return { opened: String(to), front: r.includes("OK") };
  },
  async tg_send({ to, text }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const url = tgTarget(to);
    if (!url) throw new Error("Qabul qiluvchi: @username, t.me/havola yoki +telefon bo'lsin");
    const msg = String(text || "").trim();
    if (!msg) throw new Error("Matn bo'sh");
    if (msg.length > 4000) throw new Error("Matn juda uzun (4000 belgigacha)");
    try {
      execFileSync("reg.exe", ["query", "HKCU\\Software\\Classes\\tg"], { stdio: "ignore", windowsHide: true });
    } catch {
      try {
        execFileSync("reg.exe", ["query", "HKCR\\tg"], { stdio: "ignore", windowsHide: true });
      } catch {
        throw new Error("Telegram Desktop o'rnatilmagan (tg:// ochilmaydi)");
      }
    }
    if (DRY) return { sent: false, dry: true, url };
    await openWithDefault(url);
    await sleep(2500);
    const r = await psRun(TG_SEND_PS, { ARES_TEXT: Buffer.from(msg, "utf8").toString("base64") });
    if (r.includes("NOWIN")) throw new Error("Telegram Desktop oynasi topilmadi — Telegram ochiq emas");
    if (!r.includes("OK")) throw new Error("Telegram oynasini oldinga chiqarib bo'lmadi — hech narsa yozilmadi");
    log(`✉️ Telegram: ${to} ga xabar yuborildi`);
    return { sent: true, verified: false, to: String(to) };
  },
};


// ---------------------------------------------------------------- kompyuterni tahlil qilish
// Faqat o'qiydi: apparat, disklar, xotira, jarayonlar, autozagruzka, himoya, yangilanishlar, Windows xatolari.
// Shaxsiy fayllar, parollar, brauzer tarixi YIG'ILMAYDI.
const ANALYZE_PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$R = [ordered]@{}
function Try-Do($name, [scriptblock]$sb) { try { $R[$name] = & $sb } catch { $R[$name] = @{ error = "$($_.Exception.Message)" } } }
$now = Get-Date
Try-Do 'system' {
  $os = Get-CimInstance Win32_OperatingSystem; $cs = Get-CimInstance Win32_ComputerSystem; $bios = Get-CimInstance Win32_BIOS
  $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  $act = $null
  try { $lp = Get-CimInstance SoftwareLicensingProduct -Filter "PartialProductKey IS NOT NULL AND ApplicationID='55c92734-d682-4d71-983e-d6ec3f16059f'" | Select-Object -First 1; if ($lp) { $act = [int]$lp.LicenseStatus } } catch {}
  [ordered]@{ os = $os.Caption; version = $os.Version; build = $os.BuildNumber; arch = $os.OSArchitecture
    installed = $os.InstallDate.ToString('yyyy-MM-dd'); uptime_h = [math]::Round(($now - $os.LastBootUpTime).TotalHours, 1)
    maker = $cs.Manufacturer; model = $cs.Model; bios = "$($bios.SMBIOSBIOSVersion)"; admin = $admin; activated = ($act -eq 1); license_status = $act }
}
Try-Do 'cpu' {
  $c = Get-CimInstance Win32_Processor | Select-Object -First 1
  [ordered]@{ name = $c.Name.Trim(); cores = $c.NumberOfCores; threads = $c.NumberOfLogicalProcessors; load = [int]$c.LoadPercentage; mhz = $c.MaxClockSpeed }
}
Try-Do 'ram' {
  $os = Get-CimInstance Win32_OperatingSystem
  $mods = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object { "{0}GB {1}MHz" -f [math]::Round($_.Capacity/1GB), $_.Speed })
  $t = $os.TotalVisibleMemorySize/1MB; $f = $os.FreePhysicalMemory/1MB
  [ordered]@{ total_gb = [math]::Round($t,1); free_gb = [math]::Round($f,1); used_pct = [int](100*($t-$f)/$t); modules = $mods }
}
Try-Do 'gpu' { @(Get-CimInstance Win32_VideoController | ForEach-Object { [ordered]@{ name = $_.Name; driver = $_.DriverVersion; date = if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { '' } } }) }
Try-Do 'drives' { @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { [ordered]@{ drive = $_.DeviceID; total_gb = [math]::Round($_.Size/1GB,1); free_gb = [math]::Round($_.FreeSpace/1GB,1); free_pct = if ($_.Size) { [int](100*$_.FreeSpace/$_.Size) } else { 0 } } }) }
Try-Do 'disks' {
  @(Get-PhysicalDisk | ForEach-Object {
    $rc = $null; try { $rc = $_ | Get-StorageReliabilityCounter } catch {}
    [ordered]@{ name = $_.FriendlyName; type = "$($_.MediaType)"; bus = "$($_.BusType)"; size_gb = [math]::Round($_.Size/1GB); health = "$($_.HealthStatus)"; status = "$($_.OperationalStatus)"
      temp_c = if ($rc) { $rc.Temperature } else { $null }; wear_pct = if ($rc) { $rc.Wear } else { $null }; read_errors = if ($rc) { $rc.ReadErrorsUncorrected } else { $null }; power_on_h = if ($rc) { $rc.PowerOnHours } else { $null } }
  })
}
Try-Do 'battery' {
  $b = Get-CimInstance Win32_Battery | Select-Object -First 1
  if (-not $b) { $null } else {
    $design = (Get-CimInstance -Namespace root\wmi BatteryStaticData | Select-Object -First 1).DesignedCapacity
    $full = (Get-CimInstance -Namespace root\wmi BatteryFullChargedCapacity | Select-Object -First 1).FullChargedCapacity
    [ordered]@{ charge = $b.EstimatedChargeRemaining; design_mwh = $design; full_mwh = $full; health_pct = if ($design -and $full) { [int](100*$full/$design) } else { $null } }
  }
}
Try-Do 'top_ram' { @(Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 12 | ForEach-Object { [ordered]@{ name = $_.ProcessName; mb = [int]($_.WorkingSet64/1MB) } }) }
Try-Do 'top_cpu' {
  $a = @{}; Get-Process | ForEach-Object { $a[$_.Id] = $_.TotalProcessorTime.TotalMilliseconds }
  Start-Sleep -Milliseconds 1500
  $n = [Environment]::ProcessorCount
  @(Get-Process | ForEach-Object { if ($a.ContainsKey($_.Id)) { [pscustomobject]@{ name = $_.ProcessName; pct = [math]::Round(($_.TotalProcessorTime.TotalMilliseconds - $a[$_.Id]) / 15 / $n, 1) } } } | Sort-Object pct -Descending | Select-Object -First 8)
}
Try-Do 'startup' { @(Get-CimInstance Win32_StartupCommand | ForEach-Object { [ordered]@{ name = $_.Name; where = $_.Location; cmd = "$($_.Command)".Substring(0, [math]::Min(160, "$($_.Command)".Length)) } }) }
Try-Do 'security' {
  $av = @(Get-CimInstance -Namespace root\SecurityCenter2 AntiVirusProduct | ForEach-Object { [ordered]@{ name = $_.displayName; on = ((($_.productState -shr 12) -band 0xF) -eq 1); uptodate = ((($_.productState -shr 4) -band 0xF) -eq 0) } })
  $mp = $null; try { $m = Get-MpComputerStatus; $mp = [ordered]@{ realtime = $m.RealTimeProtectionEnabled; sig_age_days = $m.AntivirusSignatureAge; quick_scan_age_days = $m.QuickScanAge; tamper = $m.IsTamperProtected } } catch {}
  $threats = $null; try { $threats = @(Get-MpThreatDetection | Select-Object -First 10 | ForEach-Object { [ordered]@{ id = $_.ThreatID; when = $_.InitialDetectionTime.ToString('yyyy-MM-dd'); resource = "$($_.Resources)".Substring(0, [math]::Min(120, "$($_.Resources)".Length)) } }) } catch {}
  $fw = @(Get-NetFirewallProfile | ForEach-Object { [ordered]@{ profile = $_.Name; on = [bool]$_.Enabled } })
  [ordered]@{ antivirus = $av; defender = $mp; threats = $threats; firewall = $fw; uac = ((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System').EnableLUA -eq 1) }
}
Try-Do 'updates' {
  $hf = Get-HotFix | Where-Object { $_.InstalledOn } | Sort-Object InstalledOn -Descending | Select-Object -First 1
  $pend = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') -or (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired')
  [ordered]@{ last = if ($hf) { $hf.InstalledOn.ToString('yyyy-MM-dd') } else { $null }; days_since = if ($hf) { [int]($now - $hf.InstalledOn).TotalDays } else { $null }; reboot_pending = $pend }
}
Try-Do 'events' {
  $since = $now.AddDays(-7)
  $ev = @(Get-WinEvent -FilterHashtable @{ LogName = 'System','Application'; Level = 1,2; StartTime = $since } -MaxEvents 600)
  $groups = @($ev | Group-Object ProviderName, Id | Sort-Object Count -Descending | Select-Object -First 12 | ForEach-Object {
    $e = $_.Group[0]; $msg = "$($e.Message)" -replace '\s+', ' '
    [ordered]@{ source = $e.ProviderName; id = $e.Id; count = $_.Count; last = $e.TimeCreated.ToString('MM-dd HH:mm'); msg = $msg.Substring(0, [math]::Min(170, $msg.Length)) } })
  $crash = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; Id = 41; ProviderName = 'Microsoft-Windows-Kernel-Power'; StartTime = $now.AddDays(-30) } -MaxEvents 50).Count
  $bsod = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; Id = 1001; ProviderName = 'Microsoft-Windows-WER-SystemErrorReporting'; StartTime = $now.AddDays(-30) } -MaxEvents 50).Count
  $appcrash = @(Get-WinEvent -FilterHashtable @{ LogName = 'Application'; Id = 1000; StartTime = $since } -MaxEvents 300 | ForEach-Object { $_.Properties[0].Value } | Group-Object | Sort-Object Count -Descending | Select-Object -First 6 | ForEach-Object { "$($_.Name) x$($_.Count)" })
  [ordered]@{ errors_7d = $ev.Count; top = $groups; unexpected_shutdowns_30d = $crash; bsod_30d = $bsod; app_crashes_7d = $appcrash }
}
Try-Do 'devices' { @(Get-CimInstance Win32_PnPEntity | Where-Object { $_.ConfigManagerErrorCode -ne 0 } | Select-Object -First 15 | ForEach-Object { $nm = if ($_.Name) { "$($_.Name)" } elseif ($_.Description) { "$($_.Description)" } else { "$($_.DeviceID)" }; [ordered]@{ name = $nm.Substring(0, [math]::Min(90, $nm.Length)); code = $_.ConfigManagerErrorCode; cls = "$($_.PNPClass)" } }) }
Try-Do 'network' {
  $ad = @(Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object { [ordered]@{ name = $_.Name; desc = $_.InterfaceDescription; speed = "$($_.LinkSpeed)" } })
  $ping = $null; try { $p = Test-Connection 1.1.1.1 -Count 2 -ErrorAction Stop; $ping = [int](($p | Measure-Object ResponseTime -Average).Average) } catch {}
  $dns = $false; try { [void][System.Net.Dns]::GetHostAddresses('www.microsoft.com'); $dns = $true } catch {}
  [ordered]@{ adapters = $ad; ping_ms = $ping; dns_ok = $dns; internet = ($ping -ne $null -or $dns) }
}
Try-Do 'junk' {
  function SizeMb($p) {
    if (-not $p -or -not (Test-Path -LiteralPath $p)) { return 0 }
    $sum = 0; $sw = [Diagnostics.Stopwatch]::StartNew()
    try { foreach ($f in [IO.Directory]::EnumerateFiles($p, '*', [IO.SearchOption]::AllDirectories)) { try { $sum += ([IO.FileInfo]$f).Length } catch {}; if ($sw.ElapsedMilliseconds -gt 20000) { break } } } catch {}
    [int]($sum / 1MB)
  }
  $rb = 0; try { $sh = New-Object -ComObject Shell.Application; $rb = [int](($sh.Namespace(10).Items() | Measure-Object -Property Size -Sum).Sum / 1MB) } catch {}
  [ordered]@{ user_temp_mb = (SizeMb $env:TEMP); windows_temp_mb = (SizeMb "$env:WINDIR\Temp"); recycle_mb = $rb }
}
Try-Do 'programs' {
  $keys = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
  $all = @(Get-ItemProperty $keys | Where-Object { $_.DisplayName -and -not $_.SystemComponent } | Sort-Object DisplayName -Unique)
  [ordered]@{ count = $all.Count; recent = @($all | Where-Object InstallDate | Sort-Object InstallDate -Descending | Select-Object -First 15 | ForEach-Object { "$($_.DisplayName) ($($_.InstallDate))" }); names = @($all | Select-Object -First 200 | ForEach-Object { "$($_.DisplayName)" }) }
}
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$R | ConvertTo-Json -Depth 6 -Compress
`;

/** Hisobotdan aniq muammolar ro'yxati (faqat o'lchangan qiymatlar asosida) */
function findIssues(r) {
  const out = [];
  const add = (level, text, fix) => out.push({ level, text, fix: fix || null });
  const arr = (x) => (Array.isArray(x) ? x : x && typeof x === "object" && !x.error ? [x] : []);
  for (const d of arr(r.drives)) {
    if (d.free_pct < 10) add("jiddiy", `${d.drive} diskda joy juda kam: ${d.free_gb} GB bo'sh (${d.free_pct}%)`, "temp_clean");
    else if (d.free_pct < 20) add("ogohlantirish", `${d.drive} diskda joy kamaymoqda: ${d.free_gb} GB bo'sh (${d.free_pct}%)`, "temp_clean");
  }
  for (const d of arr(r.disks)) {
    if (d.health && !/healthy/i.test(d.health)) add("jiddiy", `Disk «${d.name}» holati: ${d.health} — ma'lumotlarni zaxiralang, disk almashtirish kerak bo'lishi mumkin`);
    if (d.wear_pct != null && d.wear_pct >= 80) add("jiddiy", `SSD «${d.name}» eskirgan: ${d.wear_pct}%`);
    const hot = /hdd/i.test(d.type || "") ? 55 : 75; // HDD uchun 55°C, SSD/NVMe uchun 75°C
    if (d.temp_c != null && d.temp_c >= hot) add("ogohlantirish", `Disk «${d.name}» qizib ketgan: ${d.temp_c}°C`);
    if (d.read_errors) add("ogohlantirish", `Disk «${d.name}» o'qish xatolari: ${d.read_errors}`);
  }
  if (r.ram && r.ram.used_pct >= 85) add("ogohlantirish", `Operativ xotira ${r.ram.used_pct}% band (${r.ram.free_gb} GB bo'sh)`);
  if (r.ram && r.ram.total_gb && r.ram.total_gb < 7.5) add("maslahat", `Operativ xotira ${r.ram.total_gb} GB — hozirgi Windows uchun kam (8–16 GB tavsiya)`);
  if (r.cpu && r.cpu.load >= 85) add("ogohlantirish", `Protsessor ${r.cpu.load}% yuklangan`);
  if (r.battery && r.battery.health_pct != null && r.battery.health_pct < 70) add("ogohlantirish", `Batareya sig'imi ${r.battery.health_pct}% qolgan — almashtirish vaqti yaqin`);
  const s = r.security || {};
  const avOn = arr(s.antivirus).some((a) => a.on);
  if (s.antivirus && !s.antivirus.error && !avOn) add("jiddiy", "Antivirus yoqilmagan", "security_open");
  if (s.defender && s.defender.realtime === false && !arr(s.antivirus).some((a) => a.on && !/defender/i.test(a.name || ""))) add("jiddiy", "Windows Defender real vaqt himoyasi o'chiq", "security_open");
  if (s.defender && s.defender.sig_age_days > 7) add("ogohlantirish", `Antivirus bazasi ${s.defender.sig_age_days} kun eski`, "defender_update");
  const scan = s.defender ? s.defender.quick_scan_age_days : null;
  if (scan != null && scan > 10000) add("maslahat", "Antivirus bilan hech qachon skanerlanmagan", "defender_scan");
  else if (scan != null && scan > 14) add("maslahat", `Oxirgi tez skanerlash ${scan} kun oldin`, "defender_scan");
  if (arr(s.threats).length) add("jiddiy", `Defender ${arr(s.threats).length} ta tahdid topgan (tarixda)`, "defender_scan");
  if (arr(s.firewall).some((f) => !f.on)) add("ogohlantirish", `Firewall o'chiq: ${arr(s.firewall).filter((f) => !f.on).map((f) => f.profile).join(", ")}`);
  if (s.uac === false) add("ogohlantirish", "UAC (foydalanuvchi hisobini boshqarish) o'chirilgan");
  const u = r.updates || {};
  if (u.days_since != null && u.days_since > 45) add("ogohlantirish", `Windows ${u.days_since} kundan beri yangilanmagan`, "win_update");
  if (u.reboot_pending) add("maslahat", "Yangilanishlar qayta yuklashni kutyapti");
  if (r.system && r.system.uptime_h > 24 * 14) add("maslahat", `Kompyuter ${Math.round(r.system.uptime_h / 24)} kundan beri o'chirilmagan`);
  if (r.system && r.system.activated === false && r.system.license_status != null) add("maslahat", "Windows aktivatsiya qilinmagan");
  const e = r.events || {};
  if (e.bsod_30d) add("jiddiy", `So'nggi 30 kunda ${e.bsod_30d} marta «ko'k ekran» (BSOD)`, "system_repair");
  if (e.unexpected_shutdowns_30d) add("ogohlantirish", `So'nggi 30 kunda ${e.unexpected_shutdowns_30d} marta kutilmagan o'chish (quvvat/qizish)`);
  if (e.errors_7d >= 100) add("maslahat", `So'nggi 7 kunda Windows jurnalida ${e.errors_7d} ta xato`);
  for (const d of arr(r.devices)) add("ogohlantirish", `Qurilma ishlamayapti / drayver muammosi: ${d.name || d.cls || "nomsiz qurilma"} (kod ${d.code})`, "devices_open");
  const n = r.network || {};
  if (n.internet === false) add("jiddiy", "Internet yo'q", "net_reset");
  else if (n.dns_ok === false) add("ogohlantirish", "DNS ishlamayapti", "dns_flush");
  else if (n.ping_ms > 150) add("maslahat", `Internet sekin: ping ${n.ping_ms} ms`, "net_reset");
  const j = r.junk || {};
  const junk = (j.user_temp_mb || 0) + (j.windows_temp_mb || 0);
  if (junk > 1024) add("maslahat", `Vaqtinchalik fayllar ${(junk / 1024).toFixed(1)} GB joy egallagan`, "temp_clean");
  if ((j.recycle_mb || 0) > 1024) add("maslahat", `Savatda ${((j.recycle_mb || 0) / 1024).toFixed(1)} GB fayl turibdi`, "recycle_empty");
  if (arr(r.startup).length > 12) add("maslahat", `Autozagruzkada ${arr(r.startup).length} ta dastur — yoqilish sekinlashadi`, "startup_open");
  const order = { jiddiy: 0, ogohlantirish: 1, maslahat: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

// Tuzatishlar — faqat shu ro'yxat. Hech biri shaxsiy fayllarni o'chirmaydi.
// Administrator kerak bo'lganlari kompyuter egasiga UAC oynasini ko'rsatadi (u «Ha» bosmasa — bajarilmaydi).
const FIX_PS = {
  temp_clean: String.raw`
$ErrorActionPreference='SilentlyContinue'
$before=0;$after=0
foreach($p in @($env:TEMP, "$env:WINDIR\Temp")){
  $f=Get-ChildItem $p -Recurse -Force -File; $before+=($f|Measure-Object Length -Sum).Sum
  $f|Where-Object{$_.LastWriteTime -lt (Get-Date).AddDays(-1)}|Remove-Item -Force
  Get-ChildItem $p -Recurse -Force -Directory|Sort-Object FullName -Descending|Where-Object{-not (Get-ChildItem $_.FullName -Force)}|Remove-Item -Force
  $after+=(Get-ChildItem $p -Recurse -Force -File|Measure-Object Length -Sum).Sum }
Write-Output ([int](($before-$after)/1MB))`,
  recycle_empty: `$ErrorActionPreference='SilentlyContinue'; Clear-RecycleBin -Force; Write-Output OK`,
  dns_flush: `ipconfig /flushdns | Out-Null; Write-Output OK`,
  net_reset: `$ErrorActionPreference='SilentlyContinue'
netsh winsock reset | Out-Null
netsh int ip reset | Out-Null
netsh int tcp reset | Out-Null
ipconfig /flushdns | Out-Null
ipconfig /release | Out-Null
ipconfig /renew | Out-Null
Write-Output 'Tarmoq sozlamalari tiklandi'`,
  defender_update: `Update-MpSignature -ErrorAction Stop; $m=Get-MpComputerStatus; Write-Output ("OK " + $m.AntivirusSignatureVersion)`,
  defender_scan: `Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-Command','Start-MpScan -ScanType QuickScan'; Write-Output OK`,
};
const FIX_GUI = {
  windows_update: "ms-settings:windowsupdate",
  startup_open: "ms-settings:startupapps",
  storage_open: "ms-settings:storagesense",
  devices_open: "devmgmt.msc",
  security_open: "windowsdefender:",
};
const FIX_TITLES = {
  temp_clean: "Vaqtinchalik fayllarni tozalash",
  recycle_empty: "Savatni bo'shatish",
  dns_flush: "DNS keshini tozalash",
  defender_update: "Antivirus bazasini yangilash",
  defender_scan: "Defender tez skanerlash",
  system_repair: "Windows tizim fayllarini tiklash (SFC + DISM)",
  windows_update: "Windows Update oynasini ochish",
  startup_open: "Autozagruzka sozlamalarini ochish",
  storage_open: "Xotira sozlamalarini ochish",
  devices_open: "Qurilmalar dispetcherini ochish",
  security_open: "Windows xavfsizligi oynasini ochish",
  net_reset: "Tarmoq sozlamalarini tiklash (internet muammosi)",
  win_update: "Windows yangilanishlarini o'rnatish",
};

const WIN_UPDATE_PS = String.raw`
$ErrorActionPreference='Stop'
try {
  $s = New-Object -ComObject Microsoft.Update.Session
  $searcher = $s.CreateUpdateSearcher()
  $res = $searcher.Search("IsInstalled=0 and Type='Software' and IsHidden=0")
  if ($res.Updates.Count -eq 0) { Write-Output 'OK|0|Yangilanish yo-q (hammasi o-rnatilgan)'; exit 0 }
  $coll = New-Object -ComObject Microsoft.Update.UpdateColl
  foreach ($u in $res.Updates) { try { if (-not $u.EulaAccepted) { $u.AcceptEula() } } catch {}; [void]$coll.Add($u) }
  $dl = $s.CreateUpdateDownloader(); $dl.Updates = $coll; [void]$dl.Download()
  $inst = $s.CreateUpdateInstaller(); $inst.Updates = $coll; $r = $inst.Install()
  Write-Output ('OK|' + $coll.Count + '|natija=' + $r.ResultCode + ' qayta_yuklash=' + $r.RebootRequired)
} catch { Write-Output ('ERR|' + $_.Exception.Message) }`;

const activateActions = {
  // Faqat EGASI bergan qonuniy kalit bilan aktivatsiya (slmgr). Noqonuniy/KMS usullari QO'LLANILMAYDI.
  async activate({ key }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const k = String(key || "").trim().toUpperCase();
    if (!/^([A-Z0-9]{5}-){4}[A-Z0-9]{5}$/.test(k)) throw new Error("To'g'ri mahsulot kaliti kerak (XXXXX-XXXXX-XXXXX-XXXXX-XXXXX ko'rinishida). Qonuniy kalitni Microsoft'dan oling.");
    if (!isAdmin()) throw new Error("Aktivatsiya uchun admin rejim kerak — /admin yoq, keyin qayta ishga tushiring.");
    if (DRY) return { dry: true };
    log("🔑 Windows aktivatsiya qilinmoqda…");
    const ps = `$ErrorActionPreference='SilentlyContinue'
$k = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:ARES_KEY))
cscript //nologo $env:WINDIR\\System32\\slmgr.vbs /ipk $k | Out-Null
$r = cscript //nologo $env:WINDIR\\System32\\slmgr.vbs /ato
Write-Output $r`;
    const out = await psRun(ps, { ARES_KEY: Buffer.from(k, "utf8").toString("base64") }, 90_000);
    const okA = /successfully|muvaffaqiyat|activated/i.test(out);
    return { activated: okA, result: out.split(/\r?\n/).filter((x) => x.trim()).slice(-2).join(" ").slice(0, 200) };
  },
};

const WALLPAPER_PS = String.raw`
Add-Type @'
using System; using System.Runtime.InteropServices;
public class AresWp { [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int SystemParametersInfo(int a, int b, string c, int d); }
'@
$p = [Environment]::GetEnvironmentVariable('ARES_WP')
Set-ItemProperty 'HKCU:\Control Panel\Desktop' WallpaperStyle 10 -ErrorAction SilentlyContinue
Set-ItemProperty 'HKCU:\Control Panel\Desktop' TileWallpaper 0 -ErrorAction SilentlyContinue
$r = [AresWp]::SystemParametersInfo(20, 0, $p, 3)
if ($r -ne 0) { Write-Output 'OK' } else { Write-Output 'FAIL' }`;

const wallpaperActions = {
  async set_wallpaper({ url }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (!/^\/pc\/file\/[\w-]+$/.test(String(url || ""))) throw new Error("Noto'g'ri manzil");
    if (DRY) return { set: true, dry: true };
    const r = await fetch(conf.server + url, { headers: { authorization: `Bearer ${conf.token}` } });
    if (!r.ok) throw new Error(`Rasm yuklab bo'lmadi (${r.status})`);
    const buf = Buffer.from(await r.arrayBuffer());
    const dir = path.join(process.env.LOCALAPPDATA || DIR, "ARES");
    fs.mkdirSync(dir, { recursive: true });
    const dst = path.join(dir, "wallpaper_" + Date.now() + ".jpg");
    fs.writeFileSync(dst, buf);
    // eski fon fayllarини tozalaymiz (oxirgisidan boshqa)
    try { for (const f of fs.readdirSync(dir)) if (/^wallpaper_\d+\.jpg$/.test(f) && path.join(dir, f) !== dst) fs.unlinkSync(path.join(dir, f)); } catch {}
    const out = await psRun(WALLPAPER_PS, { ARES_WP: dst }, 20_000);
    if (!out.includes("OK")) throw new Error("Fonни o'rnatib bo'lmadi");
    log("🖼 Fon rasmi o'zgartirildi");
    return { set: true, path: dst };
  },
};

const diagActions = {
  async analyze() {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (DRY) return { dry: true };
    log("🔍 ARES kompyuterni tahlil qilmoqda (faqat o'qiydi, fayllaringizga tegmaydi)…");
    const t0 = Date.now();
    const raw = await psRun(ANALYZE_PS, {}, 3 * 60_000);
    const i = raw.indexOf("{");
    let r;
    try {
      r = JSON.parse(raw.slice(i));
    } catch {
      throw new Error(`Tahlil natijasini o'qib bo'lmadi: ${raw.slice(0, 200)}`);
    }
    const issues = findIssues(r);
    log(`🔍 Tahlil tugadi: ${issues.length} ta muammo/maslahat (${Math.round((Date.now() - t0) / 1000)} s)`);
    return { report: r, issues, host: os.hostname(), took_s: Math.round((Date.now() - t0) / 1000) };
  },
  async fix({ kind }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const k = String(kind || "");
    if (!FIX_TITLES[k]) throw new Error(`Noma'lum tuzatish: ${k}. Mumkin: ${Object.keys(FIX_TITLES).join(", ")}`);
    if (DRY) return { kind: k, dry: true };
    // administrator talab qiladigan tuzatishlar
    if ((k === "net_reset" || k === "win_update") && !isAdmin())
      throw new Error("Bu tuzatish uchun admin rejim kerak — Telegram'da /admin yoq (bir marta UAC), keyin qayta ishga tushiring.");
    if (k === "win_update") {
      const out = await psRun(WIN_UPDATE_PS, {}, 40 * 60_000);
      if (out.startsWith("ERR|")) throw new Error("Windows Update: " + out.slice(4, 200));
      const m = out.match(/OK\|(\d+)\|(.+)/);
      return { kind: k, title: FIX_TITLES[k], result: m ? `${m[1]} ta yangilanish — ${m[2]}` : out.slice(0, 160) };
    }
    log(`🛠 ARES: ${FIX_TITLES[k]}…`);
    if (FIX_GUI[k]) {
      if (FIX_GUI[k].endsWith(".msc")) await run("mmc.exe", [FIX_GUI[k]], false, false);
      else await openWithDefault(FIX_GUI[k]);
      return { kind: k, title: FIX_TITLES[k], result: "Oyna kompyuter ekranida ochildi" };
    }
    if (k === "system_repair") {
      if (isAdmin()) {
        // allaqachon admin — UAC'siz, ko'rinadigan oynada
        await run("cmd.exe", ["/k", "title ARES - tizimni tiklash && sfc /scannow && DISM /Online /Cleanup-Image /RestoreHealth && echo. && echo Tayyor. Oynani yopishingiz mumkin."], true, false);
        return { kind: k, title: FIX_TITLES[k], result: "Ishga tushdi (15–40 daqiqa). Oynani yopmang." };
      }
      // admin emas — UAC orqali
      await psRun(`Start-Process cmd.exe -Verb RunAs -ArgumentList '/k title ARES - tizimni tiklash && sfc /scannow && DISM /Online /Cleanup-Image /RestoreHealth && echo. && echo Tayyor. Oynani yopishingiz mumkin.'`, {}, 60_000).catch((e) => {
        throw new Error(/cancel|bekor|1223/i.test(String(e.message)) ? "Kompyuterda UAC so'roviga «Yo'q» bosildi — bajarilmadi" : e.message);
      });
      return { kind: k, title: FIX_TITLES[k], result: "Administrator oynasida ishga tushdi (15–40 daqiqa). Kompyuter egasi oynani yopmasin." };
    }
    const out = await psRun(FIX_PS[k], {}, k === "defender_update" ? 5 * 60_000 : 3 * 60_000);
    const result = k === "temp_clean" ? `${parseInt(out, 10) || 0} MB bo'shatildi` : out.slice(0, 200) || "OK";
    log(`🛠 ${FIX_TITLES[k]}: ${result}`);
    return { kind: k, title: FIX_TITLES[k], result };
  },
};


// ---------------------------------------------------------------- fayl boshqaruvi + tizim (1.5.2)
// Himoyalangan joylar: Windows, Program Files, ProgramData, drayv ildizi — bularga tegilmaydi.
function protectedPath(abs) {
  const a = String(abs).replace(/\//g, "\\");
  if (/^[a-z]:\\?$/i.test(a.replace(/\\$/, "") + "")) return true; // drayv ildizi: C:\
  if (/^[a-z]:\\$/i.test(a)) return true;
  const roots = [process.env.WINDIR || "C:\\Windows", process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramData, path.dirname(autoExe())].filter(Boolean);
  const low = a.toLowerCase();
  return roots.some((r) => low === String(r).toLowerCase() || low.startsWith(String(r).toLowerCase() + "\\"));
}
// ---- EGASI TANLAGAN PAPKA VA ILOVALAR. Tanlanmagani uchun «RUXSAT_…» xatosi qaytadi: server egasidan tugma bilan so'raydi
const DEFAULT_FOLDERS = ["desktop", "documents", "downloads", "pictures", "videos", "music"];
const real = (p) => {
  let x = path.resolve(p), tail = "";
  while (!fs.existsSync(x) && path.dirname(x) !== x) (tail = path.join(path.basename(x), tail)), (x = path.dirname(x));
  try {
    x = fs.realpathSync.native(x);
  } catch {}
  return path.join(x, tail);
};
const low = (p) => (WIN ? p.toLowerCase() : p).replace(/[\\/]+$/, "");
async function allowedRoots() {
  const out = [];
  for (const f of (conf && conf.policy && conf.policy.folders) || DEFAULT_FOLDERS) {
    const d = (await knownFolder(f).catch(() => null)) || (path.isAbsolute(expand(f)) ? expand(f) : null);
    if (d) out.push(real(d));
  }
  return out;
}
async function checkFolder(abs) {
  const me = low(real(abs));
  for (const r of await allowedRoots()) if (me === low(r) || me.startsWith(low(r) + path.sep)) return;
  const dir = fs.existsSync(abs) && fs.statSync(abs).isDirectory() ? abs : path.dirname(abs);
  throw new Error(`RUXSAT_PAPKA|${dir}`);
}
const BASE_APPS = new Set(["winword", "powerpnt", "excel", "outlook", "chrome", "msedge", "firefox", "notepad", "calc", "calculatorapp", "applicationframehost", "mspaint", "explorer", "code", "telegram", "tg://", "ms-settings:", "systemsettings", "taskmgr", "searchhost", "startmenuexperiencehost", "shellexperiencehost"]);
// Hech qachon: buyruq oynalari (ixtiyoriy kod), registr, parol va bank dasturlari
const NEVER_APP = /^(cmd|powershell|pwsh|powershell_ise|windowsterminal|wt|conhost|openconsole|regedit|mmc|consent|credentialuibroker|logonui)$|power\s?shell|pwsh|command prompt|командная строка|buyruq(lar)? satri|\bterminal\b|терминал|git (bash|cmd)|\bwsl\b|ubuntu|debian|\bputty\b|registry editor|редактор реестра|native tools|keepass|1password|bitwarden|lastpass|dashlane|nordpass|authenticator|\bbank|payme|\bclick\b|uzum bank|wallet/i;
function checkApp(name) {
  const n = String(name || "").toLowerCase().replace(/\.exe$/, "");
  if (NEVER_APP.test(n)) throw new Error(`«${name}» ga ARES tegmaydi (buyruq oynasi, parol yoki bank dasturi)`);
  const list = conf && conf.policy && conf.policy.apps;
  if (list ? list.includes(n) : BASE_APPS.has(n)) return;
  throw new Error(`RUXSAT_ILOVA|${name}`);
}
async function resolveUserPath(p, mustExist = true) {
  let x = expand(p);
  const kf = await knownFolder(x);
  if (kf) x = kf;
  x = path.resolve(x);
  if (WIN && protectedPath(x)) throw new Error("Tizim papkalariga (Windows, Program Files…) tegib bo'lmaydi");
  await checkFolder(x);
  if (mustExist && !fs.existsSync(x)) throw new Error(`Topilmadi: ${x}`);
  return x;
}
const RECYCLE_PS = String.raw`
Add-Type -AssemblyName Microsoft.VisualBasic
$p = [Environment]::GetEnvironmentVariable('ARES_PATH')
if (Test-Path -LiteralPath $p -PathType Container) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }
else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }
Write-Output OK`;

const fileActions = {
  // Ekranni qulflash (parol so'raladigan holatga qaytaradi — hech kimni «qulflab qo'ymaydi»)
  async lock() {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (DRY) return { locked: true, dry: true };
    await run("rundll32.exe", ["user32.dll,LockWorkStation"], false, false);
    log("🔒 Ekran qulflandi");
    return { locked: true };
  },
  // Papka ichida yangi papka
  async folder_new({ path: p, name }) {
    const base = await resolveUserPath(p || "desktop", true);
    const nm = String(name || "Yangi papka").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 100).trim() || "Yangi papka";
    let dst = path.join(base, nm);
    for (let i = 2; fs.existsSync(dst) && i < 100; i++) dst = path.join(base, `${nm} (${i})`);
    if (DRY) return { created: dst, dry: true };
    fs.mkdirSync(dst, { recursive: true });
    log(`📁 Papka yaratildi: ${dst}`);
    return { created: dst };
  },
  // Nusxa / ko'chirish / nom o'zgartirish
  async file_op({ op, src, dst, name }) {
    const o = String(op || "");
    const from = await resolveUserPath(src, true);
    let to;
    if (o === "rename") {
      const nm = String(name || "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
      if (!nm) throw new Error("Yangi nom kerak");
      to = path.join(path.dirname(from), nm);
    } else if (o === "copy" || o === "move") {
      to = await resolveUserPath(dst, false);
      if (fs.existsSync(to) && fs.statSync(to).isDirectory()) to = path.join(to, path.basename(from));
    } else throw new Error("op: copy | move | rename");
    if (path.resolve(to) === from && o !== "rename") throw new Error("Manba va manzil bir xil");
    if (fs.existsSync(to)) {
      const ext = path.extname(to), bn = path.basename(to, ext), d = path.dirname(to);
      let i = 2, t2 = to;
      while (fs.existsSync(t2) && i < 100) t2 = path.join(d, `${bn} (${i})${ext}`), i++;
      to = t2;
    }
    if (DRY) return { op: o, from, to, dry: true };
    if (o === "copy") fs.cpSync(from, to, { recursive: true });
    else fs.renameSync(from, to);
    log(`📦 ${o}: ${from} → ${to}`);
    return { op: o, from, to };
  },
  // Savatga tashlash (qaytarib olsa bo'ladi — butunlay o'chirmaydi)
  async file_delete({ path: p }) {
    const from = await resolveUserPath(p, true);
    if (blocked(from) && /\.(sys|dll|exe)$/i.test(from) && protectedPath(path.dirname(from))) throw new Error("Tizim fayli o'chirilmaydi");
    if (DRY) return { deleted: from, dry: true };
    if (WIN) await psRun(RECYCLE_PS, { ARES_PATH: from }, 30_000);
    else fs.rmSync(from, { recursive: true, force: true });
    log(`🗑 Savatga tashlandi: ${from}`);
    return { deleted: from, recycled: WIN };
  },
};


// ---------------------------------------------------------------- quvvat (o'chirish/qayta yoqish/uyqu) 1.5.3
const powerActions = {
  async power({ action, delay }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const a = String(action || "shutdown").toLowerCase();
    const sec = Math.max(0, Math.min(3600, Number(delay) || 0));
    const titles = { shutdown: "o'chirilmoqda", restart: "qayta yoqilmoqda", sleep: "uyqu rejimiga o'tmoqda", logoff: "hisobdan chiqmoqda", cancel: "bekor qilindi" };
    if (!titles[a]) throw new Error("action: shutdown | restart | sleep | logoff | cancel");
    if (DRY) return { action: a, delay: sec, dry: true };
    log(`⏻ Kompyuter ${titles[a]}${sec ? ` (${sec} s dan keyin)` : ""}…`);
    if (a === "cancel") await run("shutdown.exe", ["/a"], false, true).catch(() => {});
    else if (a === "logoff") await run("shutdown.exe", ["/l"], false, true);
    else if (a === "sleep") {
      // uyquga: avval kutilayotgan o'chirishni bekor qilib, so'ng uxlatamiz (hibernate emas)
      await run("shutdown.exe", ["/a"], false, true).catch(() => {});
      await run("rundll32.exe", ["powrprof.dll,SetSuspendState", "0,1,0"], false, true);
    } else await run("shutdown.exe", [a === "restart" ? "/r" : "/s", "/t", String(sec), "/c", "ARES"], false, true);
    return { action: a, delay: sec, note: a === "shutdown" && !sec ? "Kompyuter hoziroq o'chadi" : titles[a] };
  },
};


// ---------------------------------------------------------------- qo'shimcha: dastur o'rnatish, jarayon, qidiruv, qulaylik (1.5.5)
function exec(cmd, args, timeout = 60_000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out, errOut) =>
      resolve({ code: err && typeof err.code === "number" ? err.code : err ? 1 : 0, out: (String(out || "") + String(errOut || "")).trim(), missing: !!(err && err.code === "ENOENT") })
    );
  });
}
function psSpawn(script) {
  // kutmasdan ishga tushirish (MessageBox kabi bloklovchi narsalar uchun)
  const enc = Buffer.from(script, "utf16le").toString("base64");
  const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc], { detached: true, stdio: "ignore", windowsHide: true });
  p.on("error", () => {});
  p.unref();
}

// winget: ishonchli yo'l topish, toza o'qish, jadvalni ustun chegaralari bo'yicha ajratish
let _wingetPath;
function wingetExe() {
  if (_wingetPath !== undefined) return _wingetPath;
  _wingetPath = null;
  try {
    execFileSync("winget.exe", ["--version"], { timeout: 10_000, windowsHide: true });
    _wingetPath = "winget.exe";
    return _wingetPath;
  } catch {}
  const alias = path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WindowsApps", "winget.exe");
  if (alias && fs.existsSync(alias)) {
    _wingetPath = alias;
    return _wingetPath;
  }
  try {
    const base = path.join(process.env.ProgramFiles || "C:\\Program Files", "WindowsApps");
    const pkg = fs.readdirSync(base).filter((d) => /^Microsoft\.DesktopAppInstaller_.*_x64_/i.test(d)).sort().pop();
    if (pkg) {
      const p = path.join(base, pkg, "winget.exe");
      if (fs.existsSync(p)) _wingetPath = p;
    }
  } catch {}
  return _wingetPath;
}
function wingetRun(args, timeout = 90_000) {
  const exe = wingetExe();
  if (!exe) return Promise.resolve({ code: -1, out: "", missing: true });
  return exec(exe, args, timeout);
}
// progress/ANSI/CR belgilarini tozalash
function clean(s) {
  return String(s || "")
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/\x1b[()][AB012]/g, "")
    .replace(/[\x08]/g, "")
    .split(/\n/)
    .map((l) => {
      const parts = l.split(/\r/); // progress qayta chizilishini oxirgi holatiga keltiramiz
      return parts[parts.length - 1].replace(/[ \t]+$/, "");
    })
    .join("\n");
}
// winget jadvalini ajratish (ustun chegaralari "----" qatoridan — til/mahalliylashtirishdan mustaqil)
function parseWingetTable(out) {
  const lines = clean(out).split("\n");
  let si = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/-{5,}/.test(lines[i]) && /^[\s-]+$/.test(lines[i])) {
      si = i;
      break;
    }
  }
  if (si < 1) return [];
  const header = lines[si - 1]; // ustun boshlanish joylari — sarlavhadagi 2+ bo'shliqdan (tilga bog'liq emas)
  const cols = [0];
  for (let i = 2; i < header.length; i++) if (header[i] !== " " && header[i - 1] === " " && header[i - 2] === " ") cols.push(i);
  if (cols.length < 2) return [];
  const cell = (l, a, b) => (l.slice(a, b == null ? l.length : b) || "").trim();
  const rows = [];
  for (const l of lines.slice(si + 1)) {
    if (!l.trim() || /^[\s-]*-{3,}/.test(l)) continue;
    const name = cell(l, cols[0], cols[1]);
    const id = cell(l, cols[1], cols[2]);
    const version = cols[2] != null ? cell(l, cols[2], cols[3]) : "";
    if (id && /^[A-Za-z0-9][A-Za-z0-9._+-]{1,118}[A-Za-z0-9]$/.test(id) && (id.includes(".") || /^[vV]?\d/.test(version))) rows.push({ name: name || id, id, version });
  }
  return rows;
}
// nomni aniq paketga aylantirish: aniq mos → bitta → bir nechta bo'lsa tanlov
async function wingetFind(q) {
  const r = await wingetRun(["search", q, "--accept-source-agreements", "--source", "winget"], 70_000);
  if (r.missing) return { id: null };
  const rows = parseWingetTable(r.out);
  if (!rows.length) return { id: null };
  const ql = q.toLowerCase();
  const exact = rows.find((x) => x.id.toLowerCase() === ql) || rows.find((x) => x.name.toLowerCase() === ql);
  if (exact) return { id: exact.id, name: exact.name };
  if (rows.length === 1) return { id: rows[0].id, name: rows[0].name };
  const strong = rows.filter((x) => x.name.toLowerCase().startsWith(ql) || x.id.toLowerCase().split(".").includes(ql));
  if (strong.length === 1) return { id: strong[0].id, name: strong[0].name };
  return { ambiguous: true, choices: rows.slice(0, 6) };
}

const PROTECTED_PROC = /^(system|idle|csrss|wininit|winlogon|services|lsass|smss|dwm|fontdrvhost|registry|memcompression|memory compression|svchost|ares-agent|node)$/i;
const PROC_LIST_PS = String.raw`
$ErrorActionPreference='SilentlyContinue'
$apps = Get-Process | Where-Object { $_.MainWindowTitle } | Sort-Object WorkingSet64 -Descending | Select-Object -First 25 | ForEach-Object { [ordered]@{ name=$_.ProcessName; pid=$_.Id; mb=[int]($_.WorkingSet64/1MB); title=$_.MainWindowTitle.Substring(0,[math]::Min(70,$_.MainWindowTitle.Length)) } }
$top  = Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 15 | ForEach-Object { [ordered]@{ name=$_.ProcessName; pid=$_.Id; mb=[int]($_.WorkingSet64/1MB) } }
[Console]::OutputEncoding=[Text.Encoding]::UTF8
@{ windows=@($apps); top=@($top) } | ConvertTo-Json -Depth 4 -Compress`;

const MEDIA_VK = { volup: 0xAF, voldown: 0xAE, mute: 0xAD, playpause: 0xB3, play: 0xB3, pause: 0xB3, next: 0xB0, prev: 0xB1, stop: 0xB2 };

const extraActions = {
  // ---- winget: dastur o'rnatish/o'chirish/qidirish/yangilash (ishonchli)
  async app_search({ query }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const q = String(query || "").trim();
    if (!q) throw new Error("Nimani qidiray?");
    if (DRY) return { query: q, dry: true };
    const r = await wingetRun(["search", q, "--accept-source-agreements", "--source", "winget"], 70_000);
    if (r.missing) throw new Error("winget yo'q (Windows eski bo'lishi mumkin). App Installer'ni Microsoft Store'dan o'rnating.");
    return { query: q, results: parseWingetTable(r.out).slice(0, 15) };
  },
  async app_install({ name, id }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (!wingetExe()) throw new Error("winget yo'q — App Installer'ni Microsoft Store'dan o'rnating.");
    let pkgId = id ? String(id).trim() : null;
    let label = pkgId;
    if (!pkgId) {
      const q = String(name || "").trim();
      if (!q) throw new Error("Qaysi dastur?");
      const f = await wingetFind(q);
      if (f.ambiguous) return { ambiguous: true, query: q, choices: f.choices };
      if (!f.id) throw new Error(`«${q}» nomli dastur topilmadi. Boshqacha nom bilan sinab ko'ring.`);
      pkgId = f.id;
      label = `${f.name} (${f.id})`;
    }
    if (DRY) return { install: pkgId, dry: true };
    log(`📥 O'rnatilmoqda: ${label || pkgId}…`);
    const r = await wingetRun(
      ["install", "--id", pkgId, "-e", "--accept-package-agreements", "--accept-source-agreements", "--source", "winget", "--silent", "--disable-interactivity"],
      15 * 60_000
    );
    const out = clean(r.out);
    const okT = /successfully installed|already installed|muvaffaqiyat/i.test(out);
    if (r.code !== 0 && !okT) {
      if (/no package found|no applicable|topilmadi/i.test(out)) throw new Error(`«${label || pkgId}» topilmadi.`);
      if (/elevat|administrator|requires elevation|0x80073CF|0x80073D01/i.test(out) || r.code === 1603)
        throw new Error(`«${label || pkgId}»: administrator ruxsati kerak — kompyuterda chiqqan oynada «Ha» bosing.`);
      if (/hash|mismatch|download/i.test(out)) throw new Error(`«${label || pkgId}»: yuklab bo'lmadi (internet yoki manba muammosi).`);
      throw new Error(`O'rnatilmadi: ${out.split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 200)}`);
    }
    const already = /already installed/i.test(out);
    const reboot = /restart|reboot|qayta ishga tushir/i.test(out);
    log(`📥 ${already ? "Allaqachon bor" : "O'rnatildi"}: ${label || pkgId}`);
    return { installed: label || pkgId, id: pkgId, note: already ? "Allaqachon o'rnatilgan edi" : reboot ? "O'rnatildi — kompyuterni qayta ishga tushirish kerak" : "O'rnatildi" };
  },
  async app_uninstall({ name, id }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (!wingetExe()) throw new Error("winget yo'q.");
    const target = id ? ["--id", String(id).trim(), "-e"] : [String(name || "").trim()];
    if (!target[0]) throw new Error("Qaysi dastur?");
    if (DRY) return { uninstall: id || name, dry: true };
    log(`🗑 O'chirilmoqda: ${id || name}…`);
    const r = await wingetRun(["uninstall", ...target, "--accept-source-agreements", "--silent", "--disable-interactivity"], 10 * 60_000);
    const out = clean(r.out);
    if (r.code !== 0 && !/successfully|muvaffaqiyat/i.test(out)) {
      if (/no installed package|no package found|topilmadi/i.test(out)) throw new Error(`«${id || name}» o'rnatilmagan (topilmadi).`);
      if (/multiple/i.test(out)) throw new Error(`«${id || name}» bir nechta dasturga mos keldi — aniq id bering (pc_app_list bilan toping).`);
      if (/elevat|administrator|0x80073CF/i.test(out)) throw new Error(`«${id || name}»: administrator ruxsati kerak — kompyuterdagi oynada «Ha» bosing.`);
      throw new Error(`O'chirilmadi: ${out.split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 200)}`);
    }
    return { uninstalled: id || name };
  },
  // O'rnatilgan dasturlar ro'yxati (ixtiyoriy qidiruv bilan)
  async app_list({ query }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (!wingetExe()) throw new Error("winget yo'q.");
    if (DRY) return { dry: true };
    const args = ["list", "--accept-source-agreements"];
    if (String(query || "").trim()) args.push(String(query).trim());
    const r = await wingetRun(args, 90_000);
    let rows = parseWingetTable(r.out);
    if (String(query || "").trim()) {
      const ql = String(query).trim().toLowerCase();
      rows = rows.filter((x) => x.name.toLowerCase().includes(ql) || x.id.toLowerCase().includes(ql));
    }
    return { count: rows.length, results: rows.slice(0, 60) };
  },
  // Yangilanish bor dasturlar, bittasini yoki hammasini yangilash
  async app_upgrade({ id, name, all }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (!wingetExe()) throw new Error("winget yo'q.");
    if (DRY) return { dry: true, all: !!all };
    if (all) {
      log("⬆️ Barcha dasturlar yangilanmoqda…");
      const r = await wingetRun(["upgrade", "--all", "--accept-package-agreements", "--accept-source-agreements", "--silent", "--disable-interactivity"], 30 * 60_000);
      return { upgraded: "all", note: clean(r.out).split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 200) || "Tayyor" };
    }
    if (id || name) {
      const target = id ? ["--id", String(id).trim(), "-e"] : [String(name).trim()];
      log(`⬆️ Yangilanmoqda: ${id || name}…`);
      const r = await wingetRun(["upgrade", ...target, "--accept-package-agreements", "--accept-source-agreements", "--silent", "--disable-interactivity"], 15 * 60_000);
      const out = clean(r.out);
      if (r.code !== 0 && !/successfully|no applicable|already|muvaffaqiyat/i.test(out)) throw new Error(`Yangilanmadi: ${out.split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 200)}`);
      return { upgraded: id || name, note: /no applicable|already/i.test(out) ? "Allaqachon eng yangi" : "Yangilandi" };
    }
    // ro'yxat: qaysi dasturlarga yangilanish bor
    const r = await wingetRun(["upgrade", "--accept-source-agreements"], 90_000);
    return { available: parseWingetTable(r.out).slice(0, 40) };
  },
  // ---- jarayonlar
  async proc_list() {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (DRY) return { dry: true };
    const raw = await psRun(PROC_LIST_PS, {}, 30_000);
    const i = raw.indexOf("{");
    try {
      return JSON.parse(raw.slice(i));
    } catch {
      throw new Error("Jarayonlarni o'qib bo'lmadi");
    }
  },
  async proc_kill({ name, pid }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (pid) {
      if (DRY) return { killed: pid, dry: true };
      const r = await exec("taskkill", ["/PID", String(pid), "/T", "/F"], 15_000);
      if (r.code !== 0) throw new Error(r.out.slice(0, 150) || "Yopib bo'lmadi");
      log(`✖️ Jarayon yopildi: PID ${pid}`);
      return { killed: `PID ${pid}` };
    }
    const nm = String(name || "").trim().replace(/\.exe$/i, "");
    if (!nm) throw new Error("Qaysi dasturni yopay?");
    if (PROTECTED_PROC.test(nm)) throw new Error(`«${nm}» — tizim jarayoni, yopib bo'lmaydi`);
    if (DRY) return { killed: nm, dry: true };
    const r = await exec("taskkill", ["/IM", `${nm}.exe`, "/T", "/F"], 15_000);
    if (r.code !== 0) throw new Error(/not found|topilmadi/i.test(r.out) ? `«${nm}» ishlamayapti` : r.out.slice(0, 150));
    log(`✖️ Dastur yopildi: ${nm}`);
    return { killed: nm };
  },
  // ---- fayl qidirish (faqat o'qiydi, foydalanuvchi papkalari)
  async file_search({ query, root, limit }) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) throw new Error("Nimani qidiray?");
    const n = Math.max(1, Math.min(Number(limit) || 40, 100));
    let roots = [];
    if (root) roots = [await resolveUserPath(root, true)];
    else {
      roots = (await allowedRoots()).filter((d) => fs.existsSync(d));
      if (!roots.length) throw new Error("Ruxsat berilgan papka yo'q");
    }
    roots = [...new Set(roots)];
    const out = [];
    const t0 = Date.now();
    const skip = /^(node_modules|\.git|AppData|\$Recycle|Windows|Program Files)$/i;
    const walk = (dir, depth) => {
      if (out.length >= n || Date.now() - t0 > 20_000 || depth > 8) return;
      let items;
      try {
        items = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const it of items) {
        if (out.length >= n || Date.now() - t0 > 20_000) return;
        if (it.name.startsWith(".") || skip.test(it.name)) continue;
        const full = require("node:path").join(dir, it.name);
        if (it.name.toLowerCase().includes(q)) {
          try {
            const st = fs.statSync(full);
            out.push({ name: it.name, path: full, dir: it.isDirectory(), size: it.isDirectory() ? 0 : st.size, modified: st.mtime.toISOString() });
          } catch {}
        }
        if (it.isDirectory()) walk(full, depth + 1);
      }
    };
    for (const r of roots) walk(r, 0);
    return { query: q, roots, count: out.length, results: out.slice(0, n) };
  },
  // ---- qulayliklar
  async message({ text, title }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const t = String(text || "").slice(0, 1000);
    if (!t) throw new Error("Qanday xabar?");
    if (DRY) return { shown: t, dry: true };
    const ttl = String(title || "ARES").slice(0, 80).replace(/'/g, "''");
    const body = t.replace(/'/g, "''");
    psSpawn(`Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${body}','${ttl}') | Out-Null`);
    log(`💬 Ekranga xabar chiqarildi`);
    return { shown: t };
  },
  async clipboard_get() {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (DRY) return { text: "", dry: true };
    const t = await psRun("Get-Clipboard -Raw", {}, 15_000);
    return { text: String(t).slice(0, 4000) };
  },
  async clipboard_set({ text }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const t = String(text || "");
    if (!t) throw new Error("Nimani nusxalay?");
    if (DRY) return { set: true, dry: true };
    await psRun("Set-Clipboard -Value ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:ARES_TEXT)))", { ARES_TEXT: Buffer.from(t, "utf8").toString("base64") }, 15_000);
    return { set: true, length: t.length };
  },
  async media({ action, times }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const vk = MEDIA_VK[String(action || "").toLowerCase()];
    if (vk == null) throw new Error("action: volup | voldown | mute | playpause | next | prev | stop");
    if (DRY) return { action, dry: true };
    const rep = /vol(up|down)/i.test(action) ? Math.max(1, Math.min(Number(times) || 4, 10)) : 1;
    const ps = `$s='[DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, int e);'; Add-Type -MemberDefinition $s -Name K -Namespace W; 1..${rep} | ForEach-Object { [W.K]::keybd_event(${vk},0,0,0); [W.K]::keybd_event(${vk},0,2,0); Start-Sleep -Milliseconds 40 }`;
    await psRun(ps, {}, 15_000);
    return { action, times: rep };
  },
};


// ---------------------------------------------------------------- admin rejim amallari
const adminActions = {
  async admin_status() {
    if (!WIN) return { admin: false, task: false, platform: "boshqa" };
    return { admin: isAdmin(), task: hasAdminTask() };
  },
  async admin_enable() {
    if (!WIN || !IS_EXE) throw new Error("Faqat o'rnatilgan Windows agentida");
    if (DRY) return { dry: true };
    const exe = installCopy();
    if (isAdmin()) {
      createAdminTask(exe);
      try {
        regDel();
      } catch {}
      try {
        writeConf({ ...(conf || readConf() || {}), autostart: true, admin: true });
      } catch {}
      log("🛡 Admin rejim yoqildi (scheduled task).");
      return { enabled: true, admin: true, restart: false };
    }
    // admin emas — elevated nusxani UAC bilan ishga tushiramiz. Natijani KUTMAYMIZ (CLIXML/xato qaytmasin),
    // chunki Start-Process -Verb RunAs UAC javobini kutib bloklaydi. Egasi «Ha» bossa — task yaratiladi.
    psSpawn(`Start-Process -FilePath '${exe.replace(/'/g, "''")}' -ArgumentList '--mkadmintask' -Verb RunAs`);
    log("🛡 Admin rejim uchun UAC so'raldi.");
    return { prompted: true, note: "Kompyuterda «Ha / Да» bosing, so'ng kompyuterni qayta ishga tushiring. Tekshirish: /admin" };
  },
  async admin_disable() {
    if (!WIN) throw new Error("Faqat Windows'da");
    if (DRY) return { dry: true };
    removeAdminTask();
    try {
      if (fs.existsSync(autoExe())) regSet(autoExe());
    } catch {}
    try {
      writeConf({ ...(conf || readConf() || {}), admin: false });
    } catch {}
    log("🛡 Admin rejim o'chirildi.");
    return { disabled: true };
  },
};

let conf = null;
let lastShot = null;
// ---------------------------------------------------------------- sichqoncha va klaviatura (1.8.0)
// Bosishdan oldin nishon tekshiriladi: qaysi dastur, qanday tugma, parol maydonimi. Koordinata — oxirgi skrinshotdagi piksel.
const INPUT_HEAD = String.raw`
$ErrorActionPreference='Stop'
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f,int x,int y,int d,int e); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p); [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(System.Drawing.Point p); [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h,int m,IntPtr w,IntPtr l); [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,System.Text.StringBuilder s,int n); [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a,uint b,bool f); [DllImport("user32.dll")] public static extern IntPtr GetFocus(); [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();' -ReferencedAssemblies System.Drawing
[void][W.U]::SetProcessDPIAware()
Add-Type -AssemblyName System.Windows.Forms,UIAutomationClient,UIAutomationTypes,WindowsBase
$v=[System.Windows.Forms.SystemInformation]::VirtualScreen
function Pt($fx,$fy){ @([int]($v.Left+[double]::Parse($fx,[Globalization.CultureInfo]::InvariantCulture)*$v.Width),[int]($v.Top+[double]::Parse($fy,[Globalization.CultureInfo]::InvariantCulture)*$v.Height)) }
# eski uslubdagi parol maydonini UIAutomation har doim tanimaydi — oynaning o'zidan so'raymiz (EM_GETPASSWORDCHAR)
function Secret($h){ if($h -eq [IntPtr]::Zero){ return $false }; $c=New-Object Text.StringBuilder 200; [void][W.U]::GetClassName($h,$c,200); ($c.ToString() -match 'edit') -and ([W.U]::SendMessage($h,0xD2,[IntPtr]::Zero,[IntPtr]::Zero) -ne [IntPtr]::Zero) }
function Who($el){
  $o=@{name='';type='';password=$false;proc='';title='';value=''}
  if($el){ try{ $c=$el.Current; $o.name=[string]$c.Name; $o.type=[string]$c.ControlType.ProgrammaticName; $o.password=[bool]$c.IsPassword; $p=Get-Process -Id $c.ProcessId; $o.proc=$p.ProcessName; $o.title=[string]$p.MainWindowTitle }catch{} }
  $o
}
`;
const PROBE_PS = INPUT_HEAD + String.raw`
$el=$null
if($env:ARES_FX){ $p=Pt $env:ARES_FX $env:ARES_FY; try{ $el=[System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point $p[0],$p[1])) }catch{} }
else {
  try{ $el=[System.Windows.Automation.AutomationElement]::FocusedElement }catch{}
}
$o=Who $el
if($env:ARES_FX){ $h=[W.U]::WindowFromPoint((New-Object System.Drawing.Point $p[0],$p[1])) }
else { $x=[uint32]0; $th=[W.U]::GetWindowThreadProcessId([W.U]::GetForegroundWindow(),[ref]$x); $me=[W.U]::GetCurrentThreadId(); [void][W.U]::AttachThreadInput($me,$th,$true); $h=[W.U]::GetFocus(); [void][W.U]::AttachThreadInput($me,$th,$false) }
if(Secret $h){ $o.password=$true }
if(-not $o.proc){ $id=[uint32]0; [void][W.U]::GetWindowThreadProcessId([W.U]::GetForegroundWindow(),[ref]$id); try{ $q=Get-Process -Id $id; $o.proc=$q.ProcessName; $o.title=[string]$q.MainWindowTitle }catch{} }
$j=$o|ConvertTo-Json -Compress
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($j))`;
const MOUSE_PS = INPUT_HEAD + String.raw`
$p=Pt $env:ARES_FX $env:ARES_FY
[void][W.U]::SetCursorPos($p[0],$p[1]); Start-Sleep -Milliseconds 60
$d,$u = switch($env:ARES_BTN){ 'right'{8,16} 'middle'{32,64} default{2,4} }
switch($env:ARES_ACT){
 'move' {}
 'scroll' { [W.U]::mouse_event(0x800,0,0,[int]$env:ARES_N,0) }
 'drag' { [W.U]::mouse_event($d,0,0,0,0); $q=Pt $env:ARES_TX $env:ARES_TY; 1..12|%{ [void][W.U]::SetCursorPos([int]($p[0]+($q[0]-$p[0])*$_/12),[int]($p[1]+($q[1]-$p[1])*$_/12)); Start-Sleep -Milliseconds 15 }; [W.U]::mouse_event($u,0,0,0,0) }
 default { 1..[int]$env:ARES_N|%{ [W.U]::mouse_event($d,0,0,0,0); Start-Sleep -Milliseconds 25; [W.U]::mouse_event($u,0,0,0,0); Start-Sleep -Milliseconds 60 } }
}
Write-Output OK`;
const KEYS_PS = INPUT_HEAD + String.raw`
$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:ARES_KEYS))
[System.Windows.Forms.SendKeys]::SendWait($t)
Write-Output OK`;
const COMBO = { enter: "{ENTER}", tab: "{TAB}", esc: "{ESC}", escape: "{ESC}", backspace: "{BACKSPACE}", delete: "{DELETE}", home: "{HOME}", end: "{END}", pageup: "{PGUP}", pagedown: "{PGDN}", up: "{UP}", down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}", space: " ", insert: "{INSERT}" };
for (let i = 1; i <= 12; i++) COMBO["f" + i] = `{F${i}}`;
/** "ctrl+s" → "^s". Win tugmasi yo'q: u orqali buyruq oynasi ochiladi */
function comboOf(k) {
  const parts = String(k || "").toLowerCase().replace(/\s+/g, "").split("+").filter(Boolean);
  const last = parts.pop();
  let pre = "";
  for (const m of parts) {
    if (m === "ctrl") pre += "^";
    else if (m === "alt") pre += "%";
    else if (m === "shift") pre += "+";
    else throw new Error(`Bu birikma ishlatilmaydi: ${k}`);
  }
  const key = COMBO[last] || (/^[a-z0-9]$/.test(last || "") ? last : null);
  if (!key) throw new Error(`Noma'lum tugma: ${k}`);
  return pre + key;
}
const frac = (x, y) => {
  if (!lastShot || !lastShot.w) throw new Error("Avval skrinshot oling (pc_screenshot): koordinata shundan olinadi");
  if (!(x >= 0 && y >= 0 && x <= lastShot.w && y <= lastShot.h)) throw new Error(`Koordinata ekrandan tashqarida (${lastShot.w}×${lastShot.h})`);
  return [String((x + 0.5) / lastShot.w), String((y + 0.5) / lastShot.h)];
};
const probe = async (env) => JSON.parse(Buffer.from(await psRun(PROBE_PS, env, 20_000), "base64").toString("utf8"));
function checkTarget(t) {
  if (t.password) throw new Error("Parol maydoniga ARES tegmaydi, uni o'zingiz to'ldiring");
  if (NEVER_APP.test(t.title || "") && !/^(chrome|msedge|firefox|explorer)$/i.test(t.proc)) throw new Error("Bu oynaga ARES tegmaydi (parol, bank yoki buyruq oynasi)");
  if (t.proc) checkApp(t.proc);
  return t;
}
const inputActions = {
  async probe({ x, y }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const [fx, fy] = x === undefined ? [] : frac(Number(x), Number(y));
    return checkTarget(await probe(fx ? { ARES_FX: fx, ARES_FY: fy } : {}));
  },
  async mouse({ x, y, act, button, count, scroll, to_x, to_y, proc }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const [fx, fy] = frac(Number(x), Number(y));
    const t = checkTarget(await probe({ ARES_FX: fx, ARES_FY: fy }));
    if (proc && t.proc !== proc) throw new Error("Ekran o'zgardi: bosilmadi. Qaytadan skrinshot oling");
    const env = { ARES_FX: fx, ARES_FY: fy, ARES_ACT: String(act || "click"), ARES_BTN: String(button || "left"), ARES_N: String(act === "scroll" ? Math.max(-20, Math.min(20, Number(scroll) || -3)) * 120 : Math.max(1, Math.min(3, Number(count) || 1))) };
    if (act === "drag") {
      const [tx, ty] = frac(Number(to_x), Number(to_y));
      Object.assign(env, { ARES_TX: tx, ARES_TY: ty });
    }
    await psRun(MOUSE_PS, env, 20_000);
    log(`🖱 ${act || "click"} (${x}, ${y}) — ${t.proc}`);
    return { done: true, target: t };
  },
  async keys({ text, combo, proc }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const t = checkTarget(await probe({}));
    if (proc && t.proc !== proc) throw new Error("Oyna o'zgardi: yozilmadi. Qaytadan skrinshot oling");
    const send = combo ? comboOf(combo) : String(text || "").slice(0, 3000).replace(/[+^%~(){}\[\]]/g, "{$&}").replace(/\r?\n/g, "+{ENTER}").replace(/\t/g, "{TAB}");
    if (!send) throw new Error("Nima yozay?");
    await psRun(KEYS_PS, { ARES_KEYS: Buffer.from(send, "utf8").toString("base64") }, 60_000);
    log(`⌨️ ${combo ? combo : `${String(text).length} belgi`} — ${t.proc}`);
    return { done: true, target: t };
  },
  // Fayl → serverga (egasiga botda yuborish uchun)
  async file_get({ path: p }) {
    const x = await resolveUserPath(p, true);
    const st = fs.statSync(x);
    if (!st.isFile()) throw new Error("Bu papka, fayl emas");
    if (st.size > 28 * 1024 * 1024) throw new Error(`Fayl juda katta: ${Math.round(st.size / 1048576)} MB (28 MB gacha)`);
    if (/(^|[\\/])(\.env.*|id_(rsa|ed25519|ecdsa).*|wallet\.dat|login data|cookies|web data)$|\.(kdbx?|pem|key|pfx|p12|ppk)$/i.test(x)) throw new Error("Bu maxfiy fayl (kalit yoki parol), yuborilmaydi");
    log(`📤 Fayl yuborildi: ${x}`);
    return { name: path.basename(x), path: x, size: st.size, data: fs.readFileSync(x).toString("base64") };
  },
  // Start menyusidagi istalgan ilova (nomi bo'yicha)
  async app_start({ name }) {
    if (!WIN) throw new Error("Faqat Windows'da");
    const raw = await psRun("[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((@(Get-StartApps|Select-Object Name,AppID)|ConvertTo-Json -Compress)))", {}, 30_000);
    const list = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    const q = String(name || "").toLowerCase().trim();
    const hit = list.find((a) => a.Name.toLowerCase() === q) || list.filter((a) => a.Name.toLowerCase().includes(q)).sort((a, b) => a.Name.length - b.Name.length)[0];
    if (!q || !hit) throw new Error(`«${name}» o'rnatilgan ilovalar ichida topilmadi`);
    checkApp(hit.Name);
    if (NEVER_APP.test(hit.AppID)) throw new Error(`«${hit.Name}» ga ARES tegmaydi`);
    await run("explorer.exe", ["shell:AppsFolder\\" + hit.AppID], false, false);
    log(`🚀 Ilova ochildi: ${hit.Name}`);
    return { opened: hit.Name };
  },
};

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
      checkApp(target);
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
      await checkFolder(path.resolve(p));
      if (!fs.existsSync(p)) throw new Error(`Topilmadi: ${p}`);
      if (fs.statSync(p).isDirectory()) await (WIN ? run("explorer.exe", [p], false, false) : openWithDefault(p));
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
    lastShot = { w: w || 0, h: h || 0 };
    return { mime: "image/jpeg", data: data.toString("base64"), width: w || 0, height: h || 0 };
  },

  async list({ path: p }) {
    let dir = expand(p || "desktop");
    const kf = await knownFolder(dir);
    if (kf) dir = kf;
    await checkFolder(path.resolve(dir));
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
    // ARES yasagan fayllar — «Hujjatlar\AI ishlar» (egasining tanlovi). Mavjud fayl hech qachon ustidan yozilmaydi.
    const docs = (await knownFolder("documents").catch(() => null)) || path.join(HOME, "Documents");
    const dir = path.join(docs, "AI ishlar");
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

Object.assign(actions, inputActions, browserActions, tgActions, wordActions, diagActions, fileActions, powerActions, extraActions, adminActions, activateActions, wallpaperActions);

// ---------------------------------------------------------------- avtomatik yangilanish
const UPDATE_URL = process.env.ARES_UPDATE_URL || "https://github.com/asadbek2424/rentagift/releases/download/pc-agent/version.json";
// Yangilanish imzosi (ed25519, SPKI DER base64). version.json shu kalit bilan imzolanadi.
// Private key faqat egasida (GitHub secret ARES_UPDATE_PRIVKEY) — repo buzilsa ham kod push qilib bo'lmaydi.
// Bo'sh qoldirilsa imzo tekshirilmaydi (faqat sinov uchun).
const UPDATE_PUBKEY = "MCowBQYDK2VwAyEAoI+1dTpMOc45hoeR8aU/+4h+uTnP0kPNoC3cIw25gX8=";
/** version.json ni ed25519 imzo bilan tekshiradi. Imzo yo'q yoki noto'g'ri bo'lsa — yangilanish bekor qilinadi. */
function verifyUpdateSig(v) {
  if (!UPDATE_PUBKEY) return; // kalit o'rnatilmagan — tekshiruvsiz (sinov rejimi)
  if (!v || typeof v.sig !== "string" || !v.sig) throw new Error("Yangilanish imzosi yo'q — bekor qilindi (xavfsizlik)");
  const f = (x) => (x === undefined || x === null ? "" : String(x));
  const msg = Buffer.from(["ARES-UPDATE-v1", f(v.version), f(v.sha256), f(v.size), f(v.code_sha256), f(v.runtime_version), f(v.url), f(v.code_url)].join("\n"), "utf8");
  let ok = false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(UPDATE_PUBKEY, "base64"), format: "der", type: "spki" });
    ok = crypto.verify(null, msg, key, Buffer.from(v.sig, "base64"));
  } catch { ok = false; }
  if (!ok) throw new Error("Yangilanish imzosi noto'g'ri — bekor qilindi (xavfsizlik)");
}
const vnum = (v) => String(v || "0").split(".").reduce((a, x) => a * 1000 + (Number(x) || 0), 0);
let updating = false;
/** Yangi versiya bo'lsa: yuklash → tekshirish → almashtirish → qayta ishga tushish. */
async function checkUpdate(reason = "tekshiruv") {
  if (updating) return { current: VERSION, status: "yangilanmoqda" };
  if (!IS_EXE) return { current: VERSION, status: "exe emas (sinov rejimi)" };
  updating = true;
  try {
    const r = await fetch(UPDATE_URL, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`version.json: ${r.status}`);
    const v = JSON.parse((await r.text()).replace(/^\uFEFF/, ""));
    if (!v || !v.version || vnum(v.version) <= vnum(VERSION)) return { current: VERSION, latest: v && v.version, status: "eng yangi versiya" };
    verifyUpdateSig(v); // imzo noto'g'ri bo'lsa — bu yerda to'xtaydi, hech narsa yuklanmaydi
    // faqat version.json turgan joyning o'zidan (shu repo, shu reliz) — boshqa manzildan yuklanmaydi
    const base = UPDATE_URL.slice(0, UPDATE_URL.lastIndexOf("/") + 1);
    // KOD-FAQAT yangilanish: exe (runtime) yetarli bo'lsa — faqat kichik kod faylini yuklaymiz (87 MB emas)
    const exeRuntime = Number(process.env.ARES_RUNTIME || RUNTIME) || 0;
    const needRuntime = v.runtime_version && Number(v.runtime_version) > exeRuntime;
    if (v.code_url && /^[a-f0-9]{64}$/.test(String(v.code_sha256)) && !needRuntime) {
      if (!String(v.code_url).startsWith(base) || /[?#]|\.\./.test(String(v.code_url).slice(base.length))) throw new Error("Noto'g'ri kod manzili");
      log(`⬆️ Yangi kod ${v.version} (hozirgi ${VERSION}) — yuklanmoqda… (${reason}, kichik)`);
      const cd = await fetch(v.code_url, { signal: AbortSignal.timeout(2 * 60000) });
      if (!cd.ok) throw new Error(`Kod yuklab bo'lmadi: ${cd.status}`);
      const cbuf = Buffer.from(await cd.arrayBuffer());
      if (crypto.createHash("sha256").update(cbuf).digest("hex") !== String(v.code_sha256)) throw new Error("Kod buzilgan (SHA mos emas)");
      // sintaksisni tekshiramiz — buzuq kod saqlanmasin
      try {
        new (require("node:vm").Script)(cbuf.toString("utf8"), { filename: "agent.cjs" });
      } catch (e) {
        throw new Error("Yangi kod sintaksis xatosi: " + e.message);
      }
      fs.mkdirSync(CODE_DIR, { recursive: true });
      fs.writeFileSync(CODE_FILE, cbuf);
      fs.writeFileSync(CODE_META, JSON.stringify({ version: v.version, sha256: v.code_sha256, runtime: exeRuntime }));
      clearCodeTries();
      log(`✓ Kod ${v.version} saqlandi — qayta ishga tushyapman… (kichik yangilanish)`);
      const t = WIN && IS_EXE && fs.existsSync(autoExe()) ? autoExe() : process.execPath;
      const ch = spawn(t, ["--hidden", "--bg", "--wait-pid", String(process.pid)], { detached: true, stdio: "ignore", windowsHide: true });
      ch.unref();
      setTimeout(() => process.exit(0), 1500);
      return { current: VERSION, latest: v.version, status: "yangilandi (kod) — qayta ishga tushmoqda" };
    }
    if (!String(v.url).startsWith(base) || /[?#]|\.\./.test(String(v.url).slice(base.length))) throw new Error("Noto'g'ri yuklash manzili");
    if (!/^[a-f0-9]{64}$/.test(String(v.sha256))) throw new Error("SHA-256 yo'q");
    log(`⬆️ Yangi versiya ${v.version} (hozirgi ${VERSION}) — to'liq yuklanmoqda (87 MB)… (${reason})`);
    const d = await fetch(v.url, { signal: AbortSignal.timeout(10 * 60000) });
    if (!d.ok) throw new Error(`Yuklab bo'lmadi: ${d.status}`);
    const buf = Buffer.from(await d.arrayBuffer());
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    if (sha !== v.sha256) throw new Error("Fayl buzilgan (SHA-256 mos emas) — o'rnatilmadi");
    const cur = process.execPath;
    const next = cur.replace(/\.exe$/i, "") + ".new.exe";
    const old = cur.replace(/\.exe$/i, "") + ".old.exe";
    fs.writeFileSync(next, buf, { mode: 0o755 });
    // yangi dastur ishlashini tekshiramiz (ishlamasa — eskisi qoladi)
    const out = execFileSync(next, ["--version"], { timeout: 30000, windowsHide: true }).toString();
    if (!out.includes(String(v.version))) throw new Error(`Yangi dastur tekshiruvdan o'tmadi: ${out.trim().slice(0, 80)}`);
    try {
      fs.unlinkSync(old);
    } catch {}
    fs.renameSync(cur, old); // Windows ishlayotgan exe'ni qayta nomlashga ruxsat beradi
    fs.renameSync(next, cur);
    // avtomatik ishga tushadigan nusxa boshqa joyda bo'lsa — uni ham yangilaymiz
    try {
      if (WIN && IS_EXE && path.resolve(autoExe()).toLowerCase() !== path.resolve(cur).toLowerCase() && fs.existsSync(autoExe())) {
        fs.copyFileSync(cur, autoExe());
        unblock(autoExe());
      }
    } catch {}
    unblock(cur);
    log(`✓ ${v.version} o'rnatildi — qayta ishga tushyapman…`);
    // yangi versiya doim orqa fonda (oynasiz, savolsiz) ishga tushadi — ulanish allaqachon sozlangan
    const child = spawn(cur, ["--hidden", "--bg", "--after-update", String(process.pid)], { detached: true, stdio: "ignore", windowsHide: true });
    child.unref();
    setTimeout(() => process.exit(0), 1500);
    return { current: VERSION, latest: v.version, status: "yangilandi — qayta ishga tushmoqda" };
  } catch (e) {
    log("Yangilanish:", e.message);
    try {
      fs.unlinkSync(process.execPath.replace(/\.exe$/i, "") + ".new.exe");
    } catch {}
    return { current: VERSION, status: `xato: ${e.message}` };
  } finally {
    updating = false;
  }
}
// Yangilanish agentni qayta ishga tushiradi — bajarilayotgan buyruq bo'lsa, u tugashini kutamiz (aks holda natija yo'qoladi)
let running = 0;
async function whenIdle(maxMs = 15 * 60_000) {
  const t0 = Date.now();
  while (running > 0 && Date.now() - t0 < maxMs) await nap(2000);
  return running === 0;
}
actions.update = async () => {
  // shu "update" buyrug'ining o'zi ham running ichida — shuning uchun 1 dan ko'p bo'lsa kutamiz
  if (running > 1) {
    setTimeout(() => void (async () => (await whenIdle()) && checkUpdate("ARES buyrug'i (kutilgan)"))(), 0);
    return { current: VERSION, status: "buyruq bajarilmoqda — tugagach yangilanadi" };
  }
  return checkUpdate("ARES buyrug'i");
};
actions.version = async () => ({ version: VERSION });

// ---------------------------------------------------------------- server bilan aloqa
let backoff = 2000;
// Ulanish holati (internet bor-yo'qligini bilish uchun) va tarmoqni o'z-o'zini tiklash
let online = false;
let lastHealAt = 0;
async function selfHealNet() {
  if (!WIN || DRY) return;
  if (Date.now() - lastHealAt < 10 * 60_000) return; // 10 daqiqada bir marta
  lastHealAt = Date.now();
  try {
    log("🌐 Serverga ulanib bo'lmayapti — internetni tiklashga urinyapman (DNS/DHCP yangilash)…");
    await psRun("ipconfig /flushdns | Out-Null; ipconfig /renew | Out-Null; Write-Output OK", {}, 60_000);
    log("🌐 Tarmoq yangilandi — qayta ulanishga urinaman.");
  } catch (e) {
    try { log("Tarmoq tiklash:", cleanPsErr(e && e.message)); } catch {}
  }
}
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
  let dead = false; // shu ulanish tashlab ketilgan (qayta ulanish boshlangan)
  let lastRx = Date.now();
  const restart = (why) => {
    if (dead) return;
    dead = true;
    online = false;
    clearInterval(watch);
    log(`${why} — qayta ulanaman…`);
    try {
      ws.close();
    } catch {}
    setTimeout(connect, 1000);
  };
  // Jim uzilish (Wi-Fi almashdi, kompyuter uxlab uyg'ondi, server qayta ishga tushdi): TCP "ochiq" ko'rinadi,
  // lekin hech narsa kelmaydi. Server har 25 soniyada "ping" yuboradi — 80 soniya jimlik bo'lsa qayta ulanamiz.
  let tick = Date.now();
  const watch = setInterval(() => {
    const now = Date.now();
    const slept = now - tick > 60_000; // taymer 60+ soniya kechikdi — kompyuter uxlagan
    tick = now;
    if (slept && ready) return restart("Kompyuter uyg'ondi");
    if (ready && now - lastRx > 80_000) return restart("Server javob bermayapti");
    if (!ready && now - lastRx > 30_000) return restart("Ulanish cho'zildi");
  }, 10_000);
  ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "auth", token: conf.token, info: sysInfo() })));
  ws.addEventListener("message", async (ev) => {
    if (dead) return;
    lastRx = Date.now();
    let m;
    try {
      m = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (m.type === "ping") return;
    if (m.type === "wait") return log("⏳ " + (m.text || "Botda yoki saytda «Ha, meniki» ni bosing — shundan keyin ulanadi."));
    if (m.type === "policy") {
      // egasi tanlagan papka va ilovalar — internet uzilsa ham amal qiladi
      conf = { ...conf, policy: { folders: Array.isArray(m.folders) ? m.folders.map(String) : null, apps: Array.isArray(m.apps) ? m.apps.map((x) => String(x).toLowerCase()) : null } };
      try {
        writeConf(conf);
      } catch {}
      return;
    }
    if (m.type === "cancel") {
      const n = stopAllCommands();
      if (n) log("⏹ Egasi to'xtatdi");
      return;
    }
    if (m.type === "ready") {
      ready = true;
      online = true;
      liveWs = ws;
      backoff = 2000;
      clearCodeTries(); // yangi kod barqaror ishladi — qulash hisoblagichini tozalaymiz
      log(`✓ ARES'ga ulandi${m.name ? ` — bu kompyuter: «${m.name}»` : ""} (${conf.server}). Buyruqlarni kutyapman… (chiqish: oynani yoping)`);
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
      log(`→ ${m.action} ${m.args ? m.args.target || m.args.path || m.args.name || m.args.url || (m.args.id ? `[${m.args.id}]` : "") || m.args.key || "" : ""}`);
      running++;
      try {
        if (!fn) throw new Error(`Noma'lum buyruq: ${m.action}`);
        let halt;
        const halted = new Promise((_, no) => stoppers.add((halt = no)));
        const work = Promise.resolve(fn(m.args || {}));
        work.catch(() => {}); // to'xtatilgandan keyingi kech xato dasturni yiqitmasin
        let data;
        try {
          data = await Promise.race([work, halted]);
        } finally {
          stoppers.delete(halt);
        }
        ws.send(JSON.stringify({ type: "result", id: m.id, ok: true, data }));
      } catch (e) {
        log(`  ✗ ${e.message}`);
        ws.send(JSON.stringify({ type: "result", id: m.id, ok: false, error: e.message }));
      } finally {
        running--;
      }
    }
  });
  ws.addEventListener("close", async (ev) => {
    clearInterval(watch);
    online = false;
    if (dead) return; // qayta ulanish allaqachon boshlangan
    dead = true;
    if (ev.code === 4003) {
      // egasi Telegram'da "Kompyuterni uzish" bosdi — token endi yaroqsiz
      log("✗ Bu kompyuter ARES'dan uzildi. Qayta ulash uchun dasturni qayta ishga tushiring.");
      try {
        fs.unlinkSync(CONF);
      } catch {}
      if (!HIDDEN) await ask("Enter…");
      return process.exit(2);
    }
    if (ev.code === 4000 && ev.reason === "takror") {
      // server: shu kompyuterda ARES Agent allaqachon ulangan va ishlayapti — ikkinchi nusxa kerak emas
      log("ℹ️ Bu kompyuterda ARES Agent allaqachon ishlayapti — bu nusxa yopiladi.");
      if (!HIDDEN) await ask("Enter…");
      return process.exit(0);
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

async function waitForExit(pid) {
  for (let i = 0; i < 75; i++) {
    try {
      process.kill(pid, 0);
      await nap(200);
    } catch {
      return;
    }
  }
}

async function main() {
  // internetdan yuklangan belgisini bir marta tozalaymiz (har ishga tushganda "noma'lum nashriyot" so'ramasligi uchun)
  if (WIN && IS_EXE) {
    try {
      unblock(process.execPath);
      if (fs.existsSync(autoExe())) unblock(autoExe());
    } catch {}
  }
  // oynadan orqa fonga o'tkazilgan nusxa: oldingisi chiqib ketishini kutadi
  const wp = ARGS.indexOf("--wait-pid");
  if (wp >= 0) await waitForExit(Number(ARGS[wp + 1]));
  const au = ARGS.indexOf("--after-update");
  if (au >= 0) {
    await waitForExit(Number(ARGS[au + 1]));
    try {
      fs.unlinkSync(process.execPath.replace(/\.exe$/i, "") + ".old.exe");
    } catch {}
    log(`✓ Yangilandi: ARES Agent ${VERSION}`);
  }
  // Windows yonganda (registrdan --hidden): konsol oynasi ko'rinmasligi uchun o'zimizni oynasiz qayta ishga tushiramiz
  if (HIDDEN && WIN && IS_EXE && !DRY && !ARGS.includes("--bg")) {
    const c = spawn(process.execPath, [...ARGS, "--bg"], { detached: true, stdio: "ignore", windowsHide: true });
    c.unref();
    return setTimeout(() => process.exit(0), 200);
  }
  const other = singleInstance();
  if (other) {
    // orqa fondagi agent shu yoki yangiroq versiyada — uni to'xtatmaymiz (aks holda ARES bir zum uziladi)
    let lv = "0";
    try {
      lv = JSON.parse(fs.readFileSync(LOCK, "utf8")).version || "0";
    } catch {}
    if (verN(lv) >= verN(VERSION) && !ARGS.includes("--restart")) {
      console.log(`\n  ✓ ARES Agent ${lv} allaqachon orqa fonda ishlayapti — hech narsa qilish shart emas.\n    Bu oynani yopishingiz mumkin. (Majburan qayta ishga tushirish: ares-agent.exe --restart)\n`);
      await nap(8000);
      process.exit(0);
    }
    const a = (await ask("  ARES Agent allaqachon ishlayapti (orqa fonda). Uni to'xtatib, shu versiyani ishga tushiraymi? [H/y]: ")).toLowerCase();
    if (a && !["h", "ha", "y", "yes", "д", "да"].includes(a)) process.exit(0);
    try {
      process.kill(other);
    } catch {}
    for (let i = 0; i < 30; i++) {
      try {
        process.kill(other, 0);
        await nap(200);
      } catch {
        break;
      }
    }
    try {
      fs.unlinkSync(LOCK);
    } catch {}
    singleInstance();
    log("Eski nusxa to'xtatildi.");
  }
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
  void detectLaptop();
  await offerAutostart();
  // Oyna yopilsa agent o'chib qolmasin: avtomatik ishga tushish yoqilgan bo'lsa — orqa fonga o'tamiz
  if (WIN && IS_EXE && !HIDDEN && !DRY && !ARGS.includes("--foreground") && conf.autostart !== false) {
    const target = fs.existsSync(autoExe()) ? autoExe() : process.execPath;
    try {
      fs.unlinkSync(LOCK);
    } catch {}
    const c = spawn(target, ["--hidden", "--bg", "--wait-pid", String(process.pid)], { detached: true, stdio: "ignore", windowsHide: true });
    c.unref();
    log(`Orqa fonga o'tildi (${target}).`);
    console.log(
      `  ✓ ARES Agent ${VERSION} orqa fonda ishlayapti (${conf.name}).\n` +
        `    Bu oynani yopishingiz mumkin — kompyuter yoniq ekan, ARES ulangan bo'ladi.\n` +
        `    Windows qayta yonganda ham o'zi ishga tushadi va yangi versiyalarga o'zi yangilanadi.\n`
    );
    return setTimeout(() => process.exit(0), 8000);
  }
  if (!HIDDEN) console.log(`  ARES Agent ${VERSION} · ${conf.name} · ${conf.server}\n  Bu oyna ochiq tursa — ARES kompyuteringizda buyruq bajara oladi.\n`);
  connect();
  // internet yo'q bo'lsa (60+ soniya ulanmasa) — o'zini tarmog'ini tiklashga urinadi
  const startedAt = Date.now();
  setInterval(() => {
    if (!online && Date.now() - startedAt > 60_000) void selfHealNet();
  }, 60_000).unref?.();
  // avtomatik yangilanish: ishga tushgandan 1 daqiqa keyin va har 30 daqiqada
  setTimeout(() => void (async () => (await whenIdle()) && checkUpdate("ishga tushish"))(), 60_000);
  setInterval(() => void (async () => (await whenIdle()) && checkUpdate("davriy"))(), 30 * 60_000);
}

process.on("uncaughtException", (e) => log("Xato:", e && e.stack ? e.stack : e));
process.on("unhandledRejection", (e) => log("Xato:", e && e.stack ? e.stack : e));
if (ARGS.includes("--selftest-analyze")) {
  // CI: tahlil skripti haqiqiy Windows'da ishlashini tekshirish (ulanmaydi, hech narsani o'zgartirmaydi)
  diagActions
    .analyze()
    .then((r) => {
      const secs = Object.keys(r.report);
      const errs = secs.filter((k) => r.report[k] && r.report[k].error).map((k) => `${k}: ${r.report[k].error}`);
      console.log(JSON.stringify({ sections: secs.length, errors: errs, issues: r.issues, took_s: r.took_s }, null, 1));
      process.exit(secs.length >= 15 && errs.length <= 3 ? 0 : 1);
    })
    .catch((e) => (console.error("Tahlil xatosi:", e.message), process.exit(1)));
} else if (ARGS.includes("--mkadmintask")) {
  runMkAdminTask();
} else {
  bootDelegate();
}

// Admin task yaratuvchi (elevated nusxa). bootDelegate/singleInstance/hot-kodga TEGMAYDI — asosiy agentni uzmaydi.
function runMkAdminTask() {
  try {
    conf = readConf();
    const exe = fs.existsSync(autoExe()) ? autoExe() : process.execPath;
    createAdminTask(exe);
    try { regDel(); } catch {}
    try { writeConf({ ...(conf || {}), autostart: true, admin: true }); } catch {}
    log("🛡 Admin task yaratildi.");
  } catch (e) {
    try { log("Admin task xatosi:", e.message); } catch {}
  }
  process.exit(0);
}
function bootDelegate() {
  let hot = null;
  try {
    hot = maybeHotCode();
  } catch (e) {
    try { log("Hot kod tekshiruvi:", e.message); } catch {}
  }
  if (hot) {
    try {
      // SEA (bir faylli exe) ichida tashqi faylni oddiy require yuklay olmaydi — createRequire kerak
      const { createRequire } = require("node:module");
      createRequire(hot)(hot); // yangi kod o'z main()ini ishga tushiradi
      return;
    } catch (e) {
      try { log("Yangi kod yuklanmadi — eski kodga qaytildi:", e.message); } catch {}
      try { delHotCode(); } catch {}
    }
  }
  main();
}
