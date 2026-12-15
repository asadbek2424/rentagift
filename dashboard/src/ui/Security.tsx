import { useEffect, useState } from "react";
import { AGENTS } from "../lib/agents";
import { call } from "../lib/api";
import { useStore } from "../lib/store";
import { timeAgo } from "./format";

/**
 * LIVE INTELLIGENCE — barcha agentlar bir joyda: kim ishlayapti, kim rejada kutyapti, joriy vazifa va
 * qancha vaqtdan beri, 24 soatlik vazifalar/vaqt/token. Hammasi backend agent_tasks va WS "agent" holatidan.
 */
const ST_UZ: Record<string, [string, string]> = {
  working: ["ishlayapti", "work"],
  waiting: ["kutyapti (rejada)", "wait"],
  online: ["faol", "ok"],
  idle: ["tayyor", "ok"],
  error: ["xato", "bad"],
  offline: ["sozlanmagan", "off"],
};
const dur = (sec: number) => (sec < 60 ? `${Math.max(0, Math.round(sec))} s` : sec < 3600 ? `${Math.floor(sec / 60)} daq ${Math.round(sec % 60)} s` : `${Math.floor(sec / 3600)} soat ${Math.round((sec % 3600) / 60)} daq`);
const tok = (n: number | null | undefined) => (n == null ? "—" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));

