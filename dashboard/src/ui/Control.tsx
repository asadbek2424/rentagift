import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { setState, useStore } from "../lib/store";
import { call, isDemo } from "../lib/api";
import { clock, timeAgo } from "./format";
import { Icon } from "./Icon";
import { IC } from "./icons";
import { TasksTab } from "./Tasks";
import { MemoryTab } from "./Memory";
import { LiveAgents, SecurityTab } from "./Security";
import { MindTab } from "./Mind";

/* =========================================================================
 * Boshqaruv: kill switch, Navbat, Kontaktlar, Holat, To'liq suhbat
 * ========================================================================= */

const MODE_OPTIONS: [string, string][] = [
  ["", "Umumiy sozlama"],
  ["auto", "⚡ Avto (oq ro'yxat)"],
  ["draft", "📝 Tasdiq bilan"],
  ["never", "⛔ Hech qachon (qora ro'yxat)"],
];

function useLoader<T>(path: string | null, deps: unknown[] = []) {
  const tick = useStore((s) => s.tick);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!path || isDemo()) return;
    try {
      setData(await call<T>("GET", path));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    load();
  }, [load, tick]);
  return { data, error, reload: load };
}

/** Header'dagi kill switch va boshqaruv tugmalari. */
export function ControlBar({ children }: { children?: React.ReactNode }) {
  const control = useStore((s) => s.control);
  const drawer = useStore((s) => s.drawer);
  const n = useStore((s) => s.snapshot?.telegram.queue?.total ?? 0); // yagona manba: snapshot.queue
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isDemo()) {
      setState({ control: { enabled: true, replyMode: "draft", canAuto: true } });
      return;
    }
    call("GET", "/api/control").then((c) => setState({ control: c })).catch(() => {});
  }, []);

  const toggle = async () => {
    if (!control || busy || isDemo()) return;
    if (control.enabled && !confirm("Avto-javobni o'chirasizmi? Bot hech kimga javob yubormaydi.")) return;
    setBusy(true);
    try {
      const c = await call("POST", "/api/control", { enabled: !control.enabled });
      setState({ control: { ...control, ...c } });
    } finally {
      setBusy(false);
    }
  };

  const open = (d: "queue" | "contacts" | "status" | "tasks" | "memory" | "security" | "mind") => setState({ drawer: drawer === d ? null : d, selected: null });

  return (
    <div className="controls">
      <button className={`kill ${control?.enabled ? "on" : "off"}`} onClick={toggle} disabled={!control || busy} title="Kill switch">
        <Icon path={IC.brain} size={18} />
        Avto-javob: {control ? (control.enabled ? "YONIQ" : "O'CHIQ") : "…"}
      </button>
      <button className={`tab ${drawer === "queue" ? "active" : ""}`} onClick={() => open("queue")}>
        <Icon path={IC.inbox} size={18} />
        Navbat{n ? <b className="count">{n}</b> : null}
      </button>
      <button className={`tab ${drawer === "contacts" ? "active" : ""}`} onClick={() => open("contacts")}>
        <Icon path={IC.users} size={18} />
        Kontaktlar
      </button>
      <button className={`tab ${drawer === "tasks" ? "active" : ""}`} onClick={() => open("tasks")} title="Task Engine: agentlar vazifalari">
        <Icon path={IC.check} size={18} />
        Vazifalar
      </button>
      <button className={`tab ${drawer === "memory" ? "active" : ""}`} onClick={() => open("memory")} title="ARES Memory: qarorlar, loyihalar, vazifalar">
        <Icon path={IC.archive} size={18} />
        Xotira
      </button>
      <button className={`tab ${drawer === "mind" ? "active" : ""}`} onClick={() => open("mind")} title="ARES ONG: o'z kunini tahlili, maqsadlar, reja">
        <Icon path={IC.brain} size={18} />
        Ong
      </button>
      <button className="tab" onClick={() => location.assign("/miya/index.html")} title="3D miya: ARES xotirasi va jonli oqim">
        <Icon path={IC.brain} size={18} />
        Miya
      </button>
      <button className={`tab ${drawer === "security" ? "active" : ""}`} onClick={() => open("security")} title="Security Core: kalitlar holati, muhim amallar jurnali">
        <Icon path={IC.shield} size={18} />
        Xavfsizlik
      </button>
      <button className={`tab ${drawer === "status" ? "active" : ""}`} onClick={() => open("status")}>
        <Icon path={IC.bars} size={18} />
        Holat
      </button>
      {children}
    </div>
  );
}

