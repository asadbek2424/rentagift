/**
 * Matndan animatsiyali stiker (.tgs): Claude vektor animatsiyani Lottie JSON qilib chizadi, bu modul uni
 * Telegram talablariga keltiradi va gzip qiladi.
 *
 * Telegram .tgs talablari (core.telegram.org/stickers): 512×512, 30 yoki 60 kadr/s, ≤ 3 s, gzip'dan keyin ≤ 64 KB,
 * rasm, matn qatlami, ifoda (expression), 3D, effektlar va boshqa murakkab narsalar yo'q — faqat shakl qatlamlari.
 */
import zlib from "node:zlib";
import { askCreative, jarvisEnabled, type ImageBlock } from "../jarvis/brain.js";

export const TGS_MAX = 64 * 1024;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "emoji", "lottie"],
  properties: {
    title: { type: "string", description: "Stiker nomi, 1-4 so'z, o'zbekcha" },
    emoji: { type: "string", description: "Stikerga mos BITTA emoji (masalan 😂)" },
    lottie: { type: "string", description: "To'liq Lottie (bodymovin) JSON matni — faqat JSON, izohsiz" },
  },
} as const;

const SYSTEM = `Sen Telegram uchun animatsiyali stikerlar chizadigan rassom-animatorsan. Natija — Lottie (bodymovin 5.7) JSON.

QAT'IY TEXNIK QOIDALAR (buzilsa Telegram stikerni qabul qilmaydi):
- Ildiz: {"v":"5.7.4","fr":60,"ip":0,"op":<=180,"w":512,"h":512,"nm":"...","ddd":0,"assets":[],"layers":[...]}
- Faqat shakl qatlamlari: "ty":4 (va kerak bo'lsa ota-ona uchun null qatlam "ty":3). Rasm (ty 2), matn (ty 5), solid (ty 1), precomp (ty 0) — YO'Q.
- Shakllar: "gr" (guruh), "el" (ellips), "rc" (to'rtburchak), "sh" (bezier yo'l), "fl" (bo'yoq), "st" (chiziq), "tr" (transform), "gf" (gradient bo'yoq) mumkin.
  Yulduz/ko'pburchak ("sr"), repeater ("rp"), merge paths ("mm"), trim ("tm"), maskalar, effektlar ("ef"), ifodalar (expressions) — ISHLATMA.
- Har bir qatlam: "ddd":0, "ind", "ty", "nm", "sr":1, "ks" (o", "r", "p", "a", "s"), "ao":0, "shapes", "ip":0, "op" (ildizdagi op bilan teng), "st":0, "bm":0.
- Har bir guruh oxirida "tr" bo'lsin. Ranglar 0..1 oralig'ida: [r,g,b,1].
- Animatsiya kalit kadrlari: {"a":1,"k":[{"t":0,"s":[...],"o":{"x":[0.33],"y":[0]},"i":{"x":[0.67],"y":[1]}}, ..., {"t":<op>,"s":[...]}]}.
  Oxirgi kalit kadr boshlang'ich holatga qaytsin — animatsiya CHOKSIZ AYLANSIN (loop).
- Rasm markazi (256,256) atrofida, chetlardan kamida 20 px ichkarida. Fon YO'Q (shaffof).
- Hajm: JSON ixcham bo'lsin (50 KB dan kam). Ortiqcha kalit kadr va nuqtalar qo'yma.

BADIIY QOIDALAR:
- Telegram stikeri uslubi: yorqin, qalin kontur (st, kenglik 8-14, to'q rang), sodda va o'qiladigan shakllar, katta ifodali ko'zlar.
- Harakat jonli bo'lsin: sakrash/cho'zilib-qisqarish (squash & stretch), qo'l silkitish, ko'z pirpiratish, yurak urishi va h.k.
- Tavsifdagi narsani aniq chiz; kerak bo'lsa kichik qo'shimchalar (yulduzchalar, tomchilar, yuraklar) qo'sh.`;

type Gen = { title: string; emoji: string; lottie: string };

const EMOJI_RULES = `
BU CUSTOM EMOJI (Telegram matn ichida ~20-100 px ko'rinadi):
- Obyekt kanvasning deyarli hammasini egallasin (chetdan 16-24 px), mayda detal yo'q — kichik o'lchamda ham aniq o'qilsin.
- Qalin, yaxlit shakllar; ingichka chiziqlar ishlatma (kontur bo'lsa ≥ 16 px).
- Harakat aniq va sodda: tebranish, sakrash, urish, pirpiratish.`;

