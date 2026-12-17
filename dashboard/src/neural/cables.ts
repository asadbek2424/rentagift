import * as THREE from "three";
import { TRUNKS, lenAt, type Branch } from "./tree";

/**
 * TIRIK TOLALAR — shoxlar endi yassi chiziq emas, spiral o'ralgan hajmli tolalar.
 * Po'stlog'i qorong'i, ichidan nur oqadi. Hamma tola bitta geometriyada (1 draw call),
 * harakat to'liq shaderda: har kadrda JS faqat uniform'larni yangilaydi.
 */

type Spec = { strands: number; seg: number; radial: number; radius: number; min: number; max: number };
const HIGH: Spec[] = [
  { strands: 26, seg: 56, radial: 5, radius: 5, min: 0.24, max: 0.66 },
  { strands: 10, seg: 24, radial: 4, radius: 2.2, min: 0.17, max: 0.4 },
  { strands: 4, seg: 14, radial: 3, radius: 0.9, min: 0.13, max: 0.26 },
  { strands: 2, seg: 8, radial: 3, radius: 0.28, min: 0.05, max: 0.1 },
];
const LOW: Spec[] = [
  { strands: 10, seg: 34, radial: 4, radius: 4.6, min: 0.4, max: 0.9 },
  { strands: 5, seg: 14, radial: 3, radius: 2, min: 0.28, max: 0.5 },
  { strands: 2, seg: 8, radial: 3, radius: 0.5, min: 0.12, max: 0.2 },
];
const TAU = Math.PI * 2;

