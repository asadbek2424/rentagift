/** Fibonacci shar nuqtasi (agentlarning standart joyi) */
function spherePoint(i: number, n: number): [number, number, number] {
  const R = 8.6 * 0.77;
  const golden = Math.PI * (3 - Math.sqrt(5));
  const y = 1 - ((i + 0.5) / n) * 2;
  const r = Math.sqrt(1 - y * y);
  const t = golden * i + 0.6;
  return [Math.cos(t) * r * R, y * R, Math.sin(t) * r * R];
}

/** Shar sirtidagi agentlar soni (yadrosiz) — Fibonacci tarqatish uchun */
const AGENT_COUNT = 19;

export type AgentId =
  | "core"
  | "telegram"
  | "developer"
  | "research"
  | "computer"
  | "business"
  | "secretary"
  | "security"
  | "memory"
  | "studio"
  | "stickers"
  | "pc"
  | "planner"
  | "critic"
  | "ops"
  | "social"
  | "data"
  | "browser"
  | "devops"
  | "cs2";

export type AgentDef = {
  id: AgentId;
  name: string;
  kicker: string; // panel tepasidagi kichik yozuv
  subtitle: string;
  color: string;
  position: [number, number, number];
  size: number;
  /** Agent ichidagi funksiyalar — atrofida aylanadigan kichik yulduzlar */
  functions: string[];
  icon: string; // SVG path (24x24)
  /** O'ziga xos porlash rangi (berilmasa — umumiy moviy) */
  glow?: string;
  /** Sahifa ochilganda animatsiya bilan "tug'iladi" (o'sib chiqadi + to'lqin halqasi) */
  spawn?: boolean;
};

// Agentlar — energiya tarmog'ining chetida, burchaklar bo'yicha teng; chuqurlik qatlamlari navbat bilan (oldinga / orqaga). Studio — tepada (90°)

