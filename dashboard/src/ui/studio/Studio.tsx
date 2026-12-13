import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { call, isDemo } from "../../lib/api";
import { setState, useStore, type StudioLive } from "../../lib/store";
import { Icon } from "../Icon";
import { IC } from "../icons";

/* =========================================================================
 * STICK WAR VIDEO STUDIO — ARES saytidagi sahifa (#studio/<tab>/<id>)
 * Barcha raqamlar va tugmalar haqiqiy backend'ga ulangan (/api/studio/*). Demo rejimda ishlamaydi.
 * ========================================================================= */

const TABS = [
  ["dashboard", "Dashboard", IC.bars, "#ffc24a"],
  ["upload", "Video Upload", IC.upload, "#cfe3ff"],
  ["analysis", "Video Analysis", IC.search, "#cfe3ff"],
  ["editor", "Video Editor", IC.scissors, "#ff6b5e"],
  ["thumbnail", "Thumbnail Generator", IC.image, "#cfe3ff"],
  ["youtube", "YouTube Manager", IC.youtube, "#ff4b4b"],
  ["archive", "Video Archive", IC.archive, "#cfe3ff"],
  ["settings", "Settings", IC.gear, "#cfe3ff"],
] as const;
type Tab = (typeof TABS)[number][0];

const STATUS: Record<string, [string, string]> = {
  receiving: ["Qabul qilinmoqda", "queue"],
  queued: ["Navbatda", "queue"],
  analyzing: ["Tahlil", "work"],
  editing: ["Montaj", "work"],
  ready: ["Tasdiq kutilmoqda", "wait"],
  approved: ["Tasdiqlandi", "ok"],
  published: ["YouTube'da", "ok"],
  failed: ["Xato", "bad"],
};
/** Rasmdagi status pill'lar: Tayyor ✓ · Faol ∿ · Navbatda ⟳ · Tasdiq ⌛ · Xato ⚠ · Sozlanmagan ⚙ */
const PILL_ICON: Record<string, string> = { ok: IC.check, work: IC.pulse, queue: IC.refresh, wait: IC.hourglass, bad: IC.alert, off: IC.gear };
const YT: Record<string, string> = { none: "Yuklanmagan", uploading: "Yuklanmoqda", private: "PRIVATE", public: "PUBLIC", locked: "Qulflangan (private)", failed: "Xato" };

export const fmt = (t?: number | null) => {
  if (t === null || t === undefined || !Number.isFinite(t)) return "—";
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
};
const size = (b?: number | null) => (!b ? "—" : b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(1)} MB`);

// ---------- Marshrut: #studio/<tab>/<id> ----------
function parseHash(): { tab: Tab; id: number | null } | null {
  const m = location.hash.match(/^#studio(?:\/(\w+))?(?:\/(\d+))?/);
  if (!m) return null;
  const tab = (TABS.some((t) => t[0] === m[1]) ? m[1] : "dashboard") as Tab;
  return { tab, id: m[2] ? Number(m[2]) : null };
}
export function useStudioRoute() {
  useEffect(() => {
    const on = () => setState({ studio: parseHash(), selected: null, selectedNode: null, drawer: null });
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
}
const go = (tab: Tab, id?: number | null) => (location.hash = `#studio/${tab}${id ? `/${id}` : ""}`);

// ---------- Ma'lumot ----------
function useApi<T>(path: string | null) {
  const tick = useStore((s) => s.studioTick);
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
  }, [path]);
  useEffect(() => {
    load();
  }, [load, tick]);
  return { data, error, reload: load, setData };
}

/** Video holati jonli o'zgarganda (WebSocket) — qayta yuklash */
function useLiveReload(id: number | null, reload: () => void) {
  const live = useStore((s) => (id ? s.studioLive[id] : undefined));
  const last = useRef<string>("");
  useEffect(() => {
    if (!live) return;
    const key = `${live.status}|${live.note}|${live.yt_progress === 1 ? 1 : 0}`;
    if (key !== last.current) {
      last.current = key;
      reload();
    }
  }, [live, reload]);
  return live;
}

async function act(path: string, body: unknown = {}, confirmText?: string): Promise<any> {
  if (confirmText && !confirm(confirmText)) return null;
  try {
    const r = await call("POST", path, body);
    setState((s) => ({ studioTick: s.studioTick + 1 }));
    return r;
  } catch (e: any) {
    alert(e.message);
    return null;
  }
}

type Lite = {
  id: number;
  name: string;
  title: string | null;
  status: string;
  progress: number;
  note: string | null;
  job_state: string | null;
  src_name: string;
  src_size: number;
  duration: number | null;
  output_duration: number | null;
  output_size: number | null;
  yt_id: string | null;
  yt_status: string;
  yt_progress: number;
  error: string | null;
  warnings: string[];
  battles: number;
  created_at: string;
};

type Segment = { start: number; end: number; kind: "battle" | "idle" | "static" | "hook"; action: "keep" | "speed" | "cut"; speed: number; intensity: number; label?: string };
type Full = Lite & {
  width: number | null;
  height: number | null;
  fps: number | null;
  has_audio: boolean | null;
  analysis: {
    bins: number[];
    binSec: number;
    battles: { start: number; end: number; intensity: number; peak: number }[];
    battleSec: number;
    idleSec: number;
    staticSec: number;
    frames: { n: number; t: number; description?: string }[];
    ai?: { used: boolean; isStickWar: boolean | null; note?: string; bestFrame?: number };
  } | null;
  plan: Segment[] | null;
  meta: { title: string; description: string; tags: string[]; chapters: { t: number; title: string }[]; thumbText: string; language: string } | null;
  thumb_t: number | null;
  yt_error: string | null;
  approved_at: string | null;
  published_at: string | null;
  render_sec: number | null;
  hasSource: boolean;
  files: { final: number; preview: number; thumb: number; meta: boolean; dirBytes: number };
  outEstimate: number;
  updated_at: string;
};

type Overview = {
  stats: { total: number; working: number; awaiting: number; published: number; failed: number; today: number; src_sec: number; out_sec: number; on_youtube: number };
  telegram: { channel: { id: number; title: string; missing?: string[] } | null; claimUntil: number | null; userbot: boolean };
  youtube: { configured: boolean; missing: string[]; channel: { id: string; title: string } | null; redirectUri: string | null };
  ai: boolean;
  ffmpeg: boolean;
  disk: { freeBytes: number; totalBytes: number } | null;
  recent: Lite[];
};

// =========================================================================

