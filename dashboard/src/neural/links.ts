import * as THREE from "three";

/**
 * REAL BOG'LANISHLAR — har bir ip bazadagi bitta haqiqiy aloqa.
 * Tinch paytda ip qorong'i; nur faqat serverdan real hodisa kelganda, o'sha ip bo'ylab, o'z yo'nalishida oqadi.
 * Iplar yadroga tortilib dastalanadi (edge bundling) — osmonga sochilib ketmaydi.
 */
export type LinkSpec = { key: string; a: THREE.Vector3; b: THREE.Vector3; color: THREE.Color; w: number };

const c1 = new THREE.Vector3();
const c2 = new THREE.Vector3();
const off = new THREE.Vector3();
/** Ip yo'li: A→B va B→A bir xil chiziq (impuls aynan ip ustidan yuradi) */
export function linkPoint(a: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3) {
  const pull = Math.min(0.5, (0.6 * a.distanceTo(b)) / (a.length() + b.length() + 1));
  c1.copy(a).multiplyScalar(1 - pull);
  c2.copy(b).multiplyScalar(1 - pull);
  // har ip o'z yo'liga ega: bir tugundan chiqqan iplar bitta yassi dasta bo'lib qolmaydi (a+b — ikki yo'nalishda bir xil)
  const s = a.distanceTo(b) * 0.13;
  const x = (a.x + b.x) * 1.7, y = (a.y + b.y) * 2.3, z = (a.z + b.z) * 1.9;
  off.set(Math.sin(y + z), Math.sin(z + x), Math.sin(x + y)).multiplyScalar(s);
  c1.add(off);
  c2.add(off);
  const m = 1 - t;
  return out
    .set(0, 0, 0)
    .addScaledVector(a, m * m * m)
    .addScaledVector(c1, 3 * m * m * t)
    .addScaledVector(c2, 3 * m * t * t)
    .addScaledVector(b, t * t * t);
}

