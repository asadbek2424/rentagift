import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { call, isDemo } from "../lib/api";
import { AGENT_MAP, type AgentId } from "../lib/agents";
import { setState, useStore, type AgentRuntime, type Connection } from "../lib/store";
import { KIND_LABEL, clock, timeAgo } from "./format";

/* =========================================================================
 * NEURAL ENGINE kartalari: hodisa (impuls), bog'lanish (ip), agentning real holati.
 * Hammasi /api/neural/* dan — soxta ma'lumot yo'q.
 * ========================================================================= */

const nodeName = (n: string) => {
  if (n === "core") return "ARES Core";
  if (n.startsWith("agent:")) return AGENT_MAP[n.slice(6) as AgentId]?.name ?? n;
  return n;
};
const agentName = (a: string) => AGENT_MAP[a as AgentId]?.name ?? a;
export const STATUS5: Record<string, [string, string]> = {
  online: ["ONLINE", "ok"],
  idle: ["IDLE", "idle"],
  working: ["WORKING", "work"],
  error: ["ERROR", "bad"],
  offline: ["OFFLINE", "off"],
};
const CONN_STATUS: Record<string, string> = { idle: "Bo'sh", active: "Faol oqim", error: "Xato (vaqtincha)", removed: "O'chirilgan" };
const ORIGIN: Record<string, string> = { code: "Kod bilan belgilangan", event: "Hodisalardan paydo bo'lgan", data: "Ma'lumotlar bog'lanishi" };
const size = (b?: number | null) => (!b ? "—" : b < 1024 ? `${b} B` : `${(b / 1024).toFixed(1)} KB`);

function useGet<T>(path: string | null) {
  const tick = useStore((s) => s.tick);
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!path || isDemo()) return;
    let off = false;
    call<T>("GET", path)
      .then((d) => !off && (setData(d), setErr(null)))
      .catch((e) => !off && setErr(e.message));
    return () => {
      off = true;
    };
  }, [path, tick]);
  return { data, err };
}

type Ev = { id: number; kind: string; source: string; target: string; text: string; status: string; task_id: number | null; flow_id: string | null; connection_id: number | null; size: number | null; chat_id: string | null; node: string | null; ts: string };

function EventList({ events, current }: { events: Ev[]; current?: number }) {
  if (!events.length) return <p className="empty">Hodisa yo'q.</p>;
  return (
    <ul className="nx-events">
      {events.map((e) => (
        <li key={e.id} className={`${e.id === current ? "on" : ""} st-${e.status}`} onClick={() => setState({ selectedEvent: e.id, selectedLink: null })}>
          <span className="id">#{e.id}</span>
          <span className="k">{KIND_LABEL[e.kind as keyof typeof KIND_LABEL] ?? e.kind}</span>
          <span className="path">
            {agentName(e.source)} → {agentName(e.target)}
          </span>
          <time>{clock(e.ts)}</time>
          <p>{e.text}</p>
        </li>
      ))}
    </ul>
  );
}