export function Studio() {
  const route = useStore((s) => s.studio)! as { tab: Tab; id: number | null };
  const awaiting = useStore((s) => s.snapshot?.studio?.awaiting ?? 0);
  return (
    <motion.div className="sw" initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.25 }}>
      <aside className="sw-nav">
        <div className="sw-brand">
          <span className="sw-logo">🎬</span>
          <div>
            <b>STICK WAR</b>
            <small>VIDEO STUDIO</small>
          </div>
        </div>
        {TABS.map(([id, label, ic, color]) => (
          <button key={id} className={route.tab === id ? "on" : ""} onClick={() => go(id, route.id)}>
            <span style={{ color: route.tab === id ? "#ffc24a" : color }}>
              <Icon path={ic} size={19} />
            </span>
            {label}
            {id === "youtube" && awaiting > 0 && <b className="count">{awaiting}</b>}
          </button>
        ))}
        <button className="sw-back" onClick={() => (location.hash = "")}>
          ← ARES Universe
        </button>
      </aside>
      <main className="sw-main">
        {isDemo() ? (
          <div className="sw-card">
            <h2>Demo rejim</h2>
            <p className="muted">Studio faqat haqiqiy backend bilan ishlaydi — demo rejimda soxta ma'lumot ko'rsatilmaydi. Botga /dashboard yozib kiring.</p>
          </div>
        ) : route.tab === "dashboard" ? (
          <DashboardTab />
        ) : route.tab === "upload" ? (
          <UploadTab />
        ) : route.tab === "settings" ? (
          <SettingsTab />
        ) : route.tab === "archive" ? (
          <ArchiveTab />
        ) : (
          <VideoTabs tab={route.tab} id={route.id} />
        )}
      </main>
    </motion.div>
  );
}

// ---------------- Dashboard ----------------

