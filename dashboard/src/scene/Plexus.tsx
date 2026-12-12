import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { BREATHE_GLSL, ELLIPSE, PALETTE, density3, ellRadius, eyeDisc, gauss, rng } from "./layout";
import { nodeSprite } from "./textures";

/**
 * Hajmli to'r (3D ellipsoid) + yadrodan chiqadigan egri iplar + vertikal oqim.
 * Hamma chiziqlar — BITTA LineSegments, hamma nuqtalar — BITTA Points (FPS uchun).
 * Doimiy animatsiya faqat "nafas olish" va yengil tebranish — impulslar faqat real hodisalarda (AgentLinks).
 */

const C = (hex: string) => new THREE.Color(hex);
const BLUE = C(PALETTE.blue);
const CYAN = C(PALETTE.cyan);
const ICE = C(PALETTE.ice);
const VIOLET = C(PALETTE.violet);
const VIOLET_HOT = C(PALETTE.violetHot);

function build(low: boolean) {
  const r = rng(2026);
  const { a, b, c } = ELLIPSE;

  // ---------- 1. Tugunlar: ellipsoid HAJMI ichida, zichlik xaritasi bo'yicha ----------
  const target = low ? 1700 : 3600;
  const P: THREE.Vector3[] = [];
  for (let guard = 0; P.length < target && guard < target * 80; guard++) {
    const x = (r() * 2 - 1) * a * 1.04;
    const y = (r() * 2 - 1) * b * 1.04;
    const z = (r() * 2 - 1) * c * 1.04;
    if (r() < density3(x, y, z)) P.push(new THREE.Vector3(x, y, z));
  }
  const N = P.length;

  // ---------- 2. 3D masofa bo'yicha eng yaqin qo'shnilar ----------
  const CELL = 1.6;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)},${Math.floor(z / CELL)}`;
  P.forEach((p, i) => {
    const k = key(p.x, p.y, p.z);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  });
  const edges = new Set<number>();
  const pairs: [number, number][] = [];
  for (let i = 0; i < N; i++) {
    const p = P[i];
    const cx = Math.floor(p.x / CELL);
    const cy = Math.floor(p.y / CELL);
    const cz = Math.floor(p.z / CELL);
    const near: [number, number][] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
            if (j === i) continue;
            const d = p.distanceToSquared(P[j]);
            if (d < 2.2 * 2.2) near.push([d, j]);
          }
    near.sort((x, y) => x[0] - y[0]);
    const k = 3 + (r() < 0.45 ? 1 : 0);
    for (const [, j] of near.slice(0, k)) {
      const id = i < j ? i * N + j : j * N + i;
      if (edges.has(id)) continue;
      edges.add(id);
      pairs.push([i, j]);
    }
  }

  const pos: number[] = [];
  const col: number[] = [];
  const alpha: number[] = [];
  const seg = (p: THREE.Vector3, q: THREE.Vector3, cp: THREE.Color, cq: THREE.Color, ap: number, aq: number) => {
    pos.push(p.x, p.y, p.z, q.x, q.y, q.z);
    col.push(cp.r, cp.g, cp.b, cq.r, cq.g, cq.b);
    alpha.push(ap, aq);
  };
  for (const [i, j] of pairs) {
    const cc = r() < 0.1 ? BLUE.clone().lerp(VIOLET, 0.55) : BLUE.clone().lerp(CYAN, r() * 0.4);
    const al = (0.36 + r() * 0.2) * 1.3; // ~30% yorqinroq
    seg(P[i], P[j], cc, cc, al, al);
  }

  // ---------- 3. Yadrodan halqaga egri iplar (ko'zlarni kesib o'tadiganlari ko'p) ----------
  const shell = P.filter((p) => ellRadius(p.x, p.y, p.z) > 0.72);
  const sideShell = shell.filter((p) => Math.abs(p.x) > a * 0.55 && Math.abs(p.y) < b * 0.55); // ko'zlar ortidagi chet
  const inner = P.filter((p) => ellRadius(p.x, p.y, p.z) < 0.5);
  const FIL = low ? 170 : 340;
  for (let f = 0; f < FIL; f++) {
    const roll = r();
    const pool = roll < 0.28 ? sideShell : roll < 0.68 ? shell : inner;
    const end = pool[Math.floor(r() * pool.length)];
    if (!end) continue;
    const dir = end.clone().normalize();
    const vert = new THREE.Vector3(0, Math.sign(end.y || 1), 0);
    const throughEye = pool === sideShell; // ko'z orqali to'g'riroq, yon tomonga
    const start = dir.clone().lerp(vert, throughEye ? 0.25 : 0.5).normalize().multiplyScalar(0.4 + r() * 0.2);
    const L = end.length();
    const p1 = start.clone().add(dir.clone().lerp(vert, throughEye ? 0.15 + r() * 0.2 : 0.45 + r() * 0.3).normalize().multiplyScalar(L * (0.3 + r() * 0.15)));
    const p2 = end.clone().sub(dir.clone().multiplyScalar(L * (0.25 + r() * 0.15))).add(new THREE.Vector3(gauss(r) * 0.4, gauss(r) * 0.5, gauss(r) * 0.6));
    const pts = new THREE.CubicBezierCurve3(start, p1, p2, end).getPoints(20);
    const base = r() < 0.42 ? VIOLET.clone().lerp(VIOLET_HOT, r()) : BLUE.clone().lerp(CYAN, r() * 0.6);
    for (let s = 0; s < pts.length - 1; s++) {
      const t0 = s / (pts.length - 1);
      const t1 = (s + 1) / (pts.length - 1);
      const c0 = base.clone().lerp(ICE, Math.max(0, 0.65 - t0 * 1.7));
      const c1 = base.clone().lerp(ICE, Math.max(0, 0.65 - t1 * 1.7));
      // markaz yonida yorqin, halqaga yaqinlashgan sari so'nadi
      // ko'z orqali o'tadiganlari o'rtada tezroq so'nadi — ko'zlar qorong'i qolsin
      const k = throughEye ? 2.2 : 1.4;
      seg(pts[s], pts[s + 1], c0, c1, 0.85 * (1 - t0) ** k, 0.85 * (1 - t1) ** k);
    }
  }

  // ---------- 4. Vertikal oqim: deyarli parallel tor silindr, asosan ko'k, uchlariga qarab so'nadi ----------
  const fibre = (count: number, up: boolean, strength: number, len: number) => {
    for (let f = 0; f < count; f++) {
      const ang = r() * Math.PI * 2;
      const rad = Math.sqrt(r()) * 0.55; // tor silindr
      const x0 = Math.cos(ang) * rad;
      const z0 = Math.sin(ang) * rad;
      const drift = 0.06 * gauss(r); // yoyilish minimal
      const L = len * (0.85 + r() * 0.3);
      const sgn = up ? 1 : -1;
      const base = r() < 0.18 ? VIOLET.clone().lerp(VIOLET_HOT, r()) : BLUE.clone().lerp(CYAN, 0.3 + r() * 0.6);
      const steps = 16;
      let prev = new THREE.Vector3(x0, sgn * 0.7, z0);
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const p = new THREE.Vector3(x0 * (1 + drift * t * 10), sgn * (0.7 + L * t), z0 * (1 + drift * t * 10));
        const t0 = (s - 1) / steps;
        const fade = (x: number) => strength * Math.min(1, x * 6) * (1 - x) ** 1.2; // ikki uchida so'nadi
        const c0 = base.clone().lerp(ICE, Math.max(0, 0.45 - t0 * 2));
        const c1 = base.clone().lerp(ICE, Math.max(0, 0.45 - t * 2));
        seg(prev, p, c0, c1, fade(t0), fade(t));
        prev = p;
      }
    }
  };
  fibre(low ? 34 : 64, true, 0.55, 17);
  fibre(low ? 14 : 24, false, 0.26, 9); // pastki oqim qisqaroq va xiraroq

  const lines = new THREE.BufferGeometry();
  lines.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  lines.setAttribute("aColor", new THREE.Float32BufferAttribute(col, 3));
  lines.setAttribute("aAlpha", new THREE.Float32BufferAttribute(alpha, 1));

  // ---------- 5. Nuqtalar: har tugunda porlovchi nuqta, o'lchami har xil + binafsha uchqunlar ----------
  const pp: number[] = [];
  const pc: number[] = [];
  const ps: number[] = [];
  for (const p of P) {
    const big = r() < 0.08;
    const cc = big ? ICE : CYAN.clone().lerp(BLUE, r() * 0.45);
    pp.push(p.x, p.y, p.z);
    pc.push(cc.r, cc.g, cc.b);
    ps.push(big ? 0.3 + r() * 0.16 : 0.11 + r() * 0.06); // ko'pchilik kichik, ba'zilari 2–3 baravar katta
  }
  const SPARKS = low ? 40 : 80;
  for (let s = 0; s < SPARKS; s++) {
    const p = P[Math.floor(r() * N)];
    if (!p || eyeDisc(p.x, p.y) > 0.3) continue;
    const cc = VIOLET_HOT.clone().lerp(VIOLET, r()).multiplyScalar(1.3);
    pp.push(p.x + gauss(r) * 0.3, p.y + gauss(r) * 0.3, p.z + gauss(r) * 0.3);
    pc.push(cc.r, cc.g, cc.b);
    ps.push(0.2 + r() * 0.15);
  }
  const points = new THREE.BufferGeometry();
  points.setAttribute("position", new THREE.Float32BufferAttribute(pp, 3));
  points.setAttribute("aColor", new THREE.Float32BufferAttribute(pc, 3));
  points.setAttribute("aSize", new THREE.Float32BufferAttribute(ps, 1));

  return { lines, points };
}

const lineVertex = /* glsl */ `
  ${BREATHE_GLSL}
  attribute vec3 aColor;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = aColor; vAlpha = aAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(breathe(position), 1.0);
  }
