import { useEffect, useState } from "react";
import { call } from "../lib/api";
import { useStore } from "../lib/store";
import { timeAgo } from "./format";

/**
 * ARES ONG oynasi: kundalik (o'z kunini tahlili), xulosalar, maqsadlar, reja va uning natijasi.
 * Hammasi backend'dan (/api/mind) — ARES haqiqatan nima deb o'ylagani va nima qilgani.
 */
type Action = { agent: string; action: string; why: string; kind: string };
type Entry = { id: number; at: string; trigger: string; summary: string; insights: string[]; mood: string | null; plan: Action[]; status: string; decided_at: string | null; result: string };
type Goal = { id: number; title: string; why: string | null; status: string; progress: number; updated_at: string };
type Data = { journal: Entry[]; goals: Goal[]; today: { runs: number; max: number; tokens: number | null }; times: string[]; thinking: boolean; selfImprovement: boolean };

const ST: Record<string, [string, string]> = {
  proposed: ["ruxsat kutyapti", "wait"],
  running: ["bajarilmoqda", "work"],
  done: ["bajarildi", "ok"],
  failed: ["xato", "bad"],
  rejected: ["rad etildi", "off"],
  noplan: ["reja kerak emas", "off"],
  interrupted: ["to'xtatildi", "bad"],
};
const TRIG: Record<string, string> = { morning: "ertalabki", evening: "kechki", manual: "qo'lda" };
const KIND: Record<string, string> = { safe: "🔹", message: "✉️", code: "🛠", other: "▫️" };

export function MindTab() {
  const tick = useStore((s) => s.tick);
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    call<Data>("GET", "/api/mind").then(setD, (e) => setErr(e.message));
  }, [tick, n]);
  useEffect(() => {
    if (!d?.thinking && !d?.journal.some((j) => j.status === "running")) return;
    const t = window.setInterval(() => setN((x) => x + 1), 4000); // fikrlash / bajarilish davomida yangilanadi
    return () => clearInterval(t);
  }, [d]);
  const act = async (path: string) => {
    setBusy(true);
    setErr(null);
    try {
      await call("POST", path, {});
      setN((x) => x + 1);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!d) return err ? <p className="err">{err}</p> : <p className="empty">Yuklanmoqda…</p>;
  const goals = d.goals.filter((g) => g.status === "active");
  return (
    <div className="list mind">
      <section className="mind-head">
        <p className="note">
          ARES kuniga {d.today.max} marta ({d.times.join(" va ")}) o'z kunini real ma'lumotdan tahlil qiladi va sizga BITTA reja yuboradi. Bitta ruxsat — rejani oxirigacha bajaradi.
          Fikrlash Claude obunangizdan sarflanadi.
        </p>
        <div className="mind-meta">
          <span>
            Bugun: <b>{d.today.runs}</b> / {d.today.max} fikrlash{d.today.tokens ? ` · ${d.today.tokens.toLocaleString()} token` : ""}
          </span>
          <span className={d.selfImprovement ? "ok" : "off"}>{d.selfImprovement ? "O'zini rivojlantirish: yoqilgan (PR)" : "O'zini rivojlantirish: GITHUB_TOKEN yo'q"}</span>
          <button className="sw-btn" disabled={busy || d.thinking || d.today.runs >= d.today.max} onClick={() => act("/api/mind/think")}>
            {d.thinking ? "Fikrlayapti…" : "Hozir o'ylasin"}
          </button>
          <button className="sw-btn" onClick={() => location.assign("/miya/index.html")}>
            3D miyani ochish
          </button>
        </div>
        {err && <p className="err">{err}</p>}
      </section>

      <section>
        <h3>Maqsadlar</h3>
        {!goals.length ? (
          <p className="empty">Hali maqsad yo'q — birinchi fikrlashdan keyin loyihalaringiz va qarorlaringizdan tuziladi.</p>
        ) : (
          <ul className="mind-goals">
            {goals.map((g) => (
              <li key={g.id}>
                <div className="gt">
                  <b>{g.title}</b>
                  <span>{g.progress}%</span>
                </div>
                <div className="gbar">
                  <i style={{ width: `${g.progress}%` }} />
                </div>
                {g.why && <small>{g.why}</small>}
                <div className="gact">
                  <button className="mini" onClick={() => call("POST", `/api/mind/goals/${g.id}`, { status: "done" }).then(() => setN((x) => x + 1))}>
                    Bajarildi
                  </button>
                  <button className="mini" onClick={() => call("POST", `/api/mind/goals/${g.id}`, { status: "dropped" }).then(() => setN((x) => x + 1))}>
                    Kerak emas
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3>Kundalik</h3>
        {!d.journal.length ? (
          <p className="empty">Hali fikrlamagan. Birinchi tahlil {d.times[0]} da yoki "Hozir o'ylasin" tugmasi bilan.</p>
        ) : (
          <ul className="mind-journal">
            {d.journal.map((j) => {
              const [label, cls] = ST[j.status] ?? [j.status, ""];
              return (
                <li key={j.id} className={`mj mj-${cls}`}>
                  <div className="mj-top">
                    <b>{TRIG[j.trigger] ?? j.trigger} tahlil</b>
                    {j.mood && <em>{j.mood}</em>}
                    <span className={`mj-st ${cls}`}>{label}</span>
                    <time title={new Date(j.at).toLocaleString()}>{timeAgo(j.at)}</time>
                  </div>
                  <p>{j.summary}</p>
                  {j.insights?.length > 0 && (
                    <ul className="mj-ins">
                      {j.insights.map((x, i) => (
                        <li key={i}>{x}</li>
                      ))}
                    </ul>
                  )}
                  {j.plan?.length > 0 && (
                    <ol className="mj-plan">
                      {j.plan.map((p, i) => (
                        <li key={i}>
                          {KIND[p.kind] ?? "▫️"} <b>{p.agent}</b>: {p.action}
                          <small>{p.why}</small>
                        </li>
                      ))}
                    </ol>
                  )}
                  {j.status === "proposed" && (
                    <div className="mj-act">
                      <button className="sw-btn success" disabled={busy} onClick={() => act(`/api/mind/${j.id}/approve`)}>
                        ✅ Hammasiga ruxsat
                      </button>
                      <button className="sw-btn" disabled={busy} onClick={() => act(`/api/mind/${j.id}/reject`)}>
                        Kerak emas
                      </button>
                    </div>
                  )}
                  {j.result && (
                    <details className="mj-res">
                      <summary>Natija</summary>
                      <pre>{j.result}</pre>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
