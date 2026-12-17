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
  | "node"
  | "process"
  | "plan";

export type AresEvent = {
  id: number;
  ts: string;
  kind: EventKind;
  from: AgentId;
  to: AgentId;
  text: string;
  chatId?: number | null;
  node?: string | null;
  /** NEURAL ENGINE */
  status?: string;
  taskId?: number | null;
  flowId?: string | null;
  connectionId?: number | null;
  size?: number | null;
};

/** Agentning real holati (backend: /api/neural/agents va WS "agent") */
export type AgentRuntime = {
  agent_id: string;
  status: "online" | "idle" | "working" | "error" | "offline";
  reason: string | null;
  current_task: { id: number; kind: string; title: string; started_at: string } | null;
  completed_tasks: number;
  failed_tasks: number;
  memory_id: string;
  memory_count: number;
  connections: number;
  last_activity: string | null;
  last_error: string | null;
  resource_usage: { tokens_24h: number | null; cost_usd_24h: number | null; calls_24h: number | null; cpu_sec_24h?: number | null; tasks_24h?: number; time_sec_24h?: number; note?: string };
};

/** Agent tool'i (backend: /api/neural/tools — ro'yxat koddan, hisoblagichlar real chaqiruvlardan) */
export type ToolInfo = {
  agent: AgentId;
  tool: string;
  label: string;
  kind: "sdk" | "mcp" | "module";
  desc: string;
  policy: string;
  calls: number;
  errors: number;
  last_at: string | null;
  last_error: string | null;
  running: number;
  /** tool bog'liq real xizmatlar (birinchisi asosiy) */
  services?: string[];
};
export const toolKey = (agent: string, tool: string) => `${agent}:${tool}`;
/** Xizmat sog'lig'i (backend: /api/neural/health, WS "health") — tool haqiqatan ulanganmi */
export type ServiceHealth = { service: string; state: "ok" | "warn" | "down" | "off"; detail: string; latency_ms: number | null; checked_at: string };

/** Bazadagi bog'lanish (neural_connections) */
export type Connection = {
  connection_id: number;
  source_node_id: string;
  target_node_id: string;
  connection_type: string;
  origin: "code" | "event" | "data";
  status: "idle" | "active" | "error" | "removed";
  note: string | null;
  event_count: number;
  last_event_id: number | null;
  created_at: string;
  updated_at: string;
  last_kind?: string | null;
  last_text?: string | null;
  last_event_at?: string | null;
};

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
  /** STICK WAR VIDEO STUDIO */
  studio?: StudioSnap;
  /** STICKER STUDIO */
  stickers?: StickerSnap;
  /** KOMPYUTER AGENTI: egasining kompyuterlari va ish kanallari */
  pc?: PcSnap;
};

export type PcSnap = {
  devices: number;
  online: number;
  list: { name: string; online: boolean; default: boolean; os: string; agent: string }[];
  rooms: Record<string, string>;
};

export type StickerSnap = { total: number; working: number; ready: number; failed: number; in_pack: number; today: number };
/** Sticker jonli bosqichi (WebSocket "stickers") */
export type StickerLive = { id: number; status: string; step: string | null; at: number };

export type StudioSnap = {
  total: number;
  working: number;
  awaiting: number;
  published: number;
  failed: number;
  today: number;
  src_sec: number;
  out_sec: number;
  on_youtube: number;
  youtube: string | null;
  channel: string | null;
  ffmpeg: boolean;
};

/** Studio jonli progressi (WebSocket "studio" xabarlari, bazaga yozilmaydi) */
export type StudioLive = { id: number; status: string; progress: number; note: string | null; yt_progress?: number; at: number };

/** 3D sahna hodisasi (backend'dan WS orqali; xabar matni yo'q) */
export type SceneType =
  | "message_received"
  | "ai_thinking"
  | "reply_sent"
  | "escalated"
  | "pending_approval"
  | "approval_resolved"
  | "error"
  | "disconnected"
  | "planned";
export type SceneEvent = { type: SceneType; agent: AgentId; chatId?: number | null; timestamp: string; active?: boolean };

/**
 * Impuls — HAR DOIM real hodisa (event id) bilan: manbadan nishonga, bog'lanish bo'ylab uchadi.
 * size — ma'lumot hajmi (bayt): impuls kattaligi; status "error" — qizil.
 */
