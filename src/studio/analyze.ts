/**
 * Gameplay tahlili (haqiqiy signal, taxmin emas):
 *  1) harakat — har 0.5 s da qo'shni kadrlar farqi (ffmpeg tblend + signalstats YAVG)
 *  2) ovoz — har 0.5 s dagi RMS daraja (astats)
 *  3) faollik = 0.65·harakat + 0.35·ovoz (normallangan, 2.5 s silliqlangan)
 *  4) janglar — histerezisli chegara (kirish p70, chiqish p45), yaqinlari birlashtiriladi
 *  5) statik ekran (menyu, pauza, yuklanish) — harakat deyarli 0 va 5 s dan uzun
 * Stick War: Legacy'da jang = ko'p birlik harakati + qilich/o'q ovozlari, kutish = konchilar va yurish.
 */
import fs from "node:fs";
import path from "node:path";
import { ff, filterPath } from "./ffmpeg.js";
import type { Analysis, Segment } from "./store.js";
import type { StudioSettings } from "./config.js";

const BIN = 0.5;

function parseMeta(file: string, key: string): Map<number, number> {
  const out = new Map<number, number>();
  if (!fs.existsSync(file)) return out;
  let t: number | null = null;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const pm = line.match(/pts_time:([\d.]+)/);
    if (pm) {
      t = Number(pm[1]);
      continue;
    }
    if (t !== null && line.startsWith(key + "=")) {
      const raw = line.slice(key.length + 1).trim();
      const v = raw === "-inf" || raw === "inf" || raw === "nan" ? -120 : Number(raw);
      out.set(Math.round(t / BIN), Number.isFinite(v) ? v : -120);
      t = null;
    }
  }
  return out;
}

const quantile = (arr: number[], q: number) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
};
const normalize = (arr: number[]) => {
  const lo = quantile(arr, 0.1);
  const hi = quantile(arr, 0.95);
  const span = hi - lo || 1;
  return arr.map((v) => Math.min(1, Math.max(0, (v - lo) / span)));
};
const smoothArr = (arr: number[], w: number) =>
  arr.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let j = Math.max(0, i - w); j <= Math.min(arr.length - 1, i + w); j++) (s += arr[j]), n++;
    return s / n;
  });

/** Harakat va ovoz signallarini bitta dekodlashda olish. */
export async function extractSignals(src: string, dir: string, duration: number, hasAudio: boolean, onProgress: (p: number) => void, signal?: AbortSignal) {
  const vf = path.join(dir, "motion.txt");
  const af = path.join(dir, "audio.txt");
  fs.rmSync(vf, { force: true });
  fs.rmSync(af, { force: true });
  const fc = [
    `[0:v:0]fps=${1 / BIN},scale=160:90:flags=fast_bilinear,format=gray,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file='${filterPath(vf)}'[v]`,
  ];
  if (hasAudio)
    fc.push(
      `[0:a:0]aresample=8000,asetnsamples=n=${8000 * BIN}:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file='${filterPath(af)}'[a]`
    );
  await ff(
    ["-i", src, "-filter_complex", fc.join(";"), "-map", "[v]", "-f", "null", "-", ...(hasAudio ? ["-map", "[a]", "-f", "null", "-"] : [])],
    { onProgress: (s) => onProgress(Math.min(1, s / duration)), signal }
  );
  const n = Math.max(1, Math.ceil(duration / BIN));
  const mm = parseMeta(vf, "lavfi.signalstats.YAVG");
  const am = hasAudio ? parseMeta(af, "lavfi.astats.Overall.RMS_level") : null;
  const motion: number[] = [];
  const audio: number[] | null = am ? [] : null;
  let lastM = 0;
  let lastA = -120;
  for (let i = 0; i < n; i++) {
    lastM = mm.get(i) ?? lastM;
    motion.push(lastM);
    if (am && audio) {
      lastA = am.get(i) ?? lastA;
      audio.push(lastA);
    }
  }
  return { motion, audio };
}