export function LiveAgents() {
  const rts = useStore((s) => s.agentsRt);
  const planned = useStore((s) => s.scene.planned);
  const [, setNow] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setNow((x) => x + 1), 1000); // joriy vazifa davomiyligi har soniya yangilanadi
    return () => clearInterval(t);
  }, []);
  const rows = AGENTS.map((a) => ({ a, r: rts[a.id] })).filter((x) => x.r);
  if (!rows.length) return <p className="empty">Agentlar holati yuklanmoqda…</p>;
  const working = rows.filter((x) => x.r!.status === "working").length;
  const waiting = rows.filter((x) => planned[x.a.id] !== undefined && x.r!.status !== "working").length;
  return (
    <section className="live">
      <h3>
        Agentlar — jonli <small>· ishlayapti {working} · kutyapti {waiting}</small>
      </h3>
      <ul className="live-list">
        {rows.map(({ a, r }) => {
          const st = planned[a.id] !== undefined && r!.status !== "working" ? "waiting" : r!.status;
          const [label, cls] = ST_UZ[st] ?? [st, ""];
          const u = r!.resource_usage;
          const ct = r!.current_task;
          return (
            <li key={a.id} className={`lv lv-${cls}`}>
              <div className="lv-top">
                <i className="dot" style={{ background: a.color }} />
                <b>{a.name}</b>
                <span className={`lv-st ${cls}`}>{label}</span>
              </div>
              <div className="lv-task">
                {ct ? (
                  <>
                    <span className="t">{ct.title}</span>
                    <time>{dur((Date.now() - new Date(ct.started_at).getTime()) / 1000)}</time>
                  </>
                ) : st === "waiting" ? (
                  <>
                    <span className="t muted">Reja bo'yicha navbatini kutyapti</span>
                    <time>{dur((performance.now() - planned[a.id]!) / 1000)}</time>
                  </>
                ) : (
                  <span className="t muted">{r!.reason && (st === "offline" || st === "error") ? r!.reason : r!.last_activity ? `oxirgi ish ${timeAgo(r!.last_activity)}` : "hali ish yo'q"}</span>
                )}
              </div>
              <div className="lv-use">
                <span title="24 soatdagi vazifalar">{u.tasks_24h ?? 0} vazifa</span>
                <span title="24 soatda vazifalarga ketgan vaqt">{dur(u.time_sec_24h ?? 0)}</span>
                <span title={u.note ?? "24 soatlik token sarfi"}>{tok(u.tokens_24h)} token</span>
                {u.cost_usd_24h != null && <span>${u.cost_usd_24h.toFixed(3)}</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** SECURITY CORE — kalitlar holati (qiymatlarsiz), sessiyalar, muhim amallar jurnali */
type Key = { id: string; name: string; state: "ok" | "warn" | "error" | "off"; detail: string; required: boolean };
type Status = { keys: Key[]; sessions: number | null; last24h: { policy: number; asked: number; denied: number; auth: number } };
type Row = { id: number; at: string; kind: string; action: string; target: string | null; decision: string | null; detail: string | null };
const KINDS: [string, string][] = [
  ["", "Hammasi"],
  ["permission", "Ruxsatlar"],
  ["policy", "Qoidalar"],
  ["auth", "Kirish"],
  ["studio", "Studio"],
  ["stickers", "Stikerlar"],
  ["pc", "Kompyuter"],
  ["control", "Boshqaruv"],
  ["memory", "Xotira"],
  ["chat", "Chat"],
  ["task", "Vazifalar"],
];
const KIND_UZ = Object.fromEntries(KINDS.filter(([k]) => k)) as Record<string, string>;
const KEY_UZ: Record<Key["state"], string> = { ok: "ishlayapti", warn: "diqqat", error: "muammo", off: "yo'q" };

export function SecurityTab() {
  const tick = useStore((s) => s.tick);
  const [st, setSt] = useState<Status | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [kind, setKind] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    call<Status>("GET", "/api/security/status").then(setSt, (e) => setErr(e.message));
  }, [tick]);
  useEffect(() => {
    call<Row[]>("GET", `/api/security/audit${kind ? `?kind=${kind}` : ""}`).then(setRows, (e) => setErr(e.message));
  }, [kind, tick]);
  const revoke = async () => {
    try {
      await call("POST", "/api/security/revoke-sessions", { confirm: true });
      location.reload(); // joriy sessiya ham bekor — login sahifasi ochiladi
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <div className="list sec">
      {err && <p className="err">{err}</p>}
      <section>
        <h3>Kalitlar va ulanishlar</h3>
        <p className="note">Faqat holat ko'rsatiladi — kalit qiymatlari serverdan hech qachon chiqmaydi. O'zgartirish: Railway → Variables.</p>
        {!st ? (
          <p className="empty">Yuklanmoqda…</p>
        ) : (
          <ul className="keys">
            {st.keys.map((k) => (
              <li key={k.id} className={`key k-${k.state}`}>
                <span className="kst">{KEY_UZ[k.state]}</span>
                <div>
                  <b>{k.name}</b>
                  <small>{k.detail}</small>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {st && (
        <section>
          <h3>24 soat</h3>
          <dl className="metrics">
            <div>
              <dt>Ruxsat so'rovlari</dt>
              <dd>{st.last24h.asked}</dd>
            </div>
            <div>
              <dt>Rad etilgan</dt>
              <dd className={st.last24h.denied ? "bad" : ""}>{st.last24h.denied}</dd>
            </div>
            <div>
              <dt>Qoida to'xtatgan</dt>
              <dd>{st.last24h.policy}</dd>
            </div>
            <div>
              <dt>Kirishlar</dt>
              <dd>{st.last24h.auth}</dd>
            </div>
          </dl>
          <div className="sess">
            <span>Faol dashboard sessiyalari: <b>{st.sessions ?? "—"}</b></span>
            {confirm ? (
              <span className="row">
                <button className="sw-btn danger" onClick={revoke}>Ha, hammasini chiqarish</button>
                <button className="sw-btn" onClick={() => setConfirm(false)}>Bekor</button>
              </span>
            ) : (
              <button className="sw-btn" onClick={() => setConfirm(true)} title="Barcha qurilmalar (shu jumladan shu brauzer) chiqariladi. Qayta kirish: Telegram'da /dashboard">
                Hamma qurilmalardan chiqarish
              </button>
            )}
          </div>
        </section>
      )}
      <section>
        <h3>Muhim amallar jurnali</h3>
        <div className="task-filters">
          {KINDS.map(([k, l]) => (
            <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>
              {l}
            </button>
          ))}
        </div>
        {!rows ? (
          <p className="empty">Yuklanmoqda…</p>
        ) : !rows.length ? (
          <p className="empty">Hali yozuv yo'q. Ruxsat so'rovlari, kirishlar, video tasdiqlari va boshqa muhim amallar shu yerda paydo bo'ladi.</p>
        ) : (
          <ul className="audit">
            {rows.map((r) => (
              <li key={r.id} className={`au au-${r.decision?.startsWith("rad") ? "deny" : "ok"}`}>
                <div className="au-top">
                  <span className="k">{KIND_UZ[r.kind] ?? r.kind}</span>
                  <b>{r.action}</b>
                  <time title={new Date(r.at).toLocaleString()}>{timeAgo(r.at)}</time>
                </div>
                {(r.target || r.decision) && (
                  <div className="au-meta">
                    {r.target && <span>{r.target}</span>}
                    {r.decision && <em>{r.decision}</em>}
                  </div>
                )}
                {r.detail && <p>{r.detail}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
