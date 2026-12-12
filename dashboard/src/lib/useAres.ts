import { useEffect } from "react";
import { getState, pushEvent, setState, type AresEvent, type EventKind, type Snapshot } from "./store";
import type { AgentId } from "./agents";
import { demoUniverse, loadUniverse, scheduleUniverse } from "./universe";

/**
 * Backend bilan bog'lanish (cookie sessiya orqali — URL'da token YO'Q):
 *  - /api/snapshot — har 20 soniyada to'liq holat
 *  - /ws — jonli hodisalar (uzilsa avtomatik qayta ulanadi)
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

    const loadSnapshot = async (): Promise<boolean> => {
      try {
        const r = await fetch("/api/snapshot", { cache: "no-store", credentials: "same-origin" });
        if (r.status === 401) {
          setState({ link: "locked" });
          return false;
        }
        const snap = (await r.json()) as Snapshot;
        setState((s) => ({ snapshot: snap, events: s.events.length ? s.events : snap.recent }));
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
        loadSnapshot();
      };
      ws.onmessage = (m) => {
        const data = JSON.parse(m.data);
        if (data.type === "event") {
          const ev = data.event as AresEvent;
          pushEvent(ev);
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

    let poll: number | undefined;
    loadSnapshot().then((ok) => {
      if (!ok || closed) return;
      connect();
      loadUniverse();
      poll = window.setInterval(() => (loadSnapshot(), loadUniverse()), 20000);
    });
    return () => {
      closed = true;
      ws?.close();
      window.clearInterval(poll);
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
      ["core", "telegram", "developer", "research", "computer", "business", "secretary", "security", "memory"].map((id) => [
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
  });

  setState({ link: "demo", snapshot: snap() });

  const timers: number[] = [];
  const later = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));

  const telegramFlow = () => {
    const who = NAMES[Math.floor(Math.random() * NAMES.length)];
    const ask = ASKS[Math.floor(Math.random() * ASKS.length)];
    counts.received++;
    pushEvent(ev("message_in", "telegram", "core", `${who}: ${ask}`));
    if (Math.random() < 0.15) {
      counts.spam++;
      later(900, () => pushEvent(ev("spam", "telegram", "core", `🚫 ${who}: reklama bloklandi`)));
      return;
    }
    later(1300, () => {
      counts.replies++;
      pushEvent(ev("reply", "core", "telegram", `${who}ga javob yuborildi`));
      if (Math.random() < 0.35) {
        later(600, () => pushEvent(ev("notify", "telegram", "core", `⚠️ ${who}: buyurtma — sizga yetkazildi`)));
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
    });
    later(2600, () => {
      if (Math.random() < 0.5) pushEvent(ev("memory", agent, "memory", task));
    });
    later(3400, () => pushEvent(ev("agent_done", agent, "core", result)));
    later(4200, () => pushEvent(ev("result", "core", "core", result)));
  };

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
