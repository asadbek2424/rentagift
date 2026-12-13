import { useEffect, useState } from "react";
import { AGENTS, type AgentId } from "../lib/agents";
import { applySceneEvent, getState, setState, useStore, type SceneType } from "../lib/store";

/**
 * Yashirin test paneli (Shift+D): har bir sahna hodisasini qo'lda yuborib, animatsiyani tekshirish.
 * Faqat development'da yoki ?demo=1 da ishlaydi. Hodisalar faqat brauzerda yaratiladi — backend'ga hech narsa yuborilmaydi.
 */
export const devPanelAllowed = import.meta.env.DEV || new URL(location.href).searchParams.has("demo");

const EVENTS: [SceneType, string, boolean?][] = [
  ["message_received", "📩 Xabar keldi"],
  ["ai_thinking", "🧠 O'ylash: boshlandi", true],
  ["ai_thinking", "🧠 O'ylash: tugadi", false],
  ["reply_sent", "📤 Javob ketdi"],
  ["escalated", "⚠️ Tushunarsiz (eskalatsiya)"],
  ["pending_approval", "⏳ Tasdiq kutilmoqda"],
  ["approval_resolved", "✅ Tasdiqlandi / rad"],
  ["error", "🛑 Xato"],
  ["disconnected", "🔌 Uzildi"],
];

export function DevPanel() {
  const open = useStore((s) => s.devPanel);
  const [agent, setAgent] = useState<AgentId>("telegram");

  useEffect(() => {
    if (!devPanelAllowed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.shiftKey && (e.key === "D" || e.key === "d")) setState((s) => ({ devPanel: !s.devPanel }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!devPanelAllowed || !open) return null;

  const send = (type: SceneType, active?: boolean) =>
    applySceneEvent({ type, agent, timestamp: new Date().toISOString(), ...(active !== undefined ? { active } : {}) });

  const setStatus = (state: "idle" | "not_configured" | "error") =>
    setState((s) => {
      if (!s.snapshot) return {};
      const status = { ...s.snapshot.status, [agent]: { state, reason: state === "idle" ? undefined : "Test paneli" } };
      const scene = state === "idle" ? { ...s.scene, errorAt: { ...s.scene.errorAt, [agent]: undefined } } : s.scene;
      return { snapshot: { ...s.snapshot, status }, scene };
    });

  const burst = () => {
    for (let i = 0; i < 12; i++) {
      const a = AGENTS[1 + (i % (AGENTS.length - 1))].id;
      setTimeout(() => applySceneEvent({ type: i % 2 ? "reply_sent" : "message_received", agent: a, timestamp: new Date().toISOString() }), i * 120);
    }
  };

  return (
    <aside className="dev-panel">
      <header>
        <b>🧪 Sahna testi</b>
        <small>Shift+D · faqat dev/demo</small>
        <button onClick={() => setState({ devPanel: false })}>✕</button>
      </header>
      <label>
        Agent
        <select value={agent} onChange={(e) => setAgent(e.target.value as AgentId)}>
          {AGENTS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <div className="grid">
        {EVENTS.map(([t, label, act]) => (
          <button key={label} onClick={() => send(t, act)}>
            {label}
          </button>
        ))}
        <button onClick={burst}>⚡ Ko'p hodisa (parallel)</button>
        <button onClick={() => setStatus("not_configured")}>⚙️ Sozlanmagan</button>
        <button onClick={() => setStatus("idle")}>↺ Holatni tiklash</button>
      </div>
      <small className="muted">1 daqiqadagi hodisalar: {getState().scene.recent.length}</small>
    </aside>
  );
}

// Test uchun (faqat dev/demo): holatni o'qish va animatsiyani bir lahzada muzlatish (skrinshot uchun)
if (devPanelAllowed) {
  (window as any).__aresState = getState;
  (window as any).__aresFrozenPulse = (agent: AgentId, dir: "in" | "out", atMs: number) =>
    setState((s) => ({ pulses: [...s.pulses, { id: 9000 + s.pulses.length, eventId: null, from: dir === "in" ? agent : "core", to: dir === "in" ? "core" : agent, kind: dir === "in" ? "message_in" : "reply", status: "ok", size: 0, born: performance.now(), freezeAt: atMs }] }));
}