export type Pulse = {
  id: number;
  eventId: number | null;
  from: AgentId;
  to: AgentId;
  kind: EventKind;
  status: string;
  size: number;
  born: number;
  /** faqat test: animatsiyani shu lahzada to'xtatish (ms) */
  freezeAt?: number;
};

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
  /** ARES BRAIN: rejada, navbatini kutayotgan agentlar (performance.now) */
  planned: Partial<Record<AgentId, number>>;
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
  drawer: "queue" | "contacts" | "status" | "tasks" | "memory" | "security" | "mind" | null;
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
  /** TIRIK TARMOQ: tanlangan graf tuguni (kontakt, xotira, sayt …) */
  selectedGraph: string | null;
  hoveredNode: string | null;
  /** yulduz → effekt (xato / bajarildi / yangi) */
  nodeFx: Record<string, { kind: "error" | "done" | "new"; at: number }>;
  /** NEURAL ENGINE */
  agentsRt: Partial<Record<AgentId, AgentRuntime>>;
  health: Record<string, ServiceHealth>;
  healthLabels: Record<string, string>;
  connections: Connection[];
  /** bog'lanish juftligi ("core|agent:telegram") → oxirgi hodisa vaqti va xato vaqti (performance.now) */
  connFx: Record<string, { at: number; errorAt?: number }>;
  selectedEvent: number | null;
  selectedLink: { a: string; b: string } | null;
  /** Studio sahifasi (#studio/<tab>/<id>) — null bo'lsa koinot */
  studio: { tab: string; id: number | null } | null;
  studioLive: Record<number, StudioLive>;
  studioTick: number;
  /** Sticker Studio sahifasi (#stickers) */
  stickersOpen: boolean;
  /** ARES Neural Universe (#neural) — to'liq ekran WebGL neyron tarmoq olami */
  neuralOpen: boolean;
  /** ARES Command Center sahifasi (#command) — to'liq ekran 2D boshqaruv markazi */
  command: boolean;
  /** ARES Workflows sahifasi (#workflows) — avtomatlashtirish: trigger → agentlar → hisobot */
  workflows: boolean;
  stickerLive: Record<number, StickerLive>;
  stickerTick: number;
  /** NEURAL ENERGY NETWORK: agent tool'lari va ularning jonli signali */
  tools: ToolInfo[];
  /** tool kaliti → oxirgi signal (performance.now) */
  toolFx: Record<string, { phase: "start" | "ok" | "error"; at: number }>;
  selectedTool: string | null;
  hoveredTool: string | null;
  /** NEURAL CHAT: ochiqmi va yadroga xabar yetib borgan payt (performance.now) */
  chatOpen: boolean;
  /** Hamma nomlarni ko'rsatish (odatda faqat ARES Core va fokusdagi agent) */
  showLabels: boolean;
  /** Koinot rejimi: panellar yig'ilgan, faqat tarmoq */
  cosmos: boolean;
  chatPulse: number;
  /** agent → oxirgi muvaffaqiyat (yashil) va xato (qizil) signali (performance.now) — real hodisalardan */
  agentFx: Partial<Record<AgentId, { ok?: number; err?: number }>>;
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
  scene: { thinking: {}, pending: {}, errorAt: {}, flash: {}, activeAt: {}, planned: {}, recent: [] },
  devPanel: false,
  selectedNode: null,
  selectedGraph: null,
  hoveredNode: null,
  nodeFx: {},
  agentsRt: {},
  health: {},
  healthLabels: {},
  connections: [],
  connFx: {},
  selectedEvent: null,
  selectedLink: null,
  studio: null,
  studioLive: {},
  studioTick: 0,
  stickersOpen: false,
  neuralOpen: location.hash === "" || location.hash === "#" || location.hash.startsWith("#neural"),
  command: location.hash.startsWith("#command"),
  workflows: location.hash.startsWith("#workflows"),
  stickerLive: {},
  stickerTick: 0,
  tools: [],
  toolFx: {},
  selectedTool: null,
  hoveredTool: null,
  agentFx: {},
  chatOpen: false,
  showLabels: false,
  cosmos: false,
  chatPulse: 0,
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
    // NEURAL: impuls faqat haqiqiy hodisadan (manba ≠ nishon) — event id bilan
    let pulses = s.pulses.filter((p) => now - p.born < 4000);
    let connFx = s.connFx;
    if (ev.from !== ev.to) {
      pulses = [...pulses, { id: ++pulseId, eventId: ev.id, from: ev.from, to: ev.to, kind: ev.kind, status: ev.status ?? "ok", size: ev.size ?? 0, born: now }];
      const k = pairKey(nodeId(ev.from), nodeId(ev.to));
      const err = ev.status === "error";
      connFx = { ...connFx, [k]: { at: now, errorAt: err ? now : connFx[k]?.errorAt } };
    }
    // Living Universe: hodisa aniq yulduzga tegishli bo'lsa — o'sha yulduz effekt oladi
    const fxKind: "error" | "done" | "new" | null = ev.kind === "error" ? "error" : ev.kind === "task_done" ? "done" : ev.kind === "node" ? "new" : null;
    const nodeFx = ev.node && fxKind ? { ...s.nodeFx, [ev.node]: { kind: fxKind, at: now } } : s.nodeFx;
    // Agent signali: muvaffaqiyatli tugash — yashil, xato — qizil (faqat real hodisa holatidan)
    let agentFx = s.agentFx;
    const failed = ev.kind === "error" || ev.status === "error";
    const done = !failed && (ev.kind === "agent_done" || ev.kind === "task_done" || ev.kind === "result" || (ev.kind === "process" && ev.status === "ok"));
    if (failed || done) {
      agentFx = { ...agentFx };
      for (const a of new Set([ev.from, ev.to])) {
        if (a === "core" && ev.from !== "core") continue; // natija yadroga qaytdi — signal ishlagan agentda
        agentFx[a] = { ...agentFx[a], [failed ? "err" : "ok"]: now };
      }
    }
    return { events: [ev, ...s.events].slice(0, 60), activity, pulses, nodeFx, connFx, agentFx, tick: s.tick + 1 };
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
      planned: { ...s.scene.planned },
      recent: [...s.scene.recent.filter((t) => now - t < 60_000), now].slice(-200),
    };
    const pulses = s.pulses;
    const a = ev.agent;
    switch (ev.type) {
      // impulslar endi hodisalardan (pushEvent) — sahna hodisasi faqat holatni yangilaydi
      case "message_received":
      case "reply_sent":
        break;
      case "ai_thinking": {
        const cur = sc.thinking[a]?.n ?? 0;
        const n = ev.active ? cur + 1 : Math.max(0, cur - 1);
        sc.thinking[a] = { n, at: now };
        if (ev.active) delete sc.planned[a]; // ishga tushdi — endi kutmayapti
        if (ev.active && a !== "core") sc.thinking.core = { n: Math.max(1, sc.thinking.core?.n ?? 0), at: now };
        break;
      }
      case "planned":
        if (ev.active) sc.planned[a] = now;
        else delete sc.planned[a];
        break;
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

// ---------------- NEURAL ENGINE yordamchilari ----------------
export const nodeId = (a: string) => (a === "core" ? "core" : a.startsWith("agent:") ? a : `agent:${a}`);
/** Yo'nalishsiz juftlik kaliti (vizual ip ikki yo'nalishdagi bog'lanishlarni ko'rsatadi) */
export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
/** Shu ikki tugun orasida bazada bog'lanish bormi (ip faqat shunda chiziladi) */
export const hasConnection = (conns: Connection[], a: string, b: string) =>
  conns.some((c) => c.status !== "removed" && ((c.source_node_id === a && c.target_node_id === b) || (c.source_node_id === b && c.target_node_id === a)));

/** Tool chaqiruvi (WS "tool"): signal + hisoblagich */
export function applyToolEvent(ev: { agent: AgentId; tool: string; phase: "start" | "ok" | "error" }) {
  const now = performance.now();
  const k = toolKey(ev.agent, ev.tool);
  setState((s) => ({
    toolFx: { ...s.toolFx, [k]: { phase: ev.phase, at: now } },
    tools: s.tools.map((t) =>
      toolKey(t.agent, t.tool) !== k
        ? t
        : ev.phase === "start"
          ? { ...t, running: t.running + 1 }
          : { ...t, running: Math.max(0, t.running - 1), calls: t.calls + 1, errors: t.errors + (ev.phase === "error" ? 1 : 0), last_at: new Date().toISOString() }
    ),
  }));
}
