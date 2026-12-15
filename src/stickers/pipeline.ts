/**
 * Sticker Studio ishchisi: navbatdagi stikerlarni yasaydi (matn → .tgs, rasm → .webm),
 * tayyorini egasiga Telegram'da ko'rsatadi va paketga qo'shadi (avto rejimda — o'zi).
 *
 * Ikki xil paket: oddiy stiker paketi (512 px) va custom emoji paketi (100 px, matn ichida ishlatiladi).
 * Seriya (avto rejim): bir uslubdagi ko'p element — har biri tayyor bo'lishi bilan paketga qo'shiladi,
 * egasiga faqat oxirida bitta xulosa xabari boradi.
 */
import { roomChatId } from "../rooms.js";
import { InlineKeyboard, InputFile, type Bot } from "grammy";
import { kvGet, kvSet, sql } from "../db.js";
import { createHash } from "node:crypto";
import { bus, emitEvent } from "../events.js";
import { observe } from "../neural/graph.js";
import { logError } from "../usage.js";
import type { ImageBlock } from "../jarvis/brain.js";
import { generateTgs } from "./lottie.js";
import { imageToWebm, isPreset, PRESETS, resizeWebm } from "./webm.js";
import { TGS_MAX } from "./lottie.js";
import { batchProgress, createSticker, findByUid, getSticker, pendingStickers, stickerData, updateSticker, type StickerRow, type StickerTarget } from "./store.js";

const OWNER_ID = Number(process.env.OWNER_ID);
/** Natijalar qayerga: 🎨 Stiker kanali ulangan bo'lsa — o'sha yerga, bo'lmasa egasining shaxsiy chatiga */
const outChat = () => roomChatId("stickers") ?? OWNER_ID;
let bot: Bot | null = null;
export const setStickerBot = (b: Bot) => (bot = b);

/** Bir vaqtda nechta stiker yasaladi (AI so'rovlari parallel) */
const WORKERS = Math.min(4, Math.max(1, Number(process.env.STICKER_WORKERS ?? 2)));
const queue: number[] = [];
const inFlight = new Set<number>();
let workers = 0;

function live(id: number, step: string, status = "working") {
  bus.emit("stickers", { id, status, step, at: Date.now() });
}

export function enqueue(id: number) {
  if (!queue.includes(id) && !inFlight.has(id)) queue.push(id);
  while (workers < WORKERS && queue.length) {
    workers++;
    void work().finally(() => workers--);
  }
}

export async function resumeQueue() {
  for (const id of await pendingStickers()) enqueue(id);
}

async function work() {
  while (queue.length) {
    const id = queue.shift()!;
    inFlight.add(id);
    try {
      await processOne(id);
    } catch (e) {
      console.error("[stickers]", e);
    } finally {
      inFlight.delete(id);
    }
  }
}

// ---------------------------------------------------------------- yagona uslub (brend)
/** Hamma yangi matnli stiker/emoji'ga qo'llanadigan uslub + ixtiyoriy namuna rasm */
export type StickerStyle = { text: string; ref?: { media_type: string; data: string } | null };
export const getStyle = () => kvGet<StickerStyle | null>("sticker_style", null);
export async function setStyle(v: StickerStyle | null) {
  await kvSet("sticker_style", v && (v.text.trim() || v.ref) ? { text: v.text.trim().slice(0, 600), ref: v.ref ?? null } : null);
}
async function styleRef(): Promise<ImageBlock | null> {
  const st = await getStyle();
  return st?.ref ? { type: "image", source: { type: "base64", media_type: st.ref.media_type, data: st.ref.data } } : null;
}

