// ARES Command Center — to'liq ekran 2D boshqaruv markazi (#command).
// Markaziy "AI CORE", jonli razvedka tasmasi, agentlar, missiya jadvali, tizim monitori, LLM holati.
// Ma'lumot store snapshot'idan olinadi; backend bo'lmasa namunaviy qiymatlar ko'rsatiladi (demo).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { setState, useStore } from "../../lib/store";
import { AGENTS, AGENT_MAP } from "../../lib/agents";
import type { AgentId } from "../../lib/agents";
import "./command.css";

/* ------------------------------------------------------------------ route */
export function useCommandRoute() {
  useEffect(() => {
    const on = () => setState({ command: location.hash.startsWith("#command"), selected: null, selectedNode: null, drawer: null });
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
}

/* ------------------------------------------------------------------ nav */
const NAV: { id: string; label: string; icon: string; badge?: () => number | undefined; go?: () => void }[] = [
  { id: "overview", label: "Overview", icon: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" },
  { id: "universe", label: "Neural Universe", icon: "M12 2a4 4 0 0 1 4 4 3 3 0 0 1 3 3 3 3 0 0 1-1 5.2 4 4 0 0 1-6 3.3 4 4 0 0 1-6-3.3A3 3 0 0 1 5 9a3 3 0 0 1 3-3 4 4 0 0 1 4-4z", go: () => (location.hash = "") },
  { id: "agents", label: "Agents", icon: "M16 11a4 4 0 1 0-4-4 4 4 0 0 0 4 4zM8 13a3 3 0 1 0-3-3 3 3 0 0 0 3 3zM2 20a6 6 0 0 1 12 0zM14 20a6 6 0 0 1 8-5" },
  { id: "tasks", label: "Tasks", icon: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" },
  { id: "workflows", label: "Workflows", icon: "M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 8v4a4 4 0 0 0 4 4h6" },
  { id: "github", label: "GitHub", icon: "M12 2a10 10 0 0 0-3 19.5c.5.1.7-.2.7-.5v-2c-2.8.6-3.4-1.2-3.4-1.2-.5-1.1-1.1-1.4-1.1-1.4-.9-.6 0-.6 0-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1 2.9.8.1-.7.3-1 .6-1.3-2.2-.2-4.6-1.1-4.6-5a4 4 0 0 1 1-2.7c-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.7 1a9 9 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1 .5 1.4.2 2.4.1 2.7a4 4 0 0 1 1 2.7c0 3.9-2.3 4.8-4.6 5 .4.3.7.9.7 1.8v2.6c0 .3.2.6.7.5A10 10 0 0 0 12 2z" },
  { id: "telegram", label: "Telegram", icon: "M21.5 3.5 2.8 10.7c-1 .4-1 1.8.1 2.1l4.6 1.4 1.8 5.6c.2.7 1.1.9 1.6.4l2.6-2.4 4.7 3.5c.6.4 1.4.1 1.6-.6L23 4.9c.2-1-.6-1.8-1.5-1.4z" },
  { id: "servers", label: "Servers", icon: "M3 4h18v6H3zM3 14h18v6H3zM7 7h.01M7 17h.01" },
  { id: "memory", label: "Knowledge & Memory", icon: "M12 3a3 3 0 0 0-3 3v12a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM9 8h6M9 12h6M9 16h6" },
  { id: "analytics", label: "Analytics", icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
  { id: "logs", label: "Activity Logs", icon: "M12 7v5l3 2M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z" },
  { id: "settings", label: "Settings", icon: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 13a7.9 7.9 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.9 7.9 0 0 0-1.7-1L14.9 3H9.1l-.4 2.6a7.9 7.9 0 0 0-1.7 1l-2.4-1-2 3.4L2.6 11a7.9 7.9 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.9 7.9 0 0 0 1.7 1l.4 2.6h5.8l.4-2.6a7.9 7.9 0 0 0 1.7-1l2.4 1 2-3.4z" },
];

/* ------------------------------------------------------------------ helpers */
const Svg = ({ d, s = 18 }: { d: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

function Panel({ title, kicker, right, className = "", children }: { title?: string; kicker?: string; right?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`cc-panel ${className}`}>
      <span className="cc-corner tl" /><span className="cc-corner tr" /><span className="cc-corner bl" /><span className="cc-corner br" />
      {(title || right) && (
        <header className="cc-panel-head">
          <div>{kicker && <small>{kicker}</small>}{title && <h3>{title}</h3>}</div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

const AGENT_STATUS: Record<string, { label: string; cls: string }> = {
  online: { label: "Active", cls: "on" }, working: { label: "Active", cls: "on" },
  idle: { label: "Standby", cls: "idle" }, offline: { label: "Offline", cls: "off" }, error: { label: "Error", cls: "err" },
};

/* ------------------------------------------------------------------ main */
export function CommandCenter() {
  const snap = useStore((s) => s.snapshot);
  const agentsRt = useStore((s) => s.agentsRt);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const tg = snap?.telegram;
  const memories = tg?.memory ?? 3380;
  const working = useMemo(() => Object.values(agentsRt).filter((a) => a && (a.status === "working" || a.status === "online")).length, [agentsRt]);
  const agentsRunning = working || snap?.core?.subagents?.length || 2;
  const processed = snap?.core?.processed_24h ?? 0;

  // Faol agentlar — vakillik qiluvchi 6 ta
  const activeAgents = useMemo(() => {
    const ids: AgentId[] = ["developer", "research", "memory", "browser", "planner", "security"];
    return ids.map((id) => AGENT_MAP[id]).filter(Boolean) as (typeof AGENTS)[number][];
  }, []);

  // Jonli razvedka tasmasi
  const feed = useMemo(() => {
    const recent = snap?.recent ?? [];
    if (recent.length) {
      return recent.slice(0, 6).map((e, i) => ({
        id: e.id ?? i, title: e.text?.slice(0, 80) || "Hodisa",
        sub: `${AGENT_MAP[e.from]?.name ?? e.from} → ${AGENT_MAP[e.to]?.name ?? e.to}`,
        tag: e.kind === "error" ? "WARN" : e.kind === "task" ? "TASK" : e.kind === "memory" ? "TIP" : "INFO",
      }));
    }
    return [
      { id: 1, title: "Design review — Command Center V1", sub: "Meeting · 11:00", tag: "INFO" },
      { id: 2, title: "2 ta vazifa muddati o'tgan — tekshiring", sub: "Overdue", tag: "WARN" },
      { id: 3, title: "3 ta pull request sharh kutmoqda", sub: "GitHub", tag: "TIP" },
      { id: 4, title: "Deep-work bloki 14:00–16:00", sub: "Focus", tag: "TIP" },
      { id: 5, title: "CPU yuki 15% — tizim barqaror", sub: "System", tag: "LIVE" },
      { id: 6, title: "Yangi xotira saqlandi (ovoz quvuri)", sub: "Memory", tag: "INFO" },
    ];
  }, [snap?.recent]);

  const providers = [
    { name: "Claude", on: true }, { name: "Claude Code", on: true }, { name: "Cursor", on: true },
    { name: "OpenAI", on: false }, { name: "Gemini", on: false }, { name: "Groq", on: true },
    { name: "OpenRouter", on: false }, { name: "Ollama", on: false }, { name: "Copilot", on: true },
  ];
  const connected = providers.filter((p) => p.on).length;

  const timeline = [
    { t: "09:30", label: "Daily Standup", state: "done" },
    { t: "11:00", label: "Command Center V1 — HUD", state: "now" },
    { t: "14:00", label: "Deep-work: Ovoz quvuri", state: "next" },
    { t: "16:30", label: "Design Review", state: "next" },
  ];
  const quick = [
    { label: "Yangi vazifa", icon: "M12 5v14M5 12h14" },
    { label: "Kalendar", icon: "M3 9h18M8 3v4M16 3v4M4 5h16v16H4z" },
    { label: "Ovozli chat", icon: "M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" },
    { label: "Workflow", icon: "M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 8v4a4 4 0 0 0 4 4h6" },
  ];

  const date = now.toLocaleDateString("uz-UZ", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = now.toLocaleTimeString("en-GB");

  return (
    <div className="cc-root">
      <div className="cc-grid-bg" />

      {/* ---------------- Top bar ---------------- */}
      <header className="cc-top">
        <div className="cc-brand">
          <div className="cc-mark"><span /><span /><i /></div>
          <div><h1>ARES</h1><p>COMMAND CENTER</p></div>
          <span className="cc-status"><i />SYSTEM OPTIMAL</span>
        </div>
        <div className="cc-clock">
          <div className="cc-date">{date}</div>
          <div className="cc-time">{time}</div>
        </div>
        <div className="cc-topright">
          <label className="cc-search"><Svg d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" s={16} /><input placeholder="Qidirish…" /></label>
          <button className="cc-ic"><Svg d="M12 2a7 7 0 0 0-7 7c0 5-3 6-3 6h20s-3-1-3-6a7 7 0 0 0-7-7zM10 21a2 2 0 0 0 4 0" s={18} /></button>
          <button className="cc-ic"><Svg d="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 13a7.9 7.9 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.9 7.9 0 0 0-1.7-1L14.9 3H9.1l-.4 2.6a7.9 7.9 0 0 0-1.7 1l-2.4-1-2 3.4L2.6 11a7.9 7.9 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.9 7.9 0 0 0 1.7 1l.4 2.6h5.8l.4-2.6a7.9 7.9 0 0 0 1.7-1l2.4 1 2-3.4z" s={18} /></button>
          <div className="cc-op"><div className="cc-op-av">Y</div><div><b>Operator</b><small>Commander</small></div></div>
        </div>
      </header>

      {/* ---------------- Body ---------------- */}
      <div className="cc-body">
        {/* nav */}
        <nav className="cc-nav">
          <div className="cc-nav-head"><div className="cc-mark sm"><span /><span /><i /></div><b>ARES</b><span className="cc-dot on" /></div>
          <div className="cc-nav-list">
            {NAV.map((n, i) => (
              <button key={n.id} className={`cc-nav-item ${i === 0 ? "active" : ""}`} onClick={n.go}>
                <Svg d={n.icon} s={17} /><span>{n.label}</span>
                {n.id === "tasks" && <b className="cc-nav-badge">{tg?.queue?.total || 3}</b>}
                {n.id === "telegram" && (tg?.queue?.waiting ?? 0) > 0 && <b className="cc-nav-badge">{tg!.queue.waiting}</b>}
              </button>
            ))}
          </div>
          <div className="cc-voice">
            <div className="cc-voice-head"><b>VOICE</b><span className="cc-dot on" /></div>
            <div className="cc-wave">{Array.from({ length: 26 }).map((_, i) => <span key={i} style={{ animationDelay: `${i * 60}ms` }} />)}</div>
            <button className="cc-mic"><Svg d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" s={20} /></button>
            <p className="cc-mic-label">Gapirish uchun bosing</p>
            <button className="cc-focus"><Svg d="M12 2v4M12 18v4M2 12h4M18 12h4" s={14} />Focus Mode</button>
          </div>
        </nav>

        {/* content */}
        <main className="cc-main">
          {/* row 1 */}
          <Panel kicker="AI CORE OVERVIEW" title="Tizim" className="cc-overview">
            {[
              { k: "AI Core", v: "Active", on: true, d: "M12 2a4 4 0 0 1 4 4 3 3 0 0 1 3 3 3 3 0 0 1-1 5.2 4 4 0 0 1-6 3.3 4 4 0 0 1-6-3.3A3 3 0 0 1 5 9a3 3 0 0 1 3-3 4 4 0 0 1 4-4z" },
              { k: "Memory", v: `${memories.toLocaleString()} saqlandi`, on: true, d: "M12 3a3 3 0 0 0-3 3v12a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z" },
              { k: "Voice", v: "Online", on: true, d: "M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" },
              { k: "Agents", v: `${agentsRunning} ishlayapti`, on: true, d: "M16 11a4 4 0 1 0-4-4 4 4 0 0 0 4 4zM2 20a6 6 0 0 1 12 0z" },
              { k: "LLMs", v: `${connected} ulangan`, on: true, d: "M4 7h16M4 12h16M4 17h10" },
              { k: "System", v: "Optimal", on: true, d: "M20 6 9 17l-5-5" },
            ].map((r) => (
              <div className="cc-ov-row" key={r.k}>
                <span className="cc-ov-ic"><Svg d={r.d} s={16} /></span>
                <div><b>{r.k}</b><small>{r.v}</small></div>
                <span className={`cc-dot ${r.on ? "on" : "off"}`} />
              </div>
            ))}
          </Panel>

          {/* core hero */}
          <Panel className="cc-core">
            <div className="cc-orb">
              <div className="cc-orbit o1" /><div className="cc-orbit o2" /><div className="cc-orbit o3" />
              <div className="cc-orbit-dot d1" /><div className="cc-orbit-dot d2" /><div className="cc-orbit-dot d3" />
              <div className="cc-core-glow" />
              <div className="cc-core-label"><h2>ARES</h2><p>AI CORE</p><small>v3.0.0</small></div>
            </div>
            <div className="cc-core-foot">
              <div><b>{processed.toLocaleString()}</b><small>24s ishlov</small></div>
              <div><b>{tg?.received ?? 0}</b><small>Bugun keldi</small></div>
              <div><b>{tg?.replies ?? 0}</b><small>AI javob</small></div>
            </div>
          </Panel>

          {/* feed */}
          <Panel kicker="LIVE" title="Intelligence Feed" className="cc-feed" right={<span className="cc-live"><i />LIVE</span>}>
            <div className="cc-feed-list">
              {feed.map((f) => (
                <div className={`cc-feed-item t-${f.tag.toLowerCase()}`} key={f.id}>
                  <div><b>{f.title}</b><small>{f.sub}</small></div>
                  <span className="cc-tag">{f.tag}</span>
                </div>
              ))}
            </div>
            <button className="cc-link">Barcha razvedka →</button>
          </Panel>

          {/* row 2: agents */}
          <Panel kicker="ACTIVE AGENTS" title="Agentlar" className="cc-agents" right={<button className="cc-link sm" onClick={() => (location.hash = "")}>Hammasi →</button>}>
            <div className="cc-agent-grid">
              {activeAgents.map((a) => {
                const st = AGENT_STATUS[agentsRt[a.id]?.status ?? "idle"] ?? AGENT_STATUS.idle;
                return (
                  <div className="cc-agent" key={a.id} style={{ ["--ac" as string]: a.color }}>
                    <span className="cc-agent-ic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={a.icon} /></svg></span>
                    <div className="cc-agent-txt"><b>{a.name}</b><small className={`cc-st ${st.cls}`}><i />{st.label}</small></div>
                    <div className="cc-agent-wave">{Array.from({ length: 6 }).map((_, i) => <span key={i} style={{ animationDelay: `${i * 90}ms` }} />)}</div>
                  </div>
                );
              })}
            </div>
          </Panel>

          {/* timeline */}
          <Panel kicker="MISSION TIMELINE" title="Bugun" className="cc-timeline">
            <div className="cc-tl">
              {timeline.map((t) => (
                <div className={`cc-tl-row ${t.state}`} key={t.t}>
                  <span className="cc-tl-time">{t.t}</span>
                  <span className="cc-tl-node" />
                  <span className="cc-tl-label">{t.label}</span>
                  <span className="cc-tl-state">{t.state === "done" ? "Bajarildi" : t.state === "now" ? "Hozir" : "Keyin"}</span>
                </div>
              ))}
            </div>
            <button className="cc-link">To'liq jadval →</button>
          </Panel>

          {/* quick commands */}
          <Panel kicker="QUICK COMMANDS" title="Tezkor" className="cc-quick">
            <div className="cc-quick-grid">
              {quick.map((q) => (
                <button className="cc-quick-btn" key={q.label}><Svg d={q.icon} s={18} /><span>{q.label}</span></button>
              ))}
            </div>
          </Panel>

          {/* row 3: system monitor */}
          <Panel kicker="SYSTEM MONITOR" title="Resurslar" className="cc-sys">
            <div className="cc-gauges">
              {[{ k: "CPU", v: 15 }, { k: "RAM", v: 54 }, { k: "Disk", v: 40 }].map((g) => (
                <div className="cc-gauge" key={g.k} style={{ ["--p" as string]: g.v }}>
                  <div className="cc-ring"><b>{g.v}%</b></div>
                  <small>{g.k}</small>
                </div>
              ))}
            </div>
          </Panel>

          {/* memory insights */}
          <Panel kicker="MEMORY INSIGHTS" title="Xotira" className="cc-mem">
            <svg className="cc-spark" viewBox="0 0 200 70" preserveAspectRatio="none">
              <polyline points="0,55 25,40 50,48 75,25 100,34 125,18 150,30 175,12 200,22" fill="none" stroke="var(--blue)" strokeWidth="2" />
              {[[25,40],[75,25],[125,18],[175,12]].map(([x,y],i)=><circle key={i} cx={x} cy={y} r="2.6" fill="#cfe8ff" />)}
            </svg>
            <div className="cc-mem-stats">
              <div><b>{memories.toLocaleString()}</b><small>Xotiralar</small></div>
              <div><b>{snap?.telegram?.contacts ?? 22}</b><small>Kontaktlar</small></div>
              <div><b>{snap?.telegram?.reminders ?? 14}</b><small>Eslatmalar</small></div>
            </div>
          </Panel>

          {/* llm status */}
          <Panel kicker="LLM STATUS" title="Provayderlar" className="cc-llm" right={<span className="cc-count">{connected} ulangan</span>}>
            <div className="cc-llm-grid">
              {providers.map((p) => (
                <div className={`cc-llm-item ${p.on ? "on" : "off"}`} key={p.name}>
                  <span className="cc-dot" /><b>{p.name}</b><small>{p.on ? "Ulangan" : "Ulanmagan"}</small>
                </div>
              ))}
            </div>
          </Panel>
        </main>
      </div>

      {/* ---------------- Footer ---------------- */}
      <footer className="cc-foot">
        <div className="cc-foot-left">
          <span><Svg d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zM12 9a2 2 0 1 0 0 .01" s={14} />Shimbar, Pakiston</span>
          <span><Svg d="M12 3v2M12 19v2M3 12h2M19 12h2M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" s={14} />28°C</span>
          <span><Svg d="M2 8a15 15 0 0 1 20 0M5 12a10 10 0 0 1 14 0M8.5 15.5a5 5 0 0 1 7 0M12 19h.01" s={14} />Tarmoq: A'lo</span>
        </div>
        <button className="cc-talk"><span className="cc-talk-wave">{Array.from({ length: 14 }).map((_, i) => <i key={i} style={{ animationDelay: `${i * 70}ms` }} />)}</span>TALK TO ARES · Tinglayapman…</button>
        <button className="cc-brief"><Svg d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" s={14} />Executive Briefing</button>
      </footer>

      <button className="cc-exit" onClick={() => (location.hash = "")} title="Neural Universe'ga qaytish">✕</button>
    </div>
  );
}
