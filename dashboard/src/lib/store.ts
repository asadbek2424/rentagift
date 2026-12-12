import { useSyncExternalStore } from "react";
import type { AgentId } from "./agents";
import { isMobile, loadPref } from "./prefs";
import type { UNode } from "./universe";

export type EventKind =
  | "message_in"
  | "reply"
  | "notify"
  | "spam"
  | "task"
  | "delegate"
  | "agent_done"
  | "result"
  | "memory"
  | "reminder"
  | "error"
  | "task_done"
  | "node";

export type AresEvent = { id: number; ts: string; kind: EventKind; from: AgentId; to: AgentId; text: string; chatId?: number | null; node?: string | null };

export type Snapshot = {
  ts: string;
  telegram: {
    connected: boolean;
    canReply: boolean;
    mode: string;
    aiKey: boolean;
    replyMode?: "auto" | "draft" | "notify";
    /** Yagona "Navbat": tasdiq kutayotgan qoralamalar + javobingizni kutayotgan xabarlar */
    queue: { drafts: number; waiting: number; total: number };
    received: number;
    replies: number;
    contacts: number;
    spam: number;
    memory: number;
    reminders: number;
    rules: number;
  };
  core: { subscription: boolean; subagents: string[]; processed_24h: number };
  status: Record<string, { state: "active" | "idle" | "not_configured"; reason?: string }>;
  agents: Record<string, { tasks: number; tasks_24h: number; last_active: string | null }>;
  recent: AresEvent[];
};

export type Pulse = { id: number; from: AgentId; to: AgentId; color: string; born: number };

export type Link = "connecting" | "live" | "offline" | "demo" | "locked";

type State = {
  snapshot: Snapshot | null;
  events: AresEvent[];
  pulses: Pulse[];
  /** agent → oxirgi faollik vaqti (performance.now) — pulsatsiya uchun */
  activity: Partial<Record<AgentId, number>>;
  selected: AgentId | null;
  hovered: AgentId | null;
  link: Link;
  /** Boshqaruv oynasi: qaysi bo'lim ochiq */
  drawer: "queue" | "contacts" | "status" | null;
  /** To'liq suhbat oynasi ochilgan kontakt */
  convo: number | null;
  /** Kill switch holati */
  control: { enabled: boolean; replyMode: "auto" | "draft" | "notify"; canAuto: boolean } | null;
  /** Har bir hodisada oshadi — ochiq ro'yxatlar yangilanishi uchun */
  tick: number;
  /** Grafika sifati: mobilda standart "low" */
  quality: "high" | "low";
  fps: number;
  feedCollapsed: boolean;
  legendCollapsed: boolean;
  /** Dynamic Neural Universe: bazadagi haqiqiy yulduzlar */
  universe: UNode[];
  selectedNode: string | null;
  hoveredNode: string | null;
  /** yulduz → effekt (xato / bajarildi / yangi) */
  nodeFx: Record<string, { kind: "error" | "done" | "new"; at: number }>;
};

let state: State = {
  snapshot: null,
  events: [],
  pulses: [],
  activity: {},
  selected: null,
  hovered: null,
  link: "connecting",
  drawer: null,
  convo: null,
  control: null,
  tick: 0,
  quality: loadPref<"high" | "low">("quality", isMobile() ? "low" : "high"),
  fps: 0,
  feedCollapsed: loadPref("feedCollapsed", isMobile()),
  legendCollapsed: loadPref("legendCollapsed", isMobile()),
  universe: [],
  selectedNode: null,
  hoveredNode: null,
  nodeFx: {},
};

const listeners = new Set<() => void>();
export const getState = () => state;
export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}

// Faqat ko'k va binafsha palitra
const PULSE_COLOR: Partial<Record<EventKind, string>> = {
  message_in: "#7fd4ff",
  reply: "#cfeeff",
  notify: "#9fc4ff",
  spam: "#6a5cff",
  delegate: "#a070ff",
  agent_done: "#7fd4ff",
  memory: "#b49cff",
  reminder: "#5aa8ff",
  error: "#c08cff",
  task_done: "#e6f6ff",
  node: "#ffffff",
};

let pulseId = 0;

/** Yangi hodisa: feed'ga qo'shiladi, agentlar yorishadi, from → to nur impulsi uchadi. */
export function pushEvent(ev: AresEvent) {
  const now = performance.now();
  setState((s) => {
    const activity = { ...s.activity, [ev.from]: now, [ev.to]: now };
    const pulses = s.pulses.filter((p) => now - p.born < 2500);
    if (ev.from !== ev.to) {
      pulses.push({ id: ++pulseId, from: ev.from, to: ev.to, color: PULSE_COLOR[ev.kind] ?? "#ffffff", born: now });
    }
    // Living Universe: hodisa aniq yulduzga tegishli bo'lsa — o'sha yulduz effekt oladi
    const fxKind: "error" | "done" | "new" | null = ev.kind === "error" ? "error" : ev.kind === "task_done" ? "done" : ev.kind === "node" ? "new" : null;
    const nodeFx = ev.node && fxKind ? { ...s.nodeFx, [ev.node]: { kind: fxKind, at: now } } : s.nodeFx;
    return { events: [ev, ...s.events].slice(0, 60), activity, pulses, nodeFx, tick: s.tick + 1 };
  });
}
