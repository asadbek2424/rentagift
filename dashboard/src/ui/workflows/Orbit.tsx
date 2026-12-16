import { useMemo } from "react";

/* =========================================================================
 * Workflow «sayyora» ko'rinishi: markazda ARES yadrosi (oltin), atrofida
 * aylana bo'ylab trigger va agentlar (zangori yorug' sharlar), oqim chiziqlari.
 * Faqat ko'rinish + tanlash: tahrir o'ng tomondagi panelda.
 * ========================================================================= */

export type OrbitItem = {
  key: string; // "trigger" | node.id | "add"
  kind: "trigger" | "agent" | "add";
  label: string;
  sub: string;
  status?: "waiting" | "running" | "ok" | "error";
};

const R = 225; // asosiy orbita
const deg = (a: number) => (a * Math.PI) / 180;
const pt = (r: number, a: number) => [Math.cos(deg(a)) * r, Math.sin(deg(a)) * r] as const;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function Orbit(p: {
  items: OrbitItem[];
  focus: string;
  coreStatus?: "running" | "ok" | "error";
  live: boolean;
  onPick: (key: string) => void;
}) {
  const { items } = p;
  const pos = useMemo(() => {
    const n = items.length;
    return items.map((_, i) => pt(R, -90 + (360 / n) * i));
  }, [items]);

  // bezak: ichki va tashqi to'r nuqtalari (doim bir xil — tasodifiy emas)
  const inner = useMemo(() => Array.from({ length: 12 }, (_, i) => pt(128, i * 30 + 15)), []);
  const outer = useMemo(() => Array.from({ length: 24 }, (_, i) => pt(292, i * 15 + 7.5)), []);
  const mid = useMemo(() => Array.from({ length: 16 }, (_, i) => pt(R, i * 22.5 + 11.25)), []);

  const flow: [number, number][] = [];
  const agents = items.map((it, i) => ({ it, i })).filter((x) => x.it.kind !== "add");
  for (let k = 0; k + 1 < agents.length; k++) flow.push([agents[k].i, agents[k + 1].i]);
  const last = agents[agents.length - 1];
  const addIdx = items.findIndex((x) => x.kind === "add");

  return (
    <svg className="wf-orbit" viewBox="-400 -340 800 680" role="img" aria-label="Workflow oqimi">
      <defs>
        <radialGradient id="wfCore" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fff6d6" />
          <stop offset="35%" stopColor="#ffc54d" />
          <stop offset="70%" stopColor="#e07b0c" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#7a3300" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="wfHalo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffb02e" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ffb02e" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="wfOrb" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="30%" stopColor="#7ff3ff" />
          <stop offset="65%" stopColor="#14b8d8" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#0a4a66" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="wfBg" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#13204a" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#050a1c" stopOpacity="0" />
        </radialGradient>
        <filter id="wfGlow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id="wfSoft" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.4" />
        </filter>
      </defs>

      <circle r="330" fill="url(#wfBg)" />

      {/* yon tomondagi sxema chiziqlari */}
      <g className="wf-circuit">
        <path d="M-398 -40 H-352 L-336 -56 H-318" />
        <path d="M-398 -22 H-344 L-330 -36" />
        <path d="M-398 30 H-360 L-344 46 H-322" />
        <path d="M398 -40 H352 L336 -56 H318" />
        <path d="M398 -22 H344 L330 -36" />
        <path d="M398 30 H360 L344 46 H322" />
        {[[-318, -56], [-322, 46], [318, -56], [322, 46]].map(([x, y]) => (
          <circle key={`${x}${y}`} cx={x} cy={y} r="3" />
        ))}
        <path className="beam" d="M-398 0 H-300" />
        <path className="beam" d="M398 0 H300" />
      </g>

      {/* aylanalar */}
      <g className="wf-rings">
        <circle r="310" />
        <circle r="300" className="dots" />
        <circle r={R} className="main" />
        <circle r="128" />
        <circle r="168" className="dots" />
        {[0, 90, 180, 270].map((a) => {
          const [x, y] = pt(310, a);
          return <circle key={a} cx={x} cy={y} r="4.5" className="tick" />;
        })}
      </g>

      {/* oltin nurlar: yadrodan ichki nuqtalarga va tugunlarga */}
      <g className="wf-rays">
        {inner.map(([x, y], i) => (
          <line key={`r${i}`} x1="0" y1="0" x2={x} y2={y} />
        ))}
        {outer.map(([x, y], i) => (i % 2 ? null : <line key={`o${i}`} x1="0" y1="0" x2={x} y2={y} className="far" />))}
      </g>

      {/* to'r (mesh) */}
      <g className="wf-mesh">
        {inner.map(([x, y], i) => {
          const [x2, y2] = inner[(i + 1) % inner.length];
          const [mx, my] = mid[Math.round((i * 16) / 12) % mid.length];
          return (
            <g key={i}>
              <line x1={x} y1={y} x2={x2} y2={y2} />
              <line x1={x} y1={y} x2={mx} y2={my} />
            </g>
          );
        })}
        {outer.map(([x, y], i) => {
          const [x2, y2] = outer[(i + 1) % outer.length];
          const [mx, my] = mid[Math.floor((i * 16) / 24) % mid.length];
          return (
            <g key={i}>
              <line x1={x} y1={y} x2={x2} y2={y2} />
              {i % 3 === 0 && <line x1={x} y1={y} x2={mx} y2={my} />}
            </g>
          );
        })}
        {inner.map(([x, y], i) => (
          <circle key={`i${i}`} cx={x} cy={y} r="3.2" className="node" />
        ))}
        {outer.map(([x, y], i) => (
          <circle key={`d${i}`} cx={x} cy={y} r={i % 4 === 0 ? 4 : 2.6} className="node" />
        ))}
        {mid.map(([x, y], i) => (
          <circle key={`m${i}`} cx={x} cy={y} r="2.4" className="node dim" />
        ))}
        {[outer[3], outer[11], outer[19]].map(([x, y], i) => (
          <path key={`s${i}`} className="spark" d={`M${x} ${y - 11} L${x + 2} ${y - 2} L${x + 11} ${y} L${x + 2} ${y + 2} L${x} ${y + 11} L${x - 2} ${y + 2} L${x - 11} ${y} L${x - 2} ${y - 2} Z`} />
        ))}
      </g>

      {/* oqim: trigger → agentlar → ARES yadrosi */}
      <g className="wf-flow">
        {flow.map(([a, b]) => {
          const st = items[b].status;
          return (
            <line
              key={`${a}-${b}`}
              x1={pos[a][0]}
              y1={pos[a][1]}
              x2={pos[b][0]}
              y2={pos[b][1]}
              className={st === "running" ? "live" : st === "ok" ? "done" : ""}
            />
          );
        })}
        {last && <line x1={pos[last.i][0]} y1={pos[last.i][1]} x2="0" y2="0" className={`to-core ${p.coreStatus === "running" ? "live" : ""}`} />}
        {addIdx >= 0 && last && <line x1={pos[last.i][0]} y1={pos[last.i][1]} x2={pos[addIdx][0]} y2={pos[addIdx][1]} className="to-add" />}
      </g>

      {/* markaz: ARES yadrosi (hisobot) */}
      <g className={`wf-core ${p.focus === "report" ? "focus" : ""} ${p.coreStatus ?? ""}`} onClick={() => p.onPick("report")} role="button" tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && p.onPick("report")}>
        <circle r="110" fill="url(#wfHalo)" />
        <g className="rays-gold">
          {Array.from({ length: 16 }, (_, i) => {
            const [x, y] = pt(i % 2 ? 74 : 96, i * 22.5);
            return <line key={i} x1="0" y1="0" x2={x} y2={y} />;
          })}
        </g>
        <circle r="52" fill="url(#wfCore)" filter="url(#wfGlow)" />
        <g className="atom">
          <ellipse rx="40" ry="14" />
          <ellipse rx="40" ry="14" transform="rotate(60)" />
          <ellipse rx="40" ry="14" transform="rotate(120)" />
          <circle r="27" />
        </g>
        {[0, 60, 120, 180, 240, 300].map((a) => {
          const [x, y] = pt(30, a + 15);
          return <circle key={a} cx={x} cy={y} r="2.6" className="spark-dot" />;
        })}
        <circle r="64" className="sel" />
        <text y="86" className="core-label">ARES HISOBOT</text>
      </g>

      {/* tugunlar */}
      {items.map((it, i) => {
        const [x, y] = pos[i];
        const ly = y > 40 ? 56 : -46; // pastdagilarning yozuvi pastda, tepadagilarniki tepada
        const big = it.kind === "trigger";
        return (
          <g
            key={it.key}
            className={`wf-orb ${it.kind} ${it.status ?? ""} ${p.focus === it.key ? "focus" : ""}`}
            transform={`translate(${x} ${y})`}
            onClick={() => p.onPick(it.key)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && p.onPick(it.key)}
          >
            <title>{`${it.label} — ${it.sub}`}</title>
            {it.kind === "add" ? (
              <>
                <circle r="24" className="hit" />
                <circle r="20" className="add-ring" />
                <path d="M-8 0 H8 M0 -8 V8" className="plus" />
              </>
            ) : (
              <>
                <circle r={big ? 46 : 38} className="hit" />
                <circle r={big ? 44 : 34} className="halo" />
                <circle r={big ? 34 : 26} fill="url(#wfOrb)" filter="url(#wfGlow)" />
                <circle r={big ? 30 : 22} className="ring" />
                {big && (
                  <g className="cross">
                    <path d="M0 -40 V-30 M0 30 V40 M-40 0 H-30 M30 0 H40" />
                    <circle r="40" className="arc" />
                  </g>
                )}
                <circle r={big ? 7 : 5.5} className="eye" />
                <circle r={big ? 50 : 42} className="sel" />
              </>
            )}
            <text y={ly} className="lbl">
              {cut(it.label, 22)}
            </text>
            <text y={ly + 15} className="sub">
              {cut(it.sub, 28)}
            </text>
          </g>
        );
      })}
      {p.live && <circle r={R} className="wf-scan" />}
    </svg>
  );
}
