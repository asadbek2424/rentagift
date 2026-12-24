import { useEffect, useState } from "react";
import { call } from "../lib/api";

/** QURILMALAR PANELI: holat, oxirgi amallar, to'xtatish, uzish, papka va ilovalar, yangi qurilma qo'shish. Hammasi serverdan. */
type Rule = { key: string; name: string; on: boolean };
type Dev = { key: string; kind: "pc" | "phone"; name: string; online: boolean; last: string | null; main: boolean; queued: number; actions: { at: string; label: string; ok: boolean; error: string | null }[]; rules: { folders: Rule[]; apps: Rule[] } | null };
type Code = { type: "windows" | "android"; code: string; install: string; page: string | null; qr: string | null; until: number };
const time = (d: string) => new Date(d).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function DevicePanel({ focus, close }: { focus: string; close: () => void }) {
  const [list, setList] = useState<Dev[] | null>(null);
  const [cur, setCur] = useState(focus);
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () => call<{ devices: Dev[] }>("GET", "/api/devices").then((d) => setList(d.devices), (e) => setMsg({ t: e.message, bad: true }));
  useEffect(() => (setCur(focus), setSure(false), setMsg(null)), [focus]);
  useEffect(() => {
    void load();
    let t = 0;
    const on = () => (window.clearTimeout(t), (t = window.setTimeout(load, 300)));
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("ares:devices", on);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("ares:devices", on);
      window.removeEventListener("keydown", key);
      window.clearTimeout(t);
    };
  }, []);
  const act = async (path: string, body: object) => {
    setBusy(true);
    await call("POST", `/api/devices/${path}`, body).then((r) => r.message && setMsg({ t: r.message }), (e) => setMsg({ t: e.message, bad: true }));
    await load();
    setBusy(false);
  };
  const d = list?.find((x) => x.key === cur);
  const go = (k: string) => (setCur(k), setSure(false), setMsg(null));
  return (
    <section className="heart devp" role="dialog" aria-label="Qurilmalar">
      <button className="x" onClick={close} aria-label="Yopish">
        ×
      </button>
      {cur !== "" && (
        <button className="back" onClick={() => go("")}>
          ‹ Hamma qurilmalar
        </button>
      )}
      {cur === "add" ? (
        <Add />
      ) : cur === "bot" ? (
        <Bot />
      ) : cur && list ? (
        !d ? (
          <p className="sub">Bu qurilma uzilgan.</p>
        ) : (
          <>
            <h2>{d.name}</h2>
            <p className="now">
              <i className="dot" data-on={d.online} /> {d.online ? "Ulangan" : `O'chiq${d.last ? `, oxirgi marta ${time(d.last)}` : ""}`}
              {d.main ? ", asosiy" : ""}
            </p>
            {d.queued > 0 && <p className="sub">{d.queued} ta ish yonishini kutyapti. Yonganda sizdan so'raladi.</p>}
            <div className="row">
              <button className="stop" disabled={busy || !d.online} onClick={() => act("stop", { key: d.key })}>
                To'xtatish
              </button>
              <button disabled={busy} onClick={() => (sure ? act("unlink", { key: d.key }).then(() => go("")) : setSure(true))}>
                {sure ? "Rostdan uzilsinmi?" : "Uzish"}
              </button>
            </div>
            <h3>Oxirgi amallar</h3>
            {d.actions.length ? (
              <ol>
                {d.actions.map((a, i) => (
                  <li key={i}>
                    <p>{a.label}</p>
                    <small>
                      {time(a.at)} · {a.ok ? "bajarildi" : <b>bajarilmadi{a.error ? `: ${a.error.slice(0, 90)}` : ""}</b>}
                    </small>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="sub">Hali buyruq berilmagan.</p>
            )}
            {d.rules && (
              <>
                <h3>ARES tegishi mumkin bo'lgan papkalar</h3>
                <Rules list={d.rules.folders} busy={busy} set={(what) => act("rule", { key: d.key, kind: "folder", what })} />
                <h3>Ilovalar</h3>
                <Rules list={d.rules.apps} busy={busy} set={(what) => act("rule", { key: d.key, kind: "app", what })} />
                <p className="sub">Boshqa papka yoki ilova kerak bo'lsa, ARES o'zi ruxsat so'raydi. Parol, bank dasturlari va buyruq oynalariga hech qachon tegmaydi.</p>
              </>
            )}
          </>
        )
      ) : (
        <>
          <h2>Qurilmalar</h2>
          {!list ? (
            <p className="sub">Yuklanmoqda…</p>
          ) : list.length ? (
            <div className="devlist">
              {list.map((x) => (
                <button key={x.key} onClick={() => go(x.key)}>
                  <i className="dot" data-on={x.online} />
                  <span>{x.name}</span>
                  <small>{x.online ? "ulangan" : "o'chiq"}</small>
                </button>
              ))}
            </div>
          ) : (
            <p className="sub">Hali qurilma ulanmagan.</p>
          )}
          <div className="row">
            <button className="main" onClick={() => go("add")}>
              Qurilma qo'shish
            </button>
          </div>
        </>
      )}
      {msg && <p className={msg.bad ? "err" : "sub"}>{msg.t}</p>}
    </section>
  );
}

const Rules = ({ list, busy, set }: { list: Rule[]; busy: boolean; set: (k: string) => void }) => (
  <div className="chips">
    {list.map((r) => (
      <button key={r.key} aria-pressed={r.on} disabled={busy} onClick={() => set(r.key)}>
        {r.name}
      </button>
    ))}
  </div>
);

function Bot() {
  const [d, setD] = useState<{ history?: { id: number; title: string; status: string; at: string }[]; current: unknown } | null>(null);
  const [msg, setMsg] = useState("");
  const load = () => call("GET", "/api/miya/control").then(setD, (e) => setMsg(e.message));
  useEffect(() => void load(), []);
  return (
    <>
      <h2>Telegram bot</h2>
      <p className="sub">Botga yozgan gapingiz ham, javobi ham shu yerda ko'rinadi. Suhbat bitta.</p>
      <div className="row">
        <button className="stop" disabled={!d?.current} onClick={() => call("POST", "/api/miya/control", { action: "cancel" }).then(() => (setMsg("To'xtatildi."), load()), (e) => setMsg(e.message))}>
          To'xtatish
        </button>
      </div>
      <h3>Oxirgi amallar</h3>
      {d?.history?.length ? (
        <ol>
          {d.history.slice(0, 8).map((h) => (
            <li key={h.id}>
              <p>{h.title}</p>
              <small>
                {time(h.at)} · {h.status === "done" ? "bajarildi" : h.status === "running" ? "bajarilyapti" : <b>bajarilmadi</b>}
              </small>
            </li>
          ))}
        </ol>
      ) : (
        <p className="sub">{d ? "Hali buyruq berilmagan." : "Yuklanmoqda…"}</p>
      )}
      {msg && <p className="sub">{msg}</p>}
    </>
  );
}

function Add() {
  const [c, setC] = useState<Code | null>(null);
  const [err, setErr] = useState("");
  const [left, setLeft] = useState(0);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!c) return;
    const t = window.setInterval(() => setLeft(Math.max(0, Math.round((c.until - Date.now()) / 1000))), 500);
    return () => window.clearInterval(t);
  }, [c]);
  const get = (type: Code["type"]) => call<Code>("POST", "/api/devices/code", { type }).then((x) => (setC(x), setLeft(300), setCopied(false), setErr("")), (e) => setErr(e.message));
  if (!c)
    return (
      <>
        <h2>Qurilma qo'shish</h2>
        <div className="devlist">
          <button onClick={() => get("windows")}>
            <span>Windows kompyuter</span>
          </button>
          <button onClick={() => get("android")}>
            <span>Android telefon</span>
          </button>
        </div>
        <p className="sub">Mac va iPhone hali tayyor emas.</p>
        {err && <p className="err">{err}</p>}
      </>
    );
  const win = c.type === "windows";
  return (
    <>
      <h2>{win ? "Windows kompyuter" : "Android telefon"}</h2>
      {left > 0 ? (
        <>
          {c.qr && (
            <>
              <p className="now">Telefon kamerasi bilan shu rasmni o'qiting:</p>
              <img className="qr" src={c.qr} alt="Telefonni ulash uchun QR kod" width={220} height={220} />
              <p className="sub">Yoki qo'lda:</p>
            </>
          )}
          <ol className="steps">
            <li>
              {win ? "Kompyuterda yuklab oling: " : "Telefonda yuklab oling: "}
              <a href={c.install}>{win ? "ares-agent.exe" : "ares.apk"}</a>
            </li>
            <li>{win ? "Oching. Windows ogohlantirsa: «Подробнее», keyin «Выполнить»" : "O'rnating. «Noma'lum manba» desa, ruxsat bering"}</li>
            <li>
              Shu kodni kiriting:
              <code>{c.code}</code>
              <button onClick={() => navigator.clipboard.writeText(c.code).then(() => setCopied(true), () => setErr("Nusxa olinmadi, qo'lda belgilang."))}>{copied ? "Nusxa olindi" : "Nusxa olish"}</button>
            </li>
            <li>Bu yerda va botda «Bu sizmisiz?» degan savol chiqadi. Ruxsat bering.</li>
          </ol>
          <p className="sub">
            Kod bir marta ishlaydi, qolgan vaqt: {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
          </p>
        </>
      ) : (
        <>
          <p className="now">Kodning vaqti tugadi.</p>
          <div className="row">
            <button className="main" onClick={() => get(c.type)}>
              Yangi kod
            </button>
          </div>
        </>
      )}
      {err && <p className="err">{err}</p>}
    </>
  );
}
