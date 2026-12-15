/**
 * Sticker Studio ishchisi: navbatdagi stikerlarni birma-bir yasaydi (matn → .tgs, rasm → .webm),
 * tayyorini egasiga Telegram'da ko'rsatadi va so'ralsa stiker paketiga qo'shadi.
 */
import { InlineKeyboard, InputFile, type Bot } from "grammy";
import { kvGet, kvSet } from "../db.js";
import { bus, emitEvent } from "../events.js";
import { observe } from "../neural/graph.js";
import { logError } from "../usage.js";
import { generateTgs } from "./lottie.js";
import { imageToWebm, isPreset, PRESETS } from "./webm.js";
import { getSticker, pendingStickers, stickerData, updateSticker, type StickerRow } from "./store.js";

const OWNER_ID = Number(process.env.OWNER_ID);
let bot: Bot | null = null;
export const setStickerBot = (b: Bot) => (bot = b);

const queue: number[] = [];
let running = false;

function live(id: number, step: string, status = "working") {
  bus.emit("stickers", { id, status, step, at: Date.now() });
}

export function enqueue(id: number) {
  if (!queue.includes(id)) queue.push(id);
  void drain();
}

export async function resumeQueue() {
  for (const id of await pendingStickers()) enqueue(id);
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      await processOne(id).catch((e) => console.error("[stickers]", e));
    }
  } finally {
    running = false;
  }
}

async function processOne(id: number) {
  const s = await getSticker(id);
  if (!s || s.status === "ready") return;
  await updateSticker(id, { status: "working", error: null });
  live(id, s.kind === "tgs" ? "AI animatsiyani chizmoqda…" : "Rasmga harakat qo'shilmoqda…");
  void emitEvent("delegate", "core", "stickers", `🎨 Stiker #${id}: ${s.prompt || PRESETS[s.preset as keyof typeof PRESETS]?.label || "rasm"}`, undefined, `sticker:${id}`, { flowId: `sticker:${id}`, status: "running" });
  try {
    let data: Buffer;
    let title = s.title;
    let emoji = s.emoji;
    if (s.kind === "tgs") {
      const r = await generateTgs(s.prompt, (step) => live(id, step));
      data = r.tgs;
      title = r.title || s.prompt.slice(0, 40);
      if (!s.emoji || s.emoji === "✨") emoji = r.emoji;
    } else {
      const src = await stickerData(id, "src");
      if (!src) throw new Error("Rasm topilmadi");
      const preset = isPreset(s.preset) ? s.preset : "bounce";
      data = await imageToWebm(src, preset);
      title = title || `${PRESETS[preset].label}`;
    }
    await updateSticker(id, { status: "ready", data, size: data.length, title, emoji });
    live(id, "Tayyor", "ready");
    void observe({ nodes: [{ id: `sticker:${id}`, type: "sticker", label: title || `Stiker #${id}`, parent: "agent:stickers" }], edges: [["agent:stickers", `sticker:${id}`, "edit"]], pulse: ["agent:stickers", `sticker:${id}`], pulseKind: "create" });
    void emitEvent("result", "stickers", "core", `✅ Stiker #${id} tayyor: ${title}`, undefined, `sticker:${id}`, { flowId: `sticker:${id}`, status: "ok" });
    await showToOwner(id);
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await updateSticker(id, { status: "failed", error: msg });
    live(id, msg, "failed");
    void emitEvent("error", "stickers", "core", `🎨 Stiker #${id}: ${msg}`, undefined, `sticker:${id}`, { flowId: `sticker:${id}`, status: "error" });
    void logError("stickers", e);
    if (bot) await bot.api.sendMessage(OWNER_ID, `🎨 Stiker #${id} yasalmadi: ${msg}`, { reply_markup: new InlineKeyboard().text("🔁 Qayta urinish", `stk:redo:${id}`) }).catch(() => {});
  }
}

