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

export async function recognize(file: string, duration: number, dir: string, signal: AbortSignal): Promise<Song | null> {
  const at = duration <= 16 ? [0] : duration <= 40 ? [0, duration / 2 - 2, duration - 13] : [0.3, 0.55, 0.12, 0.8].map((k) => duration * k);
  const clips = await Promise.all(
    at.map(async (t, i) => {
      const out = path.join(dir, `b${i}.wav`);
      const r = await run("ffmpeg", ["-y", "-v", "error", "-ss", Math.max(0, t).toFixed(2), "-i", file, "-t", "12", "-vn", "-ac", "1", "-ar", "16000", out], 30_000, signal);
      return r.code === 0 ? out : null;
    })
  );
  const ok = clips.filter((c): c is string => !!c);
  if (!ok.length) return null;
  const r = await run(PY, [SCRIPT, ...ok], 45_000, signal);
  if (r.code !== 0) throw new Error(`tanish: ${r.err.trim().split("\n").pop()?.slice(0, 200)}`);
  const j = JSON.parse(r.out.trim().split("\n").pop() || "{}");
  return j.title ? { title: String(j.title), artist: String(j.artist ?? "") } : null;
}

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'‘’ʻʼ`]/g, "");
const words = (s: string) => fold(s).replace(/\([^)]*\)|\[[^\]]*\]/g, " ").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
const VARIANT = /remix|cover|karaoke|instrumental|slowed|reverb|sped ?up|speed ?up|nightcore|8d|live|concert|reaction|minus|tutorial|1 ?hour|bass ?boost/i;
export type Found = { url: string; title: string; by: string; duration: number };

/** Qidiruv natijasidan aynan shu qo'shiqning to'liq, oddiy talqini. Mos bo'lmasa — null (boshqa qo'shiq yuborilmaydi) */
export function pick(list: Found[], s: Song): Found | null {
  const need = words(s.title), who = words(s.artist);
  let best: Found | null = null, top = 0;
  list.forEach((x, i) => {
    if (x.duration < 60 || x.duration > 900) return;
    const have = new Set(words(`${x.title.replace(/[()[\]]/g, " ")} ${x.by}`));
    const t = need.length ? need.filter((w) => have.has(w)).length / need.length : fold(x.title).includes(fold(s.title)) ? 1 : 0;
    const a = who.length ? who.filter((w) => have.has(w)).length / who.length : 1;
    if (t < 0.7 || a === 0) return;
    const wrong = VARIANT.exec(x.title);
    const v = t * 3 + a * 2 - i * 0.1 - (wrong && !fold(`${s.title} ${s.artist}`).includes(wrong[0].toLowerCase()) ? 2.5 : 0) + (/topic|official|audio/i.test(`${x.title} ${x.by}`) ? 0.3 : 0);
    if (v > top) (top = v), (best = x);
  });
  return best;
}

async function search(key: "ytsearch" | "scsearch", s: Song, signal: AbortSignal): Promise<Found | null> {
  const q = `${s.artist} ${s.title}`.replace(/\s+/g, " ").trim().slice(0, 150);
  const r = await ytdlp(["--flat-playlist", "--no-warnings", "--js-runtimes", "node", "--socket-timeout", "15", "-J", "--", `${key}8:${q}`], 40_000, signal);
  if (r.code !== 0) return null;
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
  return pick(list, s);
}

/** To'liq qo'shiq fayli; hech qayerdan olinmasa null */
export async function fullSong(s: Song, dir: string, signal: AbortSignal): Promise<Got | null> {
  for (const key of ["ytsearch", "scsearch"] as const) {
    const f = await search(key, s, signal);
    if (!f || signal.aborted) continue;
    const g = await download(f.url, dir, { audio: "best", signal }).catch(() => null);
    if (g && g.duration >= 60) return g; // 30 soniyalik namuna — to'liq qo'shiq emas
  }
  return null;
}