`;
const lineFragment = /* glsl */ `
  uniform float uGain;
  varying vec3 vColor;
  varying float vAlpha;
  void main() { gl_FragColor = vec4(vColor * uGain, vAlpha); }
`;
/** sizeAttenuation: o'lcham dunyo birligida, uzoqlashsa kichrayadi */
const pointVertex = /* glsl */ `
  ${BREATHE_GLSL}
  uniform float uScale;
  attribute vec3 aColor;
  attribute float aSize;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(breathe(position), 1.0);
    gl_Position = projectionMatrix * mv;
    vColor = aColor;
    gl_PointSize = aSize * uScale / -mv.z;
  }
`;
const pointFragment = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    if (t.a < 0.01) discard;
    gl_FragColor = vec4(vColor * t.rgb * 1.25, t.a * 0.95);
  }
`;

export function Plexus({ low }: { low: boolean }) {
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const { lines, points } = useMemo(() => build(low), [low]);
  const lineMat = useRef<THREE.ShaderMaterial>(null);
  const pointMat = useRef<THREE.ShaderMaterial>(null);
  const lineUniforms = useMemo(() => ({ uTime: { value: 0 }, uGain: { value: 1 } }), []);
  const pointUniforms = useMemo(() => ({ uTime: { value: 0 }, uScale: { value: 1 }, uMap: { value: nodeSprite() } }), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (lineMat.current) lineMat.current.uniforms.uTime.value = t;
    if (pointMat.current) {
      pointMat.current.uniforms.uTime.value = t;
      // perspektiv: dunyo o'lchami → piksel
      pointMat.current.uniforms.uScale.value = (size.height * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    }
  });
  return (
    <group>
      <lineSegments geometry={lines} frustumCulled={false}>
        <shaderMaterial ref={lineMat} uniforms={lineUniforms} vertexShader={lineVertex} fragmentShader={lineFragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </lineSegments>
      <points geometry={points} frustumCulled={false}>
        <shaderMaterial ref={pointMat} uniforms={pointUniforms} vertexShader={pointVertex} fragmentShader={pointFragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </points>
    </group>
  );
}
