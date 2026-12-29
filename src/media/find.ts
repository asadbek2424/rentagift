/**
 * Videodagi musiqani topish: 1) sayt o'zi aytgan nom (TikTok, YouTube) → 2) ovozdan tanish → to'liq qo'shiqni qidirib yuklash.
 * Topilmasa soxta nom berilmaydi: videodagi ovozning o'zi qaytadi.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allowedHost, download, run, ytdlp, type Got } from "./download.js";
import type { Song } from "./music.js";

const PY = process.env.SHAZAM_PY || "/opt/topish/bin/python";
const SCRIPT = fileURLToPath(new URL("../../src/media/topish.py", import.meta.url));
const OWN_SOUND = /original (sound|audio)|оригинальн\S* (звук|аудио)|asl ovoz|orijinal ses|sonido original|som original|son original|originalton|suara asli/i;

/** Sayt bergan nom: «original sound — user» qo'shiq emas */
export function named(g: Pick<Got, "track" | "artist">): Song | null {
  const title = g.track.trim(), artist = g.artist.trim();
  return title && artist && !OWN_SOUND.test(title) ? { title, artist } : null;
}

/** Bo'laklar qayerdan olinadi: qisqa videoda ustma-ust, uzunida butun bo'yiga */
export function windows(d: number): { at: number; len: number }[] {
  if (!(d > 0)) return [{ at: 0, len: 12 }];
  if (d <= 7) return [{ at: 0, len: d }, { at: d * 0.2, len: d * 0.8 }];
  const len = Math.min(12, Math.max(6, d * 0.7));
  const n = d < 20 ? 3 : d < 60 ? 5 : 7;
  const last = Math.max(0, d - len);
  return Array.from({ length: n }, (_, i) => ({ at: +((last * i) / (n - 1)).toFixed(2), len: +len.toFixed(2) }));
}
/** TikTok'da qo'shiq tezlashtirilgan yoki sekinlashtirilgan bo'ladi: asl tezligiga qaytarib ham tekshiriladi */
const SPEEDS = [1.25, 1.15, 0.85, 1.35];

async function ask(mode: "aniq" | "taxmin", file: string, list: { at: number; len: number; k?: number }[], tag: string, dir: string, signal: AbortSignal): Promise<Song | null> {
  const clips = await Promise.all(
    list.map(async (w, i) => {
      const out = path.join(dir, `${tag}${i}.wav`);
      const k = w.k ?? 1;
      const af = k === 1 ? [] : ["-af", `aresample=44100,asetrate=${Math.round(44100 / k)},aresample=16000`];
      const r = await run("ffmpeg", ["-y", "-v", "error", "-ss", w.at.toFixed(2), "-t", w.len.toFixed(2), "-i", file, "-vn", ...af, "-ac", "1", "-ar", "16000", "-t", "12", out], 30_000, signal);
      return r.code === 0 ? out : null;
    })
  );
  const ok = clips.filter((c): c is string => !!c);
  if (!ok.length || signal.aborted) return null;
  const r = await run(PY, [SCRIPT, mode, ...ok], 60_000, signal);
  if (r.code !== 0) throw new Error(`tanish: ${r.err.trim().split("\n").pop()?.slice(0, 200)}`);
  const j = JSON.parse(r.out.trim().split("\n").pop() || "{}");
  return j.title ? { title: String(j.title), artist: String(j.artist ?? "") } : null;
}

export async function recognize(file: string, duration: number, dir: string, signal: AbortSignal): Promise<Song | null> {
  const w = windows(duration);
  const s = await ask("aniq", file, w, "b", dir, signal);
  if (s || signal.aborted) return s;
  const few = w.length > 3 ? [w[1], w[Math.floor(w.length / 2)], w[w.length - 2]] : w;
  for (const k of SPEEDS) {
    const f = await ask("taxmin", file, few.map((x) => ({ ...x, k })), `t${Math.round(k * 100)}_`, dir, signal);
    if (f || signal.aborted) return f;
  }
  return null;
}

// Shazam «Yulduz Usmonova» desa, YouTube'da «Юлдуз Усмонова» bo'lishi mumkin: ikkalasi bir ko'rinishga keltiriladi
const CYR: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", қ: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ў: "o", ф: "f", х: "x", ҳ: "x", ц: "s", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya" };
const fold = (s: string) =>
  s.normalize("NFC").toLowerCase().replace(/[а-яёғқўҳ]/g, (c) => CYR[c] ?? c).normalize("NFD").replace(/[\u0300-\u036f'‘’ʻʼ`]/g, "").replace(/kh/g, "x").replace(/(?<![cs])h/g, "x").replace(/q/g, "k").replace(/w/g, "v");
const split = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
const words = (s: string) => {
  const w = split(s.replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/\b(feat|ft|prod)\b\.?.*$/i, " "));
  return w.length ? w : split(s);
};
/** Bitta-ikkita harf farqi — o'sha so'z («Usmanova» / «Usmonova») */
function near(a: string, b: string): boolean {
  if (a === b) return true;
  const max = Math.min(a.length, b.length) >= 8 ? 2 : Math.min(a.length, b.length) >= 5 ? 1 : 0;
  if (!max || Math.abs(a.length - b.length) > max) return false;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    p = c;
  }
  return p[b.length] <= max;
}
const VARIANT = /remix|cover|karaoke|instrumental|slowed|reverb|sped ?up|speed ?up|nightcore|8d|live|concert|reaction|minus|tutorial|1 ?hour|bass ?boost/i;
export type Found = { url: string; title: string; by: string; duration: number };

