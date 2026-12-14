import { useEffect, useRef, useState } from "react";

/**
 * ARES kirish sahifasi (Neural Universe uslubi).
 * Kirish: Telegram'ga keladigan 6 xonali kod (/auth/code/request → /auth/code) yoki botdagi /kod, /dashboard.
 * Fondagi tolalar, sayyora va halqalar — sahifa bezagi (ma'lumot yoki faoliyat sifatida ko'rsatilmaydi).
 */

const P = {
  play: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM10 8.5v7l6-3.5z",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
  chart: "M5 20v-6M10 20V9M15 20v-9M20 20V5",
  flask: "M9 3h6M10 3v6L4.5 18.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 14h9",
  plane: "M21.5 3.5 2.8 10.7c-1 .4-1 1.8.1 2.1l4.6 1.4 1.8 5.6c.2.7 1.1.9 1.6.4l2.6-2.4 4.7 3.5c.6.4 1.4.1 1.6-.6L23 4.9c.2-1-.6-1.8-1.5-1.4zM9.6 14.6l8.9-7.4",
  monitor: "M3 4h18v12H3zM8 20h8M12 16v4",
  db: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5",
  shield: "M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5zM9 12l2 2 4-4",
  refresh: "M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4",
  arrow: "M4 12h16M14 6l6 6-6 6",
  check: "M5 12.5l4.5 4.5L19 7.5",
  x: "M6 6l12 12M18 6L6 18",
};
const Ico = ({ d, s = 20 }: { d: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

/** Kartochka atrofidagi modullar — ARES'ning haqiqiy agentlari */
const TAGS: { name: string; d: string; x: number; y: number }[] = [
  { name: "Stick War Video Studio", d: P.play, x: 50, y: 5.5 },
  { name: "Developer AI", d: P.code, x: 27.5, y: 14 },
  { name: "Business AI", d: P.chart, x: 72.5, y: 14 },
  { name: "Telegram AI", d: P.plane, x: 15.5, y: 33.5 },
  { name: "Research AI", d: P.flask, x: 84.5, y: 33.5 },
  { name: "Computer AI", d: P.monitor, x: 16, y: 58.5 },
  { name: "Memory AI", d: P.db, x: 84, y: 58.5 },
  { name: "Secretary AI", d: P.user, x: 23.5, y: 85 },
  { name: "Security AI", d: P.shield, x: 76.5, y: 85 },
];

/** Fon tolalari — markaziy panel chetlaridan tarqaladigan shoxlangan tolalar (urug'li tasodif: har safar bir xil rasm) */
function fibers(seed = 11) {
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out: { d: string; w: number; o: number; gold: boolean }[] = [];
  const grow = (x: number, y: number, ang: number, len: number, w: number, depth: number, gold: boolean) => {
    const x1 = x + Math.cos(ang) * len, y1 = y + Math.sin(ang) * len;
    const bend = (r() - 0.5) * 0.9;
    const cx = x + Math.cos(ang + bend) * len * 0.5, cy = y + Math.sin(ang + bend) * len * 0.5;
    out.push({ d: `M${x.toFixed(1)},${y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`, w, o: Math.min(0.8, 0.3 + w * 0.3), gold });
    if (depth <= 0) return;
    const n = 1 + Math.floor(r() * 2.2);
    for (let i = 0; i < n; i++) grow(x1, y1, ang + (r() - 0.5) * 1.1, len * (0.45 + r() * 0.35), w * 0.62, depth - 1, gold && r() < 0.8);
  };
  for (let i = 0; i < 26; i++) {
    const side = i % 2 ? 1 : -1;
    const y = 120 + r() * 760;
    const x = 800 + side * (275 + r() * 30);
    const ang = (side > 0 ? 0 : Math.PI) + (r() - 0.5) * 1.6 - (y < 500 ? side * 0.35 : -side * 0.15);
    grow(x, y, ang, 140 + r() * 200, 0.9 + r() * 1.1, 3, r() < 0.18);
  }
  for (let i = 0; i < 6; i++) grow(800 + (r() - 0.5) * 300, 40 + r() * 40, -Math.PI / 2 + (r() - 0.5) * 1.4, 120 + r() * 120, 1.4, 2, r() < 0.3);
  return out;
}
const FIBERS = fibers();

export function LoginScreen() {
  const [digits, setDigits] = useState<string[]>(Array(6).fill(""));
  const [status, setStatus] = useState<{ t: string; kind: "ok" | "bad" | "info" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [left, setLeft] = useState(0);
  const [shake, setShake] = useState(0);
  const [done, setDone] = useState(false);
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const code = digits.join("");

  useEffect(() => {
    if (left <= 0) return;
    const t = window.setTimeout(() => setLeft((x) => x - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  const post = async (path: string, body: object) => {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? `Xato (${r.status})`);
    return j;
  };

  const request = async () => {
    if (busy || left > 0) return;
    setBusy(true);
    setStatus(null);
    try {
      await post("/auth/code/request", {});
      setSent(true);
      setLeft(60);
      setStatus({ t: "Kod Telegram'ingizga yuborildi. 5 daqiqa amal qiladi.", kind: "ok" });
      refs.current[0]?.focus();
    } catch (e: any) {
      setStatus({ t: e.message, kind: "bad" });
      if (/1 daqiqa/.test(e.message)) setLeft(60);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (c = code) => {
    if (c.length !== 6 || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await post("/auth/code", { code: c });
      setDone(true);
      setStatus({ t: "Kod to'g'ri — ARES ochilmoqda…", kind: "ok" });
      setTimeout(() => location.reload(), 650);
    } catch (e: any) {
      setStatus({ t: e.message, kind: "bad" });
      setDigits(Array(6).fill(""));
      setShake((x) => x + 1);
      setBusy(false);
      setTimeout(() => refs.current[0]?.focus(), 30);
    }
  };

  const fill = (start: number, text: string) => {
    const v = text.replace(/\D/g, "");
    if (!v) return;
    const next = [...digits];
    let i = start;
    for (const ch of v) {
      if (i > 5) break;
      next[i++] = ch;
    }
    setDigits(next);
    refs.current[Math.min(i, 5)]?.focus();
    const joined = next.join("");
    if (joined.length === 6 && !next.includes("")) void submit(joined);
  };

  const fmt = (s: number) => `00:${String(s).padStart(2, "0")}`;

  return (
    <div className="lg">
      {/* Fon: neyron tolalar, oltin yoylar, sayyora ufqi */}
      <svg className="lg-fibers" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden>
        <defs>
          <radialGradient id="lgCore" cx="50%" cy="38%" r="40%">
            <stop offset="0" stopColor="#2f8cff" stopOpacity=".35" />
            <stop offset="1" stopColor="#2f8cff" stopOpacity="0" />
          </radialGradient>
          <filter id="lgGlow">
            <feGaussianBlur stdDeviation="2.2" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <rect width="1600" height="1000" fill="url(#lgCore)" />
        <g filter="url(#lgGlow)" fill="none" strokeLinecap="round">
          {FIBERS.map((f, i) => (
            <path key={i} d={f.d} stroke={f.gold ? "#ffb347" : "#3aa0ff"} strokeWidth={f.w} strokeOpacity={f.o} />
          ))}
        </g>
        <ellipse cx="800" cy="470" rx="510" ry="440" fill="none" stroke="#ffb347" strokeOpacity=".28" strokeWidth="1.4" strokeDasharray="2 10 60 14" />
        <ellipse cx="800" cy="470" rx="470" ry="410" fill="none" stroke="#5ab8ff" strokeOpacity=".16" strokeWidth="1" />
      </svg>
      <div className="lg-planet" aria-hidden />

      {/* Modul teglari */}
      <div className="lg-tags" aria-hidden>
        {TAGS.map((t) => (
          <div key={t.name} className="lg-tag" style={{ left: `${t.x}%`, top: `${t.y}%` }}>
            <Ico d={t.d} s={18} />
            <span>{t.name}</span>
            <i />
          </div>
        ))}
      </div>

      <div className="lg-stack">
          <div className="lg-logo" aria-hidden>
            <div className="lg-ring" />
            <svg viewBox="0 0 120 110" className="lg-a">
              <defs>
                <linearGradient id="lgA1" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#d9f2ff" />
                    <stop offset=".45" stopColor="#5fb8ff" />
                    <stop offset="1" stopColor="#1650c8" />
                </linearGradient>
                <linearGradient id="lgA2" x1="1" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#8fd3ff" />
                    <stop offset="1" stopColor="#0d2f86" />
                </linearGradient>
              </defs>
              <path d="M60 4 L114 104 L84 104 L60 58 Z" fill="url(#lgA2)" />
              <path d="M60 4 L6 104 L36 104 L60 58 Z" fill="url(#lgA1)" />
              <path d="M60 58 L84 104 L60 90 L36 104 Z" fill="#0a1f5c" opacity=".85" />
              <path d="M60 4 L114 104 H6 Z" fill="none" stroke="#bfe6ff" strokeOpacity=".7" strokeWidth="1.2" />
            </svg>
          </div>
      <main className={`lg-card ${done ? "done" : ""}`}>
        <svg className="lg-frame" viewBox="0 0 640 640" preserveAspectRatio="none" aria-hidden>
          <path className="f1" d="M40 2 H600 L638 40 V600 L600 638 H40 L2 600 V40 Z" vectorEffect="non-scaling-stroke" />
          <path className="f2" d="M22 70 V30 L30 22 H80 M560 22 H610 L618 30 V70 M618 570 V610 L610 618 H560 M80 618 H30 L22 610 V570" vectorEffect="non-scaling-stroke" />
        </svg>

        <h1 className="lg-title">ARES</h1>
        <div className="lg-sub">
          <i />
          <span>Neural Universe</span>
          <i />
        </div>

        <p className="lg-lead">Kirish uchun Telegram'dan kod kiriting</p>

        <form
          className="lg-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="lg-otp" key={shake} data-shake={shake > 0 || undefined} role="group" aria-label="6 xonali kirish kodi">
            {digits.map((d, i) => (
              <input
                key={i}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                className={d ? "on" : ""}
                inputMode="numeric"
                autoComplete={i === 0 ? "one-time-code" : "off"}
                maxLength={6}
                value={d}
                disabled={busy && !done}
                autoFocus={i === 0}
                aria-label={`${i + 1}-raqam`}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "");
                  if (!v) {
                    const n = [...digits];
                    n[i] = "";
                    setDigits(n);
                    return;
                  }
                  fill(i, v.length > 1 ? v : v);
                }}
                onPaste={(e) => {
                  e.preventDefault();
                  fill(0, e.clipboardData.getData("text"));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Backspace" && !digits[i] && i > 0) {
                    const n = [...digits];
                    n[i - 1] = "";
                    setDigits(n);
                    refs.current[i - 1]?.focus();
                  } else if (e.key === "ArrowLeft" && i > 0) refs.current[i - 1]?.focus();
                  else if (e.key === "ArrowRight" && i < 5) refs.current[i + 1]?.focus();
                }}
                onFocus={(e) => e.target.select()}
              />
            ))}
          </div>

          <button type="submit" className="lg-btn primary" disabled={busy || code.length !== 6 || digits.includes("")}>
            <Ico d={P.plane} s={22} />
            <b>{done ? "Kirilmoqda…" : busy ? "Tekshirilmoqda…" : "Kirish"}</b>
            {busy ? <span className="lg-spin" /> : <Ico d={P.arrow} s={22} />}
          </button>
        </form>

        <button type="button" className="lg-btn ghost" onClick={request} disabled={busy || left > 0}>
          <Ico d={P.refresh} s={20} />
          <b>{sent ? "Kodni qayta yuborish" : "Telegram'ga kod yuborish"}</b>
          {left > 0 && <em>({fmt(left)})</em>}
        </button>

        <div className={`lg-note ${status?.kind ?? "info"}`} role="status" aria-live="polite">
          <span className="ic">
            <Ico d={status?.kind === "bad" ? P.x : P.shield} s={22} />
          </span>
          <div>
            <p>{status ? status.t : "Kod faqat egasining Telegram chatiga keladi."}</p>
            <small>
              <b>/kod</b> — botdan kod olish · <b>/dashboard</b> — bir martalik havola
            </small>
          </div>
        </div>
      </main>
      </div>
    </div>
  );
}