/** Har ip holati: R — impuls boshi (0..1, yo'q bo'lsa -9), G — iliqlik, B — ajratish, A — yo'nalish × tur */
export const HEAT_W = 1024;
export type Heat = { data: Float32Array; tex: THREE.DataTexture };
export function makeHeat(n: number): Heat {
  const h = Math.max(1, Math.ceil(n / HEAT_W));
  const data = new Float32Array(HEAT_W * h * 4);
  for (let i = 0; i < HEAT_W * h; i++) data.set([-9, 0, 1, 1], i * 4);
  const tex = new THREE.DataTexture(data, HEAT_W, h, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  return { data, tex };
}

const SEG = 18;
const RAD = 3;
export function buildLinks(list: LinkSpec[]) {
  const R = RAD + 1;
  const nv = list.length * (SEG + 1) * R;
  const P = new Float32Array(nv * 3);
  const N = new Float32Array(nv * 3);
  const C = new Float32Array(nv * 3);
  const L = new Float32Array(nv * 4); // ip raqami, t, uzunlik, vazn
  const I = new Uint32Array(list.length * SEG * RAD * 6);
  const pts = Array.from({ length: SEG + 1 }, () => new THREE.Vector3());
  const T = new THREE.Vector3(), U = new THREE.Vector3(), W = new THREE.Vector3(), q = new THREE.Vector3();
  let v = 0;
  let ii = 0;
  list.forEach((e, idx) => {
    let len = 0;
    for (let k = 0; k <= SEG; k++) {
      linkPoint(e.a, e.b, k / SEG, pts[k]);
      if (k) len += pts[k].distanceTo(pts[k - 1]);
    }
    T.subVectors(pts[1], pts[0]).normalize();
    U.set(0, 1, 0);
    if (Math.abs(T.y) > 0.9) U.set(1, 0, 0);
    const base = v;
    for (let k = 0; k <= SEG; k++) {
      T.subVectors(pts[Math.min(k + 1, SEG)], pts[Math.max(k - 1, 0)]).normalize();
      U.addScaledVector(T, -U.dot(T)).normalize();
      W.crossVectors(T, U);
      for (let j = 0; j < R; j++, v++) {
        const a = (j / RAD) * Math.PI * 2;
        q.copy(U).multiplyScalar(Math.cos(a)).addScaledVector(W, Math.sin(a));
        P.set([pts[k].x, pts[k].y, pts[k].z], v * 3);
        N.set([q.x, q.y, q.z], v * 3);
        C.set([e.color.r, e.color.g, e.color.b], v * 3);
        L.set([idx, k / SEG, len, e.w], v * 4);
        if (k < SEG && j < RAD) {
          const x = base + k * R + j;
          I.set([x, x + 1, x + R, x + 1, x + R + 1, x + R], ii);
          ii += 6;
        }
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("aCol", new THREE.BufferAttribute(C, 3));
  g.setAttribute("aL", new THREE.BufferAttribute(L, 4));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  return g;
}

export const fiberVert = /* glsl */ `
uniform sampler2D uHeat;
uniform float uScale;
uniform float uWave;
attribute vec3 aCol;
attribute vec4 aL;
varying vec3 vCol, vN, vP;
varying vec4 vL, vH;
varying float vA;
void main() {
  int i = int(aL.x + 0.5);
  vH = texelFetch(uHeat, ivec2(i % ${HEAT_W}, i / ${HEAT_W}), 0);
  vL = aL;
  vCol = aCol;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(-mv.z, 0.1);
  float px = d / uScale;                       // bitta piksel kattaligi (dunyo birligida)
  float r = 0.035 + 0.10 * aL.w + 0.06 * step(1.5, vH.z);
  r = min(r, px * 1.8);                        // yaqinda ham ip bo'lib qoladi
  float sel = step(1.5, vH.z), run = step(-1.0, vH.x);
  float rr = max(r, px * (0.62 + 0.25 * sel + 0.75 * run));                // uzoqdan ham uzilib ko'rinmaydi
  vA = mix(1.0, max(0.6, max(sel, run)), clamp(1.0 - r / rr, 0.0, 1.0)) * smoothstep(1.0, 8.0, d) * smoothstep(length(position) - 5.0, length(position) + 12.0, uWave);
  mv.xyz += normalMatrix * normal * rr;
  vP = mv.xyz;
  vN = normalMatrix * normal;
  gl_Position = projectionMatrix * mv;
}`;

export const fiberFrag = /* glsl */ `
uniform float uDim;
varying vec3 vCol, vN, vP;
varying vec4 vL, vH;
varying float vA;
void main() {
  float face = max(dot(normalize(vN), normalize(-vP)), 0.0);
  float dirn = sign(vH.w), kind = abs(vH.w);
  float x = (vL.y - vH.x) * dirn * vL.z;         // impuls boshigacha masofa
  float run = step(-1.0, vH.x) * (x > 0.0 ? exp(-x * x * 0.5) : exp(x * 0.06));
  vec3 hot = kind > 2.5 ? vec3(1.0, 0.16, 0.16) : kind > 1.5 ? vec3(1.0, 0.82, 0.32) : vec3(0.45, 1.0, 0.62);
  vec3 c = vCol * (0.08 + 0.3 * vL.w) * (0.35 + 0.65 * face);
  c += vCol * vH.y * 0.9;                        // yaqinda ishlatilgan ip iliq turadi
  c += vCol * step(1.5, vH.z) * 0.8;             // tanlangan tugun iplari
  c *= vH.z < 0.5 ? 0.3 : 1.0;
  c *= max(step(1.5, vH.z), mix(0.35, 1.0, smoothstep(0.4, 1.0, uDim)));
  c += hot * run * 7.0;
  gl_FragColor = vec4(c, clamp(vA, 0.0, 1.0));
}`;