async function processOne(id: number) {
  const s = await getSticker(id);
  if (!s || s.status === "ready") return;
  await updateSticker(id, { status: "working", error: null });
  const what = s.target === "emoji" ? "Emoji" : "Stiker";
  live(id, s.kind === "tgs" ? "AI animatsiyani chizmoqda…" : "Rasmga harakat qo'shilmoqda…");
  void emitEvent("delegate", "core", "stickers", `🎨 ${what} #${id}: ${s.prompt || PRESETS[s.preset as keyof typeof PRESETS]?.label || "rasm"}`, undefined, `sticker:${id}`, { flowId: `sticker:${id}`, status: "running" });
  try {
    let data: Buffer;
    let title = s.title;
    let emoji = s.emoji;
    if (s.kind === "tgs") {
      const r = await generateTgs(s.prompt, (step) => live(id, step), { target: s.target, style: s.style, reference: s.style ? await styleRef() : null });
      data = r.tgs;
      title = r.title || s.prompt.slice(0, 40);
      if (!s.emoji || s.emoji === "✨") emoji = r.emoji;
    } else {
      const src = await stickerData(id, "src");
      if (!src) throw new Error("Rasm topilmadi");
      const preset = isPreset(s.preset) ? s.preset : "bounce";
      data = await imageToWebm(src, preset, s.target === "emoji" ? 100 : 512);
      title = title || (s.prompt ? s.prompt.slice(0, 40) : PRESETS[preset].label);
    }
    await updateSticker(id, { status: "ready", data, size: data.length, title, emoji });
    live(id, "Tayyor", "ready");
    void observe({ nodes: [{ id: `sticker:${id}`, type: "sticker", label: title || `${what} #${id}`, parent: "agent:stickers" }], edges: [["agent:stickers", `sticker:${id}`, "edit"]], pulse: ["agent:stickers", `sticker:${id}`], pulseKind: "create" });
    void emitEvent("result", "stickers", "core", `✅ ${what} #${id} tayyor: ${title}`, undefined, `sticker:${id}`, { flowId: `sticker:${id}`, status: "ok" });
    let packErr: string | null = null;
    if (s.auto_pack) {
      const r = await addToPack(id);
      if (!r.ok) packErr = r.text;
    }
    if (!s.batch) await showToOwner(id, packErr);
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await updateSticker(id, { status: "failed", error: msg });
    live(id, msg, "failed");
    void emitEvent("error", "stickers", "core", `🎨 ${what} #${id}: ${msg}`, undefined, `sticker:${id}`, { flowId: `sticker:${id}`, status: "error" });
    void logError("stickers", e);
    if (bot && !s.batch) await bot.api.sendMessage(outChat(), `🎨 ${what} #${id} yasalmadi: ${msg}`, { reply_markup: new InlineKeyboard().text("🔁 Qayta urinish", `stk:redo:${id}`) }).catch(() => {});
  }
  // bir oz kutamiz: saytdan rasmlar birma-bir yuklanadi — seriya erta "tugadi" deb hisoblanmasin
  if (s.batch) setTimeout(() => void maybeFinishBatch(s.batch!).catch(() => {}), 8000);
}

// ---------------------------------------------------------------- seriya yakuni
const finished = new Set<string>();
async function maybeFinishBatch(batch: string) {
  const p = await batchProgress(batch);
  if (p.left > 0 || finished.has(batch)) return;
  finished.add(batch);
  const done = await kvGet<string[]>("sticker_batches_done", []);
  if (done.includes(batch)) return;
  await kvSet("sticker_batches_done", [...done, batch].slice(-100));
  const target = p.target ?? "emoji";
  const pack = await getPack(target);
  const what = target === "emoji" ? "emoji" : "stiker";
  void emitEvent("task_done", "stickers", "core", `📦 Seriya tayyor: ${p.ready}/${p.total} ${what}`, undefined, `batch:${batch}`, { status: p.failed ? "error" : "ok" });
  if (!bot) return;
  const kb = new InlineKeyboard();
  if (pack) kb.url(target === "emoji" ? "😀 Emoji paketni ochish" : "📦 Paketni ochish", packUrl(target, pack.name)).row();
  if (p.failed) kb.text(`🔁 Xatolarini qayta yasash (${p.failed})`, `stk:retry:${batch}`);
  await bot.api
    .sendMessage(
      outChat(),
      `📦 <b>Seriya tayyor</b>\n✅ Tayyor: ${p.ready} / ${p.total}\n➕ Paketda: ${p.in_pack}${p.failed ? `\n⚠️ Xato: ${p.failed}` : ""}` +
        (target === "emoji" ? "\n\n<i>Custom emoji'ni matnda ishlatish uchun Telegram Premium kerak.</i>" : ""),
      { parse_mode: "HTML", reply_markup: kb }
    )
    .catch(() => {});
}
/** Qayta yasashda seriya xulosasi yana yuborilishi uchun */
export async function reopenBatch(batch: string) {
  finished.delete(batch);
  const done = await kvGet<string[]>("sticker_batches_done", []);
  if (done.includes(batch)) await kvSet("sticker_batches_done", done.filter((b) => b !== batch));
}