/** Signallardan janglar, kutishlar va statik qismlar. */
export function segmentSignals(motion: number[], audio: number[] | null, duration: number, s: StudioSettings) {
  const mN = normalize(motion);
  const aN = audio ? normalize(audio) : null;
  const raw = mN.map((m, i) => (aN ? 0.65 * m + 0.35 * aN[i] : m));
  const score = smoothArr(raw, 2);
  const n = score.length;

  // Statik: kadr deyarli o'zgarmaydi (menyu/pauza/yuklanish), 5 s dan uzun.
  // Chegara juda past: sekin kutish (konchilar yurishi) statik emas — u tezlashtiriladi, kesilmaydi.
  const staticThr = 0.05;
  const isStatic = new Array(n).fill(false);
  for (let i = 0; i < n; ) {
    if (motion[i] < staticThr) {
      let j = i;
      while (j < n && motion[j] < staticThr) j++;
      if ((j - i) * BIN >= 5) for (let k = i; k < j; k++) isStatic[k] = true;
      i = j;
    } else i++;
  }

  // Histerezis: kirish/chiqish chegaralari
  const live = score.filter((_, i) => !isStatic[i]);
  // Chegara yuqoridan cheklangan: video deyarli butunlay jangdan iborat bo'lsa ham kuchli faollik jang bo'lib qoladi
  const hi = Math.min(0.55, Math.max(0.3, quantile(live, 0.7)));
  const lo = Math.min(0.35, Math.max(0.18, quantile(live, 0.45)));
  let battles: { a: number; b: number }[] = [];
  let inB = false;
  let start = 0;
  let below = 0;
  for (let i = 0; i < n; i++) {
    const v = isStatic[i] ? 0 : score[i];
    if (!inB && v >= hi) {
      inB = true;
      start = i;
      below = 0;
    } else if (inB) {
      if (v < lo) below++;
      else below = 0;
      if (below * BIN >= 3) {
        battles.push({ a: start, b: i - below + 1 });
        inB = false;
      }
    }
  }
  if (inB) battles.push({ a: start, b: n });

  // Yaqin janglarni birlashtirish (≤ 4 s oraliq), qisqalarini tashlash, chetlariga zaxira
  const merged: { a: number; b: number }[] = [];
  for (const b of battles) {
    const last = merged[merged.length - 1];
    if (last && (b.a - last.b) * BIN <= 4) last.b = b.b;
    else merged.push({ ...b });
  }
  battles = merged.filter((b) => (b.b - b.a) * BIN >= s.minBattleSec);
  const padA = Math.round(2 / BIN);
  const padB = Math.round(1.5 / BIN);
  // zaxira statik ekranga (menyu, pauza, g'alaba oynasi) kirmasin — aks holda montajda qora/menyu kadrlari qoladi
  battles = battles.map((b) => {
    let a = b.a;
    while (a > Math.max(0, b.a - padA) && !isStatic[a - 1]) a--;
    let e = b.b;
    while (e < Math.min(n, b.b + padB) && !isStatic[e]) e++;
    return { a, b: e };
  });
  // pad'dan keyin ustma-ust tushganlarini birlashtirish
  const fin: { a: number; b: number }[] = [];
  for (const b of battles) {
    const last = fin[fin.length - 1];
    if (last && b.a <= last.b) last.b = Math.max(last.b, b.b);
    else fin.push({ ...b });
  }

  const battleList = fin.map((b) => {
    let peak = b.a;
    let sum = 0;
    for (let i = b.a; i < b.b; i++) {
      sum += score[i];
      if (score[i] > score[peak]) peak = i;
    }
    return { start: b.a * BIN, end: Math.min(duration, b.b * BIN), intensity: sum / Math.max(1, b.b - b.a), peak: peak * BIN };
  });

  // Vaqt chizig'ini bo'laklarga ajratish
  const segs: Segment[] = [];
  const pushSeg = (a: number, b: number, kind: Segment["kind"], intensity: number) => {
    if (b - a < 0.25) return;
    segs.push({ start: round(a), end: round(Math.min(b, duration)), kind, action: "keep", speed: 1, intensity: round(intensity) });
  };
  let cursor = 0;
  const gap = (a: number, b: number) => {
    // a..b oralig'ida statik va kutish qismlarini ajratamiz
    let i = Math.floor(a / BIN);
    const end = Math.min(n, Math.ceil(b / BIN));
    while (i < end) {
      const st = isStatic[i];
      let j = i;
      while (j < end && isStatic[j] === st) j++;
      pushSeg(Math.max(a, i * BIN), Math.min(b, j * BIN), st ? "static" : "idle", 0);
      i = j;
    }
  };
  for (const b of battleList) {
    if (b.start > cursor) gap(cursor, b.start);
    pushSeg(b.start, b.end, "battle", b.intensity);
    cursor = b.end;
  }
  if (cursor < duration) gap(cursor, duration);

  const sum = (k: Segment["kind"]) => segs.filter((x) => x.kind === k).reduce((t, x) => t + (x.end - x.start), 0);
  return {
    score,
    battles: battleList.map((b) => ({ ...b, start: round(b.start), end: round(b.end), intensity: round(b.intensity), peak: round(b.peak) })),
    segments: segs,
    battleSec: round(sum("battle")),
    idleSec: round(sum("idle")),
    staticSec: round(sum("static")),
  };
}

