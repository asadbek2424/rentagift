import { perimeterPoint } from "../scene/layout";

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
  | "studio";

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
    position: perimeterPoint(157.5, 0.9, 2.2),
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
    position: perimeterPoint(112.5, 0.92, -2.4),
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
    position: perimeterPoint(22.5, 0.9, 2.0),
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
    position: perimeterPoint(-157.5, 0.92, -2.0),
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
    position: perimeterPoint(67.5, 0.9, -2.2),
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
    position: perimeterPoint(-112.5, 0.9, 1.8),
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
    position: perimeterPoint(-67.5, 0.92, -1.8),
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
    position: perimeterPoint(-22.5, 0.9, 1.6),
    size: 1.6,
    functions: ["Loyihalar", "Qarorlar", "Ko'rsatmalar", "Tarix"],
    icon: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6",
  },
  {
    id: "studio",
    name: "Stick War Video Studio",
    kicker: "VIDEO PRODUCTION AGENT",
    subtitle: "Stick War: Legacy → YouTube",
    color: "#7fd4ff",
    position: perimeterPoint(90, 0.95, 0.8),
    size: 1.05,
    functions: ["Tahlil", "Janglar", "Montaj", "Ovoz", "Thumbnail", "YouTube"],
    icon: "M4 6h16v12H4zM4 9h16M4 15h16M8 6v3M12 6v3M16 6v3M8 15v3M12 15v3M16 15v3M10.5 10.8v2.4l2.2-1.2z",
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
  ["research", "business"],
  ["secretary", "memory"],
  ["business", "memory"],
];
