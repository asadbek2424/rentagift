/** Tool nomi → egasi tushunadigan so'z (Telegram jonli holati va miya) */
export const toolLabel = (n: string) =>
  n === "WebSearch" ? "🔍 Internetdan qidiryapman" : n === "WebFetch" ? "🌐 Sahifani o'qiyapman" : n === "Bash" ? "🖥 Buyruq bajaryapman" : /^(Write|Edit|NotebookEdit)$/.test(n) ? "✏️ Fayl yozyapman"
  : /^(Read|Glob|Grep)$/.test(n) ? "📖 Fayllarni o'qiyapman" : /^browser_|^site_|^doc_|^table_/.test(n) ? "🌐 Brauzerda ishlayapman" : n === "pc_file_search" ? "🔎 Fayl qidiryapman" : /^(pc_screenshot|phone_screenshot)$/.test(n) ? "📸 Ekranni olyapman" : n === "telegram_send" ? "✉️ Xabar yuboryapman" : n === "pc_open" || n === "phone_open_app" ? "🚀 Ilova ochyapman" : /^phone_/.test(n) ? "📱 Telefonda ishlayapman" : /^(pc_|telegram_)/.test(n) ? "💻 Kompyuterda ishlayapman"
  : /^image_/.test(n) ? "🖼 Rasm qidiryapman" : /^media_/.test(n) ? "⬇️ Yuklab olyapman" : /^(memory|profile)_/.test(n) ? "🧠 Xotira bilan ishlayapman" : n === "send_file" ? "📎 Fayl yuboryapman" : /^(TodoWrite|TaskCreate|TaskUpdate)$/.test(n) ? "🧭 Reja tuzyapman" : /^reminder_|^task/.test(n) ? "⏰ Vazifalar bilan ishlayapman" : /^tg_/.test(n) ? "✈️ Telegram'ni o'qiyapman" : "⚙️ Ishlayapman";

/** Miyada: «Internetdan qidiryapman: dollar kursi» */
export function toolStep(name: string, input: any): string {
  const s = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  const d = name === "Bash" ? s(input?.description) : s(input?.query ?? input?.url ?? input?.file_path?.split?.("/").pop() ?? input?.path ?? input?.title ?? input?.to ?? input?.chat ?? input?.pattern);
  return toolLabel(name).replace(/^\S+\s/, "") + (d ? `: ${d.slice(0, 70)}` : "");
}
