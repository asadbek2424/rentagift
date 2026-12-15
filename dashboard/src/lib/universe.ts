import { getState, setState } from "./store";

export type NodeType = "core" | "agent" | "project" | "memory" | "task" | "integration" | "video" | "sticker";
export type NodeStatus = "ok" | "active" | "error" | "done" | "off";
export type UNode = {
  id: string;
  type: NodeType;
  name: string;
  status: NodeStatus;
  parent: string | null;
  links: string[];
  detail?: string;
  created_at?: string;
  /** Bazada saqlangan doimiy joylashuv (otaga nisbatan) */
  pos?: { dist: number; az: number; el: number };
  parentConn?: number | null;
  ref?: { table: string; id: string } | null;
};

/** Yulduz turi → rang va nom (legend jadvali bilan bir xil) */
export const NODE_TYPES: Record<NodeType, { color: string; label: string; desc: string; size: number }> = {
  // faqat ko'k-binafsha tuslar: turlar yorqinlik va kattalik bilan ajraladi
  core: { color: "#ffffff", label: "Core", desc: "Markaziy AI", size: 0 },
  agent: { color: "#7fd4ff", label: "Agent", desc: "AI agent (shishasimon shar)", size: 0 },
  project: { color: "#bfe8ff", label: "Project", desc: "Loyiha", size: 0.13 },
  memory: { color: "#a58bff", label: "Memory", desc: "Saqlangan xotira", size: 0.075 },
  task: { color: "#5fb2ff", label: "Task", desc: "Vazifa", size: 0.08 },
  integration: { color: "#3a8fff", label: "Integration", desc: "Telegram, GitHub, Railway va boshqalar", size: 0.1 },
  video: { color: "#8fc8ff", label: "Video", desc: "Stick War Studio videosi (har biri alohida yulduz)", size: 0.085 },
  sticker: { color: "#ff8fe0", label: "Stiker", desc: "Sticker Studio yasagan animatsiyali stiker", size: 0.07 },
};

export const STATUS_LABEL: Record<NodeStatus, string> = {
  ok: "Ishlayapti",
  active: "Jarayonda",
  error: "Xatolik",
  done: "Bajarilgan",
  off: "Ulanmagan / to'xtatilgan",
};

let inflight = false;
let again = false;
export async function loadUniverse() {
  if (inflight) return void (again = true);
  inflight = true;
  try {
    const r = await fetch("/api/universe", { cache: "no-store", credentials: "same-origin" });
    if (r.ok) setState({ universe: ((await r.json()) as { nodes: UNode[] }).nodes });
  } catch {
    /* keyinroq qayta */
  } finally {
    inflight = false;
    if (again) (again = false), loadUniverse();
  }
}

let timer: number | undefined;
/** Hodisalardan keyin koinotni qayta yig'ish (bir nechta hodisa bitta so'rovga birlashadi) */
export function scheduleUniverse(ms = 700) {
  window.clearTimeout(timer);
  timer = window.setTimeout(loadUniverse, ms);
}

/** Yulduz effekti: xato (qizil), bajarildi (yashil), yangi (oq chaqnash) */
export function nodeFx(id: string, kind: "error" | "done" | "new") {
  setState((s) => ({ nodeFx: { ...s.nodeFx, [id]: { kind, at: performance.now() } } }));
}

// ---------------- DEMO (?demo=1) ----------------
const DEMO_PROJECTS = ["GiftRent", "OMONIX", "ARES", "Archamiz", "ShadowDash"];
const DEMO_MEM = ["Mijoz narx so'radi", "Railway deploy sozlamasi", "Mini App dizayn qarori", "Escrow komissiya", "Godot prototip", "Webhook tuzatish"];
const DEMO_TASKS = ["Landing sahifani tugatish", "Botga to'lov qo'shish", "Ertaga 10:00 uchrashuv", "SSL yangilash", "README yozish"];

export function demoUniverse() {
  const nodes: UNode[] = [{ id: "core", type: "core", name: "ARES Core", status: "ok", parent: null, links: [] }];
  for (const a of ["telegram", "developer", "research", "computer", "business", "secretary", "security", "memory", "studio", "stickers", "pc"])
    nodes.push({ id: `agent:${a}`, type: "agent", name: a, status: "ok", parent: "core", links: [] });
  DEMO_PROJECTS.forEach((n, i) => nodes.push({ id: `project:${i}`, type: "project", name: n, status: "ok", parent: "agent:developer", links: ["core"], detail: "Demo loyiha" }));
  DEMO_MEM.forEach((n, i) => nodes.push({ id: `memory:${i}`, type: "memory", name: n, status: "ok", parent: i % 2 ? `project:${i % 5}` : "agent:memory", links: [], detail: "Demo xotira" }));
  DEMO_TASKS.forEach((n, i) => nodes.push({ id: `task:${i}`, type: "task", name: n, status: i === 0 ? "done" : "active", parent: i % 2 ? "agent:secretary" : `project:${i}`, links: [] }));
  [["int:business", "Telegram Business", "agent:telegram"], ["int:userbot", "Userbot", "agent:telegram"], ["int:github", "GitHub", "agent:developer"], ["int:railway", "Railway", "agent:computer"], ["int:hq", "ARES HQ", "core"]].forEach(
    ([id, name, parent]) => nodes.push({ id, type: "integration", name, status: "ok", parent, links: [] })
  );
  ["Stick War #1 — 12 jang", "Stick War #2 — Final boss", "Stick War #3 — Giant rush"].forEach((n, i) =>
    nodes.push({ id: `video:${i}`, type: "video", name: n, status: i === 0 ? "done" : i === 1 ? "ok" : "active", parent: "agent:studio", links: [], detail: "Demo video" })
  );
  ["Raqsga tushayotgan mushuk", "Yurak urishi", "Sakrayotgan logo"].forEach((n, i) =>
    nodes.push({ id: `sticker:${i}`, type: "sticker", name: n, status: "done", parent: "agent:stickers", links: [], detail: "Demo stiker" })
  );
  [["Uy ⭐", "ok"], ["Noutbuk", "off"]].forEach(([n, st], i) =>
    nodes.push({ id: `int:pc:${i}`, type: "integration", name: n, status: st as "ok" | "off", parent: "agent:pc", links: [], detail: "Demo kompyuter" })
  );
  setState({ universe: nodes });

  if (new URL(location.href).searchParams.has("quiet")) return () => {};
  let n = 100;
  const loop = window.setInterval(() => {
    const u = [...getState().universe];
    const r = Math.random();
    if (r < 0.35) {
      const id = `memory:${n++}`;
      u.push({ id, type: "memory", name: DEMO_MEM[n % DEMO_MEM.length], status: "ok", parent: Math.random() < 0.5 ? "agent:memory" : `project:${n % 5}`, links: [] });
      if (u.filter((x) => x.type === "memory").length > 24) u.splice(u.findIndex((x) => x.type === "memory"), 1); // eskisi yo'qoladi
      setState({ universe: u });
      nodeFx(id, "new");
    } else if (r < 0.6) {
      const t = u.find((x) => x.type === "task" && x.status === "active");
      if (t) {
        t.status = "done";
        setState({ universe: u.map((x) => (x.id === t.id ? { ...t } : x)) });
        nodeFx(t.id, "done");
      }
      const id = `task:${n++}`;
      setState({ universe: [...getState().universe, { id, type: "task", name: DEMO_TASKS[n % DEMO_TASKS.length], status: "active", parent: "agent:secretary", links: [] }] });
      nodeFx(id, "new");
    }
  }, 4200);
  return () => window.clearInterval(loop);
}
