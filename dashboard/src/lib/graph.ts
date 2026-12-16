import { useSyncExternalStore } from "react";

/**
 * TIRIK TARMOQ holati (backend: /api/graph + WS "graph").
 * Sahna har kadrda shu yerdan o'qiydi (React qayta chizilmaydi); UI (hisoblagich, karta) — subscribe orqali.
 */
export type GNodeType = "core" | "agent" | "tool" | "contact" | "group" | "memory" | "project" | "task" | "video" | "sticker" | "file" | "domain" | "service" | "skill" | "workflow";
export type GNode = { id: string; type: GNodeType; label: string; parent: string | null; born_at: string; last_at: string; hits: number };
export type GEdge = { src: string; dst: string; kind: string; weight: number; hits: number; born_at: string; last_at: string };
export type Pulse = { path: string[]; kind: string; t0: number };

export const TYPE_INFO: Record<GNodeType, { label: string; color: string }> = {
  core: { label: "Yadro", color: "#e4f5ff" },
  agent: { label: "Agent", color: "#7fd0ff" },
  tool: { label: "Tool", color: "#5aa8ff" },
  contact: { label: "Kontakt", color: "#62e6c8" },
  group: { label: "Guruh", color: "#3fc8a8" },
  memory: { label: "Xotira", color: "#b48cff" },
  project: { label: "Loyiha", color: "#ffc75a" },
  task: { label: "Vazifa", color: "#ff9f6b" },
  video: { label: "Video", color: "#ff6b8b" },
  sticker: { label: "Stiker", color: "#ff8fe0" },
  file: { label: "Fayl", color: "#f2f6ff" },
  domain: { label: "Sayt", color: "#4fb6ff" },
  service: { label: "Xizmat", color: "#8ff0c4" },
  skill: { label: "Qobiliyat", color: "#ffc54d" },
  workflow: { label: "Workflow", color: "#38c6ff" },
};

const ekey = (a: string, b: string) => `${a}>${b}`;

type G = {
  nodes: Map<string, GNode>;
  edges: Map<string, GEdge>;
  /** brauzer vaqti (performance.now) — tug'ilish animatsiyasi uchun; tarixdan yuklanganlar uchun yo'q */
  bornAt: Map<string, number>;
  /** bog'lanish oxirgi marta ishlatilgan payt (performance.now) — porlash */
  hotAt: Map<string, number>;
  /** impuls yetib kelgan tugun (performance.now) — chaqnash; xato bo'lsa qizil */
  flashAt: Map<string, { t: number; err: boolean }>;
  /** oxirgi real yurak urishi (xizmat tekshiruvi) — performance.now */
  beatAt: number;
  /** qidiruvda tanlangan tugungacha real yo'l ("a|b" juftliklari) — tanlov yoritmasi */
  focus: Set<string>;
  pulses: Pulse[];
  today: { nodes: number; edges: number };
  tauSec: number;
  loaded: boolean;
  /** tuzilish o'zgardi (tugun/bog'lanish qo'shildi/o'chdi) — sahna geometriyani yangilaydi */
  structure: number;
  /** o'sish tarixi: null — hozir; aks holda shu vaqtgacha tug'ilganlar ko'rinadi (ms epoch) */
  timeAt: number | null;
};

export const graph: G = {
  nodes: new Map(),
  edges: new Map(),
  bornAt: new Map(),
  hotAt: new Map(),
  flashAt: new Map(),
  beatAt: 0,
  focus: new Set(),
  pulses: [],
  today: { nodes: 0, edges: 0 },
  tauSec: 7 * 24 * 3600,
  loaded: false,
  structure: 0,
  timeAt: null,
};

const subs = new Set<() => void>();
let ver = 0;
const notify = () => {
  ver++;
  for (const f of subs) f();
};
export function useGraphVersion() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => ver
  );
}
export function setTimeAt(t: number | null) {
  graph.timeAt = t;
  graph.structure++;
  notify();
}

/** Hozirgi (so'nish hisoblangan) vazn */
export function effWeight(e: GEdge, nowMs = Date.now()) {
  const dt = Math.max(0, (nowMs - Date.parse(e.last_at)) / 1000);
  return e.weight * Math.exp(-dt / graph.tauSec);
}

