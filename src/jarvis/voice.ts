/**
 * Ovozli xabarlarni matnga aylantirish (Whisper).
 *
 * Kalit (biri yetarli, faqat Railway Variables'da):
 *  - GROQ_API_KEY   — tavsiya: bepul limit, tez, whisper-large-v3 (o'zbek/rus yaxshi)
 *  - OPENAI_API_KEY — pullik (~$0.006/daqiqa)
 *  - ELEVENLABS_API_KEY — ixtiyoriy: Scribe modeli, o'zbekchada eng aniq (bo'lsa birinchi shu ishlatiladi, xato bo'lsa Whisper)
 * Telegram ovozlari (OGG/Opus) va dumaloq videolar (MP4) to'g'ridan-to'g'ri yuboriladi — ffmpeg kerak emas.
 * Natija bazada keshlanadi: bir xabar ikki marta pul/limit sarflamaydi.
 */
import type { Bot } from "grammy";
import type { Message } from "grammy/types";
import { sql } from "../db.js";
import { downloadTelegramFile } from "./files.js";
import { logError } from "../usage.js";

const GROQ = process.env.GROQ_API_KEY ?? "";
const OPENAI = process.env.OPENAI_API_KEY ?? "";
const ELEVEN = process.env.ELEVENLABS_API_KEY ?? "";
const MAX_SEC = Number(process.env.VOICE_MAX_SEC ?? 600); // 10 daqiqadan uzunini o'girmaymiz (limitni tejash)

export const voiceEnabled = Boolean(ELEVEN || GROQ || OPENAI);

export async function migrateVoice() {
  await sql(`
    CREATE TABLE IF NOT EXISTS voice_transcripts (
      file_unique_id TEXT PRIMARY KEY,
      text           TEXT NOT NULL,
      seconds        INT,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

/** Audio bufer → matn */
/** ElevenLabs Scribe — o'zbek tilida Whisper'dan aniqroq (ELEVENLABS_API_KEY bo'lsa birinchi shu) */
async function transcribeEleven(buf: Buffer, filename: string, mime: string): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(buf)], { type: mime }), filename);
  form.append("model_id", process.env.ELEVENLABS_STT_MODEL ?? "scribe_v1");
  const lang = process.env.VOICE_LANG ?? "uz";
  if (lang && lang !== "auto") form.append("language_code", lang);
  form.append("tag_audio_events", "false");
  const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": ELEVEN }, body: form });
  if (!r.ok) throw new Error(`ElevenLabs transkripsiya xatosi (${r.status}): ${(await r.text()).slice(0, 200)}`);
  const j = (await r.json()) as { text?: string };
  return (j.text ?? "").trim();
}

export async function transcribe(buf: Buffer, filename: string, mime = "audio/ogg"): Promise<string> {
  if (ELEVEN) {
    try {
      const t = await transcribeEleven(buf, filename, mime);
      if (t || !(GROQ || OPENAI)) return t;
    } catch (e) {
      if (!(GROQ || OPENAI)) throw e; // zaxira yo'q
      console.warn("ElevenLabs ishlamadi, Whisper'ga o'tildi:", (e as Error).message);
    }
  }
  const groq = Boolean(GROQ);
  const url = groq ? "https://api.groq.com/openai/v1/audio/transcriptions" : "https://api.openai.com/v1/audio/transcriptions";
  const model = process.env.VOICE_MODEL ?? (groq ? "whisper-large-v3" : "whisper-1");
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(buf)], { type: mime }), filename);
  form.append("model", model);
  form.append("response_format", "json");
  form.append("temperature", "0");
  // Tilni aniq aytamiz (o'zbek) — auto-aniqlashda o'zbekcha ko'pincha noto'g'ri chiqadi. VOICE_LANG=auto bilan o'chirish mumkin.
  const lang = process.env.VOICE_LANG ?? "uz";
  if (lang && lang !== "auto") form.append("language", lang);
  // Ishora (prompt) — Whisper shu so'zlarni to'g'ri tanishi uchun ARES buyruq lug'ati:
  form.append(
    "prompt",
    "ARES, yusufbe. Buyruqlar: telegramni och, word och, powerpoint och, chrome ochib qidir, kompyuterni tahlil qil, " +
      "internetni tuzat, xabar yubor, ekranni ko'rsat, dastur o'rnat, faylni top, Telegramda yoz, hammasini tuzat, admin rejim. " +
      "Kompyuterlar: uy, noutbuk. Masalan: «noutbukda word och va hisobot yoz», «uydagi kompyuterda chrome och»."
  );
  const r = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${groq ? GROQ : OPENAI}` }, body: form });
  if (!r.ok) throw new Error(`transkripsiya xatosi (${r.status}): ${(await r.text()).slice(0, 200)}`);
  const j = (await r.json()) as { text?: string };
  return (j.text ?? "").trim();
}

