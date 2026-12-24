import { useEffect, useState } from "react";
import { call } from "../lib/api";

/** YURAK PANELI: to'xtatish, davom ettirish, joriy vazifa, amallar tarixi, bugungi xarajat, shaxsiyat. Hammasi serverdagi haqiqiy holat. */
type Info = { paused: boolean; queued: number; current: { title: string; since: number; step: { text: string } | null } | null; held: string | null; spent: number; limit: number; fault: string | null; history?: Row[] };
type Row = { id: number; title: string; status: string; error: string | null; at: string; sec: number };
const ST: Record<string, string> = { done: "bajarildi", running: "bajarilyapti", failed: "bajarilmadi" };
const dur = (s: number) => (s < 60 ? `${s} soniya` : `${Math.floor(s / 60)} daqiqa ${s % 60} soniya`);
const time = (d: string) => new Date(d).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function HeartPanel({ close }: { close: () => void }) {
  const [d, setD] = useState<Info | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState("");
  const [, tick] = useState(0);

  const load = () => call<Info>("GET", "/api/miya/control").then((x) => (setD(x), setErr("")), (e) => setErr(e.message));
  useEffect(() => {
    void load();
    let t = 0;
    const on = (e: Event) => {
      setD((o) => ({ ...o, ...(e as CustomEvent).detail })); // SSE: holat o'zgardi
      window.clearTimeout(t);
      t = window.setTimeout(load, 600); // tarix ham yangilansin
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("ares:control", on);
    window.addEventListener("keydown", key);
    const s = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => {
      window.removeEventListener("ares:control", on);
      window.removeEventListener("keydown", key);
      window.clearInterval(s);
      window.clearTimeout(t);
    };
  }, []);
  const act = async (action: string, extra = {}) => {
    setBusy(true);
    try {
      setD(await call<Info>("POST", "/api/miya/control", { action, ...extra }));
      setErr("");
    } catch (e: any) {
      setErr(e.message);
    }
    setBusy(false);
  };

  return (
    <section className="heart" role="dialog" aria-label="ARES boshqaruvi">
      <button className="x" onClick={close} aria-label="Yopish">
        ×
      </button>
      <h2>{!d ? "Yuklanmoqda…" : d.paused ? "To'xtatilgan" : d.current ? "Ishlayapti" : "Bo'sh turibdi"}</h2>
      {d && (
        <>
          {d.current ? (
            <>
              <p className="now">{d.current.title}</p>
              <p className="sub">
                {d.current.step?.text ? `${d.current.step.text} · ` : ""}
                {dur(Math.max(0, Math.round((Date.now() - d.current.since) / 1000)))}
              </p>
            </>
          ) : d.held ? (
            <p className="now">To'xtab turgan ish: {d.held}</p>
          ) : (
            <p className="sub">Hozir bajarilayotgan ish yo'q.</p>
          )}
          {d.queued > 0 && <p className="sub">Navbatda: {d.queued} ta</p>}
          {d.fault && <p className="err">{d.fault}</p>}
          <div className="row">
            {d.paused ? (
              <button className="main" disabled={busy} onClick={() => act("resume")}>
                Davom ettirish
              </button>
            ) : (
              <button className="stop" disabled={busy} onClick={() => act("pause")}>
                To'xtatish
              </button>
            )}
            <button disabled={busy || !(d.current || d.held || d.queued)} onClick={() => act("cancel")}>
              Bekor qilish
            </button>
          </div>

          <h3>Bugungi xarajat</h3>
          <p className="now">
            {d.spent.toFixed(2)} $ {d.limit ? `/ ${d.limit} $` : "(limitsiz)"}
          </p>
          {d.limit > 0 && (
            <div className="bar">
              <i className={d.spent >= d.limit * 0.8 ? "hot" : ""} style={{ width: `${Math.min(100, (d.spent / d.limit) * 100)}%` }} />
            </div>
          )}
          <p className="sub">Obunada bu taxminiy sarf, hisobingizdan pul yechilmaydi.</p>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (limit.trim()) void act("limit", { limit: Number(limit.replace(",", ".")) }).then(() => setLimit(""));
            }}
          >
            <input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="Yangi limit, $" aria-label="Yangi kunlik limit, dollarda (0 — limitsiz)" />
            <button disabled={busy || !limit.trim()}>Saqlash</button>
          </form>

          <h3>Amallar tarixi</h3>
          {d.history?.length ? (
            <ol>
              {d.history.map((h) => (
                <li key={h.id}>
                  <p>{h.title}</p>
                  <small>
                    {time(h.at)} · {h.status === "failed" ? <b>{ST.failed}</b> : (ST[h.status] ?? h.status)} · {dur(h.sec)}
                    {h.error ? ` · ${h.error.slice(0, 90)}` : ""}
                  </small>
                </li>
              ))}
            </ol>
          ) : (
            <p className="sub">Hali buyruq berilmagan.</p>
          )}
          <Persona />
        </>
      )}
      {err && <p className="err">{err}</p>}
    </section>
  );
}

function Persona() {
  const [t, setT] = useState<Record<string, string> | null>(null);
  const [msg, setMsg] = useState("");
  if (!t)
    return (
      <>
        <h3>Shaxsiyat</h3>
        <div className="row">
          <button onClick={() => call("GET", "/api/miya/persona").then(setT, (e) => setMsg(e.message))}>Ism, maqsad va men haqimda</button>
        </div>
        {msg && <p className="err">{msg}</p>}
      </>
    );
  const save = (name: string) =>
    call("POST", "/api/miya/persona", { name, text: t[name] }).then(
      (x) => (setT(x), setMsg("Saqlandi. Keyingi javobdan boshlab amal qiladi.")),
      (e) => setMsg(e.message)
    );
  return (
    <>
      {[
        ["ARES", "ARES: ismi, maqsadi, uslubi"],
        ["EGASI", "Men haqimda bilgani"],
      ].map(([n, label]) => (
        <div key={n}>
          <h3>{label}</h3>
          <textarea aria-label={label} value={t[n]} onChange={(e) => setT({ ...t, [n]: e.target.value })} />
          <div className="row">
            <button onClick={() => save(n)}>Saqlash</button>
          </div>
        </div>
      ))}
      {msg && <p className="sub">{msg}</p>}
    </>
  );
}
