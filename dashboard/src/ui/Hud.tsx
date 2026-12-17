import { graph, TYPE_INFO, useGraphVersion, type GNodeType } from "../lib/graph";
import { Icon } from "./Icon";
import { LoginScreen } from "./Login";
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

/** Shu qurilmadan chiqish: serverda sessiya o'chiriladi, cookie tozalanadi */
async function logout() {
  if (!confirm("Bu qurilmadan chiqasizmi?")) return;
  await fetch("/api/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  location.reload();
}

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
          <button className="tab neural-tab" onClick={() => (location.hash = "#neural")} title="ARES Neural Universe — interaktiv neyron tarmoq olami">
            <Icon path={IC.brain} size={18} />
            Neural
          </button>
          <button className="tab command-tab" onClick={() => (location.hash = "#command")} title="ARES Command Center">
            <Icon path="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" size={18} />
            Command
          </button>
          <button className="tab wf-tab" onClick={() => (location.hash = "#workflows")} title="Workflows — avtomatlashtirish: trigger → agentlar → hisobot">
            <Icon path={IC.bolt} size={18} />
            Workflow
          </button>
          <button className="tab chat-tab" onClick={() => (getChat().open && !getChat().minimized ? closeChat() : void openChat())} title={`ARES Neural Chat (${SHORTCUT})`}>
            <Icon path={IC.chat} size={18} />
            Chat
          </button>
          <button className="tab studio-tab" onClick={() => (location.hash = "#studio/dashboard")} title="Stick War Video Studio">
            <Icon path={IC.clapper} size={18} />
            Studio{(tgStudio?.awaiting ?? 0) > 0 ? <b className="count">{tgStudio!.awaiting}</b> : null}
          </button>
          <button className="tab studio-tab stickers-tab" onClick={() => (location.hash = "#stickers")} title="Sticker Studio — animatsiyali stikerlar">
            <Icon path={IC.smile} size={18} />
            Stiker
          </button>
          {link !== "demo" && (
            <button className="tab logout-tab" onClick={() => void logout()} title="Bu qurilmadan chiqish (begona telefonda ishlagach bosing)">
              <Icon path={IC.logout} size={18} />
              Chiqish
            </button>
          )}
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
  useGraphVersion();
  const gcounts: Record<string, number> = {};
  for (const n of graph.nodes.values()) gcounts[n.type] = (gcounts[n.type] ?? 0) + 1;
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
        {(Object.keys(TYPE_INFO) as GNodeType[])
          .filter((k) => k !== "core" && k !== "agent")
          .map((k) => (
            <span key={k}>
              <i className="dot" style={{ background: TYPE_INFO[k].color, boxShadow: `0 0 6px ${TYPE_INFO[k].color}` }} />
              <b>{TYPE_INFO[k].label}</b>
              <em>{gcounts[k] ?? 0}</em>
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
              <tr><td>Har bir tola va nuqta</td><td>Bazadagi HAQIQIY bog'lanish yoki obyekt — bezak yo'q</td></tr>
              <tr><td>Tola qalinligi (iplar soni) va yorqinligi</td><td>Bog'lanish kuchi: har ishlatilganda kuchayadi, ishlatilmasa ~7 kunda so'nadi</td></tr>
              <tr><td>Yangi nuqta otasidan unib chiqadi</td><td>Tarmoqqa yangi obyekt qo'shildi (kontakt, xotira, sayt, fayl…)</td></tr>
              <tr><td>Tola bo'ylab yuguruvchi nur</td><td>Hozir bo'layotgan real ish qadami: xabar, tool chaqiruvi, model yozayotgan javob</td></tr>
              <tr><td>Agent ↔ Core ingichka ip (bosiladi)</td><td>Hodisalar bog'lanishi: manba, nishon, so'nggi hodisalar</td></tr>
              <tr><td>Agent atrofidagi kichik tugunlar</td><td>Agentning tool'lari</td></tr>
              <tr><td>Pastdagi "O'sish tarixi"</td><td>Tarmoq 1-kundan bugungacha qanday o'sganini qayta ko'rsatadi</td></tr>
            </tbody>
          </motion.table>
        )}
      </AnimatePresence>
      </>
      )}
    </section>
  );
}

/** Sessiya yo'q — hech qanday ma'lumot ko'rsatilmaydi; kirish sahifasi (Telegram kodi). */
export function LockScreen() {
  const link = useStore((s) => s.link);
  if (link !== "locked") return null;
  return <LoginScreen />;
}
