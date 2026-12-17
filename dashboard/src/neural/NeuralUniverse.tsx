import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import * as THREE from "three";
import { AGENTS } from "../lib/agents";
import { graph, neighbors, TYPE_INFO, useGraphVersion } from "../lib/graph";
import { savePref } from "../lib/prefs";
import { setState, useStore } from "../lib/store";
import { Icon } from "../ui/Icon";
import { IC } from "../ui/icons";
import { buildTree } from "./tree";
import { Camera, NeuralScene, STATUS, agentStatus, type StatusKey } from "./Scene";
import { flyTo, goHome, nu, nuGet, nuSet, useNu, type Filter, type Layer } from "./state";
import "./neural.css";

/** Bosh sahifa — Neural Universe (bo'sh manzil yoki #neural). Eski panel — #klassik */
export const isNeuralHash = () => location.hash === "" || location.hash === "#" || /^#neural\b/.test(location.hash);

/** #neural — ARES Neural Universe sahifasi */
export function useNeuralRoute() {
  useEffect(() => {
    const on = () => {
      const open = isNeuralHash();
      setState(open ? { neuralOpen: true, selected: null, selectedNode: null, drawer: null } : { neuralOpen: false });
    };
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
}

const TABS: { id: Filter; label: string }[] = [
  { id: "koinot", label: "Koinot" },
  { id: "agentlar", label: "Agentlar" },
  { id: "loyihalar", label: "Loyihalar" },
  { id: "xotira", label: "Xotira" },
];

const STAGES = ["Uzoq ko'rinish (Koinot)", "Yaqinlashish (Tarmoqlar)", "Juda yaqin (Tugunlar)"];

const ELEMENTS: { id: Layer; label: string; cls: string }[] = [
  { id: "tugun", label: "Tugun", cls: "el-node" },
  { id: "aloqa", label: "Aloqa chizig'i", cls: "el-line" },
  { id: "oqim", label: "Energiya oqimi", cls: "el-flow" },
  { id: "tuman", label: "Tuman", cls: "el-fog" },
  { id: "zarracha", label: "Zarracha", cls: "el-dust" },
  { id: "yadro", label: "Yadro", cls: "el-core" },
];

const I = {
  home: "M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17l9 5 9-5",
  orbit: "M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM3 12c0-3 4-5 9-5s9 2 9 5-4 5-9 5-9-2-9-5z",
  zoom: "M10.5 3a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15zM16 16l5 5M10.5 7.5v6M7.5 10.5h6",
  pan: "M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3",
  focus: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4z",
};

export function NeuralUniverse() {
  const quality = useStore((s) => s.quality);
  const low = quality === "low" || (typeof window !== "undefined" && window.innerWidth < 800);
  const tree = useMemo(() => buildTree(low ? 6 : 7), [low]);
  const down = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (nuGet().selected) nuSet({ selected: null });
      else location.hash = "#klassik";
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** Bosish (sudramasdan) — eng yaqin real tugunni tanlash */
  const pick = (x: number, y: number, rect: DOMRect) => {
    const cam = nu.camera;
    if (!cam) return null;
    const v = new THREE.Vector3();
    let best: string | null = null;
    let bd = 22 * 22;
    for (const [id, p] of nu.pos) {
      v.copy(p).project(cam);
      if (v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * rect.width;
      const sy = (-v.y * 0.5 + 0.5) * rect.height;
      const d = (sx - x) ** 2 + (sy - y) ** 2;
      if (d < bd) (bd = d), (best = id);
    }
    return best;
  };

  return (
    <div className="nu-root">
      <div
        className="nu-canvas"
        onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
        onPointerUp={(e) => {
          const d = down.current;
          down.current = null;
          if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
          const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
          nuSet({ selected: pick(e.clientX - r.left, e.clientY - r.top, r) });
        }}
        onDoubleClick={(e) => {
          const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
          const id = pick(e.clientX - r.left, e.clientY - r.top, r);
          if (id) (nuSet({ selected: id }), flyTo(id));
        }}
      >
        <Canvas key={low ? "low" : "high"} dpr={low ? [1, 1.25] : [1, 2]} camera={{ fov: 55, near: 0.05, far: 6000, position: [0, 160, 720] }} gl={{ antialias: !low, powerPreference: "high-performance" }}>
          <color attach="background" args={["#03060d"]} />
          <fog attach="fog" args={["#03060d", 700, 2200]} />
          <Camera />
          <NeuralScene tree={tree} low={low} />
          <EffectComposer multisampling={0}>
            <Bloom mipmapBlur intensity={low ? 0.9 : 1.25} luminanceThreshold={0.18} luminanceSmoothing={0.3} radius={0.75} />
            <Vignette eskil={false} offset={0.25} darkness={0.75} />
          </EffectComposer>
        </Canvas>
        <Labels />
      </div>
      <Hud />
    </div>
  );
}

/** Nomlar: DOM elementlar havzasi — sahna har kadr joylashtiradi */
function Labels() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current!;
    const els: HTMLDivElement[] = [];
    for (let i = 0; i < 36; i++) {
      const d = document.createElement("div");
      d.className = "nu-label";
      d.style.display = "none";
      box.appendChild(d);
      els.push(d);
    }
    nu.labelEls = els;
    return () => {
      nu.labelEls = [];
      els.forEach((d) => d.remove());
    };
  }, []);
  return <div ref={ref} className="nu-labels" />;
}

