import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AGENT_MAP, type AgentId } from "../../lib/agents";
import { getState, setState, useStore } from "../../lib/store";
import {
  closeChat,
  deleteConv,
  getChat,
  loadConv,
  newConv,
  openChat,
  send,
  setChat,
  stop,
  transcribeVoice,
  upload,
  useChat,
  type Attachment,
  type ChatMsg,
  type Step,
} from "../../lib/chat";
import { Icon } from "../Icon";
import { IC } from "../icons";
import { renderMarkdown } from "./markdown";
import { ChatFiber } from "./ChatFiber";

/**
 * ARES NEURAL CHAT — markaziy Core bilan to'g'ridan-to'g'ri suhbat (pastki markazda, glassmorphism).
 * Ochish: Ctrl+K (Mac: ⌘K) yoki header'dagi "ARES Chat". Yopish: ESC (mahkamlanmagan bo'lsa) yoki ×.
 * Ctrl+U ishlatilmaydi: brauzerlarda "sahifa kodini ko'rish" (view-source) — ba'zilarida uni sahifa to'xtata olmaydi.
 */
export const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl+K";

const QUICK: { label: string; icon: string; text: string }[] = [
  { label: "Telegram", icon: IC.plane, text: "Telegramdan menga oxirgi marta kim yozdi?" },
  { label: "Kod yoz", icon: IC.code, text: "Developer AI: " },
  { label: "Izla", icon: IC.search, text: "Internetdan izlab top: " },
  { label: "Tahlil qil", icon: IC.bars, text: "Tahlil qil: " },
  { label: "Studio holati", icon: IC.clapper, text: "Stick War Studio'da videolar holati qanday?" },
  { label: "Avtomatlashtir", icon: IC.gear, text: "Quyidagi ishni avtomatlashtirish rejasini tuz: " },
];

const time = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tashkent" }) : "");
const agentName = (a: AgentId) => AGENT_MAP[a]?.name ?? a;
const agentIcon = (a: AgentId) => AGENT_MAP[a]?.icon ?? IC.brain;

type Badge = { cls: string; label: string };
function chatBadge(link: string, last: ChatMsg | undefined): Badge {
  if (link !== "live") return { cls: "off", label: "Offline" };
  if (!last) return { cls: "online", label: "Online" };
  if (last.status === "queued") return { cls: "processing", label: "Navbatda" };
  if (last.status === "running") {
    if (last.steps.some((s) => s.t === "perm" && s.state === "waiting")) return { cls: "action", label: "Tasdiq kutilmoqda" };
    if (last.live) return { cls: "thinking", label: "Yozmoqda" };
    if (last.steps.some((s) => (s.t === "agent" || s.t === "tool") && s.phase === "start")) return { cls: "action", label: "Agent ishlayapti" };
    return { cls: "processing", label: "Processing" };
  }
  if ((last.status === "error" || last.status === "timeout") && last.finished_at && Date.now() - new Date(last.finished_at).getTime() < 120_000)
    return { cls: "error", label: "Error" };
  return { cls: "online", label: "Online" };
}