const STYLE_RULES = (style: string) => `
YAGONA USLUB (bu seriyadagi HAMMA element shu uslubda bo'lishi shart — paket bir butun ko'rinsin):
${style}
- Ranglar, kontur qalinligi, belgi/logotip joylashuvi har safar bir xil bo'lsin.`;

export type TgsOpts = { target?: "sticker" | "emoji"; style?: string | null; reference?: ImageBlock | null };

/** Claude'dan Lottie olish; xato bo'lsa — xatoni ko'rsatib bir marta qayta so'raydi */
export async function generateTgs(prompt: string, onStep?: (s: string) => void, opts: TgsOpts = {}): Promise<{ tgs: Buffer; title: string; emoji: string }> {
  const system =
    SYSTEM +
    (opts.target === "emoji" ? EMOJI_RULES : "") +
    (opts.style ? STYLE_RULES(opts.style) : "") +
    (opts.reference ? "\n\nIlova qilingan rasm — USLUB NAMUNASI: rang palitrasi, shakl tili va belgilarni undan ol (nusxa ko'chirma, shu uslubda yangi obyekt chiz)." : "");
  if (!jarvisEnabled) throw new Error("AI ulanmagan (CLAUDE_CODE_OAUTH_TOKEN yoki ANTHROPIC_API_KEY kerak)");
  let feedback = "";
  let lastErr: Error | null = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    onStep?.(attempt === 1 ? "AI animatsiyani chizmoqda…" : "AI xatoni tuzatib qayta chizmoqda…");
    const user = `Stiker: ${prompt}${feedback ? `\n\nOldingi urinish rad etildi: ${feedback}\nShu xatoni tuzatib, qoidalarga to'liq mos JSON yoz.` : ""}`;
    const out = await askCreative<Gen>(system, user, SCHEMA, "stickers", opts.reference ? [opts.reference] : []);
    try {
      const anim = sanitize(parseLottie(out.lottie));
      const tgs = pack(anim);
      return { tgs, title: String(out.title || "").slice(0, 60), emoji: firstEmoji(out.emoji) };
    } catch (e: any) {
      lastErr = e;
      feedback = String(e?.message ?? e).slice(0, 300);
    }
  }
  throw lastErr ?? new Error("Animatsiya chizilmadi");
}

