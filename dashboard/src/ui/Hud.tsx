import { Icon } from "./Icon";
import { NODE_TYPES } from "../lib/universe";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AGENTS, AGENT_MAP } from "../lib/agents";
import { setState, useStore } from "../lib/store";
import { KIND_LABEL, clock } from "./format";
import { ControlBar } from "./Control";
import { savePref } from "../lib/prefs";
import { IC } from "./icons";
import { closeChat, getChat, openChat } from "../lib/chat";
import { SHORTCUT } from "./chat/ChatOverlay";
import { isDemo as isDemoMode } from "../lib/api";

const LINK_LABEL = { connecting: "ULANMOQDA", live: "LIVE", offline: "OFFLINE", demo: "DEMO — soxta ma'lumot", locked: "KIRISH KERAK" } as const;

export function Header() {
  const link = useStore((s) => s.link);
  const tg = useStore((s) => s.snapshot?.telegram);
  const tgStudio = useStore((s) => s.snapshot?.studio);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  return (
    <header className="hud-top">
      <div className="brand">
        <div className="logo">
          <span />
        </div>
        <div>
          <h1>ARES</h1>
          <p>Neural Universe</p>
        </div>
        <span className={`link ${link}`}>
          <i />
          {LINK_LABEL[link]}
        </span>
        <ControlBar>
          <button className="tab chat-tab" onClick={() => (getChat().open && !getChat().minimized ? closeChat() : void openChat())} title={`ARES Neural Chat (${SHORTCUT})`}>
            <Icon path={IC.chat} size={18} />
            Chat
          </button>
          <button className="tab studio-tab" onClick={() => (location.hash = "#studio/dashboard")} title="Stick War Video Studio">
            <Icon path={IC.clapper} size={18} />
            Studio{(tgStudio?.awaiting ?? 0) > 0 ? <b className="count">{tgStudio!.awaiting}</b> : null}
          </button>
        </ControlBar>
      </div>
      <div className="stats">
        <Stat label="Bugun keldi" value={tg?.received} />
        <Stat label="AI javob" value={tg?.replies} />
        <Stat label="Navbatda" value={tg?.queue?.total} warn={(tg?.queue?.total ?? 0) > 0} />
        <QualityToggle />
        <div className="stat clock">
          <b>{clock(now.toISOString())}</b>
          <span>Toshkent</span>
        </div>
      </div>
    </header>
  );
}

function QualityToggle() {
  const quality = useStore((s) => s.quality);
  const fps = useStore((s) => s.fps);
  const toggle = () => {
    const q = quality === "high" ? "low" : "high";
    savePref("quality", q);
    setState({ quality: q });
  };
  return (
    <button className={`stat quality ${fps && fps < 30 ? "warn" : ""}`} onClick={toggle} title="Grafika sifatini almashtirish">
      <b>{fps || "—"} FPS</b>
      <span>Sifat: {quality === "high" ? "Yuqori" : "Past"}</span>
    </button>
  );
}

function Stat({ label, value, warn }: { label: string; value?: number; warn?: boolean }) {
  return (
    <div className={`stat ${warn ? "warn" : ""}`}>
      <b>{value ?? "—"}</b>
      <span>{label}</span>
    </div>
  );
}

/** Pastki chap: jonli hodisalar oqimi. */
export function ActivityFeed() {
  const events = useStore((s) => s.events);
  const collapsed = useStore((s) => s.feedCollapsed);
  const toggle = () => {
    savePref("feedCollapsed", !collapsed);
    setState({ feedCollapsed: !collapsed });
  };
  return (
    <section className={`feed ${collapsed ? "collapsed" : ""}`}>
      <button className="panel-toggle" onClick={toggle} aria-expanded={!collapsed}>
        <h3>
          <i className="live-dot" />
          Live activity
          {collapsed && events[0] ? <span className="peek">{events[0].text}</span> : null}
        </h3>
        <span className="chev">{collapsed ? "▴" : "▾"}</span>
      </button>
      {!collapsed && (
      <ul>
        <AnimatePresence initial={false}>
          {events.slice(0, 7).map((e) => {
            const a = AGENT_MAP[e.from] ?? AGENT_MAP.core;
            return (
              <motion.li
                key={e.id}
                layout
                initial={{ opacity: 0, x: -16, height: 0 }}
                animate={{ opacity: 1, x: 0, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.35 }}
                onClick={() => (e.id > 0 && !isDemoMode() ? setState({ selectedEvent: e.id, selectedLink: null, selectedNode: null }) : e.chatId ? setState({ convo: e.chatId }) : setState({ selected: e.from }))}
                title={`Hodisa #${e.id} — tafsilot`}
              >
                <span className="ic"><Icon path={a.icon} size={15} /></span>
                <div>
                  <div className="row">
                    <b>{a.name}</b>
                    <span className="k">{KIND_LABEL[e.kind]}</span>
                    <time>{clock(e.ts)}</time>
                  </div>
                  <p>{e.text}</p>
                </div>
              </motion.li>
            );
          })}
        </AnimatePresence>
        {events.length === 0 && <li className="empty">Hodisalar kutilmoqda…</li>}
      </ul>
      )}
    </section>
  );
}