export function ChatOverlay() {
  const open = useChat((s) => s.open);
  const minimized = useChat((s) => s.minimized);
  const pinned = useChat((s) => s.pinned);
  const selected = useStore((s) => s.selected || s.selectedTool || s.drawer);

  // Klaviatura: Ctrl/⌘+K — ochish/yopish; ESC — yopish (mahkamlanmagan bo'lsa)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const s = getChat();
        if (s.open && !s.minimized) closeChat();
        else void openChat();
        return;
      }
      if (e.key === "Escape" && getChat().open) {
        const s = getChat();
        if (s.historyOpen) return setChat({ historyOpen: false });
        if (!s.pinned && !s.minimized) closeChat();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Chat ochilganda — kamera umumiy ko'rinishga (Core markazda); agent/panel ochilsa — mahkamlanmagan chat kichrayadi
  useEffect(() => {
    if (open && !minimized) setState({ selected: null, selectedTool: null, selectedNode: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Chat ochiq: yon panellar (Live Activity, Agentlar) yig'iladi; yopilganda — sizning oldingi tanlovingiz tiklanadi
  const shown = open && !minimized;
  useEffect(() => {
    if (!shown) return;
    const prev = { feed: getState().feedCollapsed, legend: getState().legendCollapsed };
    setState({ feedCollapsed: true, legendCollapsed: true });
    return () => setState({ feedCollapsed: prev.feed, legendCollapsed: prev.legend });
  }, [shown]);
  useEffect(() => {
    if (selected && getChat().open && !getChat().minimized && !pinned) setChat({ minimized: true });
  }, [selected, pinned]);

  return (
    <>
      {open && !minimized && <ChatFiber />}
      <AnimatePresence>
        {open && !minimized && <ChatPanel key="panel" />}
        {open && minimized && <ChatPill key="pill" />}
      </AnimatePresence>
    </>
  );
}

function ChatPill() {
  const last = useChat((s) => [...s.messages].reverse().find((m) => m.role === "assistant"));
  const link = useStore((s) => s.link);
  const b = chatBadge(link, last);
  return (
    <motion.button
      className="nchat-pill"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 20 }}
      onClick={() => (setChat({ minimized: false }), setState({ selected: null, selectedTool: null, drawer: null }))}
      title="Chatni ochish"
    >
      <span className="orb sm" />
      <b>ARES Core</b>
      <span className={`nbadge ${b.cls}`}>
        <i />
        {b.label}
      </span>
    </motion.button>
  );
}

function ChatPanel() {
  const panel = useRef<HTMLDivElement>(null);
  const link = useStore((s) => s.link);
  const messages = useChat((s) => s.messages);
  const loading = useChat((s) => s.loading);
  const error = useChat((s) => s.error);
  const pinned = useChat((s) => s.pinned);
  const historyOpen = useChat((s) => s.historyOpen);
  const last = useMemo(() => [...messages].reverse().find((m) => m.role === "assistant"), [messages]);
  const b = chatBadge(link, last);

  return (
    <motion.section
      ref={panel}
      className="nchat"
      id="ares-chat"
      role="dialog"
      aria-label="ARES Neural Chat"
      initial={{ opacity: 0, y: 40, scale: 0.97, filter: "blur(8px)" }}
      animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
      exit={{ opacity: 0, y: 40, scale: 0.97, filter: "blur(8px)" }}
      transition={{ type: "spring", stiffness: 240, damping: 26 }}
    >
      <span className="nchat-socket" aria-hidden />
      <header className="nchat-head">
        <span className="orb" />
        <div className="who">
          <b>ARES Core</b>
          <small>Neural Chat · {SHORTCUT}</small>
        </div>
        <span className={`nbadge ${b.cls}`}>
          <i />
          {b.label}
        </span>
        <div className="nchat-tools">
          <button className={`icon-btn ${historyOpen ? "on" : ""}`} onClick={() => setChat({ historyOpen: !historyOpen })} title="Suhbatlar tarixi" aria-label="Suhbatlar tarixi">
            <Icon path={IC.history} size={17} />
          </button>
          <button className="icon-btn" onClick={() => newConv()} title="Yangi suhbat" aria-label="Yangi suhbat">
            <Icon path={IC.plus} size={17} />
          </button>
          <button className={`icon-btn ${pinned ? "on" : ""}`} onClick={() => setChat({ pinned: !pinned })} title={pinned ? "Mahkamlangan: ESC va panellar yopmaydi" : "Mahkamlash"} aria-label="Mahkamlash">
            <Icon path={IC.pin} size={17} />
          </button>
          <button className="icon-btn" onClick={() => setChat({ minimized: true })} title="Kichraytirish" aria-label="Kichraytirish">
            <Icon path={IC.minus} size={17} />
          </button>
          <button className="icon-btn" onClick={closeChat} title="Yopish (ESC)" aria-label="Yopish">
            <Icon path={IC.x} size={17} />
          </button>
        </div>
      </header>

      {historyOpen && <History />}

      <Messages />
      {loading && <div className="nchat-loading">Yuklanmoqda…</div>}
      {error && (
        <div className="nchat-error" role="alert">
          <Icon path={IC.alert} size={15} /> {error}
          <button onClick={() => setChat({ error: null })} aria-label="Yopish">
            ×
          </button>
        </div>
      )}
      <Composer disabled={link !== "live"} />
    </motion.section>
  );
}

function History() {
  const convs = useChat((s) => s.convs);
  const cur = useChat((s) => s.convId);
  return (
    <div className="nchat-history">
      <div className="h-title">Suhbatlar</div>
      {!convs.length && <p className="muted">Hali suhbat yo'q.</p>}
      <ul>
        {convs.map((c) => (
          <li key={c.id} className={c.id === cur ? "cur" : ""}>
            <button className="open" onClick={() => void loadConv(c.id)}>
              <span>{c.title}</span>
              <small>
                {new Date(c.updated_at).toLocaleString("uz-UZ", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tashkent" })} · {c.messages} xabar
                {c.last_status && c.last_status !== "done" ? ` · ${c.last_status}` : ""}
              </small>
            </button>
            {!c.shared && <button className="del" onClick={() => void deleteConv(c.id)} title="O'chirish" aria-label="Suhbatni o'chirish">
              <Icon path={IC.trash} size={15} />
            </button>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Messages() {
  const messages = useChat((s) => s.messages);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastLen = messages.length ? (messages[messages.length - 1].live ?? messages[messages.length - 1].content).length + messages[messages.length - 1].steps.length : 0;

  useLayoutEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, lastLen]);

  if (!messages.length) return <Empty />;
  return (
    <div
      className="nchat-body"
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
    >
      {messages.map((m) => (m.role === "user" ? <UserMsg key={m.id} m={m} /> : <AssistantMsg key={m.id} m={m} />))}
    </div>
  );
}

function Empty() {
  return (
    <div className="nchat-empty">
      <svg className="nwave" viewBox="0 0 300 60" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <path key={i} className={`w w${i}`} d="M0 30 C 40 30, 60 12, 100 22 S 150 48, 190 30 S 250 10, 300 30" />
        ))}
      </svg>
      <h3>Qanday yordam bera olaman?</h3>
      <p>Topshiriq yozing — ARES Core kerakli agentga yo'naltiradi.</p>
      <div className="nquick">
        {QUICK.map((q) => (
          <button
            key={q.label}
            onClick={() => {
              const ta = document.getElementById("nchat-input") as HTMLTextAreaElement | null;
              if (!ta) return;
              const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
              setter.call(ta, q.text);
              ta.dispatchEvent(new Event("input", { bubbles: true }));
              ta.focus();
              ta.setSelectionRange(q.text.length, q.text.length);
            }}
          >
            <Icon path={q.icon} size={16} />
            {q.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function UserMsg({ m }: { m: ChatMsg }) {
  const next = useChat((s) => s.messages[s.messages.findIndex((x) => x.id === m.id) + 1]);
  const seen = next && next.status !== "queued";
  return (
    <div className="nmsg user">
      <div className="bubble">
        {m.via && m.via !== "sayt" && <small className="via">{m.via === "bot" ? "Telegram botdan" : m.via === "miya" ? "Miyadan" : "Telefondan"}</small>}
        <div className="text">{m.content}</div>
        {m.attachments.length > 0 && (
          <div className="atts">
            {m.attachments.map((a) => (
              <span key={a.path} className="att">
                <Icon path={a.kind === "image" ? IC.image : a.kind === "code" ? IC.code : a.kind === "doc" ? IC.doc : IC.file} size={14} />
                {a.name}
              </span>
            ))}
          </div>
        )}
        <div className="meta">
          {time(m.created_at)} <span className={`ticks ${seen ? "seen" : ""}`}>{seen ? "✓✓" : "✓"}</span>
        </div>
      </div>
    </div>
  );
}

function Elapsed({ from }: { from: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.round((Date.now() - new Date(from).getTime()) / 1000));
  return <span className="elapsed">{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`}</span>;
}

function AssistantMsg({ m }: { m: ChatMsg }) {
  const busy = m.status === "queued" || m.status === "running";
  const text = m.live ?? m.content;
  const html = useMemo(() => (text ? renderMarkdown(text) : ""), [text]);
  const body = useRef<HTMLDivElement>(null);

  // Kod bloklariga "nusxa" tugmasi
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    el.querySelectorAll("pre").forEach((pre) => {
      if (pre.querySelector(".copy")) return;
      const b = document.createElement("button");
      b.className = "copy";
      b.type = "button";
      b.textContent = "Nusxa";
      b.onclick = () => {
        void navigator.clipboard?.writeText(pre.querySelector("code")?.textContent ?? pre.textContent ?? "").then(() => {
          b.textContent = "Olindi ✓";
          setTimeout(() => (b.textContent = "Nusxa"), 1500);
        });
      };
      pre.appendChild(b);
    });
  }, [html]);

  const plan = m.steps.find((x): x is Extract<Step, { t: "plan" }> => x.t === "plan");
  const verify = m.steps.find((x): x is Extract<Step, { t: "verify" }> => x.t === "verify");
  const mem = m.steps.find((x): x is Extract<Step, { t: "memory" }> => x.t === "memory");
  const results = m.steps.filter((s): s is Extract<Step, { t: "tool" }> => s.t === "tool" && s.agent !== "core" && s.agent !== s.by && s.phase !== "start" && !!s.detail);

  return (
    <div className={`nmsg ai ${m.status}`}>
      <span className="orb sm" />
      <div className="col">
        <div className="bubble">
          <div className="from">
            <b>ARES Core</b>
            {busy && (
              <span className="state">
                {m.status === "queued" ? "Navbatda — oldingi topshiriq tugashini kutyapti" : text ? "Javob yozilmoqda" : "Tekshirilmoqda…"}
                {m.status === "running" && <Elapsed from={m.created_at} />}
              </span>
            )}
          </div>
          {plan && <PlanCard plan={plan} steps={m.steps} busy={busy} />}
          {verify && <VerifyCard v={verify} />}
          {m.steps.some((x) => x.t === "agent" || x.t === "tool" || x.t === "perm") && <Steps steps={m.steps.filter((x) => x.t === "agent" || x.t === "tool" || x.t === "perm")} />}
          {html ? (
            <div ref={body} className={`md ${m.live !== undefined ? "streaming" : ""}`} dangerouslySetInnerHTML={{ __html: html }} />
          ) : busy ? (
            <div className="typing" aria-label="Kutilmoqda">
              <i />
              <i />
              <i />
            </div>
          ) : null}
          {m.attachments.length > 0 && (
            <div className="atts out">
              {m.attachments.map((a) => (
                <a key={a.path} className="att dl" href={`/api/chat/file?path=${encodeURIComponent(a.path)}`} download={a.name} title="Yuklab olish">
                  <Icon path={a.kind === "image" ? IC.image : a.kind === "doc" ? IC.doc : IC.file} size={14} />
                  {a.name}
                  <small>{a.size >= 1048576 ? `${(a.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(a.size / 1024))} KB`}</small>
                  <Icon path={IC.download} size={13} />
                </a>
              ))}
            </div>
          )}
          {mem && (
            <div className="nmem" onClick={() => setState({ drawer: "memory" })} title="Xotira oynasini ochish">
              <Icon path={IC.archive} size={14} />
              <b>Eslab qolindi</b>
              {mem.items.map((x) => (
                <span key={x.id} className="mchip">
                  {x.action === "update" ? "↻ " : "+ "}
                  {x.title}
                </span>
              ))}
            </div>
          )}
          {m.status === "error" && m.error && m.error !== m.content && <div className="err">⚠ {m.error}</div>}
          {m.status === "timeout" && <div className="err">⏱ Vaqt tugadi — topshiriq to'xtatildi. {m.error}</div>}
          {m.status === "aborted" && <div className="err muted">⏹ To'xtatildi</div>}
          <div className="meta">
            {busy ? (
              <button className="stop" onClick={() => void stop(m.id)}>
                <Icon path={IC.stop} size={12} /> To'xtatish
              </button>
            ) : (
              <span />
            )}
            {time(m.finished_at ?? m.created_at)}
          </div>
        </div>
        {results.map((r) => (
          <div key={r.id} className={`bubble agent ${r.phase}`}>
            <span className="av">
              <Icon path={agentIcon(r.agent)} size={16} />
            </span>
            <div>
              <div className="from">
                <b>{agentName(r.agent)}</b>
                <code>{r.name ?? r.tool}</code>
              </div>
              <div className="res">{r.phase === "error" ? "Xato" : "Natija topildi"}</div>
              <details>
                <summary>Natijani ko'rish</summary>
                <pre>{r.detail}</pre>
              </details>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * ARES BRAIN rejasi: maqsad, sabab va qadamlar (bir xil guruh — parallel, keyingisi — ketma-ket).
 * Har qadam holati real bosqichlardan: agent ishga tushdi / natija qaytdi / xato; javob tugab, qadam boshlanmagan bo'lsa — "bajarilmadi".
 */
function PlanCard({ plan, steps, busy }: { plan: Extract<Step, { t: "plan" }>; steps: Step[]; busy: boolean }) {
  const groups = [...new Set(plan.steps.map((s) => s.group))].sort((a, b) => a - b);
  const stateOf = (agent: AgentId) => {
    const st = [...steps].reverse().find((x): x is Extract<Step, { t: "agent" }> => x.t === "agent" && x.agent === agent);
    if (!st) return busy ? { cls: "wait", label: "kutyapti" } : { cls: "skip", label: "bajarilmadi" };
    return st.phase === "start" ? { cls: "run", label: "ishlayapti" } : st.phase === "ok" ? { cls: "ok", label: "✓ natija" } : { cls: "err", label: "✕ xato" };
  };
  return (
    <div className="nplan">
      <div className="nplan-head">
        <Icon path={IC.brain} size={15} />
        <b>Reja</b>
        <span>{plan.goal}</span>
      </div>
      <div className="nplan-flow">
        {groups.map((g, gi) => (
          <div key={g} className="nplan-group">
            {gi > 0 && <span className="arrow">→</span>}
            <div className="nplan-par">
              {plan.steps
                .filter((s) => s.group === g)
                .map((s, i) => {
                  const st = stateOf(s.agent);
                  return (
                    <div key={i} className={`nplan-step ${st.cls}`} title={s.task} onClick={() => setState({ selected: s.agent })}>
                      <Icon path={agentIcon(s.agent)} size={13} />
                      <span className="who">{agentName(s.agent)}</span>
                      <small>{st.label}</small>
                      <div className="task">{s.task}</div>
                    </div>
                  );
                })}
            </div>
          </div>
        ))}
      </div>
      {plan.reasoning && <div className="nplan-why">{plan.reasoning}</div>}
    </div>
  );
}

/** TASK ENGINE: reja bajarilishini tekshirish natijasi (qayta urinish bo'lsa — shu ham ko'rinadi) */
function VerifyCard({ v }: { v: Extract<Step, { t: "verify" }> }) {
  const cls = v.ok ? "ok" : v.retry ? "retry" : "fail";
  return (
    <div className={`nverify ${cls}`}>
      <Icon path={v.ok ? IC.check : v.retry ? IC.refresh : IC.alert} size={14} />
      <b>{v.ok ? (v.attempt > 1 ? "Tekshiruv: qayta urinishdan keyin reja to'liq bajarildi" : "Tekshiruv: reja to'liq bajarildi") : v.retry ? "Tekshiruv: qayta urinilmoqda" : "Tekshiruv: hal bo'lmadi"}</b>
      {v.issues.length > 0 && (
        <ul>
          {v.issues.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ul className="nsteps">
      {steps.map((s, i) => {
        if (s.t === "agent")
          return (
            <li key={i} className={`chip ${s.phase}`} onClick={() => setState({ selected: s.agent })} title="Agent panelini ochish">
              <Icon path={agentIcon(s.agent)} size={13} />
              {agentName(s.agent)}
              <small>{s.phase === "start" ? "ishlayapti" : s.phase === "ok" ? "natija qaytdi" : "xato"}</small>
            </li>
          );
        if (s.t === "perm")
          return (
            <li key={i} className={`chip perm ${s.state}`}>
              <Icon path={IC.alert} size={13} />
              {s.state === "waiting" ? "Telegram'da tasdiq kutilmoqda" : s.state === "allowed" ? "Ruxsat berildi" : "Rad etildi"}
              <small>{s.title}</small>
            </li>
          );
        if (s.t !== "tool") return null; // reja va tekshiruv — alohida kartochkalarda
        return (
          <li key={i} className={`chip tool ${s.phase}`} title={s.detail ?? ""}>
            <Icon path={IC.gear} size={12} />
            {s.name ?? s.tool}
            <small>{s.phase === "start" ? "…" : s.phase === "ok" ? "✓" : "✕"}</small>
          </li>
        );
      })}
    </ul>
  );
}

type Pending = Attachment & { uploading?: boolean };

function Composer({ disabled }: { disabled: boolean }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [menu, setMenu] = useState(false);
  const [linkRow, setLinkRow] = useState(false);
  const [link, setLink] = useState("");
  const [atts, setAtts] = useState<Pending[]>([]);
  const [rec, setRec] = useState<null | "dictate" | "voice">(null);
  const [busyVoice, setBusyVoice] = useState(false);
  const [levels, setLevels] = useState<number[]>([]);
  const kindRef = useRef("file");
  const recRef = useRef<{ mr: MediaRecorder; stream: MediaStream; ctx: AudioContext; raf: number } | null>(null);
  const sending = useChat((s) => s.sending);
  const voice = useChat((s) => s.meta?.voice ?? false);

  useEffect(() => ta.current?.focus(), []);
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  }, [text]);

  const pick = (kind: string, accept: string) => {
    kindRef.current = kind;
    if (file.current) {
      file.current.accept = accept;
      file.current.click();
    }
    setMenu(false);
  };
  const onFiles = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) {
      const tmp: Pending = { path: `tmp-${f.name}-${Math.random()}`, name: f.name, kind: kindRef.current, size: f.size, uploading: true };
      setAtts((a) => [...a, tmp]);
      try {
        const up = await upload(f, kindRef.current);
        setAtts((a) => a.map((x) => (x.path === tmp.path ? up : x)));
      } catch (e: any) {
        setAtts((a) => a.filter((x) => x.path !== tmp.path));
        setChat({ error: e.message });
      }
    }
    if (file.current) file.current.value = "";
  };

  const submit = async () => {
    const t = text.trim();
    if (!t || disabled || atts.some((a) => a.uploading)) return;
    const ok = await send(t, atts);
    if (ok) {
      setText("");
      setAtts([]);
    }
  };

  const startRec = async (mode: "dictate" | "voice") => {
    if (rec) return stopRec();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported?.(t)) ?? "";
      const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
        setBusyVoice(true);
        try {
          const said = (await transcribeVoice(blob)).trim();
          if (!said) throw new Error("Ovozdan matn chiqmadi");
          if (mode === "voice") {
            await send(said, atts);
            setAtts([]);
          } else setText((x) => (x ? x + " " : "") + said);
        } catch (e: any) {
          setChat({ error: e.message });
        } finally {
          setBusyVoice(false);
        }
      };
      // jonli ovoz darajasi (to'lqin)
      const ctx = new AudioContext();
      const an = ctx.createAnalyser();
      an.fftSize = 64;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.frequencyBinCount);
      const loop = () => {
        an.getByteFrequencyData(buf);
        setLevels(Array.from(buf.slice(2, 18)).map((v) => v / 255));
        if (recRef.current) recRef.current.raf = requestAnimationFrame(loop);
      };
      recRef.current = { mr, stream, ctx, raf: requestAnimationFrame(loop) };
      mr.start();
      setRec(mode);
    } catch (e: any) {
      setChat({ error: e?.name === "NotAllowedError" ? "Mikrofonga ruxsat berilmadi" : `Mikrofon: ${e?.message ?? e}` });
    }
  };
  const stopRec = () => {
    const r = recRef.current;
    recRef.current = null;
    if (!r) return;
    cancelAnimationFrame(r.raf);
    void r.ctx.close();
    if (r.mr.state !== "inactive") r.mr.stop();
    setRec(null);
    setLevels([]);
  };
  useEffect(() => () => stopRec(), []);

  const voiceTitle = voice ? "" : " (Railway'da GROQ_API_KEY kerak)";
  const state = rec ? "recording" : busyVoice ? "busy" : text ? "typing" : "";

  return (
    <div className="nchat-compose">
      {(atts.length > 0 || linkRow) && (
        <div className="natts">
          {atts.map((a) => (
            <span key={a.path} className={`att ${a.uploading ? "up" : ""}`}>
              <Icon path={a.kind === "image" ? IC.image : a.kind === "code" ? IC.code : a.kind === "doc" ? IC.doc : IC.file} size={14} />
              {a.name}
              {a.uploading ? <small>yuklanmoqda…</small> : <button onClick={() => setAtts((x) => x.filter((y) => y.path !== a.path))} aria-label="Olib tashlash">×</button>}
            </span>
          ))}
          {linkRow && (
            <form
              className="nlink"
              onSubmit={(e) => {
                e.preventDefault();
                const u = link.trim();
                if (!/^https?:\/\/\S+$/i.test(u)) return setChat({ error: "Havola http:// yoki https:// bilan boshlansin" });
                setText((x) => (x ? x.replace(/\s*$/, "\n") : "") + u);
                setLink("");
                setLinkRow(false);
                ta.current?.focus();
              }}
            >
              <Icon path={IC.link} size={14} />
              <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" />
              <button type="submit">Qo'shish</button>
              <button type="button" onClick={() => setLinkRow(false)} aria-label="Bekor qilish">×</button>
            </form>
          )}
        </div>
      )}
      <div className={`nrow ${state}`}>
        <div className="nplus">
          <button className={`round ${menu ? "on" : ""}`} onClick={() => setMenu(!menu)} title="Qo'shimcha (fayl, rasm, havola)" aria-label="Qo'shimcha" disabled={disabled}>
            <Icon path={IC.plus} size={19} />
          </button>
          {menu && (
            <div className="nmenu" role="menu">
              <button onClick={() => pick("file", "")}>
                <Icon path={IC.file} size={20} />
                <span>Fayl</span>
                <small>Yuklash</small>
              </button>
              <button onClick={() => pick("image", "image/*")}>
                <Icon path={IC.image} size={20} />
                <span>Rasm</span>
                <small>Yuklash</small>
              </button>
              <button onClick={() => (setMenu(false), setLinkRow(true))}>
                <Icon path={IC.link} size={20} />
                <span>Havola</span>
                <small>Qo'shish</small>
              </button>
              <button onClick={() => pick("code", ".js,.ts,.tsx,.jsx,.py,.json,.html,.css,.sql,.sh,.go,.rs,.java,.php,.md,.txt,.yml,.yaml")}>
                <Icon path={IC.code} size={20} />
                <span>Kod</span>
                <small>Yuklash</small>
              </button>
              <button onClick={() => pick("doc", ".pdf,.doc,.docx,.txt,.md,.csv,.xlsx")}>
                <Icon path={IC.doc} size={20} />
                <span>Hujjat</span>
                <small>Doc/PDF</small>
              </button>
            </div>
          )}
          <input ref={file} type="file" multiple hidden onChange={(e) => void onFiles(e.target.files)} />
        </div>
        <div className="nfield">
          {rec ? (
            <div className="nrec">
              <span className="dot" />
              {rec === "voice" ? "Ovozli xabar yozilmoqda…" : "Gapiring — matnga aylantiraman…"}
              <span className="lv">
                {levels.map((v, i) => (
                  <i key={i} style={{ height: `${4 + v * 22}px` }} />
                ))}
              </span>
            </div>
          ) : busyVoice ? (
            <div className="nrec busy">
              <span className="spin" /> Ovoz matnga aylantirilmoqda…
            </div>
          ) : (
            <textarea
              id="nchat-input"
              ref={ta}
              rows={1}
              value={text}
              disabled={disabled}
              placeholder={disabled ? "Server bilan aloqa yo'q…" : "Xabar yozing…"}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
          )}
          <button className={`ghost ${rec === "dictate" ? "on" : ""}`} onClick={() => void startRec("dictate")} disabled={disabled || !voice || busyVoice || rec === "voice"} title={`Ovozli kiritish (matnga)${voiceTitle}`} aria-label="Ovozli kiritish">
            <Icon path={rec === "dictate" ? IC.stop : IC.mic} size={18} />
          </button>
          <button className={`ghost ${rec === "voice" ? "on" : ""}`} onClick={() => void startRec("voice")} disabled={disabled || !voice || busyVoice || rec === "dictate"} title={`Ovozli xabar (gapirib yuborish)${voiceTitle}`} aria-label="Ovozli xabar">
            <Icon path={rec === "voice" ? IC.stop : IC.wave} size={18} />
          </button>
        </div>
        <button className="nsend" onClick={() => void submit()} disabled={disabled || sending || !text.trim() || atts.some((a) => a.uploading)} title="Yuborish (Enter)" aria-label="Yuborish">
          {sending ? <span className="spin" /> : <Icon path={IC.send} size={20} />}
        </button>
      </div>
      <div className="nhint">
        Enter — yuborish · Shift+Enter — yangi qator · {SHORTCUT} — ochish/yopish · ESC — yopish
      </div>
    </div>
  );
}
