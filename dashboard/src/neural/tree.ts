import * as THREE from "three";

/**
 * ARES NEURAL UNIVERSE — bitta uzluksiz fazodagi daraxtsimon/yulduzsimon neyron tarmoq.
 *
 * Markazdagi yadrodan N ta asosiy shox (trunk) chiqadi; har biri rekursiv shoxlanadi (har darajada ~0.6 marta qisqaradi).
 * Har bir chiziq/nuqta o'z darajasini (lvl) biladi: shader kamera masofasiga qarab mayda darajalarni asta ochadi —
 * uzoqdan butun olam (3-rasm), yaqinlashganda tolalar (2-rasm), juda yaqinda zich mayda tugunlar (1-rasm).
 *
 * Bu — tarmoqning vizual skeleti (deterministik, seed bilan). Real ma'lumot (agentlar, tugunlar, bog'lanishlar)
 * shu skeletga ulanadi: agent — o'z shoxining uchida, uning tugunlari — shu shox ichidagi tugunlarda.
 */

export const BASE_LEN = 60;
export const SHRINK = 0.6;
export const TRUNKS = 20;
/** lvl darajasidagi shox uzunligi (LOD shader bilan bir xil formula) */
export const lenAt = (lvl: number) => BASE_LEN * Math.pow(SHRINK, lvl);

export type Tree = {
  lines: THREE.BufferGeometry;
  fibers: THREE.BufferGeometry; // yo'g'on shoxlar bo'ylab porlash nuqtalari
  joints: THREE.BufferGeometry; // shoxlanish tugunlari
  clusters: THREE.BufferGeometry; // uzoqdan ko'rinadigan klaster porlashlari
  nebula: THREE.BufferGeometry; // tuman (nebula)
  trunkTip: THREE.Vector3[]; // agent joyi
  trunkDir: THREE.Vector3[];
  /** har trunk uchun real tugunlar joylashadigan nuqtalar (lvl 1..5) */
  pool: { pos: THREE.Vector3; lvl: number }[][];
  /** kamera bosqichini aniqlash uchun (lvl ≤ 4) */
  probe: Float32Array;
};

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const C_CORE = new THREE.Color("#e8ff8a");
const C_GREEN = new THREE.Color("#3dff8e");
const C_TEAL = new THREE.Color("#22e0c8");
const C_CYAN = new THREE.Color("#3ab8ff");
const C_BLUE = new THREE.Color("#4a6dff");
const C_GOLD = new THREE.Color("#ffc94d");

/** Rang: yadro yaqinida oltin-yashil → yashil → moviy → ko'k (chetlarda) */
function colorAt(r: number, lvl: number, rand: () => number, out: THREE.Color) {
  const t = Math.min(1, r / 170);
  if (t < 0.25) out.copy(C_CORE).lerp(C_GREEN, t / 0.25);
  else if (t < 0.5) out.copy(C_GREEN).lerp(C_TEAL, (t - 0.25) / 0.25);
  else if (t < 0.75) out.copy(C_TEAL).lerp(C_CYAN, (t - 0.5) / 0.25);
  else out.copy(C_CYAN).lerp(C_BLUE, (t - 0.75) / 0.25);
  if (lvl >= 4 && rand() < 0.04) out.copy(C_GOLD); // oz miqdorda oltin
  return out;
}

class Buf {
  a: Record<string, number[]> = {};
  push(k: string, ...v: number[]) {
    (this.a[k] ??= []).push(...v);
  }
  geo(sizes: Record<string, number>) {
    const g = new THREE.BufferGeometry();
    for (const [k, n] of Object.entries(sizes)) {
      const arr = new Float32Array(this.a[k] ?? []);
      g.setAttribute(k, new THREE.BufferAttribute(arr, n));
    }
    g.computeBoundingSphere();
    return g;
  }
}

