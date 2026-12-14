import * as THREE from "three";
import { AGENTS, type AgentId } from "../lib/agents";
import { getState, isThinking, toolKey, type ToolInfo } from "../lib/store";
import { agentState } from "./Links";

/**
 * Energiya tarmog'i uchun umumiy yordamchilar:
 *  - agent indeksi (shader uniform massivlari uchun), 10 — umumiy (ambient) tolalar
 *  - agentning vizual holati — FAQAT real holatdan (agentsRt, sahna hodisalari, real hodisa natijalari)
 *  - tool tugunlarining joylashuvi (agent atrofida, tashqi tomonda yoy bo'ylab)
 */
export const AGENT_INDEX = Object.fromEntries(AGENTS.map((a, i) => [a.id, i])) as Record<AgentId, number>;
export const AMBIENT = AGENTS.length; // 10
export const SLOTS = AGENTS.length + 1;

const decay = (at: number | undefined, now: number, ms: number) => (at === undefined ? 0 : Math.max(0, 1 - (now - at) / ms));

export type AgentVisual = { act: number; ok: number; err: number; hot: number; off: number; wait: number };

export function agentVisual(id: AgentId, now = performance.now()): AgentVisual {
  const s = getState();
  const st = agentState(id);
  const working = isThinking(id, now) || s.agentsRt[id]?.status === "working";
  const recent = Math.max(decay(s.scene.activeAt[id], now, 4000), decay(s.activity[id], now, 4000) * 0.8);
  const fx = s.agentFx[id];
  const hot = s.selected === id || s.hovered === id ? 1 : s.selectedTool?.startsWith(id + ":") || s.hoveredTool?.startsWith(id + ":") ? 0.6 : 0;
  return {
    act: st === "ok" ? Math.max(working ? 1 : 0, recent) : 0,
    ok: decay(fx?.ok, now, 2600),
    err: Math.max(decay(fx?.err, now, 3200), decay(s.scene.errorAt[id], now, 3200), st === "error" ? 0.4 : 0),
    hot,
    off: st === "not_configured" ? 1 : 0,
    // ARES BRAIN: rejada, navbatini kutyapti (real reja hodisasidan); ishlay boshlasa — 0
    wait: s.scene.planned[id] !== undefined && !working ? 1 : 0,
  };
}

export type ToolVisual = { act: number; ok: number; err: number; hot: number };
export function toolVisual(t: ToolInfo, now = performance.now()): ToolVisual {
  const s = getState();
  const k = toolKey(t.agent, t.tool);
  const fx = s.toolFx[k];
  const start = fx?.phase === "start" ? decay(fx.at, now, 30_000) : 0;
  return {
    act: Math.max(t.running > 0 ? 1 : 0, start > 0 ? 1 : 0, fx && fx.phase !== "start" ? decay(fx.at, now, 1500) * 0.7 : 0),
    ok: fx?.phase === "ok" ? decay(fx.at, now, 2200) : 0,
    err: fx?.phase === "error" ? decay(fx.at, now, 3500) : 0,
    hot: s.selectedTool === k || s.hoveredTool === k ? 1 : 0,
  };
}

/** Tool joylashuvi: agentning tashqi tomonida yoy bo'ylab, ikki chuqurlik qatorida (bir-birini yopmasin) */
export function toolLayout(tools: ToolInfo[], agentPos: (id: AgentId) => THREE.Vector3) {
  const by = new Map<AgentId, ToolInfo[]>();
  for (const t of tools) (by.get(t.agent) ?? by.set(t.agent, []).get(t.agent)!).push(t);
  const out = new Map<string, { pos: THREE.Vector3; ctrl: THREE.Vector3; anchor: THREE.Vector3 }>();
  for (const [agent, list] of by) {
    if (agent === "core") continue;
    // SAYYORA SIRTI: tool'lar agent atrofida, sharga yopishgan holda (tashqariga "soch" bo'lib chiqmaydi)
    const P = agentPos(agent);
    const R = P.length();
    const nrm = P.clone().normalize();
    let u = new THREE.Vector3(0, 1, 0).cross(nrm);
    if (u.lengthSq() < 1e-3) u = new THREE.Vector3(1, 0, 0);
    u.normalize();
    const v = nrm.clone().cross(u).normalize();
    const n = list.length;
    list.forEach((t, i) => {
      const ang = (i / n) * Math.PI * 2 + 0.3;
      const rr = 1.25 + (i % 2) * 0.45 + Math.floor(i / 12) * 0.5;
      const p = P.clone().addScaledVector(u, Math.cos(ang) * rr).addScaledVector(v, Math.sin(ang) * rr);
      const pos = p.normalize().multiplyScalar(R + 0.15); // sirtga qayta "bosamiz", biroz baland
      const ctrl = P.clone().lerp(pos, 0.5).normalize().multiplyScalar(R + 0.35);
      out.set(toolKey(t.agent, t.tool), { pos, ctrl, anchor: P });
    });
  }
  return out;
}
