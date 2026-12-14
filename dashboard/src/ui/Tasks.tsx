import { useEffect, useState } from "react";
import { AGENT_MAP, type AgentId } from "../lib/agents";
import { call } from "../lib/api";
import { loadConv, openChat } from "../lib/chat";
import { setState } from "../lib/store";
import { timeAgo } from "./format";
import { Icon } from "./Icon";
import { IC } from "./icons";

/**
 * TASK ENGINE — vazifalar taxtasi (agent_tasks): kim, nima, qancha vaqt, kirish va natija.
 * Xato bilan tugagan vazifa — "Qayta bajarish": Core'ga chatda qayta topshiriladi (reja → agent → tekshiruv).
 * Ma'lumot faqat backend'dan; ochiq turganda har 4 soniyada yangilanadi.
 */
type Task = {
  id: number;
  agent_id: AgentId;
  kind: string;
  title: string;
  status: "running" | "done" | "failed";
  flow_id: string | null;
  error: string | null;
  attempt: number;
  started_at: string;
  finished_at: string | null;
  seconds: number;
  input_preview: string | null;
  result_preview: string | null;
};
type Counts = { running: number; failed_24h: number; done_24h: number };
const FILTERS: [string, string][] = [
  ["", "Hammasi"],
  ["running", "Ishlayapti"],
  ["failed", "Xato"],
  ["done", "Bajarildi"],
];
const STATUS_UZ = { running: "ishlayapti", done: "bajarildi", failed: "xato" } as const;
const KIND_UZ: Record<string, string> = { command: "Topshiriq", delegate: "Agentga", tool: "Tool-agent" };
const dur = (s: number) => (s < 60 ? `${s.toFixed(s < 10 ? 1 : 0)} s` : s < 3600 ? `${Math.floor(s / 60)} daq ${Math.round(s % 60)} s` : `${(s / 3600).toFixed(1)} soat`);

export function TasksTab() {
  const [filter, setFilter] = useState("");
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [detail, setDetail] = useState<Record<number, { input: string | null; result: string | null }>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      call<{ tasks: Task[]; counts: Counts }>("GET", `/api/neural/tasks${filter ? `?status=${filter}` : ""}`)
        .then((r) => alive && (setTasks(r.tasks), setCounts(r.counts), setErr(null)))
        .catch((e) => alive && setErr(e.message));
    void load();
    const t = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [filter]);

  const expand = async (t: Task) => {
    setOpen(open === t.id ? null : t.id);
    if (!detail[t.id]) {
      const r = await call<{ task: { input: string | null; result: string | null } } & Record<string, any>>("GET", `/api/neural/tasks/${t.id}`).catch(() => null);
      const task = (r as any)?.task ?? r;
      if (task) setDetail((d) => ({ ...d, [t.id]: { input: task.input ?? null, result: task.result ?? null } }));
    }
  };

  const retry = async (t: Task) => {
    setBusy(t.id);
    try {
      const r = await call<{ conversation_id: number }>("POST", `/api/neural/tasks/${t.id}/retry`, {});
      setState({ drawer: null });
      await openChat();
      await loadConv(r.conversation_id);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="tasks">
      {counts && (
        <div className="task-counts">
          <span className="run">
            <i />
            {counts.running} ishlayapti
          </span>
          <span className="ok">
            <i />
            {counts.done_24h} bajarildi (24 s)
          </span>
          <span className="err">
            <i />
            {counts.failed_24h} xato (24 s)
          </span>
        </div>
      )}
      <div className="task-filters" role="tablist">
        {FILTERS.map(([v, l]) => (
          <button key={v} className={filter === v ? "on" : ""} onClick={() => setFilter(v)} role="tab" aria-selected={filter === v}>
            {l}
          </button>
        ))}
      </div>
      {err && <p className="empty">⚠️ {err}</p>}
      {!tasks && !err && <p className="empty">Yuklanmoqda…</p>}
      {tasks && !tasks.length && <p className="empty">Vazifa yo'q.</p>}
      <ul className="task-list">
        {tasks?.map((t) => {
          const a = AGENT_MAP[t.agent_id];
          const d = detail[t.id];
          return (
            <li key={t.id} className={`task ${t.status} ${open === t.id ? "open" : ""}`}>
              <button className="task-row" onClick={() => void expand(t)}>
                <span className="av">
                  <Icon path={a?.icon ?? IC.brain} size={15} />
                </span>
                <span className="main">
                  <b>{t.title}</b>
                  <small>
                    {a?.name ?? t.agent_id} · {KIND_UZ[t.kind] ?? t.kind} · #{t.id}
                    {t.attempt > 1 ? ` · ${t.attempt}-urinish` : ""}
                  </small>
                </span>
                <span className="meta">
                  <span className={`pill ${t.status}`}>{STATUS_UZ[t.status]}</span>
                  <small>
                    {dur(t.seconds)} · {timeAgo(t.started_at)}
                  </small>
                </span>
              </button>
              {open === t.id && (
                <div className="task-detail">
                  {t.error && <p className="reason">Xato: {t.error}</p>}
                  <h4>Topshiriq</h4>
                  <pre>{d?.input ?? t.input_preview ?? "—"}</pre>
                  <h4>Natija</h4>
                  <pre>{d?.result ?? t.result_preview ?? (t.status === "running" ? "ishlayapti…" : "—")}</pre>
                  <div className="task-actions">
                    <button className="sw-btn" onClick={() => setState({ drawer: null, selected: t.agent_id })}>
                      <Icon path={a?.icon ?? IC.brain} size={15} /> {a?.name ?? t.agent_id} paneli
                    </button>
                    {t.status === "failed" && ["delegate", "tool"].includes(t.kind) && t.agent_id !== "core" && (
                      <button className="sw-btn success" disabled={busy === t.id} onClick={() => void retry(t)}>
                        <Icon path={IC.refresh} size={15} /> {busy === t.id ? "Yuborilmoqda…" : "Qayta bajarish"}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