function DashboardTab() {
  const { data, error, reload } = useApi<Overview>("/api/studio/overview");
  const live = useStore((s) => s.studioLive);
  useEffect(() => {
    const t = setInterval(reload, 15000);
    return () => clearInterval(t);
  }, [reload]);
  if (error) return <p className="err">{error}</p>;
  if (!data) return <p className="empty">Yuklanmoqda…</p>;
  const s = data.stats;
  const yt = data.youtube;
  const ch = data.telegram.channel;
  return (
    <div className="sw-page">
      <Header title="Dashboard" sub="Stick War: Legacy → YouTube long-form (16:9)" />
      <div className="sw-stats">
        <Stat label="Jami videolar" v={s.total} sub={`bugun ${s.today}`} />
        <Stat label="Ishlanmoqda" v={s.working} hot={s.working > 0} />
        <Stat label="Tasdiq kutmoqda" v={s.awaiting} hot={s.awaiting > 0} onClick={() => go("youtube")} />
        <Stat label="YouTube'da" v={s.on_youtube} sub={`public: ${s.published}`} />
        <Stat label="Gameplay → video" v={`${fmt(s.src_sec)} → ${fmt(s.out_sec)}`} small />
        <Stat label="Disk (bo'sh)" v={data.disk ? size(data.disk.freeBytes) : "—"} sub={data.disk ? `jami ${size(data.disk.totalBytes)}` : undefined} small />
      </div>

      <div className="sw-grid2">
        <section className="sw-card">
          <h3>Ulanishlar</h3>
          <ul className="sw-checks">
            <Check ok={data.ffmpeg} label="ffmpeg (tahlil va montaj)" why={data.ffmpeg ? "Serverda o'rnatilgan" : "Dockerfile'da ffmpeg o'rnatilmagan — qayta deploy qiling"} />
            <Check
              ok={Boolean(ch && !ch.missing?.length)}
              warn={Boolean(ch?.missing?.length)}
              label="Telegram studio kanali"
              why={ch ? (ch.missing?.length ? `${ch.title}: yetishmayotgan huquqlar — ${ch.missing.join(", ")}` : ch.title) : "Ulanmagan"}
            >
              {!ch && <ClaimButton until={data.telegram.claimUntil} onDone={reload} />}
            </Check>
            <Check ok={data.telegram.userbot} warn label="Userbot (20 MB+ videolar Telegram orqali)" why={data.telegram.userbot ? "Ulangan" : "Ixtiyoriy — usiz katta videolarni saytdan yuklang"} />
            <Check ok={Boolean(yt.channel)} label="YouTube Data API" why={yt.channel ? `Kanal: ${yt.channel.title}` : yt.configured ? "Sozlangan, lekin kanal ulanmagan" : `Yetishmaydi: ${yt.missing.join(", ")}`}>
              {!yt.channel && (
                <button className="sw-btn" onClick={() => go("youtube")}>
                  YouTube Manager →
                </button>
              )}
            </Check>
            <Check ok={data.ai} warn label="AI (kadrlarni ko'rish, title/description)" why={data.ai ? "Claude ulangan" : "Yo'q — shablon matn ishlatiladi"} />
          </ul>
        </section>

        <section className="sw-card">
          <h3>So'nggi videolar</h3>
          {data.recent.length === 0 ? (
            <p className="empty">
              Hali video yo'q. <button className="sw-link" onClick={() => go("upload")}>Gameplay yuklang →</button>
            </p>
          ) : (
            <ul className="sw-list">
              {data.recent.map((v) => (
                <VideoRowItem key={v.id} v={v} live={live[v.id]} onClick={() => go(v.status === "ready" || v.status === "approved" || v.status === "published" ? "youtube" : "analysis", v.id)} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function ClaimButton({ until, onDone }: { until: number | null; onDone: () => void }) {
  const open = until && until > Date.now();
  return (
    <div className="sw-claim">
      {open ? (
        <p className="note">
          ⏳ Ulash oynasi ochiq ({Math.ceil((until! - Date.now()) / 60000)} daq): Telegram'da yangi <b>private</b> kanal oching va ARES botini <b>admin</b> qilib qo'shing
          (Post, Edit, Delete messages). Bot kanal yarata olmaydi — buni faqat siz qila olasiz.
        </p>
      ) : (
        <button className="sw-btn" onClick={async () => (await act("/api/studio/telegram/claim")) && onDone()}>
          Kanalni ulash
        </button>
      )}
    </div>
  );
}

function Check({ ok, warn, label, why, children }: { ok: boolean; warn?: boolean; label: string; why?: string; children?: React.ReactNode }) {
  return (
    <li>
      <span className={`sw-dot ${ok ? "ok" : warn ? "warn" : "bad"}`} />
      <div>
        <b>{label}</b>
        {why && <small>{why}</small>}
        {children}
      </div>
    </li>
  );
}

function Stat({ label, v, sub, hot, small, onClick }: { label: string; v: React.ReactNode; sub?: string; hot?: boolean; small?: boolean; onClick?: () => void }) {
  return (
    <div className={`sw-stat ${hot ? "hot" : ""} ${onClick ? "click" : ""}`} onClick={onClick}>
      <b className={small ? "small" : ""}>{v}</b>
      <span>{label}</span>
      {sub && <small>{sub}</small>}
    </div>
  );
}

function StatusPill({ status, live }: { status: string; live?: StudioLive }) {
  const st = live?.status ?? status;
  const [label, cls] = STATUS[st] ?? [st, ""];
  return (
    <span className={`sw-pill ${cls}`}>
      {PILL_ICON[cls] && <Icon path={PILL_ICON[cls]} size={14} />}
      {label}
    </span>
  );
}

function Progress({ v, live, label }: { v: number; live?: StudioLive; label?: string | null }) {
  const p = live?.progress ?? v;
  return (
    <div className="sw-progress">
      <div style={{ width: `${Math.round(p * 100)}%` }} />
      <span>
        {Math.round(p * 100)}% {live?.note ?? label ?? ""}
      </span>
    </div>
  );
}

function VideoRowItem({ v, live, onClick }: { v: Lite; live?: StudioLive; onClick: () => void }) {
  const working = ["receiving", "queued", "analyzing", "editing"].includes(live?.status ?? v.status);
  return (
    <li className="sw-vrow" onClick={onClick}>
      <img src={`/api/studio/videos/${v.id}/file/thumb?v=${encodeURIComponent(v.status)}`} alt="" onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")} />
      <div>
        <b>
          #{v.id} {v.title ?? v.name}
        </b>
        <small>
          {fmt(v.duration)} → {fmt(v.output_duration)} · {v.battles} jang · YouTube: {YT[v.yt_status] ?? v.yt_status}
        </small>
        {working && <Progress v={v.progress} live={live} label={v.note} />}
        {v.status === "failed" && v.error && <small className="err">{v.error}</small>}
      </div>
      <StatusPill status={v.status} live={live} />
    </li>
  );
}

function Header({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <header className="sw-head">
      <div>
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
      <div className="sw-head-actions">{children}</div>
    </header>
  );
}

// ---------------- Video Upload ----------------

type Up = { name: string; size: number; sent: number; speed: number; state: "uploading" | "done" | "error" | "cancelled"; error?: string; id?: number };

function UploadTab() {
  const [ups, setUps] = useState<Up[]>([]);
  const [drag, setDrag] = useState(false);
  const cancel = useRef<Set<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);

  const patch = (name: string, p: Partial<Up>) => setUps((u) => u.map((x) => (x.name === name ? { ...x, ...p } : x)));

  const upload = async (file: File) => {
    if (ups.some((u) => u.name === file.name && u.state === "uploading")) return;
    setUps((u) => [{ name: file.name, size: file.size, sent: 0, speed: 0, state: "uploading" }, ...u.filter((x) => x.name !== file.name)]);
    try {
      const init = await call<{ id: string; chunk: number }>("POST", "/api/studio/upload/init", { name: file.name, size: file.size });
      let off = 0;
      const t0 = performance.now();
      while (off < file.size) {
        if (cancel.current.has(file.name)) {
          cancel.current.delete(file.name);
          patch(file.name, { state: "cancelled" });
          return;
        }
        const blob = file.slice(off, Math.min(file.size, off + init.chunk));
        let tries = 0;
        for (;;) {
          const r = await fetch(`/api/studio/upload/${init.id}?offset=${off}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/octet-stream" }, body: blob });
          const j = await r.json().catch(() => ({}));
          if (r.ok) {
            off = j.received;
            break;
          }
          if (r.status === 409 && typeof j.received === "number") {
            off = j.received;
            break;
          }
          if (++tries > 4) throw new Error(j.error ?? `Xato ${r.status}`);
          await new Promise((res) => setTimeout(res, 1500 * tries));
        }
        patch(file.name, { sent: off, speed: off / ((performance.now() - t0) / 1000) });
      }
      const done = await call<{ id: number }>("POST", `/api/studio/upload/${init.id}/complete`, {});
      patch(file.name, { state: "done", id: done.id, sent: file.size });
      setState((s) => ({ studioTick: s.studioTick + 1 }));
    } catch (e: any) {
      patch(file.name, { state: "error", error: e.message });
    }
  };

  const onFiles = (fl: FileList | null) => {
    for (const f of Array.from(fl ?? [])) {
      if (!f.type.startsWith("video/") && !/\.(mp4|mov|mkv|webm|avi|m4v|3gp)$/i.test(f.name)) {
        alert(`${f.name}: video fayl emas`);
        continue;
      }
      void upload(f);
    }
  };

  return (
    <div className="sw-page">
      <Header title="Video Upload" sub="Gameplay yuklang — tahlil va montaj avtomatik boshlanadi" />
      <div
        className={`sw-drop ${drag ? "drag" : ""}`}
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => (e.preventDefault(), setDrag(false), onFiles(e.dataTransfer.files))}
        onClick={() => input.current?.click()}
      >
        <input ref={input} type="file" accept="video/*,.mkv" multiple hidden onChange={(e) => (onFiles(e.target.files), (e.target.value = ""))} />
        <Icon path={IC.upload} size={34} />
        <b>Stick War: Legacy gameplay'ni shu yerga tashlang</b>
        <span>yoki bosib tanlang · MP4, MOV, MKV, WEBM · 8 GB gacha · bo'lib-bo'lib yuklanadi (uzilsa davom etadi)</span>
      </div>
      {ups.length > 0 && (
        <ul className="sw-list">
          {ups.map((u) => (
            <li key={u.name} className="sw-up">
              <div>
                <b>{u.name}</b>
                <small>
                  {size(u.sent)} / {size(u.size)}
                  {u.state === "uploading" && u.speed > 0 && ` · ${size(u.speed)}/s · ~${fmt((u.size - u.sent) / u.speed)} qoldi`}
                </small>
                <div className="sw-progress">
                  <div style={{ width: `${(u.sent / u.size) * 100}%` }} />
                </div>
                {u.error && <small className="err">{u.error}</small>}
              </div>
              {u.state === "uploading" ? (
                <button className="sw-btn" onClick={() => cancel.current.add(u.name)}>
                  Bekor qilish
                </button>
              ) : u.state === "done" ? (
                <button className="sw-btn primary" onClick={() => go("analysis", u.id)}>
                  #{u.id} — tahlilni kuzatish →
                </button>
              ) : (
                <span className="sw-pill bad">{u.state === "cancelled" ? "Bekor qilindi" : "Xato"}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <section className="sw-card">
        <h3>Telegram orqali</h3>
        <ul className="sw-bullets">
          <li>Studio kanaliga video tashlang — 20 MB gacha bot o'zi oladi, kattasini userbot (TG_SESSION) oladi.</li>
          <li>Botga shaxsiy chatda video yuborsangiz (≤ 20 MB), "🎬 Studio'ga" tugmasi chiqadi.</li>
          <li>Telegram Bot API 20 MB dan katta faylni yuklab olishga ruxsat bermaydi — uzun gameplay uchun shu sahifa eng ishonchli yo'l.</li>
        </ul>
      </section>
    </div>
  );
}

// ---------------- Videoga bog'liq sahifalar ----------------

function VideoPicker({ id, tab }: { id: number | null; tab: Tab }) {
  const { data } = useApi<Lite[]>("/api/studio/videos");
  useEffect(() => {
    if (!id && data?.length) go(tab, data[0].id);
  }, [id, data, tab]);
  return (
    <select className="sw-select" value={id ?? ""} onChange={(e) => go(tab, Number(e.target.value))}>
      {!data?.length && <option value="">Video yo'q</option>}
      {data?.map((v) => (
        <option key={v.id} value={v.id}>
          #{v.id} · {(v.title ?? v.name).slice(0, 60)} · {STATUS[v.status]?.[0] ?? v.status}
        </option>
      ))}
    </select>
  );
}

function VideoTabs({ tab, id }: { tab: Tab; id: number | null }) {
  const { data: v, error, reload } = useApi<Full>(id ? `/api/studio/videos/${id}` : null);
  const live = useLiveReload(id, reload);
  const title = TABS.find((t) => t[0] === tab)![1];
  return (
    <div className="sw-page">
      <Header title={title}>
        <VideoPicker id={id} tab={tab} />
      </Header>
      {/* YouTube ulanishi videoga bog'liq emas — video bo'lmasa ham ulash mumkin bo'lsin */}
      {tab === "youtube" && <YtConnectionBox />}
      {!id ? (
        <p className="empty">
          Hali video yo'q. <button className="sw-link" onClick={() => go("upload")}>Gameplay yuklang →</button>
        </p>
      ) : error ? (
        <p className="err">{error}</p>
      ) : !v || v.id !== id ? (
        <p className="empty">Yuklanmoqda…</p>
      ) : (
        <>
          <VideoBar v={v} live={live} />
          {tab === "analysis" ? (
            <AnalysisTab v={v} />
          ) : tab === "editor" ? (
            <EditorTab v={v} reload={reload} />
          ) : tab === "thumbnail" ? (
            <ThumbTab v={v} />
          ) : (
            <YoutubeTab v={v} reload={reload} />
          )}
        </>
      )}
    </div>
  );
}

function VideoBar({ v, live }: { v: Full; live?: StudioLive }) {
  const st = live?.status ?? v.status;
  const working = ["receiving", "queued", "analyzing", "editing"].includes(st) || v.job_state !== null;
  return (
    <div className="sw-vbar">
      <div>
        <b>
          #{v.id} {v.meta?.title ?? v.name}
        </b>
        <small>
          {v.src_name} · {size(v.src_size)} · {v.width ? `${v.width}×${v.height}` : "—"} · {fmt(v.duration)}
          {v.output_duration ? ` → ${fmt(v.output_duration)} (${size(v.output_size)})` : ""}
        </small>
        {working && <Progress v={v.progress} live={live} label={v.note} />}
        {st === "failed" && v.error && <p className="err">❌ {v.error}</p>}
        {v.warnings.length > 0 && <p className="sw-warn">⚠️ {v.warnings.join(" · ")}</p>}
      </div>
      <div className="sw-head-actions">
        <StatusPill status={v.status} live={live} />
        {working && (
          <button className="sw-btn" onClick={() => act(`/api/studio/videos/${v.id}/cancel`, {}, "Joriy ishni bekor qilasizmi?")}>
            Bekor qilish
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------- Video Analysis ----------------

const KIND: Record<string, [string, string]> = { battle: ["Jang", "#ff6b4a"], idle: ["Kutish", "#5f8fd8"], static: ["Statik", "#3a4256"], hook: ["Hook", "#ffc24a"] };

function Timeline({ v }: { v: Full }) {
  const a = v.analysis!;
  const dur = v.duration ?? 1;
  const segs = (v.plan ?? []).filter((g) => g.kind !== "hook");
  return (
    <svg className="sw-timeline" viewBox={`0 0 1000 120`} preserveAspectRatio="none">
      {segs.map((g, i) => (
        <rect key={i} x={(g.start / dur) * 1000} y={0} width={Math.max(0.5, ((g.end - g.start) / dur) * 1000)} height={120} fill={KIND[g.kind][1]} opacity={g.action === "cut" ? 0.08 : 0.18} />
      ))}
      {a.bins.map((b, i) => (
        <rect key={`b${i}`} x={(i / a.bins.length) * 1000} y={118 - b * 110} width={1000 / a.bins.length + 0.3} height={b * 110 + 2} fill="#ffc24a" opacity={0.85} />
      ))}
      {a.battles.map((b, i) => (
        <line key={`p${i}`} x1={(b.peak / dur) * 1000} x2={(b.peak / dur) * 1000} y1={0} y2={120} stroke="#fff" strokeOpacity={0.5} strokeDasharray="2 3" />
      ))}
    </svg>
  );
}

function AnalysisTab({ v }: { v: Full }) {
  const a = v.analysis;
  if (!a) return <p className="empty">Tahlil hali tayyor emas — jarayon yuqorida ko'rinadi.</p>;
  return (
    <>
      <section className="sw-card">
        <h3>Faollik vaqt chizig'i</h3>
        <Timeline v={v} />
        <div className="sw-axis">
          <span>0:00</span>
          <span>{fmt((v.duration ?? 0) / 2)}</span>
          <span>{fmt(v.duration)}</span>
        </div>
        <div className="sw-legend">
          {Object.entries(KIND).map(([k, [l, c]]) => (
            <span key={k}>
              <i style={{ background: c }} />
              {l}
            </span>
          ))}
          <span>
            <i style={{ background: "#ffc24a" }} />
            Faollik (harakat + ovoz)
          </span>
        </div>
        <div className="sw-stats mini">
          <Stat label="Janglar" v={a.battles.length} sub={fmt(a.battleSec)} />
          <Stat label="Kutish" v={fmt(a.idleSec)} sub="tezlashtiriladi" small />
          <Stat label="Statik (menyu/pauza)" v={fmt(a.staticSec)} sub="kesiladi" small />
          <Stat label="Taxminiy natija" v={fmt(v.outEstimate)} small />
        </div>
        {a.ai?.note && (
          <p className={a.ai.isStickWar === false ? "err" : "note"}>
            🤖 {a.ai.used ? (a.ai.isStickWar === false ? "AI: bu Stick War: Legacy emasga o'xshaydi. " : "AI: Stick War: Legacy. ") : ""}
            {a.ai.note}
          </p>
        )}
        <div className="sw-actions">
          <button className="sw-btn" disabled={Boolean(v.job_state) || !v.hasSource || v.status === "published"} onClick={() => act(`/api/studio/videos/${v.id}/reanalyze`, {}, "Qayta tahlil qilinsinmi? Editor'dagi o'zgarishlar yo'qoladi.")}>
            Qayta tahlil
          </button>
          <button className="sw-btn primary" onClick={() => go("editor", v.id)}>
            Video Editor →
          </button>
        </div>
      </section>

      <div className="sw-grid2">
        <section className="sw-card">
          <h3>Topilgan janglar · {a.battles.length}</h3>
          {a.battles.length === 0 ? (
            <p className="empty">Jang topilmadi — butun video bir xil faollikda.</p>
          ) : (
            <table className="sw-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Vaqt</th>
                  <th>Uzunlik</th>
                  <th>Shiddat</th>
                </tr>
              </thead>
              <tbody>
                {a.battles.map((b, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td>
                      {fmt(b.start)}–{fmt(b.end)}
                    </td>
                    <td>{fmt(b.end - b.start)}</td>
                    <td>
                      <span className="sw-bar">
                        <i style={{ width: `${Math.round(b.intensity * 100)}%` }} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="sw-card">
          <h3>Kadrlar</h3>
          <div className="sw-frames">
            {a.frames.map((f) => (
              <figure key={f.n} title={f.description}>
                <img src={`/api/studio/videos/${v.id}/frame/${f.n}`} alt="" loading="lazy" />
                <figcaption>
                  {fmt(f.t)}
                  {a.ai?.bestFrame === f.n && " · ⭐"}
                  {f.description && <small>{f.description}</small>}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

// ---------------- Video Editor ----------------

function EditorTab({ v, reload }: { v: Full; reload: () => void }) {
  const [plan, setPlan] = useState<Segment[] | null>(v.plan);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!dirty) setPlan(v.plan);
  }, [v.plan, dirty]);
  const est = useMemo(() => (plan ?? []).reduce((t, g) => t + (g.action === "cut" ? 0 : (g.end - g.start) / (g.action === "speed" ? g.speed : 1)), 0), [plan]);
  if (!plan) return <p className="empty">Montaj rejasi tahlildan keyin paydo bo'ladi.</p>;
  const set = (i: number, p: Partial<Segment>) => {
    setPlan((pl) => pl!.map((g, j) => (j === i ? { ...g, ...p, speed: (p.action ?? g.action) === "speed" ? p.speed ?? (g.speed > 1 ? g.speed : 4) : 1 } : g)));
    setDirty(true);
  };
  const save = async (render: boolean) => {
    setBusy(true);
    const r = await act(`/api/studio/videos/${v.id}/plan`, { segments: plan.map((g) => ({ action: g.action, speed: g.speed, label: g.label })), render }, render ? "Saqlab, qayta montaj qilinsinmi? (eski final.mp4 almashtiriladi, qayta tasdiq kerak bo'ladi)" : undefined);
    setBusy(false);
    if (r) {
      setDirty(false);
      reload();
    }
  };
  const locked = Boolean(v.job_state) || v.status === "published";
  return (
    <>
      <div className="sw-grid2 wide-left">
        <section className="sw-card">
          <h3>Tayyor video (16:9)</h3>
          {v.files.final ? (
            <video className="sw-player" controls preload="metadata" src={`/api/studio/videos/${v.id}/file/final?u=${encodeURIComponent(v.updated_at)}`} poster={`/api/studio/videos/${v.id}/file/thumb?u=${encodeURIComponent(v.updated_at)}`} />
          ) : (
            <p className="empty">Hali montaj qilinmagan.</p>
          )}
          {v.meta?.chapters.length ? (
            <ol className="sw-chapters">
              {v.meta.chapters.map((c) => (
                <li key={c.t}>
                  <time>{fmt(c.t)}</time> {c.title}
                </li>
              ))}
            </ol>
          ) : (
            <p className="note">Boblar: YouTube kamida 3 ta, har biri ≥ 10 s bo'lishini talab qiladi — bu videoda boblar yo'q.</p>
          )}
        </section>
        <section className="sw-card">
          <h3>Montaj sozlamalari (shu video)</h3>
          <dl className="sw-kv">
            <dt>Saqlanadi</dt>
            <dd>{plan.filter((g) => g.action !== "cut").length} bo'lak</dd>
            <dt>Kesiladi</dt>
            <dd>{fmt(plan.filter((g) => g.action === "cut").reduce((t, g) => t + g.end - g.start, 0))}</dd>
            <dt>Yakuniy uzunlik</dt>
            <dd>
              <b>{fmt(est)}</b>
            </dd>
            <dt>Montaj vaqti</dt>
            <dd>{v.render_sec ? `${Math.round(v.render_sec / 60)} daq` : "—"}</dd>
          </dl>
          <div className="sw-actions col">
            <button className="sw-btn" disabled={!dirty || busy || locked} onClick={() => save(false)}>
              Saqlash
            </button>
            <button className="sw-btn primary" disabled={busy || locked || !v.hasSource} onClick={() => (dirty ? save(true) : act(`/api/studio/videos/${v.id}/render`, {}, "Qayta montaj qilinsinmi?"))}>
              {v.files.final ? "Saqlash va qayta montaj" : "Montajni boshlash"}
            </button>
            {dirty && (
              <button className="sw-btn" onClick={() => (setPlan(v.plan), setDirty(false))}>
                O'zgarishlarni bekor qilish
              </button>
            )}
            {!v.hasSource && <p className="err">Asl gameplay o'chirilgan — qayta montaj mumkin emas.</p>}
          </div>
        </section>
      </div>
      <section className="sw-card">
        <h3>Bo'laklar · {plan.length}</h3>
        <table className="sw-table sw-plan">
          <thead>
            <tr>
              <th>Tur</th>
              <th>Manbada</th>
              <th>Uzunlik</th>
              <th>Amal</th>
              <th>Tezlik</th>
              <th>Natijada</th>
              <th>Bob nomi</th>
            </tr>
          </thead>
          <tbody>
            {plan.map((g, i) => (
              <tr key={i} className={g.action === "cut" ? "cut" : ""}>
                <td>
                  <span className="sw-kind" style={{ borderColor: KIND[g.kind][1], color: KIND[g.kind][1] }}>
                    {KIND[g.kind][0]}
                  </span>
                </td>
                <td>
                  {fmt(g.start)}–{fmt(g.end)}
                </td>
                <td>{fmt(g.end - g.start)}</td>
                <td>
                  <select value={g.action} disabled={locked} onChange={(e) => set(i, { action: e.target.value as Segment["action"] })}>
                    <option value="keep">Saqlash</option>
                    <option value="speed">Tezlashtirish</option>
                    <option value="cut">Kesish</option>
                  </select>
                </td>
                <td>
                  {g.action === "speed" ? (
                    <select value={g.speed} disabled={locked} onChange={(e) => set(i, { action: "speed", speed: Number(e.target.value) })}>
                      {[1.5, 2, 4, 8].map((s) => (
                        <option key={s} value={s}>
                          x{s}
                        </option>
                      ))}
                    </select>
                  ) : (
                    "—"
                  )}
                </td>
                <td>{g.action === "cut" ? "—" : fmt((g.end - g.start) / (g.action === "speed" ? g.speed : 1))}</td>
                <td>
                  {g.kind === "battle" ? (
                    <input value={g.label ?? ""} placeholder="Avto" disabled={locked} maxLength={60} onChange={(e) => (setPlan((pl) => pl!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x))), setDirty(true))} />
                  ) : (
                    ""
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

// ---------------- Thumbnail Generator ----------------

function ThumbTab({ v }: { v: Full }) {
  const [t, setT] = useState<number | null>(v.thumb_t);
  const [text, setText] = useState(v.meta?.thumbText ?? "");
  useEffect(() => {
    setT(v.thumb_t);
    setText(v.meta?.thumbText ?? "");
  }, [v.id, v.thumb_t, v.meta?.thumbText]);
  if (!v.analysis) return <p className="empty">Thumbnail tahlildan keyin tayyorlanadi.</p>;
  const busy = Boolean(v.job_state);
  return (
    <div className="sw-grid2 wide-left">
      <section className="sw-card">
        <h3>Joriy thumbnail · 1280×720</h3>
        {v.files.thumb ? <img className="sw-thumb" src={`/api/studio/videos/${v.id}/file/thumb?u=${encodeURIComponent(v.updated_at)}`} alt="thumbnail" /> : <p className="empty">Montajdan keyin paydo bo'ladi.</p>}
        <p className="note">{v.files.thumb ? `${size(v.files.thumb)} · YouTube chegarasi 2 MB` : ""}</p>
      </section>
      <section className="sw-card">
        <h3>Sozlash</h3>
        <label className="sw-field">
          Matn (2–4 so'z)
          <input value={text} maxLength={40} onChange={(e) => setText(e.target.value)} />
        </label>
        <label className="sw-field">Kadr: {t !== null ? fmt(t) : "—"}</label>
        <div className="sw-frames pick">
          {v.analysis.frames.map((f) => (
            <figure key={f.n} className={t !== null && Math.abs(f.t - t) < 0.05 ? "on" : ""} onClick={() => setT(f.t)}>
              <img src={`/api/studio/videos/${v.id}/frame/${f.n}`} alt="" loading="lazy" />
              <figcaption>{fmt(f.t)}</figcaption>
            </figure>
          ))}
        </div>
        <div className="sw-actions">
          <button className="sw-btn primary" disabled={busy || !v.hasSource} onClick={() => act(`/api/studio/videos/${v.id}/thumbnail`, { t: t ?? undefined, text })}>
            {busy ? "Ishlanmoqda…" : "Thumbnail yaratish"}
          </button>
        </div>
        {v.yt_id && <p className="note">YouTube'dagi videoga ham avtomatik qo'yiladi.</p>}
      </section>
    </div>
  );
}

// ---------------- YouTube Manager ----------------

function YoutubeTab({ v, reload }: { v: Full; reload: () => void }) {
  const { data: yt } = useApi<Overview["youtube"]>("/api/studio/youtube");
  const live = useStore((s) => s.studioLive[v.id]);
  const [title, setTitle] = useState(v.meta?.title ?? "");
  const [desc, setDesc] = useState("");
  const [tags, setTags] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    setTitle(v.meta?.title ?? "");
    setDesc((v.meta?.description ?? "").split(/\n\n(?:Boblar|Chapters|Главы):\n/)[0].replace(/\n*#\w+(\s+#\w+)*\s*$/, "").trim());
    setTags((v.meta?.tags ?? []).join(", "));
  }, [v.id, v.meta]);
  const ytProgress = live?.yt_progress ?? v.yt_progress;

  const saveMeta = async () => {
    const r = await act(`/api/studio/videos/${v.id}/meta`, { title, description: desc, tags: tags.split(",").map((t) => t.trim()).filter(Boolean) });
    if (r) {
      setSaved(v.yt_id ? "Saqlandi. YouTube'dagi videoga qo'llash uchun «YouTube'ga yuborish» ni bosing." : "Saqlandi");
      reload();
    }
  };

  return (
    <>
      <div className="sw-grid2 wide-left">
        <section className="sw-card">
          <h3>Title, description, teglar</h3>
          {!v.meta ? (
            <p className="empty">Tahlildan keyin AI yozadi.</p>
          ) : (
            <>
              <label className="sw-field">
                Title <small>{title.length}/100</small>
                <input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="sw-field">
                Description (boblar avtomatik qo'shiladi)
                <textarea rows={6} value={desc} onChange={(e) => setDesc(e.target.value)} />
              </label>
              <label className="sw-field">
                Teglar (vergul bilan)
                <input value={tags} onChange={(e) => setTags(e.target.value)} />
              </label>
              {v.meta.chapters.length > 0 && (
                <ol className="sw-chapters">
                  {v.meta.chapters.map((c) => (
                    <li key={c.t}>
                      <time>{fmt(c.t)}</time> {c.title}
                    </li>
                  ))}
                </ol>
              )}
              <div className="sw-actions">
                <button className="sw-btn" onClick={saveMeta}>
                  Saqlash
                </button>
                {v.yt_id && (
                  <button className="sw-btn" onClick={async () => (await act(`/api/studio/videos/${v.id}/yt-sync`)) && setSaved("YouTube'da yangilandi")}>
                    YouTube'ga yuborish
                  </button>
                )}
              </div>
              {saved && <p className="note">{saved}</p>}
            </>
          )}
        </section>

        <section className="sw-card">
          <h3>Nashr</h3>
          {v.files.thumb > 0 && <img className="sw-thumb" src={`/api/studio/videos/${v.id}/file/thumb?u=${encodeURIComponent(v.updated_at)}`} alt="" />}
          <dl className="sw-kv">
            <dt>Holat</dt>
            <dd>
              <StatusPill status={v.status} live={live} />
            </dd>
            <dt>YouTube</dt>
            <dd>
              {YT[v.yt_status] ?? v.yt_status}
              {v.yt_id && (
                <>
                  {" · "}
                  <a href={`https://youtu.be/${v.yt_id}`} target="_blank" rel="noreferrer noopener">
                    youtu.be/{v.yt_id}
                  </a>
                </>
              )}
            </dd>
            <dt>Tasdiq</dt>
            <dd>{v.approved_at ? new Date(v.approved_at).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent" }) : "yo'q"}</dd>
          </dl>
          {v.yt_status === "uploading" && (
            <div className="sw-progress">
              <div style={{ width: `${Math.round(ytProgress * 100)}%` }} />
              <span>YouTube: {Math.round(ytProgress * 100)}%</span>
            </div>
          )}
          {v.yt_error && <p className={v.yt_status === "locked" || v.yt_status === "failed" ? "err" : "sw-warn"}>{v.yt_error}</p>}
          <div className="sw-actions col">
            {!v.yt_id && v.yt_status !== "uploading" && (
              <button className="sw-btn" disabled={!yt?.channel || !v.files.final || Boolean(v.job_state)} onClick={() => act(`/api/studio/videos/${v.id}/upload`)}>
                YouTube'ga PRIVATE yuklash
              </button>
            )}
            {(v.status === "ready" || v.status === "approved") && (
              <>
                <button
                  className="sw-btn success"
                  disabled={v.status === "approved" && Boolean(v.approved_at) && v.yt_status !== "private"}
                  onClick={async () => {
                    const r = await act(`/api/studio/videos/${v.id}/approve`, {}, "Tasdiqlaysizmi? Video YouTube'da PUBLIC (ommaga ochiq) bo'ladi.");
                    if (r?.message) alert(r.message);
                  }}
                >
                  <Icon path={IC.check} size={17} /> Tasdiqlash — Public
                </button>
                <button className="sw-btn" onClick={() => act(`/api/studio/videos/${v.id}/private`)}>
                  <Icon path={IC.x} size={16} /> Private qolsin
                </button>
              </>
            )}
            {v.yt_id && (
              <button className="sw-btn" onClick={async () => {
                const r = await act(`/api/studio/videos/${v.id}/yt-refresh`);
                if (r?.status) alert(`YouTube: ${r.status.privacy} · upload: ${r.status.upload}${r.status.processing ? ` · processing: ${r.status.processing}` : ""}${r.status.rejection ? ` · rad: ${r.status.rejection}` : ""}`);
              }}>
                YouTube holatini tekshirish
              </button>
            )}
            {v.files.final > 0 && (
              <a className="sw-btn" href={`/api/studio/videos/${v.id}/file/final?dl=1`}>
                <Icon path={IC.download} size={17} /> final.mp4 ({size(v.files.final)})
              </a>
            )}
          </div>
          <p className="note">Video faqat siz tasdiqlagandan keyin public bo'ladi. Tasdiq Telegram'dagi tugma orqali ham beriladi.</p>
        </section>
      </div>
    </>
  );
}

function YtConnectionBox() {
  const { data, reload } = useApi<Overview["youtube"]>("/api/studio/youtube");
  return <YtConnection yt={data} onChange={reload} />;
}

function YtConnection({ yt, onChange }: { yt: Overview["youtube"] | null; onChange: () => void }) {
  if (!yt) return null;
  if (yt.channel)
    return (
      <div className="sw-banner ok">
        <Icon path={IC.youtube} size={18} /> YouTube ulangan: <b>{yt.channel.title}</b>
        <button className="sw-btn" onClick={async () => (await act("/api/studio/youtube/disconnect", {}, "YouTube ulanishini uzasizmi? (ruxsat Google'da ham bekor qilinadi)")) && onChange()}>
          Uzish
        </button>
      </div>
    );
  return (
    <div className="sw-banner">
      {yt.configured ? (
        <>
          <Icon path={IC.youtube} size={18} /> YouTube kanal ulanmagan.
          <button
            className="sw-btn primary"
            onClick={async () => {
              const r = await act("/api/studio/youtube/connect");
              if (r?.url) location.href = r.url;
            }}
          >
            Google bilan ulash
          </button>
          <small>Redirect URI: {yt.redirectUri}</small>
        </>
      ) : (
        <>
          <Icon path={IC.youtube} size={18} /> YouTube sozlanmagan. Railway Variables'ga qo'shing: <b>{yt.missing.join(", ")}</b>. Batafsil: README → «Stick War Video Studio».
        </>
      )}
    </div>
  );
}

// ---------------- Video Archive ----------------

function ArchiveTab() {
  const { data, error, reload } = useApi<Lite[]>("/api/studio/videos");
  const live = useStore((s) => s.studioLive);
  if (error) return <p className="err">{error}</p>;
  if (!data) return <p className="empty">Yuklanmoqda…</p>;
  const del = async (id: number, what: "source" | "all") => {
    const r = await act(
      `/api/studio/videos/${id}/delete`,
      { what },
      what === "source" ? "Asl gameplay o'chirilsinmi? (qayta montaj qilib bo'lmaydi; tayyor video qoladi)" : "Video arxivdan BUTUNLAY o'chirilsinmi? (YouTube'dagi video o'chmaydi)"
    );
    if (r?.note) alert(r.note);
    if (r) reload();
  };
  return (
    <div className="sw-page">
      <Header title="Video Archive" sub="Har bir video alohida papkada: asl gameplay, final.mp4, thumbnail, meta.json" />
      {data.length === 0 ? (
        <p className="empty">Arxiv bo'sh.</p>
      ) : (
        <section className="sw-card">
          <table className="sw-table sw-archive">
            <thead>
              <tr>
                <th></th>
                <th>Video</th>
                <th>Holat</th>
                <th>Gameplay</th>
                <th>Tayyor</th>
                <th>YouTube</th>
                <th>Fayllar</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.map((v) => (
                <tr key={v.id}>
                  <td>
                    <img src={`/api/studio/videos/${v.id}/file/thumb?v=${encodeURIComponent(v.status)}`} alt="" onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")} />
                  </td>
                  <td>
                    <button className="sw-link" onClick={() => go("youtube", v.id)}>
                      #{v.id} {v.title ?? v.name}
                    </button>
                    <small>{new Date(v.created_at).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent" })}</small>
                  </td>
                  <td>
                    <StatusPill status={v.status} live={live[v.id]} />
                  </td>
                  <td>
                    {fmt(v.duration)}
                    <small>{size(v.src_size)}</small>
                  </td>
                  <td>
                    {fmt(v.output_duration)}
                    <small>{size(v.output_size)}</small>
                  </td>
                  <td>
                    {v.yt_id ? (
                      <a href={`https://youtu.be/${v.yt_id}`} target="_blank" rel="noreferrer noopener">
                        {YT[v.yt_status]}
                      </a>
                    ) : (
                      YT[v.yt_status]
                    )}
                  </td>
                  <td className="sw-dl">
                    {v.output_size ? <a href={`/api/studio/videos/${v.id}/file/final?dl=1`}>final</a> : null}
                    {v.output_size ? <a href={`/api/studio/videos/${v.id}/file/thumb?dl=1`}>thumb</a> : null}
                    <a href={`/api/studio/videos/${v.id}/file/source?dl=1`}>asl</a>
                  </td>
                  <td className="sw-dl">
                    <button className="sw-link" disabled={Boolean(v.job_state)} onClick={() => del(v.id, "source")}>
                      aslini o'chirish
                    </button>
                    <button className="sw-link danger" disabled={Boolean(v.job_state)} onClick={() => del(v.id, "all")}>
                      o'chirish
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

// ---------------- Settings ----------------

type Settings = {
  resolution: "1080p" | "720p";
  fit: "blur" | "crop";
  preset: "veryfast" | "faster" | "medium";
  crf: number;
  idleMode: "speed" | "cut";
  idleSpeed: 2 | 4 | 8;
  idleMaxOutSec: number;
  idleKeepSec: number;
  minBattleSec: number;
  speedBadge: boolean;
  hookIntro: boolean;
  loudness: number;
  denoise: boolean;
  autoUpload: boolean;
  language: "uz" | "en" | "ru";
  defaultTags: string[];
  descriptionFooter: string;
  keepSource: boolean;
};

function SettingsTab() {
  const { data, error, setData } = useApi<Settings>("/api/studio/settings");
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => setS(data), [data]);
  if (error) return <p className="err">{error}</p>;
  if (!s) return <p className="empty">Yuklanmoqda…</p>;
  const up = <K extends keyof Settings>(k: K, v: Settings[K]) => (setS({ ...s, [k]: v }), setMsg(null));
  const save = async () => {
    const r = await act("/api/studio/settings", s);
    if (r) {
      setData(r);
      setMsg("✅ Saqlandi — keyingi videolarga qo'llanadi (mavjudlarini Editor'da qayta montaj qiling).");
    }
  };
  const sel = <K extends keyof Settings>(k: K, opts: [Settings[K], string][]) => (
    <select value={String(s[k])} onChange={(e) => up(k, opts.find((o) => String(o[0]) === e.target.value)![0])}>
      {opts.map(([v, l]) => (
        <option key={String(v)} value={String(v)}>
          {l}
        </option>
      ))}
    </select>
  );
  const num = (k: keyof Settings, min: number, max: number, step = 1) => (
    <input type="number" min={min} max={max} step={step} value={s[k] as number} onChange={(e) => up(k, Number(e.target.value) as any)} />
  );
  const bool = (k: keyof Settings) => <input type="checkbox" checked={s[k] as boolean} onChange={(e) => up(k, e.target.checked as any)} />;
  return (
    <div className="sw-page">
      <Header title="Settings" sub="Barcha yangi videolar uchun standart sozlamalar">
        <button className="sw-btn primary" onClick={save}>
          Saqlash
        </button>
      </Header>
      {msg && <p className="note">{msg}</p>}
      <div className="sw-grid2">
        <section className="sw-card sw-form">
          <h3>Video</h3>
          <label>Yakuniy o'lcham (faqat 16:9){sel("resolution", [["1080p", "1920×1080"], ["720p", "1280×720"]])}</label>
          <label>16:9 bo'lmagan manba{sel("fit", [["blur", "Xira fon bilan to'ldirish (UI kesilmaydi)"], ["crop", "Chetlarini kesish"]])}</label>
          <label>Kodlash tezligi{sel("preset", [["veryfast", "Tez"], ["faster", "O'rtacha"], ["medium", "Sekin, sifatliroq"]])}</label>
          <label>Sifat (CRF, kichik — sifatli){num("crf", 16, 30)}</label>
          <label className="row">{bool("hookIntro")} Boshida eng zo'r jangdan 8 s «hook»</label>
          <label className="row">{bool("speedBadge")} Tezlashtirilgan qismda «▶▶ x4» belgisi</label>
        </section>
        <section className="sw-card sw-form">
          <h3>Montaj qoidalari</h3>
          <label>Kutish qismlari{sel("idleMode", [["speed", "Tezlashtirish"], ["cut", "Kesish (jangdan oldingi 2 s qoladi)"]])}</label>
          <label>Tezlik{sel("idleSpeed", [[2, "x2"], [4, "x4"], [8, "x8"]])}</label>
          <label>Bitta kutish natijada ko'pi bilan (s){num("idleMaxOutSec", 2, 30)}</label>
          <label>Shundan qisqa kutish o'zgarmaydi (s){num("idleKeepSec", 0, 15)}</label>
          <label>Minimal jang uzunligi (s){num("minBattleSec", 2, 30)}</label>
        </section>
        <section className="sw-card sw-form">
          <h3>Ovoz</h3>
          <label>Balandlik (LUFS, YouTube ≈ −14){num("loudness", -24, -9)}</label>
          <label className="row">{bool("denoise")} Shovqinni kamaytirish</label>
        </section>
        <section className="sw-card sw-form">
          <h3>YouTube va matn</h3>
          <label>Title / description tili{sel("language", [["en", "English (tavsiya — YouTube)"], ["uz", "O'zbek"], ["ru", "Русский"]])}</label>
          <label className="row">{bool("autoUpload")} Tayyor bo'lgach YouTube'ga avtomatik PRIVATE yuklash</label>
          <label>
            Doimiy teglar (vergul bilan)
            <input value={s.defaultTags.join(", ")} onChange={(e) => up("defaultTags", e.target.value.split(",").map((t) => t.trim()).filter(Boolean))} />
          </label>
          <label>
            Description oxiri (havolalar, ijtimoiy tarmoqlar)
            <textarea rows={3} value={s.descriptionFooter} onChange={(e) => up("descriptionFooter", e.target.value)} />
          </label>
          <label className="row">{bool("keepSource")} Asl gameplay'ni public bo'lgandan keyin ham saqlash</label>
        </section>
      </div>
    </div>
  );
}

