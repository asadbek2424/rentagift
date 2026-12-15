/**
 * Kompyuterni tahlil qilish va xavfsiz tuzatishlar (ARES Agent 1.5.0+).
 * Agent faqat o'qiydi: apparat, disklar, xotira, jarayonlar, autozagruzka, himoya, yangilanishlar, Windows xatolari.
 * Tuzatishlar — qat'iy ro'yxat; shaxsiy fayllarga tegilmaydi, administrator kerak bo'lsa kompyuterda UAC so'raladi.
 */
import { kvGet, kvSet } from "../db.js";
import { emitEvent } from "../events.js";
import { pcCommand, pcInfo, pcTargetName } from "./hub.js";

const verNum = (v: unknown) => String(v ?? "0").split(".").reduce((a, x) => a * 1000 + (Number(x) || 0), 0);

export const DIAG_MIN_AGENT = "1.5.0";

export const FIX_KINDS = {
  temp_clean: "Vaqtinchalik fayllarni tozalash (1 kundan eski, faqat Temp papkalari)",
  recycle_empty: "Savatni bo'shatish",
  dns_flush: "DNS keshini tozalash (internet/sayt ochilmasa)",
  defender_update: "Antivirus bazasini yangilash",
  defender_scan: "Defender tez skanerlash (fonda)",
  system_repair: "Windows tizim fayllarini tiklash — SFC + DISM (kompyuterda UAC «Ha» kerak, 15–40 daqiqa)",
  windows_update: "Windows Update oynasini ochish",
  startup_open: "Autozagruzka sozlamalarini ochish",
  net_reset: "Tarmoq sozlamalarini tiklash (internet muammosi; admin + qayta yuklash)",
  win_update: "Windows yangilanishlarini o'rnatish (admin kerak)",
  storage_open: "Xotira (disk tozalash) sozlamalarini ochish",
  devices_open: "Qurilmalar dispetcherini ochish (drayverlar)",
  security_open: "Windows xavfsizligi oynasini ochish (antivirus/himoyani yoqish uchun)",
} as const;
export type FixKind = keyof typeof FIX_KINDS;

export type Issue = { level: "jiddiy" | "ogohlantirish" | "maslahat"; text: string; fix: FixKind | null };
export type Analysis = { report: Record<string, any>; issues: Issue[]; host: string; took_s: number };
type Saved = Analysis & { at: string; device: string };

function needDiag(device?: string | null) {
  const info = pcInfo(device);
  if (info && verNum(info.agent) < verNum(DIAG_MIN_AGENT))
    throw new Error(
      `Kompyuterdagi ARES Agent eski (${String(info.agent ?? "?")}) — tahlil uchun ${DIAG_MIN_AGENT}+ kerak. Agent o'zi yangilanadi (bir necha daqiqa), yoki /kompyuter → ⚙️ Kompyuterlar → «⬆️ Agentni yangilash».`
    );
}

export async function pcAnalyze(device?: string | null): Promise<Saved> {
  needDiag(device);
  const r = await pcCommand<Analysis>("analyze", {}, 4 * 60_000, device);
  const name = pcTargetName(device) ?? r.host;
  const saved: Saved = { ...r, at: new Date().toISOString(), device: name };
  await kvSet(`pc:diag:${name.toLowerCase()}`, saved).catch(() => {});
  const bad = r.issues.filter((i) => i.level === "jiddiy").length;
  void emitEvent("task_done", "pc", "core", `🔍 «${name}» tahlil qilindi: ${r.issues.length} ta topilma${bad ? `, ${bad} jiddiy` : ""}`, undefined, "agent:pc", { status: "ok" });
  return saved;
}

// Avtomatik (oyna ochmaydigan) tuzatishlar — tartib bilan
const AUTO_FIX: FixKind[] = ["dns_flush", "temp_clean", "recycle_empty", "defender_update", "defender_scan", "system_repair"];

