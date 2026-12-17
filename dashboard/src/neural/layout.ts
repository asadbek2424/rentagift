import * as THREE from "three";
import { AGENTS } from "../lib/agents";
import { graph, type GNode } from "../lib/graph";
import { TRUNKS, lenAt, type Tree } from "./tree";

/** Real tugunlarni (agentlar, tool'lar, kontaktlar, loyihalar, xotira…) tarmoq skeletiga joylashtirish. Deterministik. */

export function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const hashDir = (s: string) => {
  const h1 = hash(s + "#a") / 4294967296;
  const h2 = hash(s + "#b") / 4294967296;
  const z = h1 * 2 - 1;
  const r = Math.sqrt(1 - z * z);
  return new THREE.Vector3(r * Math.cos(h2 * Math.PI * 2), z, r * Math.sin(h2 * Math.PI * 2));
};

/** Agent → trunk raqami. Ma'lum agentlar o'z tartibida, yangilari — xesh bo'yicha bo'sh shoxga. */
export function agentSlots(): Map<string, number> {
  const slot = new Map<string, number>();
  const used = new Set<number>();
  const known = AGENTS.filter((a) => a.id !== "core").map((a) => `agent:${a.id}`);
  known.forEach((id, i) => {
    if (i < TRUNKS) (slot.set(id, i), used.add(i));
  });
  const extra = [...graph.nodes.values()].filter((n) => n.type === "agent" && !slot.has(n.id)).map((n) => n.id).sort();
  for (const id of extra) {
    let s = hash(id) % TRUNKS;
    for (let k = 0; k < TRUNKS && used.has(s); k++) s = (s + 1) % TRUNKS;
    slot.set(id, s);
    used.add(s);
  }
  return slot;
}

/** Tugunning agenti (ota zanjiri bo'ylab) */
function agentOf(n: GNode): string | null {
  let cur: GNode | undefined = n;
  for (let i = 0; i < 8 && cur; i++) {
    if (cur.type === "agent") return cur.id;
    if (!cur.parent) return null;
    cur = graph.nodes.get(cur.parent);
  }
  return null;
}

const LVL: Partial<Record<GNode["type"], [number, number]>> = {
  tool: [1, 2],
  skill: [1, 2],
  contact: [2, 4],
  group: [2, 3],
  project: [2, 3],
  memory: [3, 5],
  task: [3, 5],
  file: [4, 5],
};

export function layoutReal(tree: Tree, slot: Map<string, number>) {
  const pos = new Map<string, THREE.Vector3>();
  pos.set("core", new THREE.Vector3());
  for (const [id, s] of slot) pos.set(id, tree.trunkTip[s].clone());
  const place = (n: GNode, depth = 0): THREE.Vector3 | null => {
    const hit = pos.get(n.id);
    if (hit) return hit;
    if (depth > 8) return null;
    const parent = n.parent ? graph.nodes.get(n.parent) : undefined;
    let p: THREE.Vector3 | null = null;
    // otasi agent emas (masalan fayl → loyiha) — otasi yonida, kichikroq masofada
    if (parent && parent.type !== "agent" && parent.id !== "core") {
      const pp = place(parent, depth + 1);
      if (pp) p = pp.clone().addScaledVector(hashDir(n.id), lenAt(5) * (1 + (hash(n.id) % 100) / 100));
    }
    if (!p) {
      const ag = agentOf(n);
      const t = ag && slot.has(ag) ? slot.get(ag)! : hash(n.id) % TRUNKS;
      const [lo, hi] = LVL[n.type] ?? [2, 5];
      const cand = tree.pool[t].filter((j) => j.lvl >= lo && j.lvl <= hi);
      const list = cand.length ? cand : tree.pool[t];
      const j = list[hash(n.id) % list.length];
      p = j.pos.clone().addScaledVector(hashDir(n.id), lenAt(j.lvl) * 0.18);
    }
    pos.set(n.id, p);
    return p;
  };
  for (const n of graph.nodes.values()) place(n);
  return pos;
}
