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
  status: Record<string, { state: "active" | "idle" | "not_configured" | "error"; reason?: string }>;
  /** tasdiq kutayotganlar: agent → son */
  pending?: Record<string, number>;
  agents: Record<string, { tasks: number; tasks_24h: number; last_active: string | null }>;
  recent: AresEvent[];
};

/** 3D sahna hodisasi (backend'dan WS orqali; xabar matni yo'q) */
export type SceneType =
  | "message_received"
  | "ai_thinking"
  | "reply_sent"
  | "escalated"
  | "pending_approval"
  | "approval_resolved"
  | "error"
  | "disconnected";
export type SceneEvent = { type: SceneType; agent: AgentId; chatId?: number | null; timestamp: string; active?: boolean };

/** Impuls: "in" — agentdan yadroga, "out" — yadrodan agentga va sahna tashqarisiga */
export type Pulse = { id: number; agent: AgentId; dir: "in" | "out"; born: number; /** faqat test: animatsiyani shu lahzada to'xtatish (ms) */ freezeAt?: number };

export type SceneState = {
  /** agent → nechta jarayon "o'ylayapti" (0 bo'lsa — yo'q) va oxirgi yangilanish */
  thinking: Partial<Record<AgentId, { n: number; at: number }>>;
  /** agent → tasdiq kutayotganlar soni */
  pending: Partial<Record<AgentId, number>>;
  /** agent → oxirgi xato vaqti (performance.now) */
  errorAt: Partial<Record<AgentId, number>>;
  /** agent → bir martalik miltillash (escalated) */
  flash: Partial<Record<AgentId, number>>;
  /** agent → oxirgi faollik (sekin pulsatsiya uchun) */
  activeAt: Partial<Record<AgentId, number>>;
  /** oxirgi 60 soniyadagi hodisalar vaqtlari — yadro yorqinligi */
  recent: number[];
};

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
  scene: SceneState;
  /** Shift+D test paneli */
  devPanel: boolean;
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
  scene: { thinking: {}, pending: {}, errorAt: {}, flash: {}, activeAt: {}, recent: [] },
  devPanel: false,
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



let pulseId = 0;

/** Yangi hodisa: feed'ga qo'shiladi, agentlar yorishadi, from → to nur impulsi uchadi. */
export function pushEvent(ev: AresEvent) {
  const now = performance.now();
  setState((s) => {
    const activity = { ...s.activity, [ev.from]: now, [ev.to]: now };
    // 3D impulslar endi faqat sahna hodisalaridan (applySceneEvent) — bu yerda faqat feed
    const pulses = s.pulses;
    // Living Universe: hodisa aniq yulduzga tegishli bo'lsa — o'sha yulduz effekt oladi
    const fxKind: "error" | "done" | "new" | null = ev.kind === "error" ? "error" : ev.kind === "task_done" ? "done" : ev.kind === "node" ? "new" : null;
    const nodeFx = ev.node && fxKind ? { ...s.nodeFx, [ev.node]: { kind: fxKind, at: now } } : s.nodeFx;
    return { events: [ev, ...s.events].slice(0, 60), activity, pulses, nodeFx, tick: s.tick + 1 };
  });
}

const THINK_TIMEOUT = 120_000; // javob kelmasa ham 2 daqiqadan keyin "o'ylash" o'chadi

/** Sahna hodisasi → vizual holat. Bir vaqtda ko'p hodisa — impulslar parallel. */
export function applySceneEvent(ev: SceneEvent) {
  const now = performance.now();
  setState((s) => {
    const sc: SceneState = {
      thinking: { ...s.scene.thinking },
      pending: { ...s.scene.pending },
      errorAt: { ...s.scene.errorAt },
      flash: { ...s.scene.flash },
      activeAt: { ...s.scene.activeAt, [ev.agent]: now },
      recent: [...s.scene.recent.filter((t) => now - t < 60_000), now].slice(-200),
    };
    let pulses = s.pulses.filter((p) => now - p.born < 3000);
    const a = ev.agent;
    switch (ev.type) {
      case "message_received":
        pulses = [...pulses, { id: ++pulseId, agent: a, dir: "in", born: now }];
        break;
      case "reply_sent":
        pulses = [...pulses, { id: ++pulseId, agent: a, dir: "out", born: now }];
        break;
      case "ai_thinking": {
        const cur = sc.thinking[a]?.n ?? 0;
        const n = ev.active ? cur + 1 : Math.max(0, cur - 1);
        sc.thinking[a] = { n, at: now };
        if (ev.active && a !== "core") sc.thinking.core = { n: Math.max(1, sc.thinking.core?.n ?? 0), at: now };
        break;
      }
      case "escalated":
        sc.flash[a] = now;
        break;
      case "pending_approval":
        sc.pending[a] = (sc.pending[a] ?? 0) + 1;
        break;
      case "approval_resolved":
        sc.pending[a] = Math.max(0, (sc.pending[a] ?? 0) - 1);
        break;
      case "error":
      case "disconnected":
        sc.errorAt[a] = now;
        break;
    }
    return { scene: sc, pulses };
  });
}

/** Agent hozir "o'ylayaptimi" (vaqt o'tib ketgan bo'lsa — yo'q) */
export function isThinking(agent: AgentId, now = performance.now()) {
  const t = getState().scene.thinking[agent];
  return !!t && t.n > 0 && now - t.at < THINK_TIMEOUT;
}

/** Sahifa ochilganda: joriy holat API'dan (kutilayotganlar) — sahna darhol to'g'ri holatda */
export function syncSceneFromSnapshot(snap: Snapshot) {
  const pending = snap.pending;
  if (!pending) return;
  setState((s) => ({ scene: { ...s.scene, pending: { ...pending } as SceneState["pending"] } }));
}