/** To'liq tuzatish: tahlil qiladi, topilgan muammolarga mos xavfsiz tuzatishlarni ketma-ket bajaradi, hisobot beradi */
export async function pcFixAll(device?: string | null): Promise<{
  device: string;
  analyzed: number;
  done: string[];
  failed: string[];
  manual: string[];
}> {
  const a = await pcAnalyze(device);
  const want = new Set(a.issues.map((i) => i.fix).filter((k): k is FixKind => !!k && AUTO_FIX.includes(k as FixKind)));
  const kinds = AUTO_FIX.filter((k) => want.has(k));
  const done: string[] = [];
  const failed: string[] = [];
  for (const k of kinds) {
    try {
      const r = await pcFix(k, device);
      done.push(`${r.title}: ${r.result}`);
    } catch (e: any) {
      failed.push(`${FIX_KINDS[k]}: ${String(e?.message ?? e)}`);
    }
  }
  // qo'lda qilinadiganlar (oyna ochadigan yoki umuman tuzatib bo'lmaydigan — disk almashtirish, RAM va h.k.)
  const manual = a.issues.filter((i) => !i.fix || !AUTO_FIX.includes(i.fix as FixKind)).map((i) => i.text);
  void emitEvent("task_done", "pc", "core", `🛠 To'liq tuzatish: ${done.length} ta bajarildi`, undefined, "agent:pc", { status: "ok" });
  return { device: pcTargetName(device) ?? a.device, analyzed: a.issues.length, done, failed, manual };
}

export async function lastAnalysis(device: string): Promise<Saved | null> {
  return kvGet<Saved | null>(`pc:diag:${device.toLowerCase()}`, null);
}

export async function pcFix(kind: FixKind, device?: string | null) {
  needDiag(device);
  if (!(kind in FIX_KINDS)) throw new Error(`Noma'lum tuzatish: ${kind}`);
  const r = await pcCommand<{ kind: string; title: string; result: string }>("fix", { kind }, kind === "defender_update" ? 6 * 60_000 : 4 * 60_000, device);
  void emitEvent("task_done", "pc", "core", `🛠 ${r.title}: ${r.result}`, undefined, "agent:pc", { status: "ok" });
  return { ...r, device: pcTargetName(device) ?? "" };
}

// ---------------------------------------------------------------- matn ko'rinishi
const arr = (x: any): any[] => (Array.isArray(x) ? x : x && typeof x === "object" && !x.error ? [x] : []);
const ICON = { jiddiy: "🔴", ogohlantirish: "🟡", maslahat: "🔵" } as const;
const cut = (s: unknown, n: number) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

/** Qisqa xulosa — Telegram xabari uchun (faqat o'lchangan qiymatlar) */
export function summaryText(a: Saved): string {
  const r = a.report;
  const s = r.system ?? {};
  const L: string[] = [];
  L.push(`🖥 «${a.device}» — ${cut(s.maker, 30)} ${cut(s.model, 40)}`.trim());
  if (s.os) L.push(`${s.os} (build ${s.build}) · ishlab turibdi ${Math.round((s.uptime_h ?? 0) / 24)} kun`);
  const parts: string[] = [];
  if (r.cpu?.name) parts.push(`CPU: ${cut(r.cpu.name, 40)} (${r.cpu.load ?? "?"}%)`);
  if (r.ram?.total_gb) parts.push(`RAM: ${r.ram.total_gb} GB, ${r.ram.used_pct}% band`);
  if (parts.length) L.push(parts.join(" · "));
  for (const d of arr(r.drives)) L.push(`💽 ${d.drive} ${d.free_gb}/${d.total_gb} GB bo'sh (${d.free_pct}%)`);
  for (const d of arr(r.disks)) L.push(`   ${cut(d.name, 30)} ${d.type}/${d.bus} — ${d.health}${d.temp_c != null ? `, ${d.temp_c}°C` : ""}${d.wear_pct != null ? `, eskirish ${d.wear_pct}%` : ""}`);
  if (r.battery?.health_pct != null) L.push(`🔋 Batareya sig'imi ${r.battery.health_pct}%`);
  L.push("");
  if (!a.issues.length) L.push("✅ Muammo topilmadi.");
  else {
    L.push(`Topilmalar (${a.issues.length}):`);
    for (const i of a.issues.slice(0, 25)) L.push(`${ICON[i.level]} ${i.text}${i.fix ? `  → ${i.fix}` : ""}`);
  }
  L.push("", `⏱ ${a.took_s} s · ${new Date(a.at).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent" })}`);
  return L.join("\n");
}

