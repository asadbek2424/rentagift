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
  target: "sticker" | "emoji";
  batch: string | null;
  source: string;
  created_at: string;
};
type Pack = { name: string; title: string; count: number; url: string };
type Data = {
  stats: { total: number; working: number; ready: number; failed: number; in_pack: number; today: number };
  pack: Pack | null;
  emoji_pack: Pack | null;
  style: { text: string; ref: boolean } | null;
  batch_max: number;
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
  const [files, setFiles] = useState<File[]>([]);
  const [target, setTarget] = useState<"emoji" | "sticker">("emoji");
  const [theme, setTheme] = useState("");
  const [count, setCount] = useState(20);
  const [plan, setPlan] = useState<{ name: string; emoji: string }[] | null>(null);
  const [styleText, setStyleText] = useState<string | null>(null);
  const refRef = useRef<HTMLInputElement>(null);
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
    act("create", () => call("POST", "/api/stickers/create", { prompt, emoji: emoji || undefined, target }), "Navbatga qo'shildi — AI chizmoqda (≈ 30–90 soniya)").then(() => setPrompt(""));

  const raw = async (url: string, body: Blob) => {
    const r = await fetch(url, { method: "POST", credentials: "same-origin", body });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) setState({ link: "locked" });
    if (!r.ok) throw new Error(d.error ?? `Xato ${r.status}`);
    return d;
  };

  const upload = () =>
    files.length &&
    act(
      "upload",
      async () => {
        // bir nechta rasm — bitta seriya: hammasi paketga o'zi qo'shiladi, Telegram'ga oxirida bitta xulosa
        const batch = files.length > 1 ? `w${Date.now().toString(36)}` : "";
        const auto = target === "emoji" || files.length > 1 ? "1" : "0";
        for (const [i, f] of files.entries()) {
          setBusy(`upload ${i + 1}/${files.length}`);
          await raw(`/api/stickers/upload?preset=${encodeURIComponent(preset)}&i=${i}&target=${target}&auto=${auto}${batch ? `&batch=${batch}` : ""}`, f);
        }
        return { text: `${files.length} ta rasm navbatga qo'shildi${auto === "1" ? " — tayyorlari paketga o'zi qo'shiladi" : ""}` };
      }
    ).then(() => {
      setFiles([]);
      if (fileRef.current) fileRef.current.value = "";
    });

  const startBatch = () =>
    act("batch", async () => {
      const r: any = await call("POST", "/api/stickers/batch", { theme, count, target });
      setPlan(r.items);
      return { text: `⚡ Seriya boshlandi: ${r.count} ta ${target === "emoji" ? "emoji" : "stiker"} — hammasi paketga o'zi qo'shiladi` };
    });

  const saveStyle = () => act("style", () => call("POST", "/api/stickers/style", { text: styleText ?? data?.style?.text ?? "" }), "Uslub saqlandi");
  const uploadRef = (f: File) => act("ref", () => raw("/api/stickers/style/ref", f), "Namuna rasm saqlandi");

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
        {data?.emoji_pack && (
          <a className="sw-btn stk-pack" href={data.emoji_pack.url} target="_blank" rel="noreferrer">
            😀 Emoji paket ({data.emoji_pack.count})
          </a>
        )}
        {data?.pack && (
          <a className="sw-btn stk-pack" href={data.pack.url} target="_blank" rel="noreferrer">
            📦 Stiker paket ({data.pack.count})
          </a>
        )}
        {!data?.pack && !data?.emoji_pack && <p className="muted stk-note">Paket birinchi element qo'shilganda avtomatik yaratiladi.</p>}
        <p className="muted stk-note">Telegram'da ham: botga <b>/seriya 30 mavzu</b> (avto paket), <b>/emoji</b>, <b>/stiker</b>, <b>/uslub</b>. Rasmlarni albom qilib izohiga <b>/emoji</b> yozsangiz — hammasi harakatlanib paketga qo'shiladi. Tayyor animatsiyali stiker/emoji tashlasangiz — darhol emoji paketga qo'shiladi.</p>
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

            <div className="stk-target">
              <span className="muted">Turi:</span>
              <button className={`stk-chip ${target === "emoji" ? "on" : ""}`} onClick={() => setTarget("emoji")}>
                😀 Custom emoji (100 px)
              </button>
              <button className={`stk-chip ${target === "sticker" ? "on" : ""}`} onClick={() => setTarget("sticker")}>
                🖼 Stiker (512 px)
              </button>
            </div>

            <div className="stk-forms">
              <div className="sw-card stk-auto">
                <h3>⚡ Avto seriya — butun paket</h3>
                <p className="muted stk-tip">AI mavzu bo'yicha elementlarni o'ylab topadi, hammasini bitta uslubda animatsiya qiladi va paketga o'zi qo'shadi.</p>
                {!data.ai && <p className="sw-warn">AI ulanmagan.</p>}
                <textarea
                  className="stk-input"
                  rows={3}
                  maxLength={400}
                  placeholder="Masalan: sovg'a, toj, soat, yurak, olov, pul, kubok, raketa — savdo kanali uchun"
                  value={theme}
                  onChange={(e) => setTheme(e.target.value)}
                />
                <div className="sw-actions">
                  <label className="stk-count">
                    Soni
                    <input className="stk-input" type="number" min={1} max={data.batch_max} value={count} onChange={(e) => setCount(Math.max(1, Math.min(data.batch_max, Number(e.target.value) || 1)))} />
                  </label>
                  <button className="sw-btn" disabled={!data.ai || theme.trim().length < 3 || !!busy} onClick={startBatch}>
                    {busy === "batch" ? "AI ro'yxat tuzmoqda…" : `⚡ ${count} ta yasash`}
                  </button>
                </div>
                {plan && (
                  <ol className="stk-plan">
                    {plan.map((p, i) => (
                      <li key={i}>
                        {p.emoji} {p.name}
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              <div className="sw-card">
                <h3>🎯 Yagona uslub</h3>
                <p className="muted stk-tip">Hamma yangi emoji/stiker shu uslubda chiziladi — paket bir butun ko'rinadi.</p>
                <textarea
                  className="stk-input"
                  rows={3}
                  maxLength={600}
                  placeholder="Masalan: faqat yorqin yashil (#18e000) monoxrom, har bir obyekt yuzida oq logotip belgisi, qalin kontur"
                  value={styleText ?? data.style?.text ?? ""}
                  onChange={(e) => setStyleText(e.target.value)}
                />
                <input ref={refRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => e.target.files?.[0] && uploadRef(e.target.files[0])} />
                <div className="sw-actions">
                  <button className="sw-btn" disabled={!!busy} onClick={saveStyle}>
                    💾 Saqlash
                  </button>
                  <button className="sw-btn" disabled={!!busy} onClick={() => refRef.current?.click()}>
                    🖼 {data.style?.ref ? "Namunani almashtirish" : "Namuna rasm"}
                  </button>
                  {data.style && (
                    <button className="sw-btn" disabled={!!busy} onClick={() => act("clr", () => call("POST", "/api/stickers/style/clear"), "Uslub tozalandi").then(() => setStyleText(null))}>
                      Tozalash
                    </button>
                  )}
                </div>
                {data.style?.ref && <small className="muted">✓ Namuna rasm saqlangan — AI shu uslubga qarab chizadi.</small>}
              </div>
            </div>

            <div className="stk-forms">
              <div className="sw-card">
                <h3>✍️ Bittadan: matndan animatsiya</h3>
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
                <h3>🖼 Rasmlardan harakatli {target === "emoji" ? "emoji" : "stiker"}</h3>
                {!data.ffmpeg && <p className="sw-warn">Serverda ffmpeg yo'q — rasmdan stiker yasab bo'lmaydi.</p>}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, data.batch_max))}
                />
                <p className="muted stk-tip">Bir nechta rasm tanlash mumkin (≤ {data.batch_max}) — hammasi seriya bo'lib paketga qo'shiladi. Shaffof fonli PNG eng chiroyli chiqadi.</p>
                <div className="stk-presets">
                  <button className={`stk-chip ${preset === "auto" ? "on" : ""}`} onClick={() => setPreset("auto")}>
                    🎲 Aralash (avto)
                  </button>
                  {data.presets.map((p) => (
                    <button key={p.id} className={`stk-chip ${preset === p.id ? "on" : ""}`} onClick={() => setPreset(p.id)}>
                      {p.emoji} {p.label}
                    </button>
                  ))}
                </div>
                <div className="sw-actions">
                  <button className="sw-btn" disabled={!data.ffmpeg || !files.length || !!busy} onClick={upload}>
                    {busy?.startsWith("upload") ? `Yuklanmoqda ${busy.slice(7)}…` : `🎬 Harakatlantirish${files.length > 1 ? ` (${files.length})` : ""}`}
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
                            {it.emoji} {it.title || it.prompt || (it.source === "import" ? "Tashlangan" : it.kind === "webm" ? "Rasm" : "Stiker")}
                          </b>
                          <small>
                            #{it.id} · {it.target === "emoji" ? "Emoji" : "Stiker"} · {it.source === "import" ? "tashlangan" : it.kind === "tgs" ? "vektor" : "video"} {kb(it.size)}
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
                          {(it.status === "ready" || it.status === "failed") && it.source !== "import" && (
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