/** Qidiruv natijasidan aynan shu qo'shiqning to'liq talqinlari, eng mosi birinchi. Mos bo'lmagani kirmaydi */
export function rank(list: Found[], s: Song): Found[] {
  const need = words(s.title), who = words(s.artist);
  return list
    .map((x, i) => {
      if (x.duration < 60 || x.duration > 900) return { x, v: 0 };
      const have = split(`${x.title} ${x.by}`);
      const share = (l: string[]) => l.filter((w) => have.some((h) => near(w, h))).length / l.length;
      const t = need.length ? share(need) : fold(x.title).includes(fold(s.title)) ? 1 : 0;
      const a = who.length ? share(who) : 1;
      if (t < 0.7 || a === 0) return { x, v: 0 };
      const wrong = VARIANT.exec(x.title);
      return { x, v: 1 + t * 3 + a * 2 - i * 0.1 - (wrong && !`${s.title} ${s.artist}`.toLowerCase().includes(wrong[0].toLowerCase()) ? 2.5 : 0) + (/topic|official|audio/i.test(`${x.title} ${x.by}`) ? 0.3 : 0) };
    })
    .filter((r) => r.v > 0)
    .sort((a, b) => b.v - a.v)
    .map((r) => r.x);
}

async function search(key: "ytsearch" | "scsearch", s: Song, signal: AbortSignal): Promise<{ list: Found[]; err: string }> {
  const artist = s.artist.split(/\s*(?:,|&|\bfeat\b|\bft\b)\s*/i)[0];
  const q = `${artist} ${s.title}`.replace(/\s+/g, " ").trim().slice(0, 150);
  const r = await ytdlp(["--flat-playlist", "--no-warnings", "--js-runtimes", "node", "--socket-timeout", "15", "-J", "--", `${key}10:${q}`], 40_000, signal);
  let j: any = {};
  try {
    j = JSON.parse(r.out);
  } catch {}
  const list = (j.entries ?? [])
    .map((e: any) => ({ url: String(e?.webpage_url ?? e?.url ?? ""), title: String(e?.title ?? ""), by: String(e?.uploader ?? e?.channel ?? ""), duration: Number(e?.duration) || 0 }))
    .filter((e: Found) => {
      try {
        return allowedHost(new URL(e.url).hostname);
      } catch {
        return false;
      }
    });
  return { list: rank(list, s), err: r.code ? r.err.trim().slice(-200) : "" };
}

/** To'liq qo'shiq: bir nechta manba va talqin navbat bilan. why — hech biri bo'lmasa, sababi (jurnal uchun) */
export async function fullSong(s: Song, dir: string, signal: AbortSignal): Promise<{ got: Got | null; found: boolean; why: string }> {
  const why: string[] = [];
  let found = false;
  const [yt, sc] = await Promise.all([search("ytsearch", s, signal), search("scsearch", s, signal)]);
  for (const [name, r] of [["YouTube", yt], ["SoundCloud", sc]] as const) if (!r.list.length) why.push(`${name}: ${r.err || "mos natija yo'q"}`);
  const a = yt.list, b = sc.list;
  // YouTube robot deb rad etsa, boshqa mijoz ko'rinishida so'raladi; keyin SoundCloud
  const plan: [Found | undefined, string | undefined][] = [[a[0], undefined], [b[0], undefined], [a[0], "android_vr,tv_simply"], [a[1], undefined], [b[1], undefined]];
  for (const [f, client] of plan) {
    if (!f || signal.aborted) continue;
    found = true;
    try {
      const g = await download(f.url, dir, { audio: "best", client, signal });
      // 30 soniyalik namuna yoki kesilgan nusxa — to'liq qo'shiq emas
      if (g.duration >= 60 && g.duration >= f.duration * 0.85) return { got: g, found, why: "" };
      why.push(`${f.url}: qisqa (${g.duration}/${Math.round(f.duration)} s)`);
    } catch (e: any) {
      why.push(`${f.url}: ${String(e?.raw ?? e?.message ?? e).trim().split("\n").pop()?.slice(0, 160)}`);
    }
  }
  return { got: null, found, why: why.join(" | ") };
}
