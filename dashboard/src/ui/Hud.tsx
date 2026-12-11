import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AGENTS, AGENT_MAP } from "../lib/agents";
import { setState, useStore } from "../lib/store";
import { KIND_LABEL, clock } from "./format";
import { ControlBar } from "./Control";

const LINK_LABEL = { connecting: "ULANMOQDA", live: "LIVE", offline: "OFFLINE", demo: "DEMO — soxta ma'lumot", locked: "KIRISH KERAK" } as const;

export function Header() {
  const link = useStore((s) => s.link);
  const tg = useStore((s) => s.snapshot?.telegram);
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
        <ControlBar />
      </div>
      <div className="stats">
        <Stat label="Bugun keldi" value={tg?.received} />
        <Stat label="AI javob" value={tg?.replies} />
        <Stat label="Navbatda" value={tg?.queue?.total} warn={(tg?.queue?.total ?? 0) > 0} />
        <div className="stat clock">
          <b>{clock(now.toISOString())}</b>
          <span>Toshkent</span>
        </div>
      </div>
    </header>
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
  return (
    <section className="feed">
      <h3>
        <i className="live-dot" />
        Live activity
      </h3>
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
                onClick={() => (e.chatId ? setState({ convo: e.chatId }) : setState({ selected: e.from }))}
                title={e.chatId ? "To'liq suhbatni ochish" : e.text}
              >
                <span className="dot" style={{ background: a.color, boxShadow: `0 0 8px ${a.color}` }} />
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
    </section>
  );
}

/** Pastki o'ng: agentlar ro'yxati (bosilsa tanlanadi) va elementlar ma'nosi. */
export function Legend() {
  const selected = useStore((s) => s.selected);
  const status = useStore((s) => s.snapshot?.status);
  const [open, setOpen] = useState(false);
  return (
    <section className={`legend ${selected ? "shifted" : ""}`}>
      <div className="agents">
        {AGENTS.map((a) => (
          <button
            key={a.id}
            className={`${selected === a.id ? "on" : ""} ${status?.[a.id]?.state === "not_configured" ? "dim" : ""}`}
            onClick={() => setState({ selected: a.id })}
            title={status?.[a.id]?.reason}
          >
            <span className="dot" style={{ background: a.color, boxShadow: `0 0 8px ${a.color}` }} />
            <span>
              <b>{a.name}</b>
              <small>{status?.[a.id]?.state === "not_configured" ? "⚠️ ulanmagan" : a.subtitle}</small>
            </span>
          </button>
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
              <tr><td>Katta markaziy yulduz</td><td>ARES Core</td></tr>
              <tr><td>O'rtacha yulduz</td><td>AI agent</td></tr>
              <tr><td>Kichik yulduzlar</td><td>Agent ichidagi funksiyalar</td></tr>
              <tr><td>Ingichka iplar</td><td>Agentlar orasidagi aloqa</td></tr>
              <tr><td>Harakatlanuvchi nur</td><td>Ma'lumot uzatish</td></tr>
              <tr><td>Yorqin pulsatsiya</td><td>Agent faol ishlayapti</td></tr>
            </tbody>
          </motion.table>
        )}
      </AnimatePresence>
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
