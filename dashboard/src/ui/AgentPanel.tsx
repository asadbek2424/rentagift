import { AnimatePresence, motion } from "framer-motion";
import { AGENT_MAP, type AgentId } from "../lib/agents";
import { setState, useStore, type AresEvent, type Snapshot } from "../lib/store";
import { Icon } from "./Icon";
import { timeAgo, KIND_LABEL } from "./format";

type Metric = [string, string | number];
type Module = [string, "ok" | "pending" | "off"];

function details(id: AgentId, s: Snapshot | null): { metrics: Metric[]; modules: Module[] } {
  const tg = s?.telegram;
  const a = s?.agents[id];
  const dbOk: Module[1] = s ? "ok" : "pending";
  const base: Metric[] = [
    ["Topshiriqlar (24 soat)", a?.tasks_24h ?? 0],
    ["Jami topshiriqlar", a?.tasks ?? 0],
    ["Oxirgi faollik", a?.last_active ? timeAgo(a.last_active) : "—"],
  ];

  switch (id) {
    case "telegram":
      return {
        metrics: [
          ["Status", tg?.connected ? (tg.mode === "on" ? "Online" : "Pauza") : "Ulanmagan"],
          ["Qabul qilingan (bugun)", tg?.received ?? 0],
          ["AI javoblari (bugun)", tg?.replies ?? 0],
          ["Tasdiq kutmoqda", tg?.drafts ?? 0],
          ["Kutilayotgan", tg?.pending ?? 0],
          ["Spam bloklangan", tg?.spam ?? 0],
        ],
        modules: [
          ["Telegram Business", tg?.connected ? (tg.canReply ? "ok" : "pending") : "off"],
          [tg?.replyMode === "auto" ? "Javob: avto" : "Javob: qoralama (Pro)", "ok"],
          ["Personal Memory", dbOk],
          ["Notification System", "ok"],
        ],
      };
    case "core":
      return {
        metrics: [
          ["Topshiriqlar (24 soat)", a?.tasks_24h ?? 0],
          ["Jami topshiriqlar", a?.tasks ?? 0],
          ["Subagentlar", 6],
          ["Oxirgi faollik", a?.last_active ? timeAgo(a.last_active) : "—"],
        ],
        modules: [
          ["Claude Agent SDK", s?.core.subscription ? "ok" : "off"],
          ["Shared Memory", dbOk],
          ["Telegram AI", tg?.connected ? "ok" : "pending"],
          ["Tasdiqlash (Bash)", "ok"],
        ],
      };
    case "memory":
      return {
        metrics: [
          ["Xotira yozuvlari", tg?.memory ?? 0],
          ["Eslatmalar", tg?.reminders ?? 0],
          ["ARES qoidalari", tg?.rules ?? 0],
          ["Oxirgi yozuv", a?.last_active ? timeAgo(a.last_active) : "—"],
        ],
        modules: [
          ["PostgreSQL", dbOk],
          ["ARES Core", "ok"],
          ["Telegram AI", tg?.connected ? "ok" : "pending"],
        ],
      };
    default: {
      const extra: Record<string, Module[]> = {
        developer: [["Workspace", "ok"], ["Git", "ok"], ["Bash (tasdiq bilan)", "ok"]],
        research: [["Web Search", "ok"], ["Web Fetch", "ok"]],
        computer: [["Bash (tasdiq bilan)", "ok"], ["Fayl tizimi", "ok"]],
        business: [["ARES Inbox", "ok"], ["Statistika", "ok"]],
        secretary: [["Eslatmalar", "ok"], ["Kalendar", "pending"]],
        security: [["Read-only rejim", "ok"], ["CVE qidiruv", "ok"]],
      };
      return { metrics: base, modules: [["ARES Core", "ok"], ["Shared Memory", dbOk], ...(extra[id] ?? [])] };
    }
  }
}

const MODULE_LABEL = { ok: "Connected", pending: "Pending", off: "Off" } as const;

export function AgentPanel() {
  const selected = useStore((s) => (s.drawer ? null : s.selected));
  const snapshot = useStore((s) => s.snapshot);
  const events = useStore((s) => s.events);
  const activity = useStore((s) => (s.selected ? s.activity[s.selected] : undefined));
  const link = useStore((s) => s.link);

  return (
    <AnimatePresence>
      {selected && (
        <motion.aside
          key={selected}
          className="panel"
          initial={{ opacity: 0, x: 40, filter: "blur(6px)" }}
          animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, x: 40, filter: "blur(6px)" }}
          transition={{ type: "spring", stiffness: 260, damping: 28 }}
        >
          <PanelBody
            id={selected}
            snapshot={snapshot}
            events={events}
            working={activity !== undefined && performance.now() - activity < 6000}
            offline={link === "offline"}
          />
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function PanelBody({
  id,
  snapshot,
  events,
  working,
  offline,
}: {
  id: AgentId;
  snapshot: Snapshot | null;
  events: AresEvent[];
  working: boolean;
  offline: boolean;
}) {
  const a = AGENT_MAP[id];
  const { metrics, modules } = details(id, snapshot);
  const disconnected = offline || (id === "telegram" && snapshot && !snapshot.telegram.connected);
  const status = disconnected ? "OFFLINE" : working ? "WORKING" : "ACTIVE";
  const mine = events.filter((e) => e.from === id || e.to === id).slice(0, 6);

  return (
    <>
      <header className="panel-head">
        <span className="kicker">{a.kicker}</span>
        <span className={`badge ${status.toLowerCase()}`}>
          <i />
          {status}
        </span>
        <button className="close" onClick={() => setState({ selected: null })} aria-label="Yopish">
          ×
        </button>
      </header>

      <div className="panel-title">
        <div className="icon-box" style={{ color: a.color, boxShadow: `inset 0 0 24px ${a.color}33, 0 0 22px ${a.color}22` }}>
          <Icon path={a.icon} />
        </div>
        <div>
          <h2>{a.name}</h2>
          <p>{a.subtitle}</p>
        </div>
      </div>

      <section>
        <h3>Live activity</h3>
        <dl className="metrics">
          {metrics.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section>
        <h3>Connected modules</h3>
        <ul className="modules">
          {modules.map(([name, st]) => (
            <li key={name}>
              <span>{name}</span>
              <span className={`chip ${st}`}>{MODULE_LABEL[st]}</span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3>Funksiyalar</h3>
        <div className="funcs">
          {a.functions.map((f) => (
            <span key={f} style={{ borderColor: `${a.color}55` }}>
              {f}
            </span>
          ))}
        </div>
      </section>

      <section className="grow">
        <h3>So'nggi hodisalar</h3>
        {mine.length === 0 ? (
          <p className="empty">Hali hodisa yo'q</p>
        ) : (
          <ul className="mini-feed">
            {mine.map((e) => (
              <li key={e.id}>
                <span className="k">{KIND_LABEL[e.kind]}</span>
                <span className="t">{e.text}</span>
                <span className="time">{timeAgo(e.ts)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