export function buildTree(depth: number, seed = 7): Tree {
  const rand = rng(seed);
  const L = new Buf();
  const F = new Buf();
  const J = new Buf();
  const C = new Buf();
  const N = new Buf();
  const pool: { pos: THREE.Vector3; lvl: number }[][] = Array.from({ length: TRUNKS }, () => []);
  const probe: number[] = [];
  const trunkTip: THREE.Vector3[] = [];
  const trunkDir: THREE.Vector3[] = [];
  const col = new THREE.Color();
  const tmp = new THREE.Vector3();
  const p = new THREE.Vector3();
  const prev = new THREE.Vector3();

  const perp = (d: THREE.Vector3) => {
    const a = Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(d, a).normalize();
    const v = new THREE.Vector3().crossVectors(d, u).normalize();
    const ang = rand() * Math.PI * 2;
    return u.multiplyScalar(Math.cos(ang)).add(v.multiplyScalar(Math.sin(ang)));
  };

  /** Shox: kvadratik egri chiziq; qaytaradi — pastki daraxt tugunlari yig'indisi (klaster markazi uchun) */
  function branch(start: THREE.Vector3, dir: THREE.Vector3, len: number, lvl: number, path0: number, trunk: number): [THREE.Vector3, number] {
    const bend = perp(dir);
    const ctrl = start.clone().addScaledVector(dir, len * 0.5).addScaledVector(bend, len * (0.08 + rand() * 0.22));
    const end = start.clone().addScaledVector(dir, len).addScaledVector(perp(dir), len * rand() * 0.12);
    const steps = lvl < 2 ? 18 : lvl < 4 ? 9 : 5;
    const seedA = rand();
    const pts: THREE.Vector3[] = [];
    const paths: number[] = [];
    let path = path0;
    prev.copy(start);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      p.set(0, 0, 0).addScaledVector(start, mt * mt).addScaledVector(ctrl, 2 * mt * t).addScaledVector(end, t * t);
      if (i > 0) path += p.distanceTo(prev);
      pts.push(p.clone());
      paths.push(path);
      prev.copy(p);
    }
    for (let i = 0; i < steps; i++) {
      for (const k of [i, i + 1]) {
        const q = pts[k];
        colorAt(q.length(), lvl, rand, col);
        L.push("position", q.x, q.y, q.z);
        L.push("aCol", col.r, col.g, col.b);
        L.push("aLvl", lvl);
        L.push("aPath", paths[k]);
        L.push("aSeed", seedA);
        L.push("aTrunk", trunk);
      }
    }
    // yo'g'on shoxlar: zich porlash nuqtalari (nurli tola hissi)
    if (lvl <= 3) {
      const dens = lvl === 0 ? 5 : lvl === 1 ? 3 : 2;
      for (let i = 0; i < steps * dens; i++) {
        const t = (i + rand()) / (steps * dens);
        const mt = 1 - t;
        p.set(0, 0, 0).addScaledVector(start, mt * mt).addScaledVector(ctrl, 2 * mt * t).addScaledVector(end, t * t);
        p.addScaledVector(perp(dir), len * 0.012 * (4 - lvl) * rand());
        colorAt(p.length(), lvl, rand, col);
        F.push("position", p.x, p.y, p.z);
        F.push("aCol", col.r, col.g, col.b);
        F.push("aLvl", lvl);
        F.push("aSize", 2.2 * Math.pow(0.62, lvl) * (0.6 + rand() * 0.8));
        F.push("aPath", path0 + (path - path0) * t);
        F.push("aTrunk", trunk);
      }
    }
    // shoxlanish tuguni (uchida)
    const hub = lvl <= 2 || rand() < 0.12;
    colorAt(end.length(), lvl, rand, col);
    J.push("position", end.x, end.y, end.z);
    J.push("aCol", col.r, col.g, col.b);
    J.push("aLvl", lvl);
    J.push("aSize", (hub ? 1.8 : 0.85) * Math.pow(0.66, lvl)); // tugun o'lchami shox uzunligiga mos
    J.push("aPath", path);
    J.push("aTrunk", trunk);
    if (lvl >= 1 && lvl <= 5) pool[trunk].push({ pos: end.clone(), lvl });
    if (lvl <= 4) probe.push(end.x, end.y, end.z);
    // tuman: katta shoxlar atrofida
    if (lvl <= 1 || (lvl === 2 && rand() < 0.35)) {
      const m = start.clone().lerp(end, 0.4 + rand() * 0.4);
      colorAt(m.length() * (0.8 + rand() * 0.5), 0, rand, col);
      if (rand() < 0.3) col.lerp(C_BLUE, 0.5);
      N.push("position", m.x, m.y, m.z);
      N.push("aCol", col.r, col.g, col.b);
      N.push("aSize", len * (0.9 + rand() * 1.1));
    }

    let sum = end.clone();
    let cnt = 1;
    if (lvl < depth) {
      const k = lvl === 0 ? 4 : lvl < 3 ? 3 : rand() < 0.5 ? 2 : 3;
      for (let c = 0; c < k; c++) {
        // bolalar shox bo'ylab (0.45..1) chiqadi — daraxtsimon ko'rinish
        const t = c === k - 1 ? 1 : 0.45 + rand() * 0.5;
        const idx = Math.round(t * steps);
        const at = pts[idx];
        const angle = (lvl === 0 ? 0.35 : 0.45) + rand() * 0.55;
        const axis = perp(dir);
        const nd = dir.clone().applyAxisAngle(axis, angle);
        // markazdan uzoqlashishga moyil (olam kengayadi, o'ziga qaytib kelmaydi)
        tmp.copy(at).normalize();
        nd.multiplyScalar(0.75).addScaledVector(tmp, 0.25).normalize();
        const [s, n] = branch(at, nd, len * (0.55 + rand() * 0.15), lvl + 1, paths[idx], trunk);
        sum.add(s);
        cnt += n;
      }
    }
    // klaster: 3-daraja pastki daraxtining markazi — uzoqdan bitta porlash bo'lib ko'rinadi
    if (lvl === 3 || lvl === 4) {
      const c = sum.clone().divideScalar(cnt);
      colorAt(c.length(), 2, rand, col);
      C.push("position", c.x, c.y, c.z);
      C.push("aCol", col.r, col.g, col.b);
      C.push("aLvl", lvl);
      C.push("aSize", Math.sqrt(cnt) * (lvl === 3 ? 0.45 : 0.32));
      C.push("aTrunk", trunk);
    }
    return [sum, cnt];
  }

  // asosiy shoxlar: Fibonacci shar bo'yicha (+ kichik tasodif) — yulduzsimon olam
  for (let i = 0; i < TRUNKS; i++) {
    const y = 1 - (2 * (i + 0.5)) / TRUNKS;
    const r = Math.sqrt(1 - y * y);
    const th = i * Math.PI * (3 - Math.sqrt(5));
    const d = new THREE.Vector3(Math.cos(th) * r, y * 0.85, Math.sin(th) * r).add(new THREE.Vector3((rand() - 0.5) * 0.3, (rand() - 0.5) * 0.3, (rand() - 0.5) * 0.3)).normalize();
    const start = d.clone().multiplyScalar(3);
    const len = BASE_LEN * (0.85 + rand() * 0.35);
    trunkDir.push(d);
    // trunk uchi (agent joyi) — egri chiziq uchiga yaqin (taxminan); aniq nuqta junction'dan olinadi
    const before = J.a.position?.length ?? 0;
    branch(start, d, len, 0, 3, i);
    const jp = J.a.position!;
    // birinchi qo'shilgan junction — trunk uchi
    trunkTip.push(new THREE.Vector3(jp[before], jp[before + 1], jp[before + 2]));
  }

  return {
    lines: L.geo({ position: 3, aCol: 3, aLvl: 1, aPath: 1, aSeed: 1, aTrunk: 1 }),
    fibers: F.geo({ position: 3, aCol: 3, aLvl: 1, aSize: 1, aPath: 1, aTrunk: 1 }),
    joints: J.geo({ position: 3, aCol: 3, aLvl: 1, aSize: 1, aPath: 1, aTrunk: 1 }),
    clusters: C.geo({ position: 3, aCol: 3, aLvl: 1, aSize: 1, aTrunk: 1 }),
    nebula: N.geo({ position: 3, aCol: 3, aSize: 1 }),
    trunkTip,
    trunkDir,
    pool,
    probe: new Float32Array(probe),
  };
}
