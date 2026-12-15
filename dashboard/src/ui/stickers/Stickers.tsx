import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import lottie from "lottie-web/build/player/lottie_light";
import { call, isDemo } from "../../lib/api";
import { setState, useStore } from "../../lib/store";

/* =========================================================================
 * STICKER STUDIO — animatsiyali Telegram stikerlari (#stickers)
 * Matndan → AI vektor animatsiya (.tgs) · Rasmdan → harakatli video stiker (.webm)
 * Hamma tugma haqiqiy backend'ga ulangan (/api/stickers/*). Demo rejimda ishlamaydi.
 * ========================================================================= */

type Item = {
  id: number;
  kind: "tgs" | "webm";
  prompt: string;
  preset: string | null;
  emoji: string;
  title: string;
  status: "queued" | "working" | "ready" | "failed";
  error: string | null;
  size: number | null;
  in_pack: boolean;
  created_at: string;
};
type Data = {
  stats: { total: number; working: number; ready: number; failed: number; in_pack: number; today: number };
  pack: { name: string; title: string; count: number; url: string } | null;
  items: Item[];
  presets: { id: string; label: string; emoji: string }[];
  ai: boolean;
  ffmpeg: boolean;
};

const STATUS: Record<Item["status"], [string, string]> = {
  queued: ["Navbatda", "queue"],
  working: ["Yasalmoqda", "work"],
  ready: ["Tayyor", "ok"],
  failed: ["Xato", "bad"],
};
const kb = (b: number | null) => (b ? `${Math.round(b / 1024)} KB` : "");

