import { AnimatePresence, motion } from "framer-motion";
import { AGENT_MAP, type AgentId } from "../lib/agents";
import { getState, setState, useStore, type AresEvent, type Snapshot } from "../lib/store";
import { Icon } from "./Icon";
import { timeAgo, KIND_LABEL } from "./format";
import { AgentRuntimeSection, STATUS5 } from "./Neural";
import { AgentTools } from "./ToolPanel";

type Metric = [string, string | number];
type Module = [string, "ok" | "pending" | "off", string?];

function details(id: AgentId, s: Snapshot | null): { metrics: Metric[]; modules: Module[] } {
  const tg = s?.telegram;
  const a = s?.agents[id];
  const dbOk: Module[1] = s ? "ok" : "pending";
  const hasSub = Boolean(s?.core.subscription);
  const sub: Module = ["Claude Pro (Agent SDK)", hasSub ? "ok" : "off", hasSub ? undefined : "CLAUDE_CODE_OAUTH_TOKEN yo'q"];
  const base: Metric[] = [
    ["Topshiriqlar (24 soat)", a?.tasks_24h ?? 0],
    ["Jami topshiriqlar", a?.tasks ?? 0],
    ["Oxirgi faollik", a?.last_active ? timeAgo(a.last_active) : "hali ishlamagan"],
  ];

  switch (id) {
    case "telegram":
      return {
        metrics: [
          ["Qabul qilingan (bugun)", tg?.received ?? 0],
          ["AI javoblari (bugun)", tg?.replies ?? 0],
          ["Navbatda", tg?.queue?.total ?? 0],
          ["Kontaktlar", tg?.contacts ?? 0],
          ["Spam bloklangan", tg?.spam ?? 0],
          ["Javob rejimi", tg?.mode === "off" ? "o'chiq" : tg?.replyMode === "auto" ? "avto" : tg?.replyMode === "draft" ? "qoralama" : "eslatma"],
        ],
        modules: [
          ["Telegram Business", tg?.connected ? (tg.canReply ? "ok" : "pending") : "off", tg?.connected ? (tg.canReply ? undefined : "Javob ruxsati yo'q") : "Ulanmagan"],
          ["AI", tg?.aiKey || hasSub ? "ok" : "off", tg?.aiKey ? "API key" : hasSub ? "Pro obuna" : "Token yo'q"],
          ["Shared Memory", dbOk],
          ["Chiqish filtri", "ok"],
        ],
      };
    case "core": {
      const subs = s?.core.subagents ?? [];
      return {
        metrics: [
          ["Sizning topshiriqlaringiz (24 soat)", a?.tasks_24h ?? 0],
          ["AI chaqiruvlari (24 soat)", s?.core.processed_24h ?? 0],
          ["Subagentlar", subs.length],
          ["Oxirgi faollik", a?.last_active ? timeAgo(a.last_active) : "—"],
        ],
        modules: [
          sub,
          ["Shared Memory", dbOk],
          ["Telegram AI", tg?.connected ? "ok" : "pending", tg?.connected ? undefined : "Business ulanmagan"],
          ["Bash — faqat tasdiq bilan", "ok"],
        ],
      };
    }
    case "studio": {
      const st = s?.studio;
      const min = (x: number) => `${Math.round(x / 60)} daq`;
      return {
        metrics: [
          ["Videolar (jami / bugun)", st ? `${st.total} / ${st.today}` : 0],
          ["Ishlanmoqda", st?.working ?? 0],
          ["Tasdiq kutmoqda", st?.awaiting ?? 0],
          ["YouTube'da", st?.on_youtube ?? 0],
          ["Public", st?.published ?? 0],
          ["Gameplay → video", st ? `${min(st.src_sec)} → ${min(st.out_sec)}` : "—"],
        ],
        modules: [
          ["ffmpeg (tahlil va montaj)", st?.ffmpeg ? "ok" : "off", st?.ffmpeg ? undefined : "Serverda ffmpeg yo'q"],
          ["Telegram studio kanali", st?.channel ? "ok" : "off", st?.channel ?? "Botga /studio connect"],
          ["YouTube Data API", st?.youtube ? "ok" : "off", st?.youtube ?? "Studio → YouTube Manager"],
          ["AI (kadr tahlili, title)", tg?.aiKey || hasSub ? "ok" : "pending", tg?.aiKey || hasSub ? undefined : "AI yo'q — shablon matn"],
          ["PostgreSQL", dbOk],
        ],
      };
    }
    case "pc": {
      const pc = s?.pc;
      return {
        metrics: [
          ["Kompyuterlar (onlayn / jami)", pc ? `${pc.online} / ${pc.devices}` : 0],
          ...((pc?.list ?? []).map((d) => [`${d.online ? "🟢" : "⚪"} ${d.name}${d.default ? " ⭐" : ""}`, [d.os, d.agent && `agent ${d.agent}`].filter(Boolean).join(" · ") || "—"]) as Metric[]),
          ...base,
        ],
        modules: [
          ["ARES Agent (Windows)", pc?.online ? "ok" : pc?.devices ? "pending" : "off", pc?.online ? undefined : pc?.devices ? "Kompyuterlar oflayn" : "Ulanmagan — botga /kompyuter"],
          ["💻 Kompyuter kanali", pc?.rooms?.pc ? "ok" : "off", pc?.rooms?.pc ?? "Ulanmagan — botga /kanal"],
          ["Chrome boshqaruvi (ARES profili)", pc?.online ? "ok" : "pending"],
          sub,
        ],
      };
    }
    case "stickers": {
      const st = s?.stickers;
      const ai = Boolean(tg?.aiKey || hasSub);
      return {
        metrics: [
          ["Stikerlar (jami / bugun)", st ? `${st.total} / ${st.today}` : 0],
          ["Yasalmoqda", st?.working ?? 0],
          ["Tayyor", st?.ready ?? 0],
          ["Paketda", st?.in_pack ?? 0],
          ["Xato", st?.failed ?? 0],
        ],
        modules: [
          ["AI (matn → .tgs animatsiya)", ai ? "ok" : "off", ai ? undefined : "AI token yo'q"],
          ["ffmpeg (rasm → .webm video stiker)", s?.studio?.ffmpeg ? "ok" : "off", s?.studio?.ffmpeg ? undefined : "Serverda ffmpeg yo'q"],
          ["PostgreSQL", dbOk],
        ],
      };
    }
    case "memory":
      return {
        metrics: [
          ["Xotira yozuvlari", tg?.memory ?? 0],
          ["Eslatmalar", tg?.reminders ?? 0],
          ["ARES qoidalari", tg?.rules ?? 0],
          ["Oxirgi yozuv", a?.last_active ? timeAgo(a.last_active) : "—"],
        ],
        modules: [["PostgreSQL", dbOk], ["ARES Core", hasSub ? "ok" : "pending"]],
      };
    default: {
      const rt = getState().agentsRt[id];
      const extra: Record<string, Module[]> = {
        developer: [["Workspace (fayllar)", "ok"], ["Bash — tasdiq bilan", "ok"]],
        research: [["Web Search", "ok"], ["Web Fetch — ishonchsiz manbadan keyin tasdiq bilan", "ok"]],
        computer: [["Bash — tasdiq bilan", "ok"], ["Fayllar — faqat workspace", "ok"]],
        business: [["Telegram ma'lumotlari", "ok"]],
        secretary: [["Eslatmalar", "ok"], ["Kalendar", "off", "Google Calendar integratsiyasi hali qo'shilmagan"]],
        security: [["Faqat o'qish rejimi", "ok"]],
        planner: [["Reja tool'i (ARES BRAIN)", "ok"], ["Faqat o'qish (repo tahlili)", "ok"]],
        critic: [["Build/test — Bash tasdiq bilan", "ok"], ["Faktlarni manbadan tekshirish", "ok"]],
        ops: [["Xizmat tekshiruvlari (real ping)", "ok"], ["Telegram ogohlantirishlari", "ok"]],
        social: [["Telegram kanallari", "ok"], ["Post — faqat sizning tasdig'ingiz bilan", "ok"], ["Instagram", "pending", "IG_USER_ID va IG_ACCESS_TOKEN qo'yilsa ishlaydi"]],
        data: [["Python: pandas, matplotlib, openpyxl", rt?.status === "offline" ? "off" : "ok", rt?.reason ?? undefined]],
        browser: [["Chromium (haqiqiy brauzer)", rt?.status === "offline" ? "off" : "ok", rt?.reason ?? undefined], ["Bosish/yozish — ruxsat bilan", "ok"]],
        devops: [["Baza zaxirasi", "ok"], ["Railway API", "pending", "RAILWAY_API_TOKEN qo'yilsa deploy holati/loglari/qayta deploy ishlaydi"]],
      };
      return { metrics: base, modules: [sub, ["Shared Memory", dbOk], ...(extra[id] ?? [])] };
    }
  }
}

