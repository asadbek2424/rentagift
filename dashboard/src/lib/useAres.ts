import { useEffect } from "react";
import { getState, pushEvent, setState, type AresEvent, type EventKind, type Snapshot } from "./store";
import type { AgentId } from "./agents";

/**
 * Backend bilan bog'lanish:
 *  - /api/snapshot — har 20 soniyada to'liq holat
 *  - /ws — jonli hodisalar (uzilsa avtomatik qayta ulanadi)
 * Token: ?token=... (keyin URL'dan olib tashlanib sessionStorage'da saqlanadi).
 * ?demo=1 yoki token yo'q bo'lsa — demo rejim (soxta ma'lumotlar).
 */

function readToken(): string | null {
  const url = new URL(location.href);
  const t = url.searchParams.get("token");
  if (t) {
    try {
      sessionStorage.setItem("ares_token", t);
    } catch {}
    url.searchParams.delete("token");
    history.replaceState(null, "", url.toString());
    return t;
  }
  try {
    return sessionStorage.getItem("ares_token");
  } catch {
    return null;
  }
}

export function useAres() {
  useEffect(() => {
    const demo = new URL(location.href).searchParams.has("demo");
    const token = readToken();
    if (demo || !token) return startDemo();

    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 1000;
    let snapTimer: number | undefined;

    const loadSnapshot = async () => {
      try {
        const r = await fetch(`/api/snapshot?token=${encodeURIComponent(token)}`, { cache: "no-store" });
        if (r.status === 401) {
          try {
            sessionStorage.removeItem("ares_token");
          } catch {}
          setState({ link: "offline" });
          return;
        }
        const snap = (await r.json()) as Snapshot;
        setState((s) => ({ snapshot: snap, events: s.events.length ? s.events : snap.recent }));
      } catch {
        /* keyingi urinishda */
      }
    };

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
      ws.onopen = () => {
        retry = 1000;
        setState({ link: "live" });
        loadSnapshot();
      };
      ws.onmessage = (m) => {
        const data = JSON.parse(m.data);
        if (data.type === "event") {
          pushEvent(data.event as AresEvent);
          // metrikalarni yangilash (debounce)
          window.clearTimeout(snapTimer);
          snapTimer = window.setTimeout(loadSnapshot, 1200);
        }
      };
      ws.onclose = () => {
        if (closed) return;
        setState({ link: "offline" });
        setTimeout(connect, retry);
        retry = Math.min(retry * 2, 15000);
      };
    };

    loadSnapshot();
    connect();
    const poll = window.setInterval(loadSnapshot, 20000);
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
  const counts = { received: 24, replies: 18, pending: 3, contacts: 57, spam: 9, memory: 42, reminders: 5, rules: 12 };
  const tasks: Record<string, number> = { developer: 31, research: 18, computer: 9, business: 12, secretary: 22, security: 7 };

  const snap = (): Snapshot => ({
    ts: new Date().toISOString(),
    telegram: { connected: true, canReply: true, mode: "on", aiKey: false, replyMode: "draft", drafts: 2, ...counts },
    core: { subscription: true },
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
        counts.pending++;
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