/** To'liq hisobot — AI tahlil qilishi uchun (ichidagi matnlar o'sha kompyuterdan: ishonchsiz) */
export function detailText(a: Saved): string {
  const r = a.report;
  const L: string[] = [summaryText(a), "", "— TAFSILOTLAR —"];
  const sec = r.security ?? {};
  L.push(`Antivirus: ${arr(sec.antivirus).map((x) => `${x.name} (${x.on ? "yoqilgan" : "o'chiq"}${x.uptodate ? "" : ", eski baza"})`).join("; ") || "ma'lumot yo'q"}`);
  if (sec.defender) {
    const q = sec.defender.quick_scan_age_days;
    L.push(`Defender: real vaqt ${sec.defender.realtime ? "yoqilgan" : "o'chiq"}, baza ${sec.defender.sig_age_days} kun, oxirgi skan ${q > 10000 ? "hech qachon" : `${q} kun oldin`}`);
  }
  if (arr(sec.threats).length) L.push(`Tahdidlar tarixi: ${arr(sec.threats).map((t) => `${t.when} ${cut(t.resource, 80)}`).join(" | ")}`);
  L.push(`Firewall: ${arr(sec.firewall).map((f) => `${f.profile}=${f.on ? "on" : "OFF"}`).join(", ")} · UAC ${sec.uac === false ? "o'chiq" : "yoqilgan"}`);
  const u = r.updates ?? {};
  L.push(`Yangilanish: oxirgisi ${u.last ?? "?"} (${u.days_since ?? "?"} kun oldin)${u.reboot_pending ? ", qayta yuklash kutilmoqda" : ""}`);
  if (r.system) L.push(`Aktivatsiya: ${r.system.activated ? "bor" : "yo'q/aniqlanmadi"} · Agent admin huquqida: ${r.system.admin ? "ha" : "yo'q"} · BIOS ${r.system.bios}`);
  for (const g of arr(r.gpu)) L.push(`GPU: ${cut(g.name, 50)} drayver ${g.driver} (${g.date})`);
  if (r.ram?.modules?.length) L.push(`RAM modullari: ${r.ram.modules.join(", ")}`);
  const n = r.network ?? {};
  L.push(`Tarmoq: ${n.internet ? "internet bor" : "INTERNET YO'Q"}, ping ${n.ping_ms ?? "?"} ms, DNS ${n.dns_ok ? "ok" : "xato"} · ${arr(n.adapters).map((x) => `${cut(x.name, 20)} ${x.speed}`).join(", ")}`);
  const j = r.junk ?? {};
  L.push(`Keraksiz: Temp ${j.user_temp_mb ?? 0} MB + Windows\\Temp ${j.windows_temp_mb ?? 0} MB, Savat ${j.recycle_mb ?? 0} MB`);
  L.push(`Eng ko'p RAM: ${arr(r.top_ram).map((p) => `${cut(p.name, 25)} ${p.mb}MB`).join(", ")}`);
  L.push(`Eng ko'p CPU (hozir): ${arr(r.top_cpu).filter((p) => p.pct > 0).map((p) => `${cut(p.name, 25)} ${p.pct}%`).join(", ") || "yuklama yo'q"}`);
  L.push(`Autozagruzka (${arr(r.startup).length}): ${arr(r.startup).map((x) => cut(x.name, 30)).join(", ")}`);
  const e = r.events ?? {};
  L.push(`Windows jurnali (7 kun): ${e.errors_7d ?? "?"} xato · BSOD 30 kun: ${e.bsod_30d ?? 0} · kutilmagan o'chish 30 kun: ${e.unexpected_shutdowns_30d ?? 0}`);
  if (arr(e.app_crashes_7d).length) L.push(`Qulagan dasturlar (7 kun): ${arr(e.app_crashes_7d).join(", ")}`);
  for (const g of arr(e.top)) L.push(`  • ${cut(g.source, 40)} #${g.id} ×${g.count} (${g.last}): ${cut(g.msg, 150)}`);
  if (arr(r.devices).length) L.push(`Muammoli qurilmalar: ${arr(r.devices).map((d) => `${cut(d.name, 40)} [kod ${d.code}]`).join("; ")}`);
  const p = r.programs ?? {};
  if (p.count) {
    L.push(`O'rnatilgan dasturlar: ${p.count} ta. Yaqinda o'rnatilgan: ${arr(p.recent).map((x) => cut(x, 50)).join("; ")}`);
    L.push(`Ro'yxat: ${arr(p.names).map((x) => cut(x, 40)).join("; ")}`);
  }
  return L.join("\n").slice(0, 14_000);
}