export function Drawer() {
  const drawer = useStore((s) => s.drawer);
  return (
    <AnimatePresence>
      {drawer && (
        <motion.aside
          key="drawer"
          className="drawer"
          initial={{ opacity: 0, x: 40 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 40 }}
          transition={{ type: "spring", stiffness: 280, damping: 30 }}
        >
          <header className="drawer-head">
            <h2>{drawer === "queue" ? "📥 Navbat" : drawer === "contacts" ? "👥 Kontaktlar" : drawer === "tasks" ? "✅ Vazifalar (Task Engine)" : drawer === "memory" ? "🧠 Xotira (ARES Memory)" : drawer === "security" ? "🛡 Xavfsizlik (Security Core)" : drawer === "mind" ? "🧠 ARES ONG" : "📊 Holat va sarf (Live)"}</h2>
            <button className="close" onClick={() => setState({ drawer: null })} aria-label="Yopish">
              ×
            </button>
          </header>
          {isDemo() ? (
            <p className="empty">Demo rejimda boshqaruv ishlamaydi.</p>
          ) : drawer === "queue" ? (
            <QueueTab />
          ) : drawer === "contacts" ? (
            <ContactsTab />
          ) : drawer === "tasks" ? (
            <TasksTab />
          ) : drawer === "memory" ? (
            <MemoryTab />
          ) : drawer === "security" ? (
            <SecurityTab />
          ) : drawer === "mind" ? (
            <MindTab />
          ) : (
            <StatusTab />
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

// ---------------- Navbat ----------------

type DraftItem = { id: number; chat_id: string; name: string; username?: string; incoming: string; reply: string; summary?: string; created_at: string; category: string };
type WaitItem = { id: number; chat_id: string; name: string; incoming: string; summary: string; created_at: string; category: string };

function QueueTab() {
  const { data, error, reload } = useLoader<{ drafts: DraftItem[]; waiting: WaitItem[] }>("/api/queue");
  if (error) return <p className="err">{error}</p>;
  if (!data) return <p className="empty">Yuklanmoqda…</p>;
  if (!data.drafts.length && !data.waiting.length) return <p className="empty">✅ Navbat bo'sh — hammasi ko'rib chiqilgan.</p>;
  return (
    <div className="list">
      {data.drafts.length > 0 && <h3>Tasdiq kutayotgan javoblar · {data.drafts.length}</h3>}
      {data.drafts.map((d) => (
        <DraftCard key={`d${d.id}`} d={d} onDone={reload} />
      ))}
      {data.waiting.length > 0 && <h3>Sizning javobingizni kutayotganlar · {data.waiting.length}</h3>}
      {data.waiting.map((w) => (
        <div className="card" key={`w${w.id}`}>
          <div className="card-head">
            <button className="who" onClick={() => setState({ convo: Number(w.chat_id) })}>
              {w.name ?? w.chat_id}
            </button>
            <span className="cat">{w.category}</span>
            <time>{timeAgo(w.created_at)}</time>
          </div>
          {w.incoming && <p className="incoming">{w.incoming}</p>}
          <p className="summary">📝 {w.summary}</p>
          <div className="actions">
            <button className="info" onClick={() => setState({ convo: Number(w.chat_id) })}>
              <Icon path={IC.chat} size={17} /> Suhbatni ochish
            </button>
            <button
              className="success"
              onClick={async () => {
                await call("POST", `/api/escalations/${w.id}/done`, {});
                reload();
              }}
            >
              <Icon path={IC.check} size={17} /> Hal qilindi
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function DraftCard({ d, onDone }: { d: DraftItem; onDone: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(d.reply);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const act = async (path: string, body: unknown) => {
    setBusy(true);
    setErr(null);
    try {
      await call("POST", path, body);
      onDone();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <div className="card-head">
        <button className="who" onClick={() => setState({ convo: Number(d.chat_id) })}>
          {d.name ?? d.chat_id}
          {d.username ? <small> @{d.username}</small> : null}
        </button>
        <span className="cat">{d.category}</span>
        <time>{timeAgo(d.created_at)}</time>
      </div>
      <p className="incoming">{d.incoming || "—"}</p>
      <label className="ai-label">🤖 AI taklif qilgan javob</label>
      {editing ? (
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(8, Math.max(3, text.split("\n").length + 1))} />
      ) : (
        <p className="ai-reply">{d.reply}</p>
      )}
      {err && <p className="err">{err}</p>}
      <div className="actions">
        {editing ? (
          <>
            <button className="primary" disabled={busy || !text.trim()} onClick={() => act(`/api/queue/${d.id}/send`, { text })}>
              ✍️ Tahrirlab yuborish
            </button>
            <button disabled={busy} onClick={() => (setEditing(false), setText(d.reply))}>
              Bekor
            </button>
          </>
        ) : (
          <>
            <button className="primary" disabled={busy} onClick={() => act(`/api/queue/${d.id}/send`, {})}>
              ✅ Yuborish
            </button>
            <button disabled={busy} onClick={() => setEditing(true)}>
              ✍️ Tahrirlash
            </button>
          </>
        )}
        <button className="danger" disabled={busy} onClick={() => act(`/api/queue/${d.id}/reject`, {})}>
          ✖️ Rad etish
        </button>
      </div>
    </div>
  );
}

// ---------------- Kontaktlar ----------------

type Contact = { chat_id: string; name: string; username?: string; kind: string; reply_mode: string | null; is_spam: boolean; msgs: number; last_seen: string; notes?: string };

const KIND_LABEL: Record<string, string> = { friend: "👤 tanish", client: "🛒 mijoz", unknown: "—" };

function ContactsTab() {
  const [q, setQ] = useState("");
  const { data, error, reload } = useLoader<Contact[]>(`/api/contacts?q=${encodeURIComponent(q)}`, [q]);
  return (
    <div className="list">
      <input className="search" placeholder="Ism yoki @username…" value={q} onChange={(e) => setQ(e.target.value)} />
      {error && <p className="err">{error}</p>}
      {data?.length === 0 && <p className="empty">Kontakt yo'q.</p>}
      {data?.map((c) => (
        <div className="row" key={c.chat_id}>
          <button className="who" onClick={() => setState({ convo: Number(c.chat_id) })}>
            {c.name}
            {c.username ? <small> @{c.username}</small> : null}
            <span className="meta">
              {KIND_LABEL[c.kind] ?? c.kind} · {c.msgs} xabar · {timeAgo(c.last_seen)}
              {c.is_spam ? " · 🚫 spam" : ""}
            </span>
          </button>
          <ModeSelect chatId={c.chat_id} value={c.reply_mode} onChange={reload} />
        </div>
      ))}
    </div>
  );
}

function ModeSelect({ chatId, value, onChange }: { chatId: string; value: string | null; onChange?: () => void }) {
  return (
    <select
      className="mode"
      value={value ?? ""}
      onChange={async (e) => {
        await call("POST", `/api/contacts/${chatId}`, { reply_mode: e.target.value || null });
        onChange?.();
      }}
    >
      {MODE_OPTIONS.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

// ---------------- Holat ----------------

type UsageRow = { via: string; source: string; calls: number; input: number; output: number; cost: number | null; priced: boolean };
type Status = {
  uptimeSec: number;
  telegram: { bot: boolean; business: boolean; canReply: boolean };
  ai: { apiKey: boolean; subscription: boolean };
  usage: { today: UsageRow[]; month: UsageRow[]; errors: { id: number; source: string; message: string; created_at: string }[]; priced: boolean };
};

const SOURCE_LABEL: Record<string, string> = { telegram: "Telegram javoblar", group: "Guruh", digest: "Xulosa/hisobot", report: "Hisobot", agent: "Shaxsiy agent" };
const fmtUp = (s: number) => (s < 3600 ? `${Math.floor(s / 60)} daq` : s < 86400 ? `${Math.floor(s / 3600)} soat ${Math.floor((s % 3600) / 60)} daq` : `${Math.floor(s / 86400)} kun ${Math.floor((s % 86400) / 3600)} soat`);
const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));

function UsageTable({ title, rows }: { title: string; rows: UsageRow[] }) {
  const total = rows.reduce((a, r) => ({ in: a.in + (r.input ?? 0), out: a.out + (r.output ?? 0), cost: a.cost + (r.cost ?? 0), calls: a.calls + r.calls }), { in: 0, out: 0, cost: 0, calls: 0 });
  return (
    <section>
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="empty">Sarf yo'q.</p>
      ) : (
        <table className="usage">
          <thead>
            <tr>
              <th>Manba</th>
              <th>Chaqiruv</th>
              <th>Token (kirish/chiqish)</th>
              <th>Taxminiy $</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.via + r.source}>
                <td>
                  {SOURCE_LABEL[r.source] ?? r.source} <small>{r.via === "pro" ? "Pro" : "API"}</small>
                </td>
                <td>{r.calls}</td>
                <td>
                  {k(r.input ?? 0)} / {k(r.output ?? 0)}
                </td>
                <td>{r.cost != null ? `$${r.cost.toFixed(3)}${r.via === "pro" ? "*" : ""}` : "—"}</td>
              </tr>
            ))}
            <tr className="total">
              <td>Jami</td>
              <td>{total.calls}</td>
              <td>
                {k(total.in)} / {k(total.out)}
              </td>
              <td>${total.cost.toFixed(3)}</td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}

function StatusTab() {
  const { data, error } = useLoader<Status>("/api/status");
  if (error) return <p className="err">{error}</p>;
  if (!data) return <p className="empty">Yuklanmoqda…</p>;
  const ok = (b: boolean) => <span className={`chip ${b ? "ok" : "off"}`}>{b ? "Ulangan" : "Yo'q"}</span>;
  return (
    <div className="list">
      <LiveAgents />
      <section>
        <h3>Tizim</h3>
        <ul className="modules">
          <li>
            <span>Server uptime</span>
            <b>{fmtUp(data.uptimeSec)}</b>
          </li>
          <li>
            <span>Telegram bot</span>
            {ok(data.telegram.bot)}
          </li>
          <li>
            <span>Telegram Business</span>
            {data.telegram.business ? <span className={`chip ${data.telegram.canReply ? "ok" : "pending"}`}>{data.telegram.canReply ? "Ulangan" : "Javob ruxsati yo'q"}</span> : ok(false)}
          </li>
          <li>
            <span>Claude Pro obuna</span>
            {ok(data.ai.subscription)}
          </li>
          <li>
            <span>Anthropic API key</span>
            {ok(data.ai.apiKey)}
          </li>
        </ul>
      </section>
      <UsageTable title="Bugungi sarf" rows={data.usage.today} />
      <UsageTable title="Shu oy" rows={data.usage.month} />
      <p className="note">
        * Pro: pul emas — Claude Code hisoblagan taxminiy qiymat, Pro limitidan qancha ishlatilganini ko'rsatadi.
        {!data.usage.priced && " API narxini ko'rsatish uchun Railway'ga PRICE_INPUT_PER_MTOK va PRICE_OUTPUT_PER_MTOK qo'shing."}
      </p>
      <section>
        <h3>Oxirgi xatolar</h3>
        {data.usage.errors.length === 0 ? (
          <p className="empty">✅ Xato yo'q.</p>
        ) : (
          <ul className="errors">
            {data.usage.errors.map((e) => (
              <li key={e.id}>
                <span className="k">{e.source}</span>
                <span className="t">{e.message}</span>
                <time>{clock(e.created_at)}</time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ---------------- To'liq suhbat ----------------

type Convo = {
  contact: { chat_id: string; name: string; username?: string; kind: string; reply_mode: string | null; notes?: string; custom_rule?: string; is_spam: boolean };
  messages: { id: number; direction: "in" | "ai" | "owner"; text: string; category?: string; created_at: string }[];
  tasks: { id: number; text: string; due_at?: string; status: string }[];
};

export function ConversationModal() {
  const chatId = useStore((s) => s.convo);
  const { data, error, reload } = useLoader<Convo>(chatId ? `/api/contacts/${chatId}` : null, [chatId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setState({ convo: null });
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <AnimatePresence>
      {chatId && (
        <motion.div className="modal-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setState({ convo: null })}>
          <motion.div
            className="modal"
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <header className="drawer-head">
              <h2>
                💬 {data?.contact.name ?? "Suhbat"}
                {data?.contact.username ? <small> @{data.contact.username}</small> : null}
              </h2>
              <button className="close" onClick={() => setState({ convo: null })} aria-label="Yopish">
                ×
              </button>
            </header>
            {error && <p className="err">{error}</p>}
            {isDemo() && <p className="empty">Demo rejimda suhbatlar yo'q.</p>}
            {data && (
              <>
                <div className="convo-meta">
                  <span>{KIND_LABEL[data.contact.kind] ?? data.contact.kind}</span>
                  <ModeSelect chatId={data.contact.chat_id} value={data.contact.reply_mode} onChange={reload} />
                </div>
                {data.contact.notes && <p className="summary">🧠 {data.contact.notes}</p>}
                {data.contact.custom_rule && <p className="summary">📏 {data.contact.custom_rule}</p>}
                <div className="messages">
                  {data.messages.map((m) => (
                    <div key={m.id} className={`bubble ${m.direction}`}>
                      <span className="from">{m.direction === "in" ? data.contact.name : m.direction === "ai" ? "🤖 ARES" : "Siz"}</span>
                      <p>{m.text}</p>
                      <time>
                        {new Date(m.created_at).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                        {m.category ? ` · ${m.category}` : ""}
                      </time>
                    </div>
                  ))}
                  {data.messages.length === 0 && <p className="empty">Xabar yo'q.</p>}
                </div>
                {data.tasks.length > 0 && (
                  <section>
                    <h3>📌 Vazifalar</h3>
                    <ul className="mini-feed">
                      {data.tasks.map((t) => (
                        <li key={t.id}>
                          <span className="k">{t.status}</span>
                          <span className="t">{t.text}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