const MODULE_LABEL = { ok: "Ulangan", pending: "Kutilmoqda", off: "Ulanmagan" } as const;

export function AgentPanel() {
  const selected = useStore((s) => (s.drawer || s.selectedTool ? null : s.selected));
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
  const st = snapshot?.status?.[id];
  const rt = useStore((s) => s.agentsRt[id]);
  // Real holat (backend) bo'lsa — o'sha; bo'lmasa (demo) eski snapshot
  const status = offline ? "OFFLINE" : rt ? STATUS5[rt.status]?.[0] ?? rt.status.toUpperCase() : st?.state === "not_configured" ? "ULANMAGAN" : working || st?.state === "active" ? "ACTIVE" : "IDLE";
  const mine = events.filter((e) => e.from === id || e.to === id).slice(0, 6);

  return (
    <>
      <header className="panel-head">
        <span className="kicker">{a.kicker}</span>
        <span className={`badge ${status === "ACTIVE" || status === "WORKING" || status === "ONLINE" ? "working" : status === "IDLE" ? "idle" : "offline"}`} title={rt?.reason ?? st?.reason}>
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
      {!rt && st?.state === "not_configured" && <p className="reason">⚠️ {st.reason}</p>}
      {id === "studio" && (
        <button className="studio-open" onClick={() => (location.hash = "#studio/dashboard")}>
          🎬 Studio'ni ochish
        </button>
      )}
      {id === "stickers" && (
        <button className="studio-open stickers-open" onClick={() => (location.hash = "#stickers")}>
          🎨 Sticker Studio'ni ochish
        </button>
      )}
      {id === "core" && snapshot && (
        <p className="note">
          Subagentlar: {snapshot.core.subagents.join(", ")}. Telegram AI va Memory — alohida modullar.
        </p>
      )}

      <AgentRuntimeSection id={id} />
      <AgentTools id={id} />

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
          {modules.map(([name, ms, why]) => (
            <li key={name}>
              <span>
                {name}
                {why && <small className="why">{why}</small>}
              </span>
              <span className={`chip ${ms}`}>{MODULE_LABEL[ms]}</span>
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
              <li key={e.id} onClick={() => setState({ selectedEvent: e.id, selected: null })} style={{ cursor: "pointer" }}>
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
