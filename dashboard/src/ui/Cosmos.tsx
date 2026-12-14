import { useEffect, useMemo, useRef, useState } from "react";
import { graph, TYPE_INFO, useGraphVersion, type GNode } from "../lib/graph";
import { getState, setState, useStore } from "../lib/store";
import { Icon } from "./Icon";
import { toggleLabels } from "../lib/focus";
import { IC } from "./icons";

/**
 * KOINOT REJIMI: panellar yig'iladi, ekranni faqat tirik tarmoq egallaydi (F tugmasi yoki "Koinot" tugmasi; ESC — chiqish).
 * QIDIRUV ("/"): tarmoqdagi istalgan real tugun (kontakt, loyiha, xotira, fayl, sayt, xizmat…) — topilsa tanlanadi va
 * yadrodan unga olib boruvchi real bog'lanishlar yo'li yoritiladi (bu tanlov, faoliyat emas — oqim yurmaydi).
 */
const KEY = "ares_cosmos";
export function initCosmos() {
  try {
    if (localStorage.getItem(KEY) === "1") setState({ cosmos: true });
  } catch {
    /* saqlash mumkin emas */
  }
}
export function setCosmos(on: boolean) {
  setState({ cosmos: on, drawer: on ? null : getState().drawer });
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* saqlash mumkin emas */
  }
}

/** Yadrodan tugungacha eng qisqa yo'l (real bog'lanishlar bo'ylab, yo'nalishsiz) */
function pathTo(id: string): string[] {
  const adj = new Map<string, string[]>();
  for (const e of graph.edges.values()) {
    (adj.get(e.src) ?? adj.set(e.src, []).get(e.src)!).push(e.dst);
    (adj.get(e.dst) ?? adj.set(e.dst, []).get(e.dst)!).push(e.src);
  }
  const prev = new Map<string, string | null>([["core", null]]);
  const q = ["core"];
  while (q.length) {
    const c = q.shift()!;
    if (c === id) break;
    for (const n of adj.get(c) ?? []) if (!prev.has(n)) prev.set(n, c), q.push(n);
  }
  if (!prev.has(id)) return [];
  const out: string[] = [];
  for (let c: string | null = id; c; c = prev.get(c) ?? null) out.unshift(c);
  return out;
}

export function focusNode(id: string) {
  const p = pathTo(id);
  graph.focus = new Set(p.slice(1).map((n, i) => `${p[i]}|${n}`));
  if (id.startsWith("agent:")) setState({ selected: id.slice(6) as any, selectedGraph: null });
  else setState({ selectedGraph: id, selected: null });
}

export function CosmosControls() {
  useGraphVersion();
  const cosmos = useStore((s) => s.cosmos);
  const chatOpen = useStore((s) => s.chatOpen);
  const drawer = useStore((s) => s.drawer);
  const showLabels = useStore((s) => s.showLabels);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const inp = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "f" || e.key === "F") setCosmos(!getState().cosmos);
      else if (e.key === "n" || e.key === "N") toggleLabels();
      else if (e.key === "/") {
        e.preventDefault();
        setOpen(true);
        setTimeout(() => inp.current?.focus(), 0);
      } else if (e.key === "Escape" && getState().cosmos && !getState().selectedGraph && !getState().selected) setCosmos(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [] as GNode[];
    return [...graph.nodes.values()]
      .filter((n) => n.label.toLowerCase().includes(s) || n.id.toLowerCase().includes(s))
      .sort((a, b) => Number(b.label.toLowerCase().startsWith(s)) - Number(a.label.toLowerCase().startsWith(s)) || b.hits - a.hits)
      .slice(0, 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, graph.structure]);

  const pick = (n: GNode) => {
    focusNode(n.id);
    setOpen(false);
    setQ("");
    inp.current?.blur();
  };

  if (chatOpen || (drawer && !cosmos)) return null; // ochiq oyna ustiga chiqmasin
  return (
    <div className={`cosmos-bar ${cosmos ? "on" : ""}`}>
      <div className={`gsearch ${open || q ? "open" : ""}`}>
        <Icon path={IC.search} size={15} />
        <input
          ref={inp}
          value={q}
          placeholder="Tarmoqdan qidirish  /"
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => (setQ(e.target.value), setHi(0))}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setHi((h) => Math.min(results.length - 1, h + 1));
            else if (e.key === "ArrowUp") setHi((h) => Math.max(0, h - 1));
            else if (e.key === "Enter" && results[hi]) pick(results[hi]);
            else if (e.key === "Escape") (setQ(""), inp.current?.blur());
          }}
          aria-label="Tarmoqdan qidirish"
        />
        {open && q.trim() && (
          <ul className="gs-res">
            {results.length ? (
              results.map((n, i) => (
                <li key={n.id} className={i === hi ? "hi" : ""} onMouseDown={() => pick(n)} style={{ ["--c" as any]: TYPE_INFO[n.type]?.color }}>
                  <i />
                  <span className="t">{n.label}</span>
                  <span className="k">{TYPE_INFO[n.type]?.label ?? n.type}</span>
                </li>
              ))
            ) : (
              <li className="none">Topilmadi</li>
            )}
          </ul>
        )}
      </div>
      <button className={`cosmos-btn ${showLabels ? "on" : ""}`} onClick={toggleLabels} title="Hamma nomlarni ko'rsatish / yashirish (N)">
        <Icon path={IC.doc} size={15} />
        <span className="lbl">{showLabels ? "Nomlarni yashirish" : "Nomlarni ko'rsatish"}</span>
        <span className="lbl-s">Nomlar</span>
      </button>
      <button className={`cosmos-btn ${cosmos ? "on" : ""}`} onClick={() => setCosmos(!cosmos)} title="Koinot rejimi: panellarni yig'ish (F)">
        <Icon path={cosmos ? IC.bars : IC.brain} size={15} />
        {cosmos ? "Panellar" : "Koinot"}
      </button>
    </div>
  );
}
