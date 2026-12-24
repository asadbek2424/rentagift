/** Javobdagi Markdown → Telegram HTML (**qalin** belgilari xom holda ko'rinmasin) */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function inline(line: string): string {
  const keep: string[] = [];
  const hold = (h: string) => `\u0000${keep.push(h) - 1}\u0000`;
  let s = line.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => hold(`<a href="${esc(u).replace(/"/g, "&quot;")}">${esc(t.replace(/\*\*/g, ""))}</a>`));
  s = s.replace(/https?:\/\/[^\s<>]+/g, (u) => hold(esc(u))); // havoladagi _ va * ga tegilmaydi
  s = esc(s)
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<b>$1</b>")
    .replace(/(^|[\s(«"])__(?=\S)(.+?)(?<=\S)__(?=$|[\s).,!?:;»"])/g, "$1<b>$2</b>")
    .replace(/(^|[\s(«"])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?=$|[\s).,!?:;»"])/g, "$1<i>$2</i>")
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "<s>$1</s>");
  for (let i = 0; i < 3 && s.includes("\u0000"); i++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => keep[Number(n)]);
  return s;
}

export function toHtml(md: string): string {
  const out: string[] = [];
  let code: string[] | null = null;
  for (const l of md.replace(/\u0000/g, "").split("\n")) {
    if (/^\s*```/.test(l)) {
      if (code) out.push(`<pre>${esc(code.join("\n"))}</pre>`), (code = null);
      else code = [];
      continue;
    }
    if (code) {
      code.push(l);
      continue;
    }
    const h = /^\s{0,3}#{1,6}\s+(.+?)\s*#*$/.exec(l);
    if (h) out.push(`<b>${inline(h[1].replace(/\*\*/g, ""))}</b>`);
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) out.push("———");
    else out.push(inline(l.replace(/^(\s*)[-*+]\s+/, "$1• ")));
  }
  if (code) out.push(`<pre>${esc(code.join("\n"))}</pre>`);
  return out.join("\n");
}

/** Uzun matnni xabarlarga bo'lish: abzas/qator chegarasida; kod bloki bo'linsa — ikkala qismda ham yopiladi */
export function chunks(text: string, max = 3500): string[] {
  const out: string[] = [];
  let cur = "", fence = false;
  const push = () => {
    if (cur.trim()) out.push(fence ? `${cur}\n\`\`\`` : cur);
    cur = fence ? "```" : "";
  };
  for (const raw of text.split("\n"))
    for (let l = raw, first = true; first || l; first = false) {
      const part = l.slice(0, max - 10);
      l = l.slice(part.length);
      if (cur.length + part.length + 1 > max) push();
      cur += (cur ? "\n" : "") + part;
      if (/^\s*```/.test(part)) fence = !fence;
    }
  fence = false;
  push();
  return out;
}
