import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { effWeight, graph, neighbors, setTimeAt, TYPE_INFO, useGraphVersion } from "../lib/graph";
import { setState, useStore } from "../lib/store";
import { timeAgo } from "./format";

/** Graf tuguni bosilganda: nima ekan, qachon tug'ilgan, kim bilan qanchalik kuchli bog'langan (hammasi bazadan) */
export function GraphCard() {
  useGraphVersion();
  const id = useStore((s) => s.selectedGraph);
  const node = id ? graph.nodes.get(id) : undefined;
  const nb = useMemo(() => (id ? neighbors(id).slice(0, 10) : []), [id, graph.structure, node?.last_at]);
  const max = Math.max(1, ...nb.map((x) => x.w));
  const info = node ? TYPE_INFO[node.type] : null;
  const chatId = node?.type === "contact" ? Number(node.id.slice(8)) : null;
  return (
    <AnimatePresence>
      {node && info && (
        <motion.aside key={node.id} className="node-card gcard" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 14 }}>
          <div className="node-card-head">
            <span className="dot" style={{ background: info.color, boxShadow: `0 0 10px ${info.color}` }} />
            <small>{info.label.toUpperCase()}</small>
            <button onClick={() => (graph.focus.clear(), setState({ selectedGraph: null }))} aria-label="Yopish">
              ✕
            </button>
          </div>
          <h3>{node.label}</h3>
          <dl>
            <dt>Tarmoqqa qo'shilgan</dt>
            <dd title={new Date(node.born_at).toLocaleString()}>{timeAgo(node.born_at)}</dd>
            <dt>Oxirgi marta</dt>
            <dd title={new Date(node.last_at).toLocaleString()}>{timeAgo(node.last_at)}</dd>
            <dt>Ishlatilgan</dt>
            <dd>{node.hits} marta</dd>
          </dl>
          {nb.length > 0 && (
            <>
              <h4>Bog'lanishlar (kuchi bo'yicha)</h4>
              <ul className="gnb">
                {nb.map(({ node: o, edge, w }) => (
                  <li key={o.id} onClick={() => (o.type === "agent" || o.type === "core" ? setState({ selected: o.id === "core" ? "core" : (o.id.slice(6) as any), selectedGraph: null }) : setState({ selectedGraph: o.id }))}>
                    <i style={{ background: TYPE_INFO[o.type]?.color }} />
                    <span className="n">{o.label}</span>
                    <span className="bar">
                      <b style={{ width: `${Math.max(4, (w / max) * 100)}%` }} />
                    </span>
                    <small title={`${edge.hits} marta · oxirgi: ${new Date(edge.last_at).toLocaleString()}`}>{edge.hits}×</small>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="gcard-actions">
            {chatId && (
              <button className="sw-btn" onClick={() => setState({ convo: chatId, selectedGraph: null })}>
                Suhbatni ochish
              </button>
            )}
            {node.type === "memory" && (
              <button className="sw-btn" onClick={() => setState({ drawer: "memory", selectedGraph: null })}>
                Xotirada ko'rish
              </button>
            )}
          </div>
          <p className="note">Bog'lanish har ishlatilganda kuchayadi, ishlatilmasa ~7 kunda so'nadi.</p>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

/** Tarmoq hisoblagichi va O'SISH TARIXI (vaqt chizig'i: tarmoq 1-kundan bugungacha qanday o'sgani) */
/** Real "yurak urishi": oxirgi xizmat tekshiruvi qachon bo'ldi va nechta xizmat ishlayapti (WS "health") */
function Heartbeat() {
  const health = useStore((s) => s.health);
  const labels = useStore((s) => s.healthLabels);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const on = Object.values(health).filter((h) => h.state !== "off");
  if (!on.length) return null;
  const ok = on.filter((h) => h.state === "ok").length;
  const bad = on.filter((h) => h.state === "down");
  const last = Math.max(...on.map((h) => Date.parse(h.checked_at)));
  const ago = Math.max(0, Math.round((Date.now() - last) / 1000));
  const beat = graph.beatAt && performance.now() - graph.beatAt < 1200;
  const tip = on.map((h) => `${labels[h.service] ?? h.service}: ${h.state}${h.latency_ms != null ? ` (${h.latency_ms} ms)` : ""} — ${h.detail}`).join("\n");
  return (
    <span className={`gbeat ${bad.length ? "bad" : ""} ${beat ? "on" : ""}`} title={tip}>
      <i />
      {ok}/{on.length} xizmat · {ago < 60 ? `${ago} s` : `${Math.round(ago / 60)} daq`} oldin tekshirildi
      {bad.length > 0 && <em> · ishlamayapti: {bad.map((h) => labels[h.service] ?? h.service).join(", ")}</em>}
    </span>
  );
}

export function GraphTimeline() {
  useGraphVersion();
  const chatOpen = useStore((s) => s.chatOpen);
  const [hist, setHist] = useState<{ day: string; nodes: number; edges: number }[]>([]);
  const [playing, setPlaying] = useState(false);
  const raf = useRef(0);
  useEffect(() => {
    fetch("/api/graph/history", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : []))
      .then(setHist)
      .catch(() => {});
  }, [graph.today.nodes]);
  const first = useMemo(() => {
    let t = Date.now();
    for (const n of graph.nodes.values()) if (n.type !== "core" && n.type !== "agent") t = Math.min(t, Date.parse(n.born_at));
    return t;
  }, [graph.structure]);
  const nodesN = useMemo(() => [...graph.nodes.values()].filter((n) => graph.timeAt === null || Date.parse(n.born_at) <= graph.timeAt).length, [graph.structure, graph.timeAt]);
  const edgesN = useMemo(() => [...graph.edges.values()].filter((e) => graph.timeAt === null || Date.parse(e.born_at) <= graph.timeAt).length, [graph.structure, graph.timeAt]);
  const strong = useMemo(() => [...graph.edges.values()].filter((e) => effWeight(e) >= 3).length, [graph.structure]);
  const span = Math.max(1, Date.now() - first);
  const pos = graph.timeAt === null ? 1 : (graph.timeAt - first) / span;

  const play = () => {
    if (playing) {
      cancelAnimationFrame(raf.current);
      setPlaying(false);
      setTimeAt(null);
      return;
    }
    setPlaying(true);
    const t0 = performance.now();
    const DUR = 12000;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / DUR);
      setTimeAt(first + span * k * k * (3 - 2 * k));
      if (k < 1) raf.current = requestAnimationFrame(step);
      else {
        setPlaying(false);
        setTimeAt(null);
      }
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  if (!graph.loaded || chatOpen) return null;
  const maxDay = Math.max(1, ...hist.map((h) => h.nodes + h.edges));
  return (
    <div className="gtime">
      <div className="gstats">
        <b>{nodesN.toLocaleString()}</b> tugun · <b>{edgesN.toLocaleString()}</b> bog'lanish · <b>{strong}</b> kuchli
        {graph.timeAt === null ? (
          <span className="today">
            bugun +{graph.today.nodes} / +{graph.today.edges}
          </span>
        ) : (
          <span className="today">{new Date(graph.timeAt).toLocaleDateString()}</span>
        )}
        <Heartbeat />
      </div>
      <div className="gtrack">
        <button className={`gplay ${playing ? "on" : ""}`} onClick={play} title="Tarmoq qanday o'sganini qayta ko'rish">
          {playing ? "■" : "▶"} O'sish tarixi
        </button>
        <div className="gspark" title="Kunlar bo'yicha yangi tugun va bog'lanishlar">
          {hist.slice(-60).map((h) => (
            <i key={h.day} style={{ height: `${Math.max(6, ((h.nodes + h.edges) / maxDay) * 100)}%` }} title={`${h.day}: +${h.nodes} tugun, +${h.edges} bog'lanish`} />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={1000}
          value={Math.round(pos * 1000)}
          onChange={(e) => {
            const v = Number(e.target.value) / 1000;
            setTimeAt(v >= 0.999 ? null : first + span * v);
          }}
          aria-label="Vaqt bo'yicha tarmoq"
        />
      </div>
    </div>
  );
}