function Hud() {
  const filter = useNu((s) => s.filter);
  const stage = useNu((s) => s.stage);
  const labels = useNu((s) => s.labels);
  const dynamics = useNu((s) => s.dynamics);
  const layers = useNu((s) => s.layers);
  const quality = useStore((s) => s.quality);
  const link = useStore((s) => s.link);
  const [panels, setPanels] = useState(typeof window === "undefined" || window.innerWidth > 900);

  const setQuality = () => {
    const q = quality === "high" ? "low" : "high";
    savePref("quality", q);
    setState({ quality: q });
  };

  return (
    <>
      <header className="nu-top">
        <div className="nu-logo">
          <svg viewBox="0 0 24 24" width="26" height="26">
            <path d="M12 3L3 20h4l5-10 5 10h4z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          </svg>
          <div>
            <b>ARES</b>
            <span>Neural Universe</span>
          </div>
        </div>
        <nav className="nu-tabs">
          {TABS.map((t) => (
            <button key={t.id} className={filter === t.id ? "on" : ""} onClick={() => nuSet({ filter: t.id })}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="nu-top-r">
          <Search />
          <button className="nu-menu" title="Boshqaruv paneli: Navbat, Kontaktlar, Command, Workflow, Chat, Studio…" onClick={() => (location.hash = "#klassik")}>
            <Icon path="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" size={16} />
            Panel
          </button>
        </div>
      </header>

      <aside className="nu-side">
        <button title="Markazga qaytish" onClick={goHome}>
          <Icon path={I.home} size={20} />
        </button>
        <button title="Agentlar" className={filter === "agentlar" ? "on" : ""} onClick={() => nuSet({ filter: filter === "agentlar" ? "koinot" : "agentlar" })}>
          <Icon path={IC.users} size={20} />
        </button>
        <button title="Nomlarni ko'rsatish / yashirish" className={labels ? "on" : ""} onClick={() => nuSet({ labels: !labels })}>
          <Icon path={I.layers} size={20} />
        </button>
        <button title="Xotira" className={filter === "xotira" ? "on" : ""} onClick={() => nuSet({ filter: filter === "xotira" ? "koinot" : "xotira" })}>
          <Icon path={IC.brain} size={20} />
        </button>
        <button title="Tarmoq dinamikasi" className={dynamics ? "on" : ""} onClick={() => nuSet({ dynamics: !dynamics })}>
          <Icon path={IC.bars} size={20} />
        </button>
        <button title="Panellarni ko'rsatish / yashirish" className={panels ? "on" : ""} onClick={() => setPanels(!panels)}>
          <Icon path={IC.pulse} size={20} />
        </button>
        <button title={`Grafika sifati: ${quality === "high" ? "yuqori" : "past"}`} onClick={setQuality}>
          <Icon path={IC.gear} size={20} />
          <i className="nu-q">{quality === "high" ? "HQ" : "LQ"}</i>
        </button>
      </aside>

      {panels && <StatusPanel />}

      <div className="nu-bottom">
        {panels && (
          <section className="nu-panel nu-cam">
            <h4>Kamera va navigatsiya</h4>
            <div className="nu-hints">
              <span>
                <Icon path={I.orbit} size={18} />
                Aylantirish <em>Drag</em>
              </span>
              <span>
                <Icon path={I.zoom} size={18} />
                Yaqin/Uzoqlashtirish <em>Scroll / Pinch</em>
              </span>
              <span>
                <Icon path={I.pan} size={18} />
                Siljitish <em>O'ng tugma / 2 barmoq</em>
              </span>
              <button onClick={goHome}>
                <Icon path={I.focus} size={18} />
                Markazga qaytish <em>Focus</em>
              </button>
            </div>
          </section>
        )}
        <div className="nu-stages">
          {STAGES.map((s, i) => (
            <span key={s} className={stage === i ? "on" : ""}>
              {i > 0 && <i>→</i>}
              {s}
            </span>
          ))}
        </div>
        {panels && dynamics && <Dynamics />}
      </div>

      {panels && (
        <section className="nu-panel nu-elements">
          <h4>Asosiy elementlar</h4>
          <div>
            {ELEMENTS.map((e) => (
              <button key={e.id} className={`${e.cls} ${layers[e.id] ? "on" : ""}`} title={`${e.label}: ko'rsatish / yashirish`} onClick={() => nuSet({ layers: { ...layers, [e.id]: !layers[e.id] } })}>
                <i />
                {e.label}
              </button>
            ))}
          </div>
        </section>
      )}

      <NodeCard />
      {link === "demo" && <div className="nu-demo">Demo rejim — real ma'lumot ulanmagan</div>}
    </>
  );
}

/** Holatlar (Tugun): agentlarning real holati */
function StatusPanel() {
  const rt = useStore((s) => s.agentsRt);
  const ver = useGraphVersion();
  const counts = useMemo(() => {
    const c: Record<StatusKey, number> = { online: 0, working: 0, idle: 0, off: 0 };
    let unknown = 0;
    for (const a of AGENTS) {
      if (a.id === "core") continue;
      const s = agentStatus(`agent:${a.id}`);
      if (s) c[s]++;
      else unknown++;
    }
    return { c, unknown };
  }, [rt, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="nu-panel nu-status">
      <h4>Holatlar (Tugun)</h4>
      {(Object.keys(STATUS) as StatusKey[]).map((k) => (
        <div key={k} className="nu-st">
          <i style={{ color: STATUS[k].color, background: STATUS[k].color }} />
          <span>{STATUS[k].label}</span>
          <b>{counts.c[k]}</b>
        </div>
      ))}
      {counts.unknown > 0 && <p className="nu-muted">{counts.unknown} ta agent holati hali kelmagan</p>}
      <p className="nu-muted">Jami tugunlar: {graph.nodes.size || AGENTS.length}</p>
    </section>
  );
}

/** Tarmoq dinamikasi: real hisoblagichlar */
function Dynamics() {
  useGraphVersion();
  const flow = useNu((s) => s.flowTimes.length);
  const items = [
    { k: "Oqim", v: flow, hint: "oxirgi 60 soniyadagi real impulslar", p: "M3 12c3-4 6-4 9 0s6 4 9 0" },
    { k: "O'sish", v: graph.today.nodes, hint: "bugun paydo bo'lgan tugunlar", p: "M12 20V8M7 13l5-5 5 5M5 4h14" },
    { k: "Ulanish", v: graph.today.edges, hint: "bugun paydo bo'lgan bog'lanishlar", p: IC.link },
    { k: "Kengayish", v: graph.nodes.size, hint: "tarmoqdagi jami tugunlar", p: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" },
  ];
  return (
    <section className="nu-panel nu-dyn">
      <h4>Tarmoq dinamikasi</h4>
      <div>
        {items.map((i) => (
          <span key={i.k} title={i.hint}>
            <Icon path={i.p} size={20} />
            <b>{i.v}</b>
            {i.k}
          </span>
        ))}
      </div>
    </section>
  );
}

/** Qidiruv: tugun nomi bo'yicha — topilganiga uchib borish */
function Search() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const res = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const out: { id: string; label: string; type: string }[] = [];
    for (const a of AGENTS) if (a.name.toLowerCase().includes(s)) out.push({ id: a.id === "core" ? "core" : `agent:${a.id}`, label: a.name, type: "Agent" });
    for (const n of graph.nodes.values()) {
      if (out.length >= 8) break;
      if (n.type !== "agent" && n.label.toLowerCase().includes(s)) out.push({ id: n.id, label: n.label, type: TYPE_INFO[n.type]?.label ?? n.type });
    }
    return out.slice(0, 8);
  }, [q]);
  const go = (id: string) => {
    nuSet({ selected: id });
    flyTo(id);
    setOpen(false);
  };
  return (
    <div className="nu-search">
      <Icon path={IC.search} size={16} />
      <input
        value={q}
        placeholder="Tugun qidirish…"
        onChange={(e) => (setQ(e.target.value), setOpen(true))}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => e.key === "Enter" && res[0] && go(res[0].id)}
      />
      {open && res.length > 0 && (
        <ul>
          {res.map((r) => (
            <li key={r.id} onMouseDown={() => go(r.id)}>
              {r.label}
              <em>{r.type}</em>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Tanlangan tugun kartasi */
function NodeCard() {
  const id = useNu((s) => s.selected);
  useGraphVersion();
  useStore((s) => s.agentsRt);
  if (!id) return null;
  const n = graph.nodes.get(id);
  const agent = AGENTS.find((a) => (a.id === "core" ? "core" : `agent:${a.id}`) === id);
  const label = id === "core" ? "ARES Core" : (agent?.name ?? n?.label ?? id);
  const type = n ? (TYPE_INFO[n.type]?.label ?? n.type) : agent ? (agent.id === "core" ? "Yadro" : "Agent") : "Tugun";
  const st = id.startsWith("agent:") ? agentStatus(id) : null;
  const nb = n ? neighbors(id).length : 0;
  const born = n?.born_at ? new Date(n.born_at).toLocaleString("uz-UZ") : null;
  return (
    <section className="nu-panel nu-card">
      <button className="nu-x" onClick={() => nuSet({ selected: null })} title="Yopish">
        <Icon path={IC.x} size={14} />
      </button>
      <em>{type}</em>
      <h3>{label}</h3>
      {agent && agent.subtitle && <p className="nu-muted">{agent.subtitle}</p>}
      <dl>
        {st && (
          <>
            <dt>Holat</dt>
            <dd style={{ color: STATUS[st].color }}>{STATUS[st].label}</dd>
          </>
        )}
        {n && (
          <>
            <dt>Murojaatlar</dt>
            <dd>{n.hits}</dd>
            <dt>Bog'lanishlar</dt>
            <dd>{nb}</dd>
          </>
        )}
        {born && (
          <>
            <dt>Paydo bo'lgan</dt>
            <dd>{born}</dd>
          </>
        )}
      </dl>
      <button className="nu-fly" onClick={() => flyTo(id)}>
        <Icon path={I.focus} size={16} />
        Fokus
      </button>
    </section>
  );
}