export function useStickersRoute() {
  useEffect(() => {
    const on = () => {
      const open = /^#stickers\b/.test(location.hash);
      setState(open ? { stickersOpen: true, selected: null, selectedNode: null, drawer: null } : { stickersOpen: false });
    };
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
}

/** .tgs ichidagi Lottie'ni saytda o'ynatish (lottie-web light: ifodalarsiz, faqat SVG) */
function LottiePreview({ id }: { id: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let anim: ReturnType<typeof lottie.loadAnimation> | null = null;
    let dead = false;
    fetch(`/api/stickers/${id}/lottie`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((json) => {
        if (dead || !ref.current) return;
        anim = lottie.loadAnimation({ container: ref.current, renderer: "svg", loop: true, autoplay: true, animationData: json });
      })
      .catch(() => !dead && setErr(true));
    return () => {
      dead = true;
      anim?.destroy();
    };
  }, [id]);
  return err ? <div className="stk-ph">⚠️</div> : <div ref={ref} className="stk-anim" />;
}

function Preview({ it }: { it: Item }) {
  if (it.status !== "ready") return <div className="stk-ph">{it.status === "failed" ? "⚠️" : <span className="stk-spin" />}</div>;
  if (it.kind === "webm") return <video className="stk-anim" src={`/api/stickers/${it.id}/file`} autoPlay loop muted playsInline />;
  return <LottiePreview id={it.id} />;
}

export function Stickers() {
  const tick = useStore((s) => s.stickerTick);
  const live = useStore((s) => s.stickerLive);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [emoji, setEmoji] = useState("");
  const [preset, setPreset] = useState("bounce");
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (isDemo()) return;
    try {
      setData(await call<Data>("GET", "/api/stickers"));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load, tick]);
  // navbatda yoki ishlanayotgan bo'lsa — tez-tez yangilaymiz
  const pending = data?.items.some((i) => i.status === "queued" || i.status === "working");
  useEffect(() => {
    const t = setInterval(load, pending ? 4000 : 20000);
    return () => clearInterval(t);
  }, [load, pending]);

  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    setMsg(null);
    try {
      const r: any = await fn();
      setMsg(r?.text ?? ok ?? null);
      await load();
    } catch (e: any) {
      setMsg(`⚠️ ${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const createText = () =>
    act("create", () => call("POST", "/api/stickers/create", { prompt, emoji: emoji || undefined }), "Navbatga qo'shildi — AI chizmoqda (≈ 30–90 soniya)").then(() => setPrompt(""));

  const upload = () =>
    file &&
    act(
      "upload",
      async () => {
        const r = await fetch(`/api/stickers/upload?preset=${encodeURIComponent(preset)}`, { method: "POST", credentials: "same-origin", body: file });
        const d = await r.json().catch(() => ({}));
        if (r.status === 401) setState({ link: "locked" });
        if (!r.ok) throw new Error(d.error ?? `Xato ${r.status}`);
        return d;
      },
      "Navbatga qo'shildi — video stiker tayyorlanmoqda"
    ).then(() => {
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
    });

  const s = data?.stats;
  return (
    <motion.div className="sw stk" initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.25 }}>
      <aside className="sw-nav">
        <div className="sw-brand">
          <span className="sw-logo stk-logo">🎨</span>
          <div>
            <b>STICKER</b>
            <small>STUDIO</small>
          </div>
        </div>
        {data?.pack ? (
          <a className="sw-btn stk-pack" href={data.pack.url} target="_blank" rel="noreferrer">
            📦 Paket ({data.pack.count})
          </a>
        ) : (
          <p className="muted stk-note">Paket birinchi stiker qo'shilganda avtomatik yaratiladi.</p>
        )}
        <p className="muted stk-note">Telegram'da ham: botga <b>/stiker</b> + tavsif yozing yoki rasm yuborib izohiga <b>/stiker</b> qo'shing.</p>
        <button className="sw-back" onClick={() => (location.hash = "")}>
          ← ARES Universe
        </button>
      </aside>
      <main className="sw-main">
        {isDemo() ? (
          <div className="sw-card">
            <h2>Demo rejim</h2>
            <p className="muted">Sticker Studio faqat haqiqiy backend bilan ishlaydi — demo rejimda soxta ma'lumot ko'rsatilmaydi.</p>
          </div>
        ) : error && !data ? (
          <p className="err">{error}</p>
        ) : !data ? (
          <p className="empty">Yuklanmoqda…</p>
        ) : (
          <div className="sw-page">
            <div className="sw-head">
              <div>
                <h1>Sticker Studio</h1>
                <p className="muted">Animatsiyali Telegram stikerlari: matndan (vektor .tgs) yoki rasmdan (video .webm)</p>
              </div>
            </div>
            <div className="sw-stats stk-stats">
              {(
                [
                  ["Jami", s!.total],
                  ["Bugun", s!.today],
                  ["Yasalmoqda", s!.working],
                  ["Tayyor", s!.ready],
                  ["Paketda", s!.in_pack],
                  ["Xato", s!.failed],
                ] as const
              ).map(([l, v]) => (
                <div key={l} className="sw-stat">
                  <span>{l}</span>
                  <b>{v}</b>
                </div>
              ))}
            </div>
            {msg && <div className="sw-banner">{msg}</div>}

            <div className="stk-forms">
              <div className="sw-card">
                <h3>✍️ Matndan animatsiya</h3>
                {!data.ai && <p className="sw-warn">AI ulanmagan — matndan stiker yasab bo'lmaydi.</p>}
                <textarea
                  className="stk-input"
                  rows={3}
                  maxLength={500}
                  placeholder="Masalan: quvonib sakrayotgan sariq yulduzcha, ko'zlari yumuq"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
                <div className="sw-actions">
                  <input className="stk-input stk-emoji" maxLength={8} placeholder="Emoji (ixtiyoriy)" value={emoji} onChange={(e) => setEmoji(e.target.value)} />
                  <button className="sw-btn" disabled={!data.ai || prompt.trim().length < 3 || busy === "create"} onClick={createText}>
                    {busy === "create" ? "Yuborilmoqda…" : "✨ Yasash"}
                  </button>
                </div>
              </div>

              <div className="sw-card">
                <h3>🖼 Rasmdan video stiker</h3>
                {!data.ffmpeg && <p className="sw-warn">Serverda ffmpeg yo'q — rasmdan stiker yasab bo'lmaydi.</p>}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
                <p className="muted stk-tip">Shaffof fonli PNG eng chiroyli chiqadi.</p>
                <div className="stk-presets">
                  {data.presets.map((p) => (
                    <button key={p.id} className={`stk-chip ${preset === p.id ? "on" : ""}`} onClick={() => setPreset(p.id)}>
                      {p.emoji} {p.label}
                    </button>
                  ))}
                </div>
                <div className="sw-actions">
                  <button className="sw-btn" disabled={!data.ffmpeg || !file || busy === "upload"} onClick={upload}>
                    {busy === "upload" ? "Yuklanmoqda…" : "🎬 Harakatlantirish"}
                  </button>
                </div>
              </div>
            </div>

            <div className="sw-card">
              <h3>Stikerlar</h3>
              {data.items.length === 0 ? (
                <p className="empty">Hali stiker yo'q — yuqoridan birinchisini yasang.</p>
              ) : (
                <div className="stk-grid">
                  {data.items.map((it) => {
                    const lv = live[it.id];
                    const [label, cls] = STATUS[it.status];
                    return (
                      <div key={it.id} className={`stk-item ${it.status}`}>
                        <Preview it={it} />
                        <div className="stk-meta">
                          <b title={it.prompt}>
                            {it.emoji} {it.title || it.prompt || (it.kind === "webm" ? "Rasm" : "Stiker")}
                          </b>
                          <small>
                            #{it.id} · {it.kind === "tgs" ? "Animatsiya (.tgs)" : "Video (.webm)"} {kb(it.size)}
                          </small>
                          <span className={`sw-pill ${cls}`}>{it.in_pack ? "Paketda" : label}</span>
                          {it.status === "working" && lv?.step && <small className="stk-step">{lv.step}</small>}
                          {it.status === "failed" && it.error && <small className="err">{it.error.slice(0, 140)}</small>}
                        </div>
                        <div className="stk-btns">
                          {it.status === "ready" && !it.in_pack && (
                            <button className="sw-btn" disabled={!!busy} onClick={() => act(`p${it.id}`, () => call("POST", `/api/stickers/${it.id}/pack`))}>
                              ➕ Paketga
                            </button>
                          )}
                          {it.status === "ready" && (
                            <button className="sw-btn" disabled={!!busy} onClick={() => act(`t${it.id}`, () => call("POST", `/api/stickers/${it.id}/telegram`), "Telegram'ga yuborildi")}>
                              ✈️ Telegram'ga
                            </button>
                          )}
                          {(it.status === "ready" || it.status === "failed") && (
                            <button className="sw-btn" disabled={!!busy} onClick={() => act(`r${it.id}`, () => call("POST", `/api/stickers/${it.id}/redo`), "Qayta yasash navbatga qo'yildi")}>
                              🔁 Qayta
                            </button>
                          )}
                          {!it.in_pack && it.status !== "working" && (
                            <button
                              className="sw-btn"
                              disabled={!!busy}
                              onClick={() => confirm(`#${it.id} stiker o'chirilsinmi?`) && act(`d${it.id}`, () => call("POST", `/api/stickers/${it.id}/delete`), "O'chirildi")}
                            >
                              🗑
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </motion.div>
  );
}