const round = (x: number) => Math.round(x * 100) / 100;

/**
 * Montaj rejasi: jang — 1x; statik — kesiladi; kutish — qisqa bo'lsa saqlanadi,
 * uzun bo'lsa tezlashtiriladi (oxirgi qismi — keyingi jangga olib boruvchi lahza) yoki kesiladi.
 */
export function buildPlan(segments: Segment[], battles: Analysis["battles"], s: StudioSettings, duration: number): Segment[] {
  const plan: Segment[] = [];
  for (const g of segments) {
    const dur = g.end - g.start;
    if (g.kind === "battle") plan.push({ ...g, action: "keep", speed: 1 });
    else if (g.kind === "static") plan.push({ ...g, action: "cut", speed: 1 });
    else if (dur <= s.idleKeepSec) plan.push({ ...g, action: "keep", speed: 1 });
    else if (s.idleMode === "cut") {
      // faqat jangdan oldingi 2 s qoladi
      const keep = Math.min(2, dur);
      if (dur - keep > 0.25) plan.push({ ...g, end: round(g.end - keep), action: "cut", speed: 1 });
      plan.push({ ...g, start: round(g.end - keep), action: "keep", speed: 1 });
    } else {
      const sp = s.idleSpeed;
      const maxSrc = s.idleMaxOutSec * sp;
      if (dur > maxSrc + 0.5) {
        plan.push({ ...g, end: round(g.end - maxSrc), action: "cut", speed: 1 });
        plan.push({ ...g, start: round(g.end - maxSrc), action: "speed", speed: sp });
      } else plan.push({ ...g, action: "speed", speed: sp });
    }
  }
  // Hook: eng shiddatli jangning cho'qqisi atrofidagi 8 s — video boshida
  if (s.hookIntro && duration > 90 && battles.length) {
    const top = [...battles].sort((a, b) => b.intensity - a.intensity)[0];
    const a = Math.max(top.start, Math.min(top.peak - 4, top.end - 8));
    const b = Math.min(top.end, a + 8);
    if (b - a >= 5) plan.unshift({ start: round(a), end: round(b), kind: "hook", action: "keep", speed: 1, intensity: top.intensity, label: "Hook" });
  }
  return plan;
}

export const segOutDur = (g: Segment) => (g.action === "cut" ? 0 : (g.end - g.start) / (g.action === "speed" ? g.speed : 1));

/** Tahlil va thumbnail uchun kadrlar: har bir kuchli jang cho'qqisi + bir tekis taqsimlangan. */
export async function extractFrames(src: string, dir: string, duration: number, battles: Analysis["battles"], max = 12): Promise<Analysis["frames"]> {
  const fdir = path.join(dir, "frames");
  fs.rmSync(fdir, { recursive: true, force: true });
  fs.mkdirSync(fdir, { recursive: true });
  const times = new Set<number>();
  for (const b of [...battles].sort((x, y) => y.intensity - x.intensity).slice(0, Math.ceil(max * 0.6))) times.add(Math.round(b.peak * 10) / 10);
  for (let k = 1; times.size < max && k <= max; k++) times.add(Math.round(((duration * k) / (max + 1)) * 10) / 10);
  const list = [...times].filter((t) => t < duration - 0.2).sort((a, b) => a - b).slice(0, max);
  const out: Analysis["frames"] = [];
  for (let n = 0; n < list.length; n++) {
    const file = path.join(fdir, `f${String(n).padStart(2, "0")}.jpg`);
    try {
      await ff(["-ss", String(list[n]), "-i", src, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", file]);
      if (fs.existsSync(file)) out.push({ n, t: list[n], file: path.basename(file) });
    } catch {
      /* bitta kadr chiqmasa — davom etamiz */
    }
  }
  return out;
}

/** Grafik uchun qisqartirish (≤ max nuqta) */
export function downsample(arr: number[], max = 600): number[] {
  if (arr.length <= max) return arr.map(round);
  const k = arr.length / max;
  return Array.from({ length: max }, (_, i) => {
    const a = Math.floor(i * k);
    const b = Math.max(a + 1, Math.floor((i + 1) * k));
    let m = 0;
    for (let j = a; j < b; j++) m = Math.max(m, arr[j]);
    return round(m);
  });
}
