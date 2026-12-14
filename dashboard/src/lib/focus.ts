import type { AgentId } from "./agents";
import { getState, setState } from "./store";

/**
 * FOCUS EFFEKTI: agent (yoki uning tool'i) ustiga kelinganda / tanlanganda — o'sha agent, uning tool'lari va tarmoq
 * tugunlari yorqin qoladi, qolgan hammasi ~18% ga xiralashadi. amount 0..1 silliq o'zgaradi (FocusDriver).
 */
export const focus = { agent: null as AgentId | null, amount: 0 };
const DIM = 0.82;

export function focusTarget(): AgentId | null {
  const s = getState();
  const h = s.hovered;
  if (h && h !== "core") return h;
  if (s.hoveredTool) return s.hoveredTool.split(":")[0] as AgentId;
  if (s.selected && s.selected !== "core") return s.selected;
  return null;
}
/** 1 — odatiy; fokus boshqa agentda bo'lsa — xira */
export function dimFor(agent: string | null | undefined): number {
  if (!focus.agent || focus.amount <= 0.001) return 1;
  return agent === focus.agent ? 1 : 1 - DIM * focus.amount;
}
export function stepFocus(dt: number) {
  const t = focusTarget();
  if (t && t !== focus.agent) {
    if (focus.amount > 0.05 && focus.agent) focus.amount = Math.max(0.6, focus.amount); // boshqa agentga o'tish — xiralik saqlanadi
    focus.agent = t;
  }
  const goal = t ? 1 : 0;
  focus.amount += (goal - focus.amount) * Math.min(1, dt * 8);
  if (!t && focus.amount < 0.01) (focus.agent = null), (focus.amount = 0);
}

/** "Nomlarni ko'rsatish" (hamma yozuvlar) — brauzerda eslab qolinadi */
export function initLabels() {
  try {
    if (localStorage.getItem("ares_labels") === "1") setState({ showLabels: true });
  } catch {
    /* saqlash mumkin emas */
  }
}
export function toggleLabels() {
  const v = !getState().showLabels;
  setState({ showLabels: v });
  try {
    localStorage.setItem("ares_labels", v ? "1" : "0");
  } catch {
    /* saqlash mumkin emas */
  }
}
