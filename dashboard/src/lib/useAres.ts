import { applyGraphEvent, loadGraph } from "./graph";
import { useEffect } from "react";
import { applyChatEvent } from "./chat";
import { applySceneEvent, applyToolEvent, getState, pushEvent, setState, syncSceneFromSnapshot, type AresEvent, type EventKind, type SceneEvent, type SceneType, type Snapshot, type StudioLive } from "./store";
import type { AgentId } from "./agents";
import { demoUniverse, loadUniverse, scheduleUniverse } from "./universe";
import { AGENTS } from "./agents";
import type { AgentRuntime, Connection, ServiceHealth, ToolInfo } from "./store";

/** NEURAL ENGINE: agentlarning real holati va bazadagi bog'lanishlar (WS bilan yangilanadi, polling yo'q) */
let connTimer: number | undefined;
export async function loadHealth() {
  try {
    const r = await fetch("/api/neural/health", { cache: "no-store", credentials: "same-origin" });
    if (!r.ok) return;
    const d = (await r.json()) as { services: ServiceHealth[]; labels: Record<string, string> };
    setState({ health: Object.fromEntries(d.services.map((x) => [x.service, x])), healthLabels: d.labels });
  } catch {
    /* keyinroq */
  }
}

export async function loadNeural() {
  try {
    const [a, c] = await Promise.all([
      fetch("/api/neural/agents", { cache: "no-store", credentials: "same-origin" }),
      fetch("/api/neural/connections", { cache: "no-store", credentials: "same-origin" }),
    ]);
    if (a.ok) {
      const list = (await a.json()) as AgentRuntime[];
      setState({ agentsRt: Object.fromEntries(list.map((x) => [x.agent_id, x])) });
    }
    if (c.ok) setState({ connections: (await c.json()) as Connection[] });
    const t = await fetch("/api/neural/tools", { cache: "no-store", credentials: "same-origin" });
    if (t.ok) setState({ tools: (await t.json()) as ToolInfo[] });
  } catch {
    /* keyinroq */
  }
}
const scheduleConnections = () => {
  window.clearTimeout(connTimer);
  connTimer = window.setTimeout(async () => {
    const r = await fetch("/api/neural/connections", { cache: "no-store", credentials: "same-origin" }).catch(() => null);
    if (r?.ok) setState({ connections: (await r.json()) as Connection[] });
  }, 800);
};

/**
 * Backend bilan bog'lanish (cookie sessiya orqali — URL'da token YO'Q):
 *  - /api/snapshot — sahifa ochilganda va qayta ulanganda (joriy holat: kutilayotganlar, xatolar, agentlar)
 *  - /ws — jonli hodisalar: "event" (Live Activity) va "scene" (3D sahna, matnsiz). Polling yo'q.
 * Sessiya bo'lmasa (401) — kirish ekrani. Demo faqat ?demo=1 bilan va aniq belgilangan.
 */
