import { AnimatePresence, motion } from "framer-motion";
import { AGENT_MAP, type AgentId } from "../lib/agents";
import { setState, toolKey, useStore, type ToolInfo } from "../lib/store";
import { timeAgo } from "./format";
import { Icon } from "./Icon";
import { IC } from "./icons";

/**
 * Tool paneli: koinotdagi tool tuguni bosilganda. Ma'lumot backend'dan (/api/neural/tools):
 * nima qiladi, ruxsat siyosati, real chaqiruvlar soni, xatolar, oxirgi ishlatilgan vaqt.
 * Amallar — tool'ning haqiqiy ish joyini ochadi (Studio bo'limi, Navbat, Kontaktlar, Holat yoki agent paneli).
 */
const KIND_UZ = { sdk: "Agent SDK tool", mcp: "MCP tool", module: "ARES moduli" } as const;

/** Studio ishi → Studio bo'limi */
const STUDIO_TAB: Record<string, string> = { ingest_tg: "upload", process: "analysis", render: "editor", thumb: "thumbnail", upload: "youtube", publish: "youtube" };
/** Telegram moduli → boshqaruv oynasi */
const TG_DRAWER: Record<string, "queue" | "contacts" | "status"> = { tg_receive: "contacts", tg_reply: "queue", tg_notify: "queue", tg_spam: "status", jarvis: "queue" };
const DRAWER_UZ = { queue: "Navbatni ochish", contacts: "Kontaktlarni ochish", status: "Holatni ochish" } as const;

function actions(t: ToolInfo): { label: string; icon: string; run: () => void }[] {
  const out: { label: string; icon: string; run: () => void }[] = [];
  if (t.agent === "studio" && STUDIO_TAB[t.tool]) {
    out.push({ label: "Studio'da ochish", icon: IC.clapper, run: () => (setState({ selectedTool: null, selected: null }), (location.hash = `#studio/${STUDIO_TAB[t.tool]}`)) });
  }
  if (t.agent === "telegram" && TG_DRAWER[t.tool]) {
    const d = TG_DRAWER[t.tool];
    out.push({ label: DRAWER_UZ[d], icon: d === "contacts" ? IC.users : d === "queue" ? IC.inbox : IC.pulse, run: () => setState({ selectedTool: null, selected: null, drawer: d }) });
  }
  out.push({ label: `${AGENT_MAP[t.agent].name} paneli`, icon: AGENT_MAP[t.agent].icon, run: () => setState({ selectedTool: null, selected: t.agent as AgentId }) });
  return out;
}

export function ToolPanel() {
  const key = useStore((s) => s.selectedTool);
  const t = useStore((s) => (s.selectedTool ? s.tools.find((x) => toolKey(x.agent, x.tool) === s.selectedTool) : undefined));
  return (
    <AnimatePresence>
      {key && t && (
        <motion.aside
          key={key}
          className="panel tool-panel"
          initial={{ opacity: 0, x: 40, filter: "blur(6px)" }}
          animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, x: 40, filter: "blur(6px)" }}
          transition={{ type: "spring", stiffness: 260, damping: 28 }}
        >
          <header className="panel-head">
            <span className="kicker">{KIND_UZ[t.kind]}</span>
            <span className={`badge ${t.running ? "working" : "idle"}`}>
              <i />
              {t.running ? "ISHLAYAPTI" : t.calls ? "TAYYOR" : "ISHLATILMAGAN"}
            </span>
            <button className="close" onClick={() => setState({ selectedTool: null })} aria-label="Yopish">
              ×
            </button>
          </header>
          <div className="panel-title">
            <div className="icon-box gold">
              <Icon path={IC.gear} />
            </div>
            <div>
              <h2>{t.label}</h2>
              <p>
                {AGENT_MAP[t.agent].name} · <code>{t.tool}</code>
              </p>
            </div>
          </div>
          <p className="note">{t.desc}</p>

          <section>
            <h3>Ishlatish (real chaqiruvlar)</h3>
            <dl className="metrics">
              <div>
                <dt>Chaqiruvlar</dt>
                <dd>{t.calls}</dd>
              </div>
              <div>
                <dt>Xatolar</dt>
                <dd className={t.errors ? "bad" : ""}>{t.errors}</dd>
              </div>
              <div>
                <dt>Hozir</dt>
                <dd>{t.running ? `${t.running} ta` : "—"}</dd>
              </div>
              <div>
                <dt>Oxirgi</dt>
                <dd className="small">{t.last_at ? timeAgo(t.last_at) : "hali yo'q"}</dd>
              </div>
            </dl>
            {t.last_error && <p className="reason">Oxirgi xato: {t.last_error}</p>}
          </section>

          <section>
            <h3>Ruxsat</h3>
            <p className="note">{t.policy}</p>
          </section>

          <section>
            <h3>Amallar</h3>
            <div className="tool-actions">
              {actions(t).map((a) => (
                <button key={a.label} className="sw-btn" onClick={a.run}>
                  <Icon path={a.icon} size={16} />
                  {a.label}
                </button>
              ))}
            </div>
          </section>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

/** Agent panelidagi tool'lar ro'yxati — bosilsa tool paneli ochiladi */
export function AgentTools({ id }: { id: AgentId }) {
  const tools = useStore((s) => s.tools);
  const fx = useStore((s) => s.toolFx);
  const mine = tools.filter((t) => t.agent === id);
  if (!mine.length) return null;
  const now = performance.now();
  return (
    <section>
      <h3>Tool'lar ({mine.length})</h3>
      <ul className="tool-list">
        {mine.map((t) => {
          const f = fx[toolKey(t.agent, t.tool)];
          const st = t.running ? "run" : f && now - f.at < 4000 ? (f.phase === "error" ? "err" : "ok") : t.calls ? "used" : "";
          return (
            <li key={t.tool} className={st} onClick={() => setState({ selectedTool: toolKey(t.agent, t.tool) })}>
              <i />
              <span>{t.label}</span>
              <small>
                {t.calls}
                {t.errors ? ` · ${t.errors} xato` : ""}
              </small>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
