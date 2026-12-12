import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { BREATHE_GLSL, ELLIPSE, PALETTE, boundary, density, eyeDepth, gauss, rng } from "./layout";

/**
 * Rasmdagi to'r (plexus) + markazdan chiqadigan egri iplar + vertikal oqim.
 * Hamma chiziqlar — BITTA LineSegments, hamma nuqtalar — BITTA Points (FPS uchun).
 */

const C = (hex: string) => new THREE.Color(hex);
const BLUE = C(PALETTE.blue);
const DEEP = C(PALETTE.blueDeep);
const CYAN = C(PALETTE.cyan);
const ICE = C(PALETTE.ice);
const VIOLET = C(PALETTE.violet);
const VIOLET_HOT = C(PALETTE.violetHot);

type Built = { lines: THREE.BufferGeometry; points: THREE.BufferGeometry };

function build(low: boolean): Built {
  const r = rng(2026);
  const { a, b } = ELLIPSE;

  // ---------- 1. To'r tugunlari (zichlik xaritasi bo'yicha) ----------
  const target = low ? 1300 : 2900;
  const P: THREE.Vector3[] = [];
  let guard = 0;
  while (P.length < target && guard++ < target * 60) {
    const x = (r() * 2 - 1) * a * 1.05;
    const y = (r() * 2 - 1) * b * 1.05;
    if (r() > density(x, y)) continue;
    const u = x / a;
    const v = y / b;
    const re = Math.sqrt(u * u + v * v);
    P.push(new THREE.Vector3(x, y, gauss(r) * 0.3 * (0.6 + re)));
  }
  const N = P.length;

  // ---------- 2. K-yaqin qo'shnilar (to'g'ri chiziqlar) ----------
  const CELL = 1.5;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
  P.forEach((p, i) => {
    const k = key(p.x, p.y);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  });
  const edges = new Set<number>();
  const pairs: [number, number][] = [];
  for (let i = 0; i < N; i++) {
    const p = P[i];
    const cx = Math.floor(p.x / CELL);
    const cy = Math.floor(p.y / CELL);
    const near: [number, number][] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (j === i) continue;
          const d = p.distanceToSquared(P[j]);
          if (d < 2.1 * 2.1) near.push([d, j]);
        }
    near.sort((x, y) => x[0] - y[0]);
    const k = 4 + (r() < 0.4 ? 1 : 0);
    for (const [, j] of near.slice(0, k)) {
      const id = i < j ? i * N + j : j * N + i;
      if (edges.has(id)) continue;
      edges.add(id);
      pairs.push([i, j]);
    }
  }

  // ---------- chiziq buferlari ----------
  const pos: number[] = [];
  const col: number[] = [];
  const alpha: number[] = [];
  const tt: number[] = [];
  const phase: number[] = [];
  const flow: number[] = [];
  const seg = (p: THREE.Vector3, q: THREE.Vector3, cp: THREE.Color, cq: THREE.Color, ap: number, aq: number, tp: number, tq: number, ph: number, fl: number) => {
    pos.push(p.x, p.y, p.z, q.x, q.y, q.z);
    col.push(cp.r, cp.g, cp.b, cq.r, cq.g, cq.b);
    alpha.push(ap, aq);
    tt.push(tp, tq);
    phase.push(ph, ph);
    flow.push(fl, fl);
  };

  for (const [i, j] of pairs) {
    const c = r() < 0.1 ? BLUE.clone().lerp(VIOLET, 0.55) : BLUE.clone().lerp(CYAN, r() * 0.35);
    const al = 0.36 + r() * 0.2;
    // har 9-chiziqda impuls oqadi
    seg(P[i], P[j], c, c, al, al, 0, 1, r(), r() < 0.11 ? 0.18 + r() * 0.2 : 0);
  }

  // ---------- 3. Markazdan chiqadigan egri iplar (magnit maydon chiziqlari kabi) ----------
  const reOf = (p: THREE.Vector3) => Math.hypot(p.x / a, p.y / b);
  const near = P.filter((p) => reOf(p) < 0.45);
  const far = P.filter((p) => reOf(p) >= 0.45 && reOf(p) < 0.9);
  const FIL = low ? 120 : 260;
  for (let f = 0, tries = 0; f < FIL && tries < FIL * 20; tries++) {
    // ko'p iplar markaz atrofidagi qatlamga, kamrog'i tashqi halqaga boradi
    const pool = r() < 0.75 ? near : far;
    const end = pool[Math.floor(r() * pool.length)];
    const dir = end.clone().setZ(0).normalize();
    // iplar yadrodan asosan tepaga/pastga chiqib, keyin yon tomonga buriladi
    const vert = new THREE.Vector3(0, Math.sign(end.y || 1), 0);
    const start = dir.clone().lerp(vert, 0.55).normalize().multiplyScalar(0.35 + r() * 0.2);
    const L = end.length();
    const p1 = start.clone().add(dir.clone().lerp(vert, 0.5 + r() * 0.35).normalize().multiplyScalar(L * (0.3 + r() * 0.2)));
    const p2 = end.clone().sub(dir.clone().multiplyScalar(L * (0.25 + r() * 0.15))).add(new THREE.Vector3(0, gauss(r) * 0.6, 0));
    const curve = new THREE.CubicBezierCurve3(start, p1, p2, end);
    const pts = curve.getPoints(20);
    // "ko'z"lar qorong'i qolsin: ko'z ichidan o'tadigan iplarning ko'pini tashlaymiz
    const crossesEye = pts.some((q) => eyeDepth(q.x / a, q.y / b) > 0.5);
    if (crossesEye && r() < 0.8) continue;
    f++;
    const base = r() < 0.4 ? VIOLET.clone().lerp(VIOLET_HOT, r()) : BLUE.clone().lerp(CYAN, r() * 0.6);
    const ph = r();
    const fl = r() < 0.5 ? 0.22 + r() * 0.25 : 0;
    for (let s = 0; s < pts.length - 1; s++) {
      const t0 = s / (pts.length - 1);
      const t1 = (s + 1) / (pts.length - 1);
      const c0 = base.clone().lerp(ICE, Math.max(0, 0.6 - t0 * 1.6));
      const c1 = base.clone().lerp(ICE, Math.max(0, 0.6 - t1 * 1.6));
      // markazda yorqin, uzoqlashgan sari xiralashadi
      seg(pts[s], pts[s + 1], c0, c1, 0.75 * (1 - t0 * 0.75), 0.75 * (1 - t1 * 0.75), t0, t1, ph, fl);
    }
  }

  // ---------- 4. Vertikal oqim (optik tolalar) ----------
  const fibre = (count: number, up: boolean, strength: number) => {
    for (let f = 0; f < count; f++) {
      const x0 = gauss(r) * 0.3;
      const spread = gauss(r) * (up ? 3.4 : 1.4);
      const len = up ? 15 + r() * 4 : 12 + r() * 3;
      const sgn = up ? 1 : -1;
      const base = r() < 0.45 ? VIOLET.clone().lerp(VIOLET_HOT, r()) : BLUE.clone().lerp(CYAN, r() * 0.7);
      const ph = r();
      const steps = 18;
      let prev = new THREE.Vector3(x0, sgn * 0.6, 0.05 * gauss(r));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const y = sgn * (0.6 + len * t);
        const x = x0 + spread * t * t + Math.sin(t * 3 + f) * 0.05;
        const p = new THREE.Vector3(x, y, prev.z);
        const t0 = (s - 1) / steps;
        const c0 = base.clone().lerp(ICE, Math.max(0, 0.5 - t0 * 2));
        const c1 = base.clone().lerp(ICE, Math.max(0, 0.5 - t * 2));
        seg(prev, p, c0, c1, strength * (1 - t0 * 0.55), strength * (1 - t * 0.55), t0, t, ph, 0.3 + r() * 0.2);
        prev = p;
      }
    }
  };
  fibre(low ? 30 : 56, true, 0.34);
  fibre(low ? 8 : 16, false, 0.13);

  const lines = new THREE.BufferGeometry();
  lines.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  lines.setAttribute("aColor", new THREE.Float32BufferAttribute(col, 3));
  lines.setAttribute("aAlpha", new THREE.Float32BufferAttribute(alpha, 1));
  lines.setAttribute("aT", new THREE.Float32BufferAttribute(tt, 1));
  lines.setAttribute("aPhase", new THREE.Float32BufferAttribute(phase, 1));
  lines.setAttribute("aFlow", new THREE.Float32BufferAttribute(flow, 1));

  // ---------- 5. Nuqtalar: tugunlar + binafsha uchqunlar ----------
  const pp: number[] = [];
  const pc: number[] = [];
  const ps: number[] = [];
  const ph: number[] = [];
  const pt: number[] = [];
  for (const p of P) {
    const big = r() < 0.07;
    const c = big ? ICE : CYAN.clone().lerp(BLUE, r() * 0.45);
    pp.push(p.x, p.y, p.z);
    pc.push(c.r, c.g, c.b);
    ps.push(big ? 9 + r() * 5 : 3.8 + r() * 3.2);
    ph.push(r() * 6.28);
    pt.push(big ? 0.25 : 0.12);
  }
  const SPARKS = low ? 30 : 60;
  for (let s = 0; s < SPARKS; s++) {
    let x = 0;
    let y = 0;
    for (let k = 0; k < 20; k++) {
      x = (r() * 2 - 1) * a * 0.95;
      y = (r() * 2 - 1) * b * 0.95;
      const u = x / a;
      const v = y / b;
      if (Math.sqrt(u * u + v * v) < boundary(Math.atan2(v, u)) * 0.95 && eyeDepth(u, v) < 0.5 && Math.hypot(x, y) > 1.5) break;
    }
    const c = VIOLET_HOT.clone().lerp(VIOLET, r());
    pp.push(x, y, gauss(r) * 0.4);
    pc.push(c.r * 1.3, c.g * 1.3, c.b * 1.3);
    ps.push(4 + r() * 5);
    ph.push(r() * 6.28);
    pt.push(0.8); // kuchli miltillash
  }
  const points = new THREE.BufferGeometry();
  points.setAttribute("position", new THREE.Float32BufferAttribute(pp, 3));
  points.setAttribute("aColor", new THREE.Float32BufferAttribute(pc, 3));
  points.setAttribute("aSize", new THREE.Float32BufferAttribute(ps, 1));
  points.setAttribute("aPhase", new THREE.Float32BufferAttribute(ph, 1));
  points.setAttribute("aTwinkle", new THREE.Float32BufferAttribute(pt, 1));

  return { lines, points };
}