export function useAres() {
  useEffect(() => {
    if (new URL(location.href).searchParams.has("demo")) {
      const a = startDemo();
      const b = demoUniverse();
      return () => (a(), b());
    }

    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 1000;
    let snapTimer: number | undefined;
    let first = true;

    const loadSnapshot = async (): Promise<boolean> => {
      try {
        const r = await fetch("/api/snapshot", { cache: "no-store", credentials: "same-origin" });
        if (r.status === 401) {
          setState({ link: "locked" });
          return false;
        }
        const snap = (await r.json()) as Snapshot;
        setState((s) => ({ snapshot: snap, events: s.events.length ? s.events : snap.recent }));
        if (first) {
          syncSceneFromSnapshot(snap); // sahna darhol to'g'ri holatda (aylanuvchi halqalar va h.k.)
          first = false;
        }
        return true;
      } catch {
        return true; // tarmoq xatosi — keyinroq qayta urinamiz
      }
    };

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/ws`);
      ws.onopen = () => {
        retry = 1000;
        setState({ link: "live" });
        first = true; // qayta ulanganda holat to'liq tiklanadi
        loadSnapshot();
        loadUniverse();
        loadNeural();
        void loadGraph();
        void loadHealth();
      };
      ws.onmessage = (m) => {
        const data = JSON.parse(m.data);
        if (data.type === "scene") {
          applySceneEvent(data.event as SceneEvent);
          if (data.event.type === "pending_approval" || data.event.type === "approval_resolved" || data.event.type === "error") {
            window.clearTimeout(snapTimer);
            snapTimer = window.setTimeout(loadSnapshot, 1200);
          }
        }
        if (data.type === "agent") {
          const rt = data.agent as AgentRuntime;
          setState((s) => ({ agentsRt: { ...s.agentsRt, [rt.agent_id]: rt } }));
        }
        if (data.type === "tool") applyToolEvent(data.tool);
        if (data.type === "graph") applyGraphEvent(data.graph);
        if (data.type === "health") setState((s) => ({ health: { ...s.health, [data.health.service]: data.health } }));
        if (data.type === "chat") applyChatEvent(data.chat);
        if (data.type === "studio") {
          const ev = data.event as Omit<StudioLive, "at">;
          setState((s) => ({ studioLive: { ...s.studioLive, [ev.id]: { ...ev, at: Date.now() } } }));
        }
        if (data.type === "stickers") {
          const ev = data.event as { id: number; status: string; step: string | null };
          setState((s) => ({ stickerLive: { ...s.stickerLive, [ev.id]: { ...ev, at: Date.now() } }, stickerTick: ev.status === "working" ? s.stickerTick : s.stickerTick + 1 }));
        }
        if (data.type === "event") {
          const ev = data.event as AresEvent;
          pushEvent(ev);
          // yangi bog'lanish paydo bo'ldi — ro'yxatni yangilaymiz (ip chiziladi)
          if (ev.connectionId && !getState().connections.some((c) => c.connection_id === ev.connectionId)) scheduleConnections();
          if (ev.from === "studio" || ev.to === "studio") setState((s) => ({ studioTick: s.studioTick + 1 }));
          if (["node", "memory", "task_done", "error", "agent_done"].includes(ev.kind)) scheduleUniverse();
          window.clearTimeout(snapTimer);
          snapTimer = window.setTimeout(loadSnapshot, 1200);
        }
      };
      ws.onclose = async () => {
        if (closed) return;
        if (!(await loadSnapshot())) return; // sessiya tugagan — qayta ulanmaymiz
        setState({ link: "offline" });
        setTimeout(connect, retry);
        retry = Math.min(retry * 2, 15000);
      };
    };

    loadSnapshot().then((ok) => {
      if (!ok || closed) return;
      connect();
      loadUniverse();
      loadNeural();
    });
    return () => {
      closed = true;
      ws?.close();
    };
  }, []);
}

// ---------------- DEMO ----------------

const NAMES = ["Ali", "Dilnoza", "Sardor", "Kamola", "Bekzod", "Malika", "Jasur", "Nodira"];
const ASKS = [
  "Salom, sayt yaratib berasizmi? Narxi qancha?",
  "Telegram bot kerak edi, do'kon uchun",
  "Здравствуйте, сколько стоит лендинг?",
  "Hi! Do you build mini apps?",
  "Portfolio ko'rsata olasizmi?",
  "Ertaga uchrashsak bo'ladimi?",
];
const TASKS: [AgentId, string, string][] = [
  ["developer", "GiftRent botida webhook xatosini tuzat", "webhook handler tuzatildi"],
  ["research", "Raqobatchi mini app'larni tahlil qil", "5 ta raqobatchi topildi"],
  ["security", "OMONIX kodini zaifliklarga tekshir", "2 ta medium topilma"],
  ["secretary", "Ertaga 10:00 ga uchrashuv eslatmasi", "eslatma qo'yildi"],
  ["computer", "Server diskini tekshir", "disk 41% band"],
  ["business", "Bu hafta nechta mijoz yozdi?", "14 ta mijoz, 6 tasi buyurtma"],
];

function startDemo() {
  let id = 1;
  const t0 = Date.now();
  const ev = (kind: EventKind, from: AgentId, to: AgentId, text: string): AresEvent => ({
    id: id++,
    ts: new Date().toISOString(),
    kind,
    from,
    to,
    text,
  });
  const counts = { received: 24, replies: 18, contacts: 57, spam: 9, memory: 42, reminders: 5, rules: 12 };
  const tasks: Record<string, number> = { developer: 31, research: 18, computer: 9, business: 12, secretary: 22, security: 7 };

  const snap = (): Snapshot => ({
    ts: new Date().toISOString(),
    telegram: { connected: true, canReply: true, mode: "on", aiKey: false, replyMode: "draft", queue: { drafts: 2, waiting: 1, total: 3 }, ...counts },
    core: { subscription: true, subagents: ["developer", "research", "computer", "business", "secretary", "security"], processed_24h: 41 },
    status: Object.fromEntries(
      ["core", "telegram", "developer", "research", "computer", "business", "secretary", "security", "memory", "studio", "stickers", "pc"].map((id) => [
        id,
        id === "computer" ? { state: "not_configured", reason: "Demo: misol uchun ulanmagan" } : { state: "idle" },
      ])
    ) as Snapshot["status"],
    agents: Object.fromEntries(
      [...Object.entries(tasks), ["core", 64], ["memory", counts.memory]].map(([k, v]) => [
        k,
        { tasks: Number(v), tasks_24h: Math.round(Number(v) / 4), last_active: new Date(t0).toISOString() },
      ])
    ),
    recent: [],
    studio: { total: 3, working: 1, awaiting: 1, published: 1, failed: 0, today: 1, src_sec: 5400, out_sec: 2100, on_youtube: 2, youtube: "Demo kanal", channel: "Demo studio", ffmpeg: true },
    stickers: { total: 4, working: 0, ready: 4, failed: 0, in_pack: 3, today: 1 },
  });

  setState({ link: "demo", snapshot: snap() });
  // Demo: yadro ↔ agent iplari (DEMO deb belgilangan, bazadan emas)
  setState({
    connections: AGENTS.filter((a) => a.id !== "core").map((a, i) => ({
      connection_id: -(i + 1), source_node_id: "core", target_node_id: `agent:${a.id}`, connection_type: "demo", origin: "code" as const,
      status: "idle" as const, note: "DEMO", event_count: 0, last_event_id: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    })),
  });

  const timers: number[] = [];
  const later = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));

  const sc = (type: SceneType, agent: AgentId, active?: boolean) =>
    applySceneEvent({ type, agent, timestamp: new Date().toISOString(), ...(active !== undefined ? { active } : {}) });

  const telegramFlow = () => {
    const who = NAMES[Math.floor(Math.random() * NAMES.length)];
    const ask = ASKS[Math.floor(Math.random() * ASKS.length)];
    counts.received++;
    pushEvent(ev("message_in", "telegram", "core", `${who}: ${ask}`));
    sc("message_received", "telegram");
    later(900, () => sc("ai_thinking", "telegram", true));
    if (Math.random() < 0.15) {
      counts.spam++;
      later(900, () => (pushEvent(ev("spam", "telegram", "core", `🚫 ${who}: reklama bloklandi`)), sc("ai_thinking", "telegram", false)));
      return;
    }
    later(1300, () => {
      counts.replies++;
      pushEvent(ev("reply", "core", "telegram", `${who}ga javob yuborildi`));
      sc("ai_thinking", "telegram", false);
      sc("reply_sent", "telegram");
      if (Math.random() < 0.35) {
        later(600, () => (pushEvent(ev("notify", "telegram", "core", `⚠️ ${who}: buyurtma — sizga yetkazildi`)), sc("escalated", "telegram")));
      }
      if (Math.random() < 0.4) later(900, () => pushEvent(ev("memory", "telegram", "memory", `${who} — yangi mijoz`)));
    });
  };

  const taskFlow = () => {
    const [agent, task, result] = TASKS[Math.floor(Math.random() * TASKS.length)];
    pushEvent(ev("task", "core", "core", task));
    later(700, () => {
      tasks[agent] = (tasks[agent] ?? 0) + 1;
      pushEvent(ev("delegate", "core", agent, task));
      sc("ai_thinking", "core", true);
      sc("ai_thinking", agent, true);
    });
    later(2600, () => {
      if (Math.random() < 0.5) pushEvent(ev("memory", agent, "memory", task));
    });
    later(3400, () => (pushEvent(ev("agent_done", agent, "core", result)), sc("ai_thinking", agent, false), sc("ai_thinking", "core", false)));
    later(4200, () => pushEvent(ev("result", "core", "core", result)));
  };

  // ?demo=1&quiet=1 — avtomatik soxta hodisalarsiz (Shift+D paneli bilan animatsiyalarni bittalab tekshirish uchun)
  if (new URL(location.href).searchParams.has("quiet")) return () => timers.forEach(clearTimeout);

  // boshlang'ich feed
  telegramFlow();
  later(1500, taskFlow);

  const loop = window.setInterval(() => {
    if (Math.random() < 0.55) telegramFlow();
    else taskFlow();
    setState({ snapshot: snap() });
  }, 3800);

  return () => {
    window.clearInterval(loop);
    timers.forEach(clearTimeout);
  };
}

export const isActive = (agent: AgentId, now = performance.now()) => {
  const t = getState().activity[agent];
  return t !== undefined && now - t < 6000;
};