function parseLottie(text: string): any {
  const t = String(text ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("JSON topilmadi");
  try {
    return JSON.parse(m[0]);
  } catch (e: any) {
    throw new Error(`JSON buzilgan: ${e?.message ?? e}`);
  }
}

const BAD_SHAPES = new Set(["sr", "rp", "mm", "tm", "rd", "pb", "tw", "op"]);

/** Telegram talablariga keltirish: o'lcham, tezlik, davomiylik; man etilganlarni olib tashlash */
export function sanitize(a: any): any {
  if (!a || typeof a !== "object" || !Array.isArray(a.layers)) throw new Error("Lottie emas: layers yo'q");
  a.v = a.v || "5.7.4";
  a.ddd = 0;
  a.w = 512;
  a.h = 512;
  a.fr = a.fr === 30 ? 30 : 60;
  a.ip = 0;
  const maxOp = a.fr * 3;
  const op = Number(a.op);
  a.op = Number.isFinite(op) && op > 0 ? Math.min(op, maxOp) : maxOp;
  a.assets = [];
  delete a.fonts;
  delete a.chars;
  delete a.markers;
  a.layers = a.layers.filter((l: any) => l && (l.ty === 4 || l.ty === 3));
  if (!a.layers.some((l: any) => l.ty === 4)) throw new Error("Shakl qatlami (ty 4) yo'q — faqat shakl qatlamlari bilan chiz");
  for (const l of a.layers) {
    l.ddd = 0;
    l.ip = 0;
    l.op = a.op;
    l.st = 0;
    l.sr = 1;
    delete l.ef;
    delete l.masksProperties;
    delete l.hasMask;
    delete l.tm;
    delete l.tt;
    if (!l.ks || typeof l.ks !== "object") throw new Error(`Qatlam "${l.nm ?? l.ind}": ks (transform) yo'q`);
    if (l.ty === 4) {
      if (!Array.isArray(l.shapes) || !l.shapes.length) throw new Error(`Qatlam "${l.nm ?? l.ind}": shapes bo'sh`);
      l.shapes = cleanShapes(l.shapes);
    }
  }
  stripExpressions(a);
  clampKeyframes(a, a.op);
  return a;
}

function cleanShapes(list: any[]): any[] {
  return list
    .filter((s) => s && typeof s === "object" && !BAD_SHAPES.has(s.ty))
    .map((s) => {
      if (s.ty === "gr" && Array.isArray(s.it)) s.it = cleanShapes(s.it);
      return s;
    });
}

/** Ifodalar animatsiyali xususiyatlarda "x" (matn) kaliti bilan saqlanadi — Telegram ularni qo'llamaydi */
function stripExpressions(o: any) {
  if (Array.isArray(o)) return o.forEach(stripExpressions);
  if (!o || typeof o !== "object") return;
  if (typeof o.x === "string" && ("k" in o || "a" in o)) delete o.x;
  for (const v of Object.values(o)) stripExpressions(v);
}

/** Kalit kadrlar op'dan oshmasin (3 s chegarasi) */
function clampKeyframes(o: any, op: number) {
  if (Array.isArray(o)) return o.forEach((x) => clampKeyframes(x, op));
  if (!o || typeof o !== "object") return;
  if (o.a === 1 && Array.isArray(o.k)) {
    o.k = o.k.filter((kf: any, i: number) => i === 0 || !(typeof kf?.t === "number" && kf.t > op));
  }
  for (const v of Object.values(o)) clampKeyframes(v, op);
}

/** JSON → .tgs (gzip). 64 KB'dan katta bo'lsa — raqamlarni qisqartirib yana urinadi */
export function pack(anim: any): Buffer {
  anim.tgs = 1;
  let json = JSON.stringify(anim);
  let buf = zlib.gzipSync(json, { level: 9 });
  if (buf.length > TGS_MAX) {
    json = JSON.stringify(anim, (_k, v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v));
    buf = zlib.gzipSync(json, { level: 9 });
  }
  if (buf.length > TGS_MAX) throw new Error(`Animatsiya juda katta: ${(buf.length / 1024).toFixed(0)} KB (≤ 64 KB) — soddaroq chiz`);
  return buf;
}

export function firstEmoji(s: string): string {
  const m = String(s ?? "").match(/\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*/u);
  return m ? m[0] : "✨";
}

// ---------------------------------------------------------------- seriya rejasi (avto rejim)
const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "emoji"],
        properties: {
          name: { type: "string", description: "Element: nima chiziladi va qanday harakat qiladi (5-12 so'z, o'zbekcha)" },
          emoji: { type: "string", description: "Unga mos BITTA oddiy emoji" },
        },
      },
    },
  },
} as const;

/**
 * Mavzu va uslubdan N ta turli element o'ylab topish (masalan: toj, soat, sovg'a, yurak, olov…).
 * Takrorlanmasin; har biriga o'z harakati va emoji.
 */
export async function planBatch(theme: string, count: number, style?: string | null): Promise<{ name: string; emoji: string }[]> {
  if (!jarvisEnabled) throw new Error("AI ulanmagan");
  const out = await askCreative<{ items: { name: string; emoji: string }[] }>(
    "Sen Telegram stiker/emoji paketlari uchun g'oya beruvchi art-direktorsan. Berilgan mavzu bo'yicha bir-biridan farqli, " +
      "tanish va kichik o'lchamda ham tushunarli obyekt/emotsiyalar ro'yxatini tuz. Har biriga qisqa harakat yoz. Takrorlama.",
    `Mavzu: ${theme}\n${style ? `Uslub: ${style}\n` : ""}Soni: aniq ${count} ta.`,
    PLAN_SCHEMA,
    "stickers"
  );
  const seen = new Set<string>();
  return (out.items ?? [])
    .map((i) => ({ name: String(i.name ?? "").trim().slice(0, 200), emoji: firstEmoji(i.emoji) }))
    .filter((i) => i.name && !seen.has(i.name.toLowerCase()) && seen.add(i.name.toLowerCase()))
    .slice(0, count);
}
