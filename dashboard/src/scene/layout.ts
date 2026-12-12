/**
 * Koinot geometriyasi: hamma narsa ekran tekisligida (XY) yotadi, kamera old tomondan qaraydi.
 * To'r — gorizontal ellips (kengligi ≈ 2 × balandligi), chap va o'ngda ikkita bo'sh "ko'z".
 */
export const ELLIPSE = { a: 13, b: 6.6 };

/** Faqat ko'k va binafsha + oq markaz */
export const PALETTE = {
  bg: "#02040a",
  blue: "#3a8fff",
  blueDeep: "#2f7bff",
  cyan: "#7fd4ff",
  ice: "#cfeeff",
  violet: "#8a6cff",
  violetHot: "#a070ff",
  white: "#ffffff",
};

/** Ellips koordinatasi (u, v ∈ [-1..1]) → dunyo koordinatasi */
export const E = (u: number, v: number, z = 0): [number, number, number] => [u * ELLIPSE.a, v * ELLIPSE.b, z];

/** Deterministik tasodif — har safar bir xil koinot */
export function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}
export const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r());

/** Notekis, tishli tashqi chegara: burchakka qarab radius ko'paytuvchisi */
export function boundary(theta: number) {
  return (
    1 +
    0.055 * Math.sin(3 * theta + 0.7) +
    0.045 * Math.sin(7 * theta + 2.1) +
    0.035 * Math.sin(13 * theta + 0.3) +
    0.025 * Math.sin(23 * theta + 1.7)
  );
}

/** Ikki "ko'z" (bo'shliq): rasmdagidek markazning chap va o'ng tomonida */
const EYES = [
  { u: -0.46, v: 0.02, ru: 0.2, rv: 0.38 },
  { u: 0.46, v: 0.09, ru: 0.18, rv: 0.36 },
];
export function eyeDepth(u: number, v: number) {
  let d = 0;
  for (const e of EYES) {
    const q = ((u - e.u) / e.ru) ** 2 + ((v - e.v) / e.rv) ** 2;
    d = Math.max(d, 1 - Math.min(1, q)); // 1 — ko'z markazi, 0 — tashqarida
  }
  return d;
}

/** Nuqta zichligi (0..1): qalin tashqi halqa, markaz atrofida zich qatlam, ko'zlarda deyarli yo'q */
export function density(x: number, y: number) {
  const u = x / ELLIPSE.a;
  const v = y / ELLIPSE.b;
  const re = Math.sqrt(u * u + v * v) / boundary(Math.atan2(v, u));
  if (re > 1.03) return 0;
  if (re > 1) return 0.25; // tishli chet: ozgina chiqib turadi
  const eye = eyeDepth(u, v);
  if (eye > 0.12) return 0.012;
  const rc = Math.sqrt(x * x + (y * 1.25) ** 2);
  if (rc < 1.1) return 0;
  let d = 0.16;
  d += 0.8 * smooth(0.6, 0.82, re); // tashqi halqa
  d += 0.55 * Math.exp(-(((rc - 2.6) / 1.3) ** 2)); // markaz atrofidagi qatlam
  d += 0.35 * Math.exp(-((u / 0.16) ** 2)); // markazdan o'tadigan vertikal ustun
  d *= 1 - eye * 3; // ko'z atrofida siyraklashadi
  return Math.max(0, Math.min(1, d));
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * "Nafas olish": to'r sekin kengayib-torayadi, nuqtalar ozgina tebranadi.
 * Nuqtalar, chiziqlar va iplar bir xil funksiyani ishlatadi — shuning uchun doim ulanib turadi.
 */
export const BREATHE_GLSL = /* glsl */ `
  uniform float uTime;
  vec3 breathe(vec3 p) {
    float w = smoothstep(0.8, 3.5, length(p.xy));
    float s = 1.0 + 0.012 * sin(uTime * 0.55) * w;
    vec3 q = p * vec3(s, s, 1.0);
    q.x += sin(uTime * 0.7 + p.y * 1.3 + p.x * 0.37) * 0.04 * w;
    q.y += cos(uTime * 0.6 + p.x * 1.1 + p.y * 0.21) * 0.04 * w;
    q.z += sin(uTime * 0.5 + p.x * 0.8) * 0.06 * w;
    return q;
  }
`;
/** JS dagi aynan shu funksiya (agent sharlari va bazadagi yulduzlar to'rga mos tebranishi uchun) */
export function breatheJs(x: number, y: number, z: number, t: number): [number, number, number] {
  const len = Math.hypot(x, y);
  const w = smooth(0.8, 3.5, len);
  const s = 1 + 0.012 * Math.sin(t * 0.55) * w;
  return [
    x * s + Math.sin(t * 0.7 + y * 1.3 + x * 0.37) * 0.04 * w,
    y * s + Math.cos(t * 0.6 + x * 1.1 + y * 0.21) * 0.04 * w,
    z + Math.sin(t * 0.5 + x * 0.8) * 0.06 * w,
  ];
}
