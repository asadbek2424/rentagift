/**
 * Koinot geometriyasi: SHAR (sayora). Kenglik = balandlik = chuqurlik.
 * Nom (ELLIPSE) moslik uchun qoldi — a = b = c.
 */
export const SPHERE_R = 8.6;
export const ELLIPSE = { a: SPHERE_R, b: SPHERE_R, c: SPHERE_R };

/** Faqat ko'k va binafsha + oq markaz (holat ranglari alohida) */
export const PALETTE = {
  bg: "#02040a",
  blue: "#3a8fff",
  blueDeep: "#2f7bff",
  cyan: "#7fd4ff",
  ice: "#cfeeff",
  violet: "#8a6cff",
  violetHot: "#a070ff",
  white: "#ffffff",
  escalated: "#ff9a3d", // tushunarsiz/eskalatsiya — bir marta miltillaydi
  error: "#ff4d5e", // xato / uzilgan
  idleGrey: "#5d6677", // sozlanmagan
};

/** Deterministik tasodif — har safar bir xil koinot */
export function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}
export const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r());
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Notekis, tishli tashqi chegara (old ko'rinishdagi burchakka qarab) */
export function boundary(theta: number) {
  return (
    1 +
    0.055 * Math.sin(3 * theta + 0.7) +
    0.045 * Math.sin(7 * theta + 2.1) +
    0.035 * Math.sin(13 * theta + 0.3) +
    0.025 * Math.sin(23 * theta + 1.7)
  );
}

/** Ikki "ko'z": chap va o'ngda ichi bo'sh SHARsimon hajm (dunyo koordinatasida) */
export const EYES: { x: number; y: number; z: number; r: number }[] = []; // sharda "ko'z" bo'shliqlari yo'q
/** 0 — ko'zdan tashqarida, 1 — ko'z markazida (sfera) */
export function eyeDepth3(x: number, y: number, z: number) {
  let d = 0;
  for (const e of EYES) d = Math.max(d, 1 - Math.min(1, Math.hypot(x - e.x, y - e.y, z - e.z) / e.r));
  return d;
}
/** Old tomondan qaraganda ko'z diski ichidami (proyeksiya) */
export function eyeDisc(x: number, y: number) {
  let d = 0;
  for (const e of EYES) d = Math.max(d, 1 - Math.min(1, Math.hypot(x - e.x, y - e.y) / e.r));
  return d;
}

/** Ellipsoid "radiusi": 1 — tashqi qobiq (tishli chegara bilan) */
export function ellRadius(x: number, y: number, z: number) {
  const u = x / ELLIPSE.a;
  const v = y / ELLIPSE.b;
  const w = z / ELLIPSE.c;
  return Math.sqrt(u * u + v * v + w * w) / boundary(Math.atan2(v, u));
}

/**
 * Tugun zichligi (0..1), 3D:
 *  - tashqi qobiq eng zich; qobiq yuqori va pastda qalinroq, chap-o'ng chetlarda ingichkaroq
 *  - old/orqa "qopqoq" siyrakroq — old ko'rinishda halqa va ko'zlar aniq ko'rinsin
 *  - ko'zlar (sfera) ichida tugun yo'q; ularning old/orqa proyeksiyasi ham siyrak
 *  - yadro atrofida zich sharsimon qatlam + yuqori/pastki qobiqqa boradigan vertikal ustun
 */
export function density3(x: number, y: number, z: number) {
  const re = ellRadius(x, y, z);
  if (re > 1.03) return 0;
  if (eyeDepth3(x, y, z) > 0) return 0;
  const rc = Math.hypot(x, y * 1.15, z);
  if (rc < 1.2) return 0;
  const u = x / ELLIPSE.a;
  const v = y / ELLIPSE.b;
  const w = z / ELLIPSE.c;
  const lateral = Math.hypot(u, v) || 1e-6;
  const topness = Math.abs(v) / lateral; // 1 — tepada/pastda, 0 — chap/o'ng chetda
  const inner = 0.8 - 0.05 * topness; // qobiq qalinligi hamma tomonda deyarli bir xil (shar)
  let d = 0.035;
  const shell = smooth(inner, inner + 0.14, re);
  const cap = 1 - 0.55 * smooth(0.32, 0.8, Math.abs(w) / Math.max(re, 1e-6)); // old/orqa qobiq biroz siyrakroq — sayora yuzasi ko'rinadi, yadro ham ko'rinib turadi
  d += 0.95 * shell * cap;
  d += 0.75 * Math.exp(-(((rc - 2.5) / 0.95) ** 2)); // yadro atrofidagi sharsimon qatlam
  d += 0.6 * Math.exp(-(x * x + (z * 0.8) ** 2) / (1.7 * 1.7)) * smooth(0.2, 0.5, Math.abs(v)); // markaziy ustun
  d *= 1 - 0.93 * smooth(0.0, 0.3, eyeDisc(x, y)); // ko'z oldi/orti ham bo'sh — old tomondan ko'z aniq ko'rinsin
  if (re > 1) d *= 0.35; // tishli chet
  return Math.max(0, Math.min(1, d));
}

/** Agent sharlari: AYNAN ellips perimetrida, burchaklar bo'yicha teng (45°), tepa/past ustundan chetda */
/** DUMALOQ TARTIB: agentlar ARES yadrosi atrofida bitta aylanada (orbita), hamma narsa chegara doirasi ichida */
export const ORBIT_R = SPHERE_R * 0.77;
export const BOUND_R = SPHERE_R * 1.13;
export function ringPoint(deg: number): [number, number, number] {
  const t = (deg * Math.PI) / 180;
  return [Math.cos(t) * ORBIT_R, Math.sin(t) * ORBIT_R, 0];
}

/**
 * SAYYORA: agentlar shar sirtida Fibonacci usulida bir tekis tarqaladi (qutblarda to'planmaydi).
 * i — tartib raqami, n — agentlar soni. Natija: [x, y, z], radius ORBIT_R.
 */
export function spherePoint(i: number, n: number): [number, number, number] {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const y = 1 - ((i + 0.5) / n) * 2; // qutblardan biroz ichkarida
  const r = Math.sqrt(1 - y * y);
  const t = golden * i + 0.6;
  return [Math.cos(t) * r * ORBIT_R, y * ORBIT_R, Math.sin(t) * r * ORBIT_R];
}

export function perimeterPoint(deg: number, inset = 0.97, z = 0): [number, number, number] {
  const t = (deg * Math.PI) / 180;
  const k = boundary(t) * inset;
  return [Math.cos(t) * ELLIPSE.a * k, Math.sin(t) * ELLIPSE.b * k, z];
}

/**
 * "Nafas olish": to'r juda sekin kengayib-torayadi, tugunlar ozgina tebranadi (doimiy yagona animatsiya).
 * Nuqtalar, chiziqlar, iplar va sharlar bir xil funksiyani ishlatadi — doim ulanib turadi.
 */
export const BREATHE_GLSL = /* glsl */ `
  uniform float uTime;
  vec3 breathe(vec3 p) {
    float w = smoothstep(0.8, 3.5, length(p));
    float s = 1.0 + 0.01 * sin(uTime * 0.35) * w;
    vec3 q = p * s;
    q.x += sin(uTime * 0.45 + p.y * 1.3 + p.z * 0.37) * 0.035 * w;
    q.y += cos(uTime * 0.4 + p.x * 1.1 + p.z * 0.21) * 0.035 * w;
    q.z += sin(uTime * 0.38 + p.x * 0.8 + p.y * 0.5) * 0.035 * w;
    return q;
  }
`;
export function breatheJs(x: number, y: number, z: number, t: number): [number, number, number] {
  const w = smooth(0.8, 3.5, Math.hypot(x, y, z));
  const s = 1 + 0.01 * Math.sin(t * 0.35) * w;
  return [
    x * s + Math.sin(t * 0.45 + y * 1.3 + z * 0.37) * 0.035 * w,
    y * s + Math.cos(t * 0.4 + x * 1.1 + z * 0.21) * 0.035 * w,
    z * s + Math.sin(t * 0.38 + x * 0.8 + y * 0.5) * 0.035 * w,
  ];
}