export const stickerKb = (s: Pick<StickerRow, "id" | "in_pack">) =>
  s.in_pack
    ? new InlineKeyboard().text("✅ Paketda", "noop").text("🔁 Yana bitta", `stk:redo:${s.id}`)
    : new InlineKeyboard().text("➕ Paketga qo'shish", `stk:add:${s.id}`).text("🔁 Yana bitta", `stk:redo:${s.id}`).row().text("🗑 O'chirish", `stk:del:${s.id}`);

/** Tayyor stikerni egasiga yuborish (Telegram o'zi tekshiradi va ko'rsatadi); file_id saqlanadi */
export async function showToOwner(id: number) {
  const s = await getSticker(id);
  const data = await stickerData(id);
  if (!bot || !s || !data) return;
  try {
    const m = await bot.api.sendSticker(OWNER_ID, new InputFile(data, `sticker.${s.kind}`), { emoji: s.emoji });
    if (m.sticker?.file_id) await updateSticker(id, { file_id: m.sticker.file_id });
    await bot.api.sendMessage(OWNER_ID, `🎨 <b>#${id} ${esc(s.title || "Stiker")}</b> ${s.emoji}\n${s.kind === "tgs" ? "Animatsiya (.tgs)" : "Video stiker (.webm)"} · ${(data.length / 1024).toFixed(0)} KB`, {
      parse_mode: "HTML",
      reply_markup: stickerKb(s),
      reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true },
    });
  } catch (e: any) {
    console.error("[stickers] egasiga yuborilmadi:", e?.description ?? e?.message);
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------------------------------------------------------------- stiker paketi
type Pack = { name: string; title: string; count: number };
export const getPack = () => kvGet<Pack | null>("sticker_pack", null);

/** Stikerni egasining paketiga qo'shish (paket yo'q bo'lsa — yaratiladi). Paket ARES boti nomidan, egasi — siz. */
export async function addToPack(id: number): Promise<{ ok: boolean; text: string; url?: string }> {
  if (!bot) return { ok: false, text: "Bot ishga tushmagan" };
  const s = await getSticker(id);
  const data = await stickerData(id);
  if (!s || !data || s.status !== "ready") return { ok: false, text: "Stiker hali tayyor emas" };
  if (s.in_pack) return { ok: true, text: "Allaqachon paketda" };
  const sticker = { sticker: new InputFile(data, `sticker.${s.kind}`), format: s.kind === "tgs" ? ("animated" as const) : ("video" as const), emoji_list: [s.emoji || "✨"] };
  let pack = await getPack();
  try {
    if (pack) {
      try {
        await bot.api.addStickerToSet(OWNER_ID, pack.name, sticker);
      } catch (e: any) {
        if (!/STICKERSET_INVALID|not found/i.test(e?.description ?? "")) throw e;
        pack = null; // paket o'chirilgan — yangisini ochamiz
      }
    }
    if (!pack) {
      const me = bot.botInfo?.username ?? (await bot.api.getMe()).username;
      const name = `ares_${OWNER_ID.toString(36)}_${Date.now().toString(36)}_by_${me}`.slice(0, 64);
      const title = "ARES stikerlari";
      await bot.api.createNewStickerSet(OWNER_ID, name, title, [sticker]);
      pack = { name, title, count: 0 };
    }
    pack.count += 1;
    await kvSet("sticker_pack", pack);
    await updateSticker(id, { in_pack: true });
    bus.emit("stickers", { id, status: "ready", step: "Paketga qo'shildi", at: Date.now() });
    void emitEvent("task_done", "stickers", "core", `➕ Stiker #${id} paketga qo'shildi`, undefined, `sticker:${id}`, { flowId: `sticker:${id}`, status: "ok" });
    return { ok: true, text: "Paketga qo'shildi", url: `https://t.me/addstickers/${pack.name}` };
  } catch (e: any) {
    const d = e?.description ?? e?.message ?? String(e);
    const hint = /PEER_ID_INVALID|user not found|bot was blocked/i.test(d) ? " — botga /start yozing" : /STICKERS_TOO_MUCH/i.test(d) ? " — paket to'ldi" : "";
    return { ok: false, text: `Paketga qo'shilmadi: ${d}${hint}` };
  }
}