export const stickerKb = (s: Pick<StickerRow, "id" | "in_pack">) =>
  s.in_pack
    ? new InlineKeyboard().text("✅ Paketda", "noop").text("🔁 Yana bitta", `stk:redo:${s.id}`)
    : new InlineKeyboard().text("➕ Paketga qo'shish", `stk:add:${s.id}`).text("🔁 Yana bitta", `stk:redo:${s.id}`).row().text("🗑 O'chirish", `stk:del:${s.id}`);

/** Tayyor stikerni egasiga yuborish (Telegram o'zi tekshiradi va ko'rsatadi); file_id saqlanadi */
export async function showToOwner(id: number, packErr: string | null = null) {
  const s = await getSticker(id);
  const data = await stickerData(id);
  if (!bot || !s || !data) return;
  try {
    const file = new InputFile(data, `sticker.${s.kind}`);
    // 100 px video emoji oddiy stiker sifatida yuborilmaydi — animatsiya qilib ko'rsatamiz
    const m =
      s.target === "emoji" && s.kind === "webm"
        ? await bot.api.sendAnimation(outChat(), file)
        : await bot.api.sendSticker(outChat(), file, { emoji: s.emoji });
    if ("sticker" in m && m.sticker?.file_id) await updateSticker(id, { file_id: m.sticker.file_id });
    const kind = s.target === "emoji" ? (s.kind === "tgs" ? "Custom emoji (animatsiya)" : "Custom emoji (video)") : s.kind === "tgs" ? "Animatsiya (.tgs)" : "Video stiker (.webm)";
    const pack = s.in_pack ? await getPack(s.target) : null;
    const kb = stickerKb(s);
    if (pack) kb.row().url("📦 Paketni ochish", packUrl(s.target, pack.name));
    await bot.api.sendMessage(
      outChat(),
      `🎨 <b>#${id} ${esc(s.title || "Stiker")}</b> ${s.emoji}\n${kind} · ${(data.length / 1024).toFixed(0)} KB` + (packErr ? `\n⚠️ ${esc(packErr)}` : ""),
      { parse_mode: "HTML", reply_markup: kb, reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true } }
    );
  } catch (e: any) {
    console.error("[stickers] egasiga yuborilmadi:", e?.description ?? e?.message);
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------------------------------------------------------------- paketlar
type Pack = { name: string; title: string; count: number; part?: number };
const PACK_KEY: Record<StickerTarget, string> = { sticker: "sticker_pack", emoji: "emoji_pack" };
export const getPack = (target: StickerTarget = "sticker") => kvGet<Pack | null>(PACK_KEY[target], null);
export const packUrl = (target: StickerTarget, name: string) => `https://t.me/${target === "emoji" ? "addemoji" : "addstickers"}/${name}`;

/** Paketga qo'shishlar ketma-ket (bir vaqtda ikkita paket yaratilib qolmasin) */
let packLock: Promise<unknown> = Promise.resolve();
export function addToPack(id: number): Promise<{ ok: boolean; text: string; url?: string }> {
  const run = packLock.then(() => addToPackNow(id));
  packLock = run.catch(() => {});
  return run;
}

async function addToPackNow(id: number): Promise<{ ok: boolean; text: string; url?: string }> {
  if (!bot) return { ok: false, text: "Bot ishga tushmagan" };
  const s = await getSticker(id);
  const data = await stickerData(id);
  if (!s || !data || s.status !== "ready") return { ok: false, text: "Hali tayyor emas" };
  if (s.in_pack) return { ok: true, text: "Allaqachon paketda" };
  const target = s.target;
  const sticker = { sticker: new InputFile(data, `sticker.${s.kind}`), format: s.kind === "tgs" ? ("animated" as const) : ("video" as const), emoji_list: [s.emoji || "✨"] };
  const prev = await getPack(target);
  let pack = prev;
  try {
    if (pack) {
      try {
        await bot.api.addStickerToSet(OWNER_ID, pack.name, sticker);
      } catch (e: any) {
        // paket o'chirilgan yoki to'lgan — avtomatik yangi qism ochiladi
        if (!/STICKERSET_INVALID|not found|STICKERS_TOO_MUCH|too much/i.test(e?.description ?? "")) throw e;
        pack = null;
      }
    }
    if (!pack) {
      const me = bot.botInfo?.username ?? (await bot.api.getMe()).username;
      const name = `ares_${target === "emoji" ? "e" : "s"}${OWNER_ID.toString(36)}_${Date.now().toString(36)}_by_${me}`.slice(0, 64);
      const base = target === "emoji" ? "ARES emoji" : "ARES stikerlari";
      const part = prev ? (prev.part ?? 1) + 1 : 1;
      const title = part > 1 ? `${base} ${part}` : base;
      await bot.api.createNewStickerSet(OWNER_ID, name, title, [sticker], target === "emoji" ? { sticker_type: "custom_emoji" } : undefined);
      pack = { name, title, count: 0, part };
    }
    pack.count += 1;
    await kvSet(PACK_KEY[target], pack);
    await updateSticker(id, { in_pack: true });
    // paketdagi nusxaning file_unique_id'si (oxirgi qo'shilgan) — keyin paketdan o'chirilganini sezish uchun
    const set = await bot.api.getStickerSet(pack.name).catch(() => null);
    const last = set?.stickers.at(-1);
    await sql(`UPDATE stickers SET pack_uid=$2, pack_name=$3, removed_at=NULL WHERE id=$1`, [id, last?.file_unique_id ?? null, pack.name]);
    bus.emit("stickers", { id, status: "ready", step: "Paketga qo'shildi", at: Date.now() });
    void emitEvent("task_done", "stickers", "core", `➕ #${id} paketga qo'shildi`, undefined, `sticker:${id}`, { flowId: `sticker:${id}`, status: "ok" });
    return { ok: true, text: "Paketga qo'shildi", url: packUrl(target, pack.name) };
  } catch (e: any) {
    const d = e?.description ?? e?.message ?? String(e);
    const hint = /PEER_ID_INVALID|user not found|bot was blocked/i.test(d) ? " — botga /start yozing" : "";
    return { ok: false, text: `Paketga qo'shilmadi: ${d}${hint}` };
  }
}

// ---------------------------------------------------------------- tashlangan tayyor stikerni qo'shish
export type ImportResult = { ok: boolean; text: string; id?: number; url?: string; dup?: boolean };

/**
 * Egasi tashlagan tayyor animatsiyali stiker/emoji (.tgs yoki .webm) → paketga.
 * .tgs o'zgarmaydi (emoji va stiker uchun bir xil format). .webm emoji paket uchun 100×100 ga,
 * stiker paket uchun 512 ga keltiriladi (kerak bo'lsa). Bir xil fayl ikki marta qo'shilmaydi.
 */
export async function importSticker(o: { data: Buffer; kind: "tgs" | "webm"; emoji?: string; uid?: string | null; target: StickerTarget; title?: string; side?: number }): Promise<ImportResult> {
  if (o.uid) {
    const old = await findByUid(o.uid, o.target);
    if (old?.in_pack) return { ok: true, dup: true, id: old.id, text: "Bu allaqachon paketingizda" };
  }
  let data = o.data;
  if (o.kind === "tgs") {
    if (data.length > TGS_MAX) return { ok: false, text: "Animatsiya 64 KB'dan katta — Telegram qabul qilmaydi" };
    if (data[0] !== 0x1f || data[1] !== 0x8b) return { ok: false, text: ".tgs fayl emas" };
  } else {
    const want = o.target === "emoji" ? 100 : 512;
    if (o.side !== want) data = await resizeWebm(data, want);
  }
  const s = await createSticker({ kind: o.kind, prompt: "", emoji: o.emoji || "✨", src: o.data, data, source: "import", target: o.target, uid: o.uid ?? null, title: o.title ?? "" });
  void observe({ nodes: [{ id: `sticker:${s.id}`, type: "sticker", label: o.title || `Import #${s.id}`, parent: "agent:stickers" }], edges: [["agent:stickers", `sticker:${s.id}`, "edit"]], pulse: ["agent:stickers", `sticker:${s.id}`], pulseKind: "create" });
  const r = await addToPack(s.id);
  return { ...r, id: s.id };
}

// ---------------------------------------------------------------- paket ↔ baza sinxroni
/**
 * Egasi Telegram ichida paketdan stiker/emoji o'chirsa, ARES buni bilmaydi — shu yerda tekshiramiz:
 * paketda yo'q bo'lganlar in_pack=false, removed_at=now() bo'ladi (koinotda tugun yo'qoladi; ma'lumot o'chmaydi).
 * Eski yozuvlar (pack_uid yo'q) fayl xeshi bo'yicha moslanadi; faqat paketdagi HAR BIR fayl topilsa
 * (ya'ni xesh usuli ishonchli bo'lsa) qolganlari "o'chirilgan" deb belgilanadi.
 */
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
let syncing: Promise<number> | null = null;
let lastSync = 0;
export function syncPacks(force = false): Promise<number> {
  if (syncing) return syncing;
  if (!force && Date.now() - lastSync < 60_000) return Promise.resolve(0);
  syncing = syncPacksNow()
    .catch((e) => {
      console.error("[stickers] paket sinxroni:", e?.description ?? e?.message ?? e);
      return 0;
    })
    .finally(() => {
      lastSync = Date.now();
      syncing = null;
    });
  return syncing;
}

async function syncPacksNow(): Promise<number> {
  if (!bot) return 0;
  const api = bot.api;
  let removed = 0;
  const drop = async (ids: number[]) => {
    if (!ids.length) return;
    await sql(`UPDATE stickers SET in_pack=false, removed_at=now(), updated_at=now() WHERE id = ANY($1::int[])`, [ids]);
    removed += ids.length;
    for (const id of ids) {
      bus.emit("stickers", { id, status: "ready", step: "Paketdan olib tashlandi", at: Date.now() });
      void emitEvent("task_done", "stickers", "core", `🗑 #${id} paketdan olib tashlandi`, undefined, `sticker:${id}`, { flowId: `sticker:${id}`, status: "ok" });
    }
  };
  for (const target of ["sticker", "emoji"] as StickerTarget[]) {
    const pack = await getPack(target);
    if (!pack) continue;
    let set;
    try {
      set = await api.getStickerSet(pack.name);
    } catch (e: any) {
      if (!/STICKERSET_INVALID|not found/i.test(e?.description ?? "")) throw e;
      set = null; // paket butunlay o'chirilgan
    }
    const uids = new Set(set?.stickers.map((x) => x.file_unique_id) ?? []);
    const rows = await sql<{ id: number; pack_uid: string | null; pack_name: string | null; emoji: string }>(
      `SELECT id, pack_uid, pack_name, emoji FROM stickers WHERE in_pack AND target=$1`,
      [target]
    );
    // 1) yangi yozuvlar: aniq file_unique_id bo'yicha
    await drop(rows.filter((r) => r.pack_name === pack.name && r.pack_uid && !uids.has(r.pack_uid)).map((r) => r.id));
    // 2) eski yozuvlar (pack_uid yo'q) — faqat bitta qismli paketda (boshqa qismlarda bo'lishi mumkin emas)
    const legacy = rows.filter((r) => !r.pack_uid && (!r.pack_name || r.pack_name === pack.name));
    if (!legacy.length || (pack.part ?? 1) > 1) continue;
    if (!set) {
      await drop(legacy.map((r) => r.id));
      continue;
    }
    const known = new Set(rows.map((r) => r.pack_uid).filter(Boolean));
    const unknown = set.stickers.filter((x) => !known.has(x.file_unique_id));
    const byHash = new Map<string, string>();
    for (const x of unknown) {
      const f = await api.getFile(x.file_id);
      const r = await fetch(`https://api.telegram.org/file/bot${bot.token}/${f.file_path}`);
      if (r.ok) byHash.set(sha(Buffer.from(await r.arrayBuffer())), x.file_unique_id);
    }
    const missing: number[] = [];
    let matched = 0;
    for (const r of legacy) {
      const data = await stickerData(r.id);
      const uid = data ? byHash.get(sha(data)) : undefined;
      if (uid) {
        matched++;
        await sql(`UPDATE stickers SET pack_uid=$2, pack_name=$3 WHERE id=$1`, [r.id, uid, pack.name]);
      } else missing.push(r.id);
    }
    // paketdagi har bir noma'lum fayl bazada topildi → xesh usuli ishonchli, qolganlari haqiqatan o'chirilgan
    if (matched === unknown.length) await drop(missing);
    else {
      // xesh mos kelmadi (Telegram faylni qayta kodlagan) — emoji bo'yicha: paketda shu emojili noma'lum stiker
      // umuman qolmagan bo'lsa, u aniq olib tashlangan
      const emojis = new Set(unknown.map((x) => x.emoji ?? ""));
      await drop(legacy.filter((r) => missing.includes(r.id) && !emojis.has(r.emoji)).map((r) => r.id));
    }
  }
  if (removed) console.log(`🎨 Paketdan olib tashlanganlar: ${removed}`);
  return removed;
}