export const AGENTS: AgentDef[] = [
  {
    id: "core",
    name: "ARES Core",
    kicker: "CENTRAL INTELLIGENCE",
    subtitle: "Asosiy boshqaruvchi",
    color: "#e6f4ff",
    position: [0, 0, 0],
    size: 1.15,
    functions: ["Rejalash", "Taqsimlash", "Nazorat", "Xulosa"],
    icon: "M12 2a4 4 0 0 1 4 4v1a3 3 0 0 1 3 3v1a3 3 0 0 1-1 5.2V17a4 4 0 0 1-6 3.46A4 4 0 0 1 6 17v-.8A3 3 0 0 1 5 11v-1a3 3 0 0 1 3-3V6a4 4 0 0 1 4-4zM12 2v18.5",
  },
  {
    id: "telegram",
    name: "Telegram AI",
    kicker: "TELEGRAM AGENT",
    subtitle: "Xabarlar va javoblar",
    color: "#7fd4ff",
    position: spherePoint(0, AGENT_COUNT),
    size: 1.2,
    functions: ["Qabul", "Tahlil", "Javob", "Spam filtr", "Bildirish"],
    icon: "M21.5 3.5 2.8 10.7c-1 .4-1 1.8.1 2.1l4.6 1.4 1.8 5.6c.2.7 1.1.9 1.6.4l2.6-2.4 4.7 3.5c.6.4 1.4.1 1.6-.6L23 4.9c.2-1-.6-1.8-1.5-1.4zM9.6 14.6l8.9-7.4",
  },
  {
    id: "developer",
    name: "Developer AI",
    kicker: "DEVELOPER AGENT",
    subtitle: "Kod va loyihalar",
    color: "#7fd4ff",
    position: spherePoint(1, AGENT_COUNT),
    size: 0.82,
    functions: ["Kod", "Bug fix", "Deploy", "Git"],
    icon: "M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16",
  },
  {
    id: "research",
    name: "Research AI",
    kicker: "RESEARCH AGENT",
    subtitle: "Internet va tahlil",
    color: "#7fd4ff",
    position: spherePoint(2, AGENT_COUNT),
    size: 0.85,
    functions: ["Qidiruv", "O'qish", "Solishtirish", "Manbalar"],
    icon: "M10.5 3a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15zM16 16l5 5",
  },
  {
    id: "computer",
    name: "Computer AI",
    kicker: "SYSTEM AGENT",
    subtitle: "Kompyuter boshqaruvi",
    color: "#7fd4ff",
    position: spherePoint(3, AGENT_COUNT),
    size: 0.85,
    functions: ["Terminal", "Fayllar", "Jarayonlar", "Loglar"],
    icon: "M3 4h18v12H3zM8 20h8M12 16v4",
  },
  {
    id: "business",
    name: "Business AI",
    kicker: "BUSINESS AGENT",
    subtitle: "Biznes va mijozlar",
    color: "#7fd4ff",
    position: spherePoint(4, AGENT_COUNT),
    size: 0.75,
    functions: ["Mijozlar", "Narxlash", "Marketing", "Statistika"],
    icon: "M3 8h18v12H3zM8 8V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v3M3 13h18",
  },
  {
    id: "secretary",
    name: "Secretary AI",
    kicker: "SECRETARY AGENT",
    subtitle: "Vaqt, reja, eslatmalar",
    color: "#7fd4ff",
    position: spherePoint(5, AGENT_COUNT),
    size: 0.8,
    functions: ["Reja", "Eslatma", "Kalendar"],
    icon: "M4 5h16v15H4zM4 10h16M9 3v4M15 3v4M9 15l2 2 4-4",
  },
  {
    id: "security",
    name: "Security AI",
    kicker: "SECURITY AGENT",
    subtitle: "Tekshiruv va xavfsizlik",
    color: "#7fd4ff",
    position: spherePoint(6, AGENT_COUNT),
    size: 1.6,
    functions: ["Audit", "Sirlar", "CVE", "Tahdidlar"],
    icon: "M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5zM9 12l2 2 4-4",
  },
  {
    id: "memory",
    name: "Memory AI",
    kicker: "SHARED MEMORY",
    subtitle: "Xotira va ma'lumotlar",
    color: "#7fd4ff",
    position: spherePoint(7, AGENT_COUNT),
    size: 1.6,
    functions: ["Loyihalar", "Qarorlar", "Ko'rsatmalar", "Tarix"],
    icon: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6",
  },
  {
    id: "studio",
    name: "Stick War Video Studio",
    kicker: "VIDEO PRODUCTION AGENT",
    subtitle: "Stick War: Legacy → YouTube",
    color: "#ffc24a",
    glow: "#ffb347",
    spawn: true,
    position: spherePoint(8, AGENT_COUNT),
    size: 1.05,
    functions: ["Tahlil", "Janglar", "Montaj", "Ovoz", "Thumbnail", "YouTube"],
    icon: "M4 6h16v12H4zM4 9h16M4 15h16M8 6v3M12 6v3M16 6v3M8 15v3M12 15v3M16 15v3M10.5 10.8v2.4l2.2-1.2z",
  },
  {
    id: "stickers",
    name: "Sticker Studio",
    kicker: "STICKER AGENT",
    subtitle: "Animatsiyali Telegram stikerlari",
    color: "#ff6fd8",
    glow: "#ff5bd0",
    spawn: true,
    position: spherePoint(16, AGENT_COUNT),
    size: 0.95,
    functions: ["Matndan", "Rasmdan", "Animatsiya", "Paket"],
    icon: "M5 4h10l4 4v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM15 4v4h4M8.5 11.5h.01M13.5 11.5h.01M8 15c1.2 1.3 4.8 1.3 6 0",
  },
  {
    id: "planner",
    name: "Planner AI",
    kicker: "PLANNER AGENT",
    subtitle: "Reja va bosqichlar",
    color: "#7fd4ff",
    position: spherePoint(9, AGENT_COUNT),
    size: 0.82,
    functions: ["Reja", "Bosqichlar", "Mezonlar"],
    icon: "M9 4h6v3H9zM6 6h3M15 6h3v15H6V6M9 12h6M9 16h4",
  },
  {
    id: "critic",
    name: "Critic/QA AI",
    kicker: "QA AGENT",
    subtitle: "Tekshiruv: kod va faktlar",
    color: "#7fd4ff",
    position: spherePoint(10, AGENT_COUNT),
    size: 0.8,
    functions: ["Build", "Test", "Faktlar"],
    icon: "M10.5 3a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15zM16 16l5 5M7.5 10.5l2 2 4-4",
  },
  {
    id: "ops",
    name: "Monitor/Ops AI",
    kicker: "OPS AGENT",
    subtitle: "Xizmatlar, xatolar, xarajat",
    color: "#7fd4ff",
    position: spherePoint(11, AGENT_COUNT),
    size: 0.8,
    functions: ["Holat", "Xatolar", "Xarajat", "Ogohlantirish"],
    icon: "M3 12h4l2-6 4 12 2-6h6",
  },
  {
    id: "social",
    name: "Social Media AI",
    kicker: "SOCIAL AGENT",
    subtitle: "Kanallar, YouTube, Instagram",
    color: "#7fd4ff",
    position: spherePoint(12, AGENT_COUNT),
    size: 0.8,
    functions: ["Post", "Statistika", "Kanallar"],
    icon: "M4 10v4h3l5 4V6L7 10zM16 8.5a4 4 0 0 1 0 7M18.5 6a7.5 7.5 0 0 1 0 12",
  },
  {
    id: "data",
    name: "Data/Analyst AI",
    kicker: "DATA AGENT",
    subtitle: "Excel/CSV tahlili, grafik",
    color: "#7fd4ff",
    position: spherePoint(13, AGENT_COUNT),
    size: 0.8,
    functions: ["Tahlil", "Grafik", "Hisobot"],
    icon: "M4 20V10M10 20V4M16 20v-8M22 20H2",
  },
  {
    id: "browser",
    name: "Browser AI",
    kicker: "BROWSER AGENT",
    subtitle: "Haqiqiy brauzer",
    color: "#7fd4ff",
    position: spherePoint(14, AGENT_COUNT),
    size: 0.8,
    functions: ["Sahifa", "Ma'lumot", "Skrinshot", "Forma"],
    icon: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3",
  },
  {
    id: "devops",
    name: "DevOps AI",
    kicker: "DEVOPS AGENT",
    subtitle: "Deploy va zaxira",
    color: "#7fd4ff",
    position: spherePoint(15, AGENT_COUNT),
    size: 0.82,
    functions: ["Deploy", "Loglar", "Zaxira"],
    icon: "M12 2c3 2 5 5.5 5 9.5L15 16H9l-2-4.5C7 7.5 9 4 12 2zM9 16l-2 4 3-1 2 3 2-3 3 1-2-4M12 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3",
  },
  {
    id: "pc",
    name: "Kompyuter agenti",
    kicker: "PC AGENT",
    subtitle: "Sizning kompyuterlaringiz: Uy, Noutbuk…",
    color: "#5cf2b0",
    glow: "#3dffb0",
    spawn: true,
    position: spherePoint(17, AGENT_COUNT),
    size: 1.0,
    functions: ["Ilovalar", "Chrome", "Fayllar", "Ekran"],
    icon: "M3 4h18v12H3zM8 20h8M12 16v4M7 8h6M7 11h4",
  },
  {
    id: "cs2",
    name: "CS2 Highlights AI",
    kicker: "CS2 AGENT",
    subtitle: "Match tahlili, eng zo'r lahzalar, highlight video",
    color: "#ffb347",
    glow: "#ffc94d",
    spawn: true,
    position: spherePoint(18, AGENT_COUNT),
    size: 0.9,
    functions: ["Matchlar", "Tahlil", "Lahzalar", "Video", "YouTube"],
    // nishon (crosshair)
    icon: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 1.5v5M12 17.5v5M1.5 12h5M17.5 12h5M12 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2z",
  },
];

export const AGENT_MAP = Object.fromEntries(AGENTS.map((a) => [a.id, a])) as Record<AgentId, AgentDef>;

/** Agentlar orasidagi ingichka iplar (core bilan hammasi bog'langan + qo'shimcha aloqalar). */
export const LINKS: [AgentId, AgentId][] = [
  ...AGENTS.filter((a) => a.id !== "core").map((a) => ["core", a.id] as [AgentId, AgentId]),
  ["telegram", "business"],
  ["telegram", "memory"],
  ["developer", "security"],
  ["developer", "computer"],
  ["computer", "pc"],
  ["research", "business"],
  ["secretary", "memory"],
  ["business", "memory"],
];
