/**
 * Kompyuterda nimani ochish mumkin — XAVFSIZLIK CHEGARASI.
 * 1-bosqichda: faqat ro'yxatdagi ilovalar, http(s) saytlar va oddiy hujjat/media fayllar.
 * Dastur/skript fayllari (.exe, .bat, .ps1 …) ochilmaydi va kompyuterga yuborilmaydi —
 * shunda ARES (yoki uni aldashga urinayotgan matn) kompyuterda ixtiyoriy kod ishga tushira olmaydi.
 */

/** Ilova nomi (o'zbekcha/inglizcha) → Windows buyrug'i */
export const APPS: Record<string, { cmd: string; label: string }> = {
  word: { cmd: "winword", label: "Microsoft Word" },
  powerpoint: { cmd: "powerpnt", label: "Microsoft PowerPoint" },
  excel: { cmd: "excel", label: "Microsoft Excel" },
  outlook: { cmd: "outlook", label: "Outlook" },
  chrome: { cmd: "chrome", label: "Google Chrome" },
  edge: { cmd: "msedge", label: "Microsoft Edge" },
  firefox: { cmd: "firefox", label: "Firefox" },
  notepad: { cmd: "notepad", label: "Bloknot" },
  kalkulyator: { cmd: "calc", label: "Kalkulyator" },
  paint: { cmd: "mspaint", label: "Paint" },
  explorer: { cmd: "explorer", label: "Provodnik (fayllar)" },
  vscode: { cmd: "code", label: "VS Code" },
  telegram: { cmd: "tg://", label: "Telegram" },
  sozlamalar: { cmd: "ms-settings:", label: "Windows sozlamalari" },
  vazifalar: { cmd: "taskmgr", label: "Vazifalar dispetcheri" },
};
const ALIASES: Record<string, string> = {
  ppt: "powerpoint", pptx: "powerpoint", "power point": "powerpoint", prezentatsiya: "powerpoint", taqdimot: "powerpoint", slayd: "powerpoint",
  doc: "word", docx: "word", vord: "word",
  xls: "excel", xlsx: "excel", eksel: "excel",
  "google chrome": "chrome", brauzer: "chrome", browser: "chrome",
  "microsoft edge": "edge",
  bloknot: "notepad", "notepad++": "notepad",
  calc: "kalkulyator", calculator: "kalkulyator",
  provodnik: "explorer", fayllar: "explorer", papka: "explorer",
  "vs code": "vscode", code: "vscode",
  settings: "sozlamalar", "task manager": "vazifalar", taskmgr: "vazifalar",
};
export function resolveApp(name: string): { cmd: string; label: string } | null {
  const k = name.trim().toLowerCase();
  return APPS[k] ?? APPS[ALIASES[k] ?? ""] ?? null;
}

/** Ochish va kompyuterga yuborish taqiqlangan kengaytmalar (dastur, skript, yorliq, o'rnatuvchi) */
const BLOCKED = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|pif|cpl|hta|jar|reg|lnk|url|inf|dll|sys|appx|msix|appref-ms|application|gadget|ps2|chm|iso|img|vhd|vhdx)$/i;
export const isBlockedFile = (p: string) => BLOCKED.test(p.trim().replace(/["'\s.]+$/, ""));

export function isSafeUrl(u: string): boolean {
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:";
  } catch {
    return false;
  }
}