type VoiceInfo = { fileId: string; uniqueId: string; seconds: number; name: string; mime: string };

/** Xabardan ovoz/dumaloq video/audio ni ajratish */
export function voiceOf(m: Message): VoiceInfo | null {
  if (m.voice) return { fileId: m.voice.file_id, uniqueId: m.voice.file_unique_id, seconds: m.voice.duration, name: "voice.ogg", mime: m.voice.mime_type ?? "audio/ogg" };
  if (m.video_note) return { fileId: m.video_note.file_id, uniqueId: m.video_note.file_unique_id, seconds: m.video_note.duration, name: "video_note.mp4", mime: "video/mp4" };
  if (m.audio) return { fileId: m.audio.file_id, uniqueId: m.audio.file_unique_id, seconds: m.audio.duration, name: m.audio.file_name ?? "audio.mp3", mime: m.audio.mime_type ?? "audio/mpeg" };
  return null;
}

export const fmtDur = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Kesh bilan transkripsiya. Kalit yo'q / juda uzun / xato bo'lsa — null. */
export async function cachedTranscript(uniqueId: string, seconds: number, load: () => Promise<{ buf: Buffer; name: string; mime: string }>): Promise<string | null> {
  if (!voiceEnabled || seconds > MAX_SEC) return null;
  const [hit] = await sql(`SELECT text FROM voice_transcripts WHERE file_unique_id=$1`, [uniqueId]);
  if (hit) return hit.text;
  try {
    const { buf, name, mime } = await load();
    const text = await transcribe(buf, name, mime);
    if (!text) return null;
    await sql(`INSERT INTO voice_transcripts (file_unique_id, text, seconds) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [uniqueId, text, seconds]);
    return text;
  } catch (e) {
    console.error("[voice]", (e as Error).message);
    void logError("voice", e);
    return null;
  }
}

/** Bot API xabari (shaxsiy chat, business, guruh) → matn */
export async function voiceText(bot: Bot, m: Message): Promise<{ text: string | null; seconds: number } | null> {
  const v = voiceOf(m);
  if (!v) return null;
  const text = await cachedTranscript(v.uniqueId, v.seconds, async () => ({ buf: await downloadTelegramFile(bot, v.fileId), name: v.name, mime: v.mime }));
  return { text, seconds: v.seconds };
}

/** Chat oqimi uchun: "[🎤 ovozli xabar 0:12] «matn»" yoki matn bo'lmasa — eski belgi */
export function voiceLine(kind: "voice" | "video_note" | "audio", seconds: number, text: string | null) {
  const icon = kind === "video_note" ? "📹 dumaloq video" : kind === "audio" ? "🎵 audio" : "🎤 ovozli xabar";
  return text ? `[${icon} ${fmtDur(seconds)}, matnga o'girildi] «${text}»` : `[${icon} ${fmtDur(seconds)}]`;
}
export const voiceKind = (m: Message): "voice" | "video_note" | "audio" | null => (m.voice ? "voice" : m.video_note ? "video_note" : m.audio ? "audio" : null);