export function buildCables(branches: Branch[], low: boolean) {
  const spec = low ? LOW : HIGH;
  const list = branches.filter((b) => b.lvl < spec.length);
  let nv = 0;
  let ni = 0;
  for (const b of list) {
    const s = spec[b.lvl];
    nv += s.strands * (s.seg + 1) * (s.radial + 1);
    ni += s.strands * s.seg * s.radial * 6;
  }
  const P = new Float32Array(nv * 3);
  const N = new Float32Array(nv * 3);
  const D = new Float32Array(nv * 4); // yadrodan yo'l, seed, trunk, aylana burchagi (0..1)
  const L = new Float32Array(nv); // daraja
  const I = new Uint32Array(ni);
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rr = (a: number, b: number) => a + (b - a) * rnd();
  const V = () => new THREE.Vector3();
  let v = 0;
  let ii = 0;
  const T = V(), U = V(), W = V(), nrm = V();

  for (const b of list) {
    const s = spec[b.lvl];
    const n = s.seg + 1;
    // umumiy yo'l va uning buralmaydigan ramkasi
    const C: THREE.Vector3[] = [], A: THREE.Vector3[] = [], B: THREE.Vector3[] = [];
    const ref = V();
    for (let k = 0; k < n; k++) {
      const t = k / s.seg, m = 1 - t;
      C.push(V().addScaledVector(b.start, m * m).addScaledVector(b.ctrl, 2 * m * t).addScaledVector(b.end, t * t));
      T.copy(b.ctrl).sub(b.start).multiplyScalar(m).addScaledVector(W.copy(b.end).sub(b.ctrl), t).normalize();
      if (!k) ref.set(0, 1, 0).cross(T).lengthSq() < 1e-3 ? ref.set(1, 0, 0) : ref.normalize();
      ref.addScaledVector(T, -ref.dot(T)).normalize();
      A.push(ref.clone());
      B.push(V().crossVectors(T, ref));
    }
    for (let q = 0; q < s.strands; q++) {
      const inner = b.lvl === 0 && q < 3;
      const a0 = (q / s.strands) * TAU + rr(-0.3, 0.3);
      const turn = (b.lvl === 0 ? 1.6 : 1.1) * rr(0.75, 1.25);
      const rad = inner ? 0.18 : rr(0.5, 1);
      const loose = !inner && rnd() < 0.2 ? rr(0.7, 1.6) : 0;
      const wob = rr(1, 3), ph = rr(0, TAU);
      const thick = inner ? s.max * 1.3 : rr(s.min, s.max);
      const sd = rnd();
      const pts = C.map((c, k) => {
        const t = k / s.seg;
        const pinch = 1 - 0.75 * Math.pow(Math.max(0, (t - 0.8) / 0.2), 1.5);
        const r = s.radius * rad * (0.6 + 0.4 * Math.min(1, t * 5)) * (1 - 0.45 * t) * pinch * (1 + loose * Math.sin(t * Math.PI));
        const a = a0 + turn * TAU * t + 0.35 * Math.sin(t * wob * TAU + ph);
        return c.clone().addScaledVector(A[k], Math.cos(a) * r).addScaledVector(B[k], Math.sin(a) * r);
      });
      const base = v;
      const R = s.radial + 1;
      for (let k = 0; k < n; k++) {
        const t = k / s.seg;
        T.subVectors(pts[Math.min(k + 1, n - 1)], pts[Math.max(k - 1, 0)]).normalize();
        U.copy(A[k]).addScaledVector(T, -A[k].dot(T)).normalize();
        W.crossVectors(T, U);
        const r = thick * (1.15 - 0.75 * t);
        for (let j = 0; j < R; j++) {
          const a = (j / s.radial) * TAU;
          nrm.copy(U).multiplyScalar(Math.cos(a)).addScaledVector(W, Math.sin(a));
          P[v * 3] = pts[k].x + nrm.x * r;
          P[v * 3 + 1] = pts[k].y + nrm.y * r;
          P[v * 3 + 2] = pts[k].z + nrm.z * r;
          N[v * 3] = nrm.x;
          N[v * 3 + 1] = nrm.y;
          N[v * 3 + 2] = nrm.z;
          D[v * 4] = b.path0 + (b.path1 - b.path0) * t;
          D[v * 4 + 1] = sd;
          D[v * 4 + 2] = b.trunk;
          D[v * 4 + 3] = j / s.radial;
          L[v] = b.lvl;
          if (k < s.seg && j < s.radial) {
            const x = base + k * R + j;
            I[ii++] = x; I[ii++] = x + 1; I[ii++] = x + R;
            I[ii++] = x + 1; I[ii++] = x + R + 1; I[ii++] = x + R;
          }
          v++;
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("aD", new THREE.BufferAttribute(D, 4));
  g.setAttribute("aLvl", new THREE.BufferAttribute(L, 1));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  return g;
}

export const cableVert = /* glsl */ `
uniform float uTime;
uniform float uOn[${TRUNKS}];
uniform float uLevel[${TRUNKS}];
uniform float uHit[${TRUNKS}];
uniform float uBorn[${TRUNKS}];
uniform float uScale;
uniform vec2 uRun[${TRUNKS}];
attribute vec4 aD;
attribute float aLvl;
varying vec3 vN, vP;
varying vec4 vD;
varying float vOn, vLevel, vHit, vBorn;
varying vec2 vRun;
void main() {
  int ti = int(aD.z + 0.5);
  vD = aD;
  vOn = uOn[ti];
  vLevel = uLevel[ti];
  vHit = uHit[ti];
  vRun = aLvl < 0.5 ? uRun[ti] : vec2(-999.0, 1.0);
  vBorn = uBorn[ti] > 0.0 ? (uTime - uBorn[ti]) * 45.0 : 1e4;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalMatrix * normal;
  mv.xyz += vN * 0.4 * max(-mv.z, 0.0) / uScale; // uzoqdan tola piksel orasida uzilib qolmaydi
  vP = mv.xyz;
  gl_Position = projectionMatrix * mv;
  // mayda shoxlar juda uzoqdan ko'rinmaydi (miltillash bo'lmasin)
  if (aLvl > 2.5 && -mv.z > ${(lenAt(3) * 30).toFixed(1)}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

export const cableFrag = /* glsl */ `
uniform float uTime;
uniform float uWave;
uniform float uFlow;
uniform float uDim;
varying vec3 vN, vP;
varying vec4 vD;
varying float vOn, vLevel, vHit, vBorn;
varying vec2 vRun;
void main() {
  float d = vD.x, s = vD.y, ang = vD.w * 6.2832;
  if (d > vBorn) discard;                                   // yangi agent — shoxi o'sib chiqadi
  vec3 N = normalize(vN), E = normalize(-vP);
  float alive = smoothstep(uWave + 4.0, uWave - 18.0, d);    // uyg'onish to'lqini o'tgan joy
  float front = exp(-pow((d - uWave) * 0.1, 2.0));
  // po'stloq tolachalari
  float g1 = sin(ang * 5.0 + d * 0.42 + s * 50.0 + 1.3 * sin(d * 0.5 + s * 9.0));
  float g2 = sin(ang * 9.0 - d * 0.7 + s * 80.0 + sin(d * 1.1));
  float groove = smoothstep(-0.5, 0.9, g1 * 0.6 + g2 * 0.4);
  float thread = pow(max(g1 * 0.65 + g2 * 0.35, 0.0), 7.0);
  // yadro — yorug'lik manbai
  vec3 core = (viewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz - vP;
  float cd = length(core);
  vec3 L = core / cd;
  float dif = max(dot(N, L), 0.0);
  float rim = pow(1.0 - max(dot(N, E), 0.0), 2.5);
  float spec = pow(max(dot(N, normalize(L + E)), 0.0), 34.0);
  float lit = (0.25 + 0.75 * alive) / (1.0 + cd * cd * 0.0001);
  vec3 c = vec3(0.01, 0.016, 0.03);
  c += (vec3(0.08, 0.3, 0.7) * dif * lit * 0.8 + vec3(0.06, 0.12, 0.28) * rim * (0.35 + 0.65 * alive) + vec3(0.8, 0.95, 1.0) * spec * lit * 0.9) * (0.15 + 0.85 * groove);
  // oqayotgan nur: boshi yorqin, dumi uzun; ishlayotgan agentda tez va zich
  float x = d * 0.0135 - uTime * mix(0.07, 0.3, vLevel) + s * 7.3;
  float f = fract(x);
  float head = pow(f, 9.0) * smoothstep(1.0, 0.95, f);
  float gate = step(1.0 - mix(0.04, 0.9, vLevel), fract(s * 91.7 + floor(x) * 0.37));
  vec3 green = vec3(0.45, 0.85, 1.0), gold = vec3(0.78, 0.5, 1.0);
  float on = alive * vOn;
  c += mix(green, gold, head * head) * head * gate * on * uFlow * mix(1.5, 3.6, vLevel) * (0.35 + 0.4 * groove + 1.2 * thread);
  float vein = 0.75 + 0.25 * sin(d * 1.5 + s * 40.0);
  c += mix(green, vec3(0.6, 0.55, 1.0), smoothstep(40.0, 160.0, d)) * on * vein * (0.06 + 0.26 * vLevel * vLevel) * (0.15 + 2.2 * thread) * (0.5 + step(0.55, s));
  c += mix(green, gold, 0.6) * front * 2.6 * (0.25 + 0.75 * vOn) * (0.5 + 0.5 * groove);
  c += mix(green, gold, 0.25) * vHit * vOn * (0.12 + 1.6 * thread);
  // real hodisa: impuls yadro ↔ agent kabeli bo'ylab yuradi
  float rx = (d - vRun.x) * vRun.y;
  float run = step(-500.0, vRun.x) * (rx > 0.0 ? exp(-rx * rx * 0.15) : exp(rx * 0.07));
  c += mix(green, gold, 0.5) * run * (1.6 + 2.0 * thread + groove);
  // uzoqdagisi tumanga kiradi
  float fog = 1.0 - exp(-max(-vP.z - 240.0, 0.0) * 0.0032);
  c = mix(c, vec3(0.01, 0.03, 0.07), fog * 0.85);
  gl_FragColor = vec4(c * mix(0.35, 1.0, smoothstep(0.4, 1.0, uDim)) * smoothstep(0.1, 1.5, -vP.z), 1.0);
}`;

/** Fon: to'q moviy-yashil tumanlik va qora bulutlar (tolalardan doim xiraroq) */
export const skyVert = /* glsl */ `
varying vec3 v;
void main() {
  v = normalize(position);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); // fon doim kamera atrofida
}`;
export const skyFrag = /* glsl */ `
uniform float uTime;
uniform float uWave;
varying vec3 v;
float h(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fb(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * n(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
void main() {
  vec3 p = v * 2.6 + 20.0;
  p.x += uTime * 0.006;
  float w = fb(p), a = fb(p + w * 1.7), b = fb(p * 1.7 - w + 9.0);
  vec3 c = vec3(0.004, 0.006, 0.016);
  c += vec3(0.02, 0.06, 0.16) * pow(smoothstep(0.36, 0.78, a), 1.4);
  c += vec3(0.12, 0.04, 0.18) * pow(smoothstep(0.4, 0.78, b), 1.5);
  c *= 1.0 - 0.9 * smoothstep(0.48, 0.7, fb(p * 1.3 + 31.0));
  gl_FragColor = vec4(c * mix(0.4, 1.0, smoothstep(20.0, 150.0, uWave)), 1.0);
}`;