/** Pastki o'ng: agentlar ro'yxati (bosilsa tanlanadi) va elementlar ma'nosi. */
export function Legend() {
  const selected = useStore((s) => s.selected);
  const snapStatus = useStore((s) => s.snapshot?.status);
  const rts = useStore((s) => s.agentsRt);
  // Real holat (neural runtime) ustun
  const status: Record<string, { state: string; reason?: string }> | undefined = snapStatus
    ? Object.fromEntries(Object.keys(snapStatus).map((k) => [k, rts[k as keyof typeof rts] ? { state: rts[k as keyof typeof rts]!.status === "offline" ? "not_configured" : "ok", reason: rts[k as keyof typeof rts]!.reason ?? undefined } : snapStatus[k]]))
    : undefined;
  const drawer = useStore((s) => s.drawer);
  const collapsed = useStore((s) => s.legendCollapsed);
  const [open, setOpen] = useState(false);
  const universe = useStore((s) => s.universe);
  const counts: Record<string, number> = {};
  for (const n of universe) counts[n.type] = (counts[n.type] ?? 0) + 1;
  const toggle = () => {
    savePref("legendCollapsed", !collapsed);
    setState({ legendCollapsed: !collapsed });
  };
  return (
    <section className={`legend ${selected || drawer ? "shifted" : ""} ${collapsed ? "collapsed" : ""}`}>
      <button className="panel-toggle" onClick={toggle} aria-expanded={!collapsed}>
        <h3>Agentlar</h3>
        <span className="chev">{collapsed ? "▴" : "▾"}</span>
      </button>
      {!collapsed && (
      <>
      <div className="agents">
        {AGENTS.map((a) => (
          <button
            key={a.id}
            className={`${selected === a.id ? "on" : ""} ${status?.[a.id]?.state === "not_configured" ? "dim" : ""}`}
            onClick={() => setState({ selected: a.id })}
            title={status?.[a.id]?.reason}
          >
            <span className="agent-ic"><Icon path={a.icon} size={17} /></span>
            <span>
              <b>{a.name}</b>
              <small>{status?.[a.id]?.state === "not_configured" ? "⚠️ ulanmagan" : a.subtitle}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="types">
        {(Object.keys(NODE_TYPES) as (keyof typeof NODE_TYPES)[]).map((k) => (
          <span key={k} title={NODE_TYPES[k].desc}>
            <i className="dot" style={{ background: NODE_TYPES[k].color, boxShadow: `0 0 6px ${NODE_TYPES[k].color}` }} />
            <b>{NODE_TYPES[k].label}</b>
            {k !== "core" && k !== "agent" && <em>{counts[k] ?? 0}</em>}
          </span>
        ))}
      </div>
      <button className="legend-toggle" onClick={() => setOpen((o) => !o)}>
        {open ? "Yopish" : "Yulduzlar nimani bildiradi?"}
      </button>
      <AnimatePresence>
        {open && (
          <motion.table
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
          >
            <tbody>
              <tr><td>Katta markaziy yulduz</td><td>ARES Core — faqat real hodisalarda yorishadi</td></tr>
              <tr><td>Shar shaklidagi neyron to'r (fon nuqtalari va chiziqlari)</td><td>Dekorativ — ma'lumot emas</td></tr>
              <tr><td>Agent ↔ Core qalin iplar</td><td>Bazadagi real bog'lanish (bosing: manba, nishon, tur, holat, hodisalar)</td></tr>
              <tr><td>Impuls (uchayotgan nur)</td><td>Bitta real hodisa (event ID) — bosing; kattaligi = ma'lumot hajmi; qizil = xato</td></tr>
              <tr><td>Qizil ip (2 daqiqa)</td><td>Shu bog'lanishda xato hodisasi bo'ldi</td></tr>
              <tr><td>O'rtacha yulduz</td><td>AI agent</td></tr>
              <tr><td>Kichik yulduzlar</td><td>Agent ichidagi funksiyalar</td></tr>
              <tr><td>Yashil / sariq / pushti / ko'k</td><td>Haqiqiy loyiha / xotira / vazifa / integratsiya (bazadan)</td></tr>
              <tr><td>Markazdan tortilgan nur</td><td>Yangi yulduz tug'ildi</td></tr>
              <tr><td>Qizil pulsatsiya</td><td>Xatolik aniqlandi</td></tr>
              <tr><td>Yashil chaqnash</td><td>Vazifa bajarildi</td></tr>
              <tr><td>Fondagi xira yulduzlar</td><td>Dekorativ (ma'lumot emas)</td></tr>
              <tr><td>Ingichka iplar (yulduzlar orasida)</td><td>Ma'lumotlar bog'lanishi (vazifa → agent, video → YouTube)</td></tr>

              <tr><td>Yorqin pulsatsiya</td><td>Agent faol ishlayapti</td></tr>
            </tbody>
          </motion.table>
        )}
      </AnimatePresence>
      </>
      )}
    </section>
  );
}

/** Sessiya yo'q — hech qanday ma'lumot ko'rsatilmaydi. */
export function LockScreen() {
  const link = useStore((s) => s.link);
  if (link !== "locked") return null;
  return (
    <div className="lock">
      <div className="lock-card">
        <div className="logo big">
          <span />
        </div>
        <h2>ARES</h2>
        <p>Dashboard faqat egasi uchun.</p>
        <p className="muted">
          Telegram botga <b>/dashboard</b> yozing — 5 daqiqalik, bir martalik kirish havolasi keladi.
        </p>
      </div>
    </div>
  );
}