/** Impuls (yoki Live activity) bosilganda: hodisa tafsiloti + shu oqimdagi barcha hodisalar */
export function EventCard() {
  const id = useStore((s) => s.selectedEvent);
  const { data, err } = useGet<Ev & { flow: Ev[]; task: any; connection: Connection | null }>(id ? `/api/neural/events/${id}` : null);
  return (
    <AnimatePresence>
      {id && (
        <motion.aside key={`ev${id}`} className="node-card nx-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 14 }}>
          <div className="node-card-head">
            <span className="dot" style={{ background: "#e6f6ff", boxShadow: "0 0 10px #7fd4ff" }} />
            <small>HODISA #{id}</small>
            <button onClick={() => setState({ selectedEvent: null })} aria-label="Yopish">
              ✕
            </button>
          </div>
          {isDemo() ? (
            <p className="empty">Demo rejimda hodisa tafsiloti yo'q.</p>
          ) : err ? (
            <p className="err">{err}</p>
          ) : !data || data.id !== id ? (
            <p className="empty">Yuklanmoqda…</p>
          ) : (
            <>
              <h3>{KIND_LABEL[data.kind as keyof typeof KIND_LABEL] ?? data.kind}</h3>
              <div className={`node-status s-${data.status === "error" ? "error" : data.status === "running" ? "active" : "ok"}`}>{data.status}</div>
              <p>{data.text}</p>
              <dl>
                <dt>Manba → nishon</dt>
                <dd>
                  {agentName(data.source)} → {agentName(data.target)}
                </dd>
                <dt>Vaqt</dt>
                <dd>
                  {clock(data.ts)} · {timeAgo(data.ts)}
                </dd>
                <dt>Hajm</dt>
                <dd>{size(data.size)}</dd>
                {data.task && (
                  <>
                    <dt>Agent ishi</dt>
                    <dd>
                      #{data.task.id} {agentName(data.task.agent_id)} · {data.task.title} · <b>{data.task.status}</b>
                    </dd>
                  </>
                )}
                {data.connection && (
                  <>
                    <dt>Bog'lanish</dt>
                    <dd>
                      <button className="link" onClick={() => setState({ selectedLink: { a: data.connection!.source_node_id, b: data.connection!.target_node_id }, selectedEvent: null })}>
                        #{data.connection.connection_id} {data.connection.connection_type}
                      </button>
                    </dd>
                  </>
                )}
                {data.node && (
                  <>
                    <dt>Obyekt</dt>
                    <dd>
                      <button className="link" onClick={() => setState({ selectedNode: data.node, selectedEvent: null })}>
                        {data.node}
                      </button>
                    </dd>
                  </>
                )}
                {data.chat_id && (
                  <>
                    <dt>Suhbat</dt>
                    <dd>
                      <button className="link" onClick={() => setState({ convo: Number(data.chat_id), selectedEvent: null })}>
                        To'liq suhbatni ochish
                      </button>
                    </dd>
                  </>
                )}
              </dl>
              {data.flow.length > 1 && (
                <>
                  <h4>Oqim · {data.flow_id}</h4>
                  <EventList events={data.flow} current={data.id} />
                </>
              )}
            </>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

/** Ip bosilganda: shu ikki tugun orasidagi barcha bog'lanishlar (yo'nalish va tur bo'yicha) va so'nggi hodisalar */
export function LinkCard() {
  const sel = useStore((s) => s.selectedLink);
  const q = sel ? `/api/neural/connections?between=${encodeURIComponent(sel.a)},${encodeURIComponent(sel.b)}` : null;
  const { data: conns, err } = useGet<(Connection & { status: string })[]>(q);
  const [open, setOpen] = useState<number | null>(null);
  const first = conns?.[0]?.connection_id ?? null;
  const cur = open ?? first;
  const { data: detail } = useGet<Connection & { events: Ev[] }>(cur ? `/api/neural/connections/${cur}` : null);
  useEffect(() => setOpen(null), [sel?.a, sel?.b]);
  return (
    <AnimatePresence>
      {sel && (
        <motion.aside key={`ln${sel.a}${sel.b}`} className="node-card nx-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 14 }}>
          <div className="node-card-head">
            <span className="dot" style={{ background: "#7fd4ff", boxShadow: "0 0 10px #4aa8ff" }} />
            <small>BOG'LANISH</small>
            <button onClick={() => setState({ selectedLink: null })} aria-label="Yopish">
              ✕
            </button>
          </div>
          <h3>
            {nodeName(sel.a)} ↔ {nodeName(sel.b)}
          </h3>
          {isDemo() ? (
            <p className="empty">Demo rejim: bu ip bazadan emas.</p>
          ) : err ? (
            <p className="err">{err}</p>
          ) : !conns ? (
            <p className="empty">Yuklanmoqda…</p>
          ) : conns.length === 0 ? (
            <p className="empty">Bazada bu juftlik uchun bog'lanish yo'q.</p>
          ) : (
            <>
              <ul className="nx-conns">
                {conns.map((c) => (
                  <li key={c.connection_id} className={c.connection_id === cur ? "on" : ""} onClick={() => setOpen(c.connection_id)}>
                    <b>#{c.connection_id}</b> {nodeName(c.source_node_id)} → {nodeName(c.target_node_id)}
                    <span className="k">{c.connection_type}</span>
                    <span className={`nx-st ${c.status}`}>{CONN_STATUS[c.status] ?? c.status}</span>
                  </li>
                ))}
              </ul>
              {detail && detail.connection_id === cur && (
                <>
                  <dl>
                    <dt>Manba</dt>
                    <dd>{nodeName(detail.source_node_id)}</dd>
                    <dt>Nishon</dt>
                    <dd>{nodeName(detail.target_node_id)}</dd>
                    <dt>Turi</dt>
                    <dd>{detail.connection_type}</dd>
                    <dt>Holat</dt>
                    <dd>{CONN_STATUS[detail.status] ?? detail.status}</dd>
                    <dt>Kelib chiqishi</dt>
                    <dd>
                      {ORIGIN[detail.origin] ?? detail.origin}
                      {detail.note ? ` — ${detail.note}` : ""}
                    </dd>
                    <dt>Hodisalar</dt>
                    <dd>
                      {detail.event_count} · oxirgisi {detail.last_event_id ? `#${detail.last_event_id}` : "—"}
                    </dd>
                    <dt>Yaratilgan</dt>
                    <dd>{timeAgo(detail.created_at)}</dd>
                  </dl>
                  <h4>So'nggi hodisalar</h4>
                  <EventList events={detail.events} />
                </>
              )}
            </>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

/** Agent paneli uchun: real holat, joriy ish, hisoblagichlar, xotira, bog'lanishlar, resurs sarfi, so'nggi ishlar */
export function AgentRuntimeSection({ id }: { id: AgentId }) {
  const rt = useStore((s) => s.agentsRt[id]);
  const { data } = useGet<AgentRuntime & { tasks: any[]; connectionsList: (Connection & { status: string })[] }>(isDemo() ? null : `/api/neural/agents/${id}`);
  if (isDemo()) return <p className="note">Demo rejim: agentning real holati ko'rsatilmaydi.</p>;
  const r = rt ?? data;
  if (!r) return <p className="empty">Yuklanmoqda…</p>;
  const [label, cls] = STATUS5[r.status] ?? [r.status, ""];
  const u = r.resource_usage;
  return (
    <section>
      <h3>Real holat</h3>
      <dl className="metrics nx-rt">
        <div>
          <dt>agent_id</dt>
          <dd>{r.agent_id}</dd>
        </div>
        <div>
          <dt>status</dt>
          <dd>
            <span className={`nx-pill ${cls}`}>{label}</span>
          </dd>
        </div>
        <div className="wide">
          <dt>current_task</dt>
          <dd>{r.current_task ? `#${r.current_task.id} ${r.current_task.title} · ${timeAgo(r.current_task.started_at)}` : "—"}</dd>
        </div>
        <div>
          <dt>completed / failed</dt>
          <dd>
            {r.completed_tasks} / <span className={r.failed_tasks ? "bad" : ""}>{r.failed_tasks}</span>
          </dd>
        </div>
        <div>
          <dt>memory_id</dt>
          <dd title={r.memory_id}>
            {r.memory_id} · {r.memory_count}
          </dd>
        </div>
        <div>
          <dt>connections</dt>
          <dd>{r.connections}</dd>
        </div>
        <div>
          <dt>last_activity</dt>
          <dd>{r.last_activity ? timeAgo(r.last_activity) : "—"}</dd>
        </div>
        <div className="wide">
          <dt>resource_usage (24 soat)</dt>
          <dd>
            {u.tokens_24h === null ? (
              <small>{u.note}</small>
            ) : (
              <>
                {u.tokens_24h.toLocaleString()} token{u.calls_24h != null ? ` · ${u.calls_24h} chaqiruv` : ""}{u.tasks_24h ? ` · ${u.tasks_24h} vazifa, ${Math.round((u.time_sec_24h ?? 0) / 60)} daq` : ""}{u.cost_usd_24h !== null ? ` · $${u.cost_usd_24h.toFixed(3)}` : ""}
                {u.cpu_sec_24h ? ` · montaj ${Math.round(u.cpu_sec_24h / 60)} daq` : ""}
                {u.note && <small> · {u.note}</small>}
              </>
            )}
          </dd>
        </div>
      </dl>
      {r.reason && r.status !== "working" && <p className="reason">⚠️ {r.reason}</p>}
      {data?.tasks?.length ? (
        <>
          <h3>So'nggi ishlar</h3>
          <ul className="nx-tasks">
            {data.tasks.slice(0, 6).map((t) => (
              <li key={t.id} className={`st-${t.status}`}>
                <span className="k">{t.status}</span>
                <span className="t">{t.title}</span>
                <time>{timeAgo(t.started_at)}</time>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {data?.connectionsList?.length ? (
        <>
          <h3>Bog'lanishlar</h3>
          <ul className="nx-conns">
            {data.connectionsList.slice(0, 8).map((c) => (
              <li key={c.connection_id} onClick={() => setState({ selectedLink: { a: c.source_node_id, b: c.target_node_id }, selected: null })}>
                {nodeName(c.source_node_id)} → {nodeName(c.target_node_id)} <span className="k">{c.connection_type}</span>
                <span className={`nx-st ${c.status}`}>{CONN_STATUS[c.status] ?? c.status}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** Data yulduzi kartasi uchun: shu obyektning bazadagi bog'lanishlari */
export function NodeConnections({ id }: { id: string }) {
  const { data } = useGet<(Connection & { status: string })[]>(isDemo() ? null : `/api/neural/connections?node=${encodeURIComponent(id)}`);
  if (!data?.length) return null;
  return (
    <>
      <h4>Bog'lanishlar</h4>
      <ul className="nx-conns">
        {data.slice(0, 6).map((c) => (
          <li key={c.connection_id} onClick={() => setState({ selectedLink: { a: c.source_node_id, b: c.target_node_id }, selectedNode: null })}>
            #{c.connection_id} {nodeName(c.source_node_id)} → {nodeName(c.target_node_id)} <span className="k">{c.connection_type}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