const lineVertex = /* glsl */ `
  ${BREATHE_GLSL}
  attribute vec3 aColor;
  attribute float aAlpha;
  attribute float aT;
  attribute float aPhase;
  attribute float aFlow;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vT;
  varying float vPhase;
  varying float vFlow;
  void main() {
    vColor = aColor; vAlpha = aAlpha; vT = aT; vPhase = aPhase; vFlow = aFlow;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(breathe(position), 1.0);
  }
`;
const lineFragment = /* glsl */ `
  uniform float uTime;
  uniform float uGain;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vT;
  varying float vPhase;
  varying float vFlow;
  void main() {
    float pulse = 0.0;
    if (vFlow > 0.0) {
      // ip bo'ylab oqadigan ma'lumot impulsi
      float d = fract(vT - uTime * vFlow + vPhase * 7.0);
      pulse = smoothstep(0.0, 0.03, d) * (1.0 - smoothstep(0.03, 0.14, d));
    }
    vec3 c = vColor * (1.0 + pulse * 2.2);
    gl_FragColor = vec4(c * uGain, vAlpha * (1.0 + pulse * 1.5));
  }
`;
const pointVertex = /* glsl */ `
  ${BREATHE_GLSL}
  uniform float uPixelRatio;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;
  attribute float aTwinkle;
  varying vec3 vColor;
  varying float vBright;
  void main() {
    vec4 mv = modelViewMatrix * vec4(breathe(position), 1.0);
    gl_Position = projectionMatrix * mv;
    float tw = 1.0 - aTwinkle + aTwinkle * (0.5 + 0.5 * sin(uTime * 1.7 + aPhase));
    vBright = tw;
    vColor = aColor;
    gl_PointSize = aSize * uPixelRatio * (20.0 / -mv.z);
  }
`;
const pointFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vBright;
  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float d2 = dot(q, q);
    float c = exp(-d2 * 40.0) * 1.4 + exp(-d2 * 9.0) * 0.28;
    if (c < 0.01) discard;
    gl_FragColor = vec4(vColor * c * vBright, c * vBright);
  }
`;

export function Plexus({ low }: { low: boolean }) {
  const dpr = useThree((s) => s.viewport.dpr);
  const { lines, points } = useMemo(() => build(low), [low]);
  const lineMat = useRef<THREE.ShaderMaterial>(null);
  const pointMat = useRef<THREE.ShaderMaterial>(null);
  const lineUniforms = useMemo(() => ({ uTime: { value: 0 }, uGain: { value: 1 } }), []);
  const pointUniforms = useMemo(() => ({ uTime: { value: 0 }, uPixelRatio: { value: dpr } }), [dpr]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (lineMat.current) lineMat.current.uniforms.uTime.value = t;
    if (pointMat.current) pointMat.current.uniforms.uTime.value = t;
  });
  return (
    <group>
      <lineSegments geometry={lines} frustumCulled={false}>
        <shaderMaterial
          ref={lineMat}
          uniforms={lineUniforms}
          vertexShader={lineVertex}
          fragmentShader={lineFragment}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </lineSegments>
      <points geometry={points} frustumCulled={false}>
        <shaderMaterial
          ref={pointMat}
          uniforms={pointUniforms}
          vertexShader={pointVertex}
          fragmentShader={pointFragment}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </points>
    </group>
  );
}