export async function loadGraph() {
  try {
    const r = await fetch("/api/graph", { cache: "no-store", credentials: "same-origin" });
    if (!r.ok) return;
    const d = (await r.json()) as { nodes: GNode[]; edges: GEdge[]; today: { nodes: number; edges: number }; tau_sec: number };
    graph.nodes = new Map(d.nodes.map((n) => [n.id, n]));
    graph.edges = new Map(d.edges.map((e) => [ekey(e.src, e.dst), e]));
    graph.today = d.today;
    graph.tauSec = d.tau_sec;
    graph.loaded = true;
    graph.structure++;
    notify();
  } catch {
    /* keyinroq qayta urinamiz (WS qayta ulanganda) */
  }
}

/** Tugundan yadrogacha real ota zanjiri: [tugun, ota, …, "core"] */
function chainToCore(id: string): string[] {
  const path = [id];
  let cur = graph.nodes.get(id);
  for (let i = 0; i < 5 && cur && cur.id !== "core"; i++) {
    const p = cur.parent ?? (cur.type === "agent" ? "core" : null);
    if (!p || path.includes(p)) break;
    path.push(p);
    cur = graph.nodes.get(p);
  }
  if (path[path.length - 1] !== "core") path.push("core");
  return path;
}

/** WS "graph" xabari */
export function applyGraphEvent(ev: any) {
  const now = performance.now();
  if (ev.op === "grow") {
    let changed = false;
    const born = new Set<string>(ev.born ?? []);
    for (const n of ev.nodes as GNode[]) {
      if (!graph.nodes.has(n.id)) {
        changed = true;
        graph.bornAt.set(n.id, now);
        if (born.has(n.id)) graph.today.nodes++;
      }
      graph.nodes.set(n.id, n);
    }
    for (const e of ev.edges as GEdge[]) {
      const k = ekey(e.src, e.dst);
      if (!graph.edges.has(k)) {
        changed = true;
        graph.bornAt.set(k, now);
        graph.today.edges++;
      }
      graph.edges.set(k, e);
      graph.hotAt.set(k, now);
    }
    if (changed) graph.structure++;
    // YADRO BILAN ALOQA: yangi tug'ilgan tugun yadrodan chiqib o'z joyiga boradi (oltin impuls),
    // mavjud tugun yangilansa — uning ma'lumoti ota zanjiri bo'ylab yadroga oqib keladi. Faqat real "grow" hodisasidan.
    let n = 0;
    for (const node of ev.nodes as GNode[]) {
      if (node.id === "core" || node.type === "agent" || node.type === "tool" || n >= 6) continue;
      const path = chainToCore(node.id);
      if (path.length < 2) continue;
      const isNew = graph.bornAt.get(node.id) === now;
      graph.pulses.push({ path: isNew ? [...path].reverse() : path, kind: isNew ? "birth" : "absorb", t0: now + n * 120 });
      n++;
    }
    notify();
  } else if (ev.op === "pulse") {
    graph.pulses.push({ path: ev.path, kind: ev.kind, t0: now });
    if (ev.kind === "heartbeat" || ev.kind === "heartbeat_err") graph.beatAt = now;
    if (graph.pulses.length > 240) graph.pulses.splice(0, graph.pulses.length - 240);
  } else if (ev.op === "gone") {
    graph.nodes.delete(ev.id);
    for (const k of [...graph.edges.keys()]) if (k.startsWith(ev.id + ">") || k.endsWith(">" + ev.id)) graph.edges.delete(k);
    graph.structure++;
    notify();
  }
}

/** Tugun qo'shnilari (karta uchun) */
export function neighbors(id: string) {
  const out: { node: GNode; edge: GEdge; w: number }[] = [];
  for (const e of graph.edges.values()) {
    const o = e.src === id ? e.dst : e.dst === id ? e.src : null;
    if (!o) continue;
    const n = graph.nodes.get(o);
    if (n) out.push({ node: n, edge: e, w: effWeight(e) });
  }
  return out.sort((a, b) => b.w - a.w);
}

/** Tarix rejimida ko'rinadimi */
export const visibleAt = (bornIso: string) => graph.timeAt === null || Date.parse(bornIso) <= graph.timeAt;
