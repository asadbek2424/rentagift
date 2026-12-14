import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { AGENTS } from "../lib/agents";
import { BREATHE_GLSL, gauss, rng } from "./layout";
import { agentCurve } from "./curves";
import { AGENT_INDEX, AMBIENT, SLOTS, agentVisual } from "./network";
import { getState, isThinking } from "../lib/store";
import { nodeSprite } from "./textures";

/**
 * NEURAL ENERGY NETWORK (reference: elektr-ko'k energiya tolalari, markazda yorqin yadro).
 *  - Har bir agentga yadrodan ASOSIY yo'l: egri tolalar to'plami (o'rtada kengayadi, uchlarida yig'iladi)
 *  - Agent atrofida o'z neural klasteri: qisqa tarmoqlangan tolalar va tugunlar
 *  - Umumiy (ambient) tolalar: yadrodan hamma tomonga, tarmoqlanib, uzoqlashgan sari so'nadi
 * Hammasi BITTA LineSegments + BITTA Points (BufferGeometry + shader) — mobil uchun ham yengil.
 * Agent tolalari/tugunlari faqat agentning REAL holatiga qarab yonadi: ishlayapti — yorqin oqim, tugadi — yashil,
 * xato — qizil, bo'sh — xira. Doimiy yumshoq oqim — faqat vizual uslub, hech qanday hodisa ko'rsatmaydi.
 */

const BLUE = new THREE.Color("#2f8cff");
const CYAN = new THREE.Color("#7fd0ff");
const ICE = new THREE.Color("#e4f5ff");
const DEEP = new THREE.Color("#1c56d8");

function build(low: boolean) {
  const r = rng(4242);
  const pos: number[] = [];
  const col: number[] = [];
  const t01: number[] = [];
  const seed: number[] = [];
  const agent: number[] = [];
  const base: number[] = [];
  const pp: number[] = [];
  const pc: number[] = [];
  const ps: number[] = [];
  const pa: number[] = [];
  const pseed: number[] = [];

  const line = (pts: THREE.Vector3[], c: THREE.Color, slot: number, strength: number, fade: (t: number) => number, sd = r(), t0 = 0, t1 = 1) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const ta = t0 + ((t1 - t0) * i) / (pts.length - 1);
      const tb = t0 + ((t1 - t0) * (i + 1)) / (pts.length - 1);
      const p = pts[i];
      const q = pts[i + 1];
      pos.push(p.x, p.y, p.z, q.x, q.y, q.z);
      // markaz yonida oq-muz rangi, uzoqlashgan sari elektr-ko'k
      const ca = c.clone().lerp(ICE, Math.max(0, 0.7 - ta * 2.2));
      const cb = c.clone().lerp(ICE, Math.max(0, 0.7 - tb * 2.2));
      col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b);
      t01.push(ta, tb);
      seed.push(sd, sd);
      agent.push(slot, slot);
      base.push(strength * fade(ta), strength * fade(tb));
    }
  };
  const node = (p: THREE.Vector3, c: THREE.Color, size: number, slot: number) => {
    pp.push(p.x, p.y, p.z);
    pc.push(c.r, c.g, c.b);
    ps.push(size);
    pa.push(slot);
    pseed.push(r());
  };

  // ---------- 1. Asosiy yo'llar: yadro → agent tolalar to'plami ----------
  const PER = low ? 14 : 30;
  for (const a of AGENTS) {
    if (a.id === "core") continue;
    const slot = AGENT_INDEX[a.id];
    const main = agentCurve(a.id);
    const B = main.v3.clone();
    const L = B.length();
    for (let f = 0; f < PER; f++) {
      const w = f === 0 ? 0 : 1; // birinchi tola — aynan asosiy egri
      const j = (s: number) => new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(s * w);
      const start = main.v0.clone().add(j(0.18));
      const c1 = main.v1.clone().add(j(L * 0.06));
      const c2 = main.v2.clone().add(j(L * 0.075));
      // uchi agent klasteriga yoyiladi
      const end = B.clone().add(j(0.55));
      const pts = new THREE.CubicBezierCurve3(start, c1, c2, end).getPoints(low ? 18 : 28);
      const c = r() < 0.25 ? CYAN.clone() : BLUE.clone().lerp(CYAN, r() * 0.5);
      line(pts, c, slot, (f === 0 ? 1 : 0.45 + r() * 0.35) * 0.9, (t) => 0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, t * 1.15)) );
      if (r() < 0.35) node(pts[Math.floor(pts.length * (0.3 + r() * 0.6))], ICE, 0.08 + r() * 0.1, slot);
    }

    // ---------- 2. Agent klasteri: qisqa tarmoqlangan tolalar va tugunlar ----------
    const out = B.clone().normalize();
    const CL = low ? 10 : 20;
    for (let k = 0; k < CL; k++) {
      let d = new THREE.Vector3(gauss(r), gauss(r), gauss(r)).normalize();
      if (d.dot(out) < -0.3) d.addScaledVector(out, 0.9).normalize();
      const len = (0.6 + r() * 1.3) * (0.7 + a.size * 0.35);
      const s0 = B.clone().add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(0.12));
      const end = s0.clone().addScaledVector(d, len);
      const mid = s0.clone().lerp(end, 0.5).add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(len * 0.18));
      const pts = new THREE.QuadraticBezierCurve3(s0, mid, end).getPoints(8);
      line(pts, CYAN.clone().lerp(BLUE, r() * 0.6), slot, 0.75, (t) => 1 - t * 0.55);
      node(end, r() < 0.3 ? ICE : CYAN, 0.1 + r() * 0.16, slot);
      // ikkinchi darajali shoxcha
      if (r() < 0.5) {
        const d2 = d.clone().add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(0.6)).normalize();
        const e2 = end.clone().addScaledVector(d2, len * (0.35 + r() * 0.4));
        line([end, end.clone().lerp(e2, 0.5).add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(0.08)), e2], BLUE, slot, 0.5, (t) => 0.8 - t * 0.5);
        node(e2, CYAN, 0.06 + r() * 0.08, slot);
      }
    }
  }

  // ---------- 3. Umumiy tolalar: yadrodan hamma tomonga (gorizontal o'q bo'ylab zichroq) ----------
  const AMB = low ? 170 : 440;
  for (let f = 0; f < AMB; f++) {
    let d: THREE.Vector3;
    const roll = r();
    if (roll < 0.3) d = new THREE.Vector3(r() < 0.5 ? -1 : 1, gauss(r) * 0.12, gauss(r) * 0.35); // gorizontal yorqin o'q
    else if (roll < 0.42) d = new THREE.Vector3(gauss(r) * 0.25, r() < 0.5 ? -1 : 1, gauss(r) * 0.35); // vertikal yo'nalish (yupqa, uzun nur emas)
    else d = new THREE.Vector3(gauss(r), gauss(r), gauss(r) * 0.8);
    d.normalize();
    const horiz = roll < 0.3;
    const L = (horiz ? 9 : 5) + r() * (horiz ? 11 : 9) * (roll >= 0.3 && roll < 0.42 ? 0.6 : 1);
    const bend = new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(L * 0.09);
    const start = d.clone().multiplyScalar(0.25 + r() * 0.3);
    const c1 = d.clone().multiplyScalar(L * 0.33).add(bend);
    const c2 = d.clone().multiplyScalar(L * 0.68).add(bend.clone().multiplyScalar(-0.6)).add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(L * 0.06));
    const end = d.clone().multiplyScalar(L);
    const curve = new THREE.CubicBezierCurve3(start, c1, c2, end);
    const pts = curve.getPoints(low ? 16 : 24);
    const c = r() < 0.12 ? DEEP.clone() : BLUE.clone().lerp(CYAN, r() * 0.55);
    const strength = (horiz ? 0.85 : 0.6) * (0.5 + r() * 0.65);
    line(pts, c, AMBIENT, strength, (t) => Math.min(1, t * 8) * (1 - t) ** 1.25);
    node(end, r() < 0.2 ? ICE : CYAN.clone().lerp(BLUE, r() * 0.5), 0.05 + r() * 0.12, AMBIENT);
    // tarmoqlanish
    const branches = r() < 0.55 ? 1 + (r() < 0.35 ? 1 : 0) : 0;
    for (let b = 0; b < branches; b++) {
      const tb = 0.35 + r() * 0.4;
      const bp = curve.getPoint(tb);
      const bd = curve.getTangent(tb).add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(0.7)).normalize();
      const bl = L * (0.15 + r() * 0.25);
      const be = bp.clone().addScaledVector(bd, bl);
      const bm = bp.clone().lerp(be, 0.5).add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(bl * 0.15));
      line(new THREE.QuadraticBezierCurve3(bp, bm, be).getPoints(8), c, AMBIENT, strength * 0.7, (t) => (1 - tb) ** 1.2 * (1 - t * 0.85), r(), tb, 1);
      node(bp, ICE, 0.07 + r() * 0.12, AMBIENT);
      node(be, CYAN, 0.04 + r() * 0.08, AMBIENT);
    }
    // tola bo'ylab sochilgan mayda tugunlar
    if (r() < 0.5) node(curve.getPoint(0.2 + r() * 0.6), r() < 0.3 ? ICE : CYAN, 0.05 + r() * 0.14, AMBIENT);
  }

  const lines = new THREE.BufferGeometry();
  lines.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  lines.setAttribute("aColor", new THREE.Float32BufferAttribute(col, 3));
  lines.setAttribute("aT", new THREE.Float32BufferAttribute(t01, 1));
  lines.setAttribute("aSeed", new THREE.Float32BufferAttribute(seed, 1));
  lines.setAttribute("aAgent", new THREE.Float32BufferAttribute(agent, 1));
  lines.setAttribute("aBase", new THREE.Float32BufferAttribute(base, 1));

  const points = new THREE.BufferGeometry();
  points.setAttribute("position", new THREE.Float32BufferAttribute(pp, 3));
  points.setAttribute("aColor", new THREE.Float32BufferAttribute(pc, 3));
  points.setAttribute("aSize", new THREE.Float32BufferAttribute(ps, 1));
  points.setAttribute("aAgent", new THREE.Float32BufferAttribute(pa, 1));
  points.setAttribute("aSeed", new THREE.Float32BufferAttribute(pseed, 1));
  return { lines, points };
}

/** Agent holati uniform massivlari (indeks: AGENT_INDEX, 10 — ambient) */
const STATE_GLSL = /* glsl */ `
  uniform float uAct[${SLOTS}];
  uniform float uOk[${SLOTS}];
  uniform float uErr[${SLOTS}];
  uniform float uHot[${SLOTS}];
  uniform float uOff[${SLOTS}];
`;

const lineVertex = /* glsl */ `
  ${BREATHE_GLSL}
  ${STATE_GLSL}
  attribute vec3 aColor;
  attribute float aT;
  attribute float aSeed;
  attribute float aAgent;
  attribute float aBase;
  varying vec3 vColor;
  varying float vT;
  varying float vSeed;
  varying float vBase;
  varying float vAct;
  varying float vOk;
  varying float vErr;
  varying float vHot;
  varying float vOff;
  void main() {
    int i = int(aAgent + 0.5);
    vColor = aColor; vT = aT; vSeed = aSeed; vBase = aBase;
    vAct = uAct[i]; vOk = uOk[i]; vErr = uErr[i]; vHot = uHot[i]; vOff = uOff[i];
    gl_Position = projectionMatrix * modelViewMatrix * vec4(breathe(position), 1.0);
  }
`;
const lineFragment = /* glsl */ `
  uniform float uTime;
  uniform float uGain;
  varying vec3 vColor;
  varying float vT;
  varying float vSeed;
  varying float vBase;
  varying float vAct;
  varying float vOk;
  varying float vErr;
  varying float vHot;
  varying float vOff;
  void main() {
    // yumshoq doimiy oqim (markazdan tashqariga) + ish paytida tez, yorqin zarrachalar
    float slow = fract(vT * 1.3 - uTime * 0.07 + vSeed * 7.0);
    float band = exp(-pow((slow - 0.5) * 9.0, 2.0)) * 0.55;
    float fast = fract(vT * 3.0 - uTime * 1.1 + vSeed * 13.0);
    float spark = pow(exp(-pow((fast - 0.5) * 16.0, 2.0)), 1.0) * vAct;
    float level = vBase * (0.42 + vAct * 0.95 + vHot * 0.45) * (1.0 - vOff * 0.75);
    vec3 c = vColor;
    c = mix(c, vec3(0.35, 1.0, 0.55), clamp(vOk, 0.0, 1.0) * 0.85);
    c = mix(c, vec3(1.0, 0.28, 0.33), clamp(vErr, 0.0, 1.0) * 0.9);
    float a = level * (1.0 + band) + spark * vBase * 2.4 + (vOk + vErr) * vBase * 0.6;
    gl_FragColor = vec4(c * uGain * (1.0 + spark * 1.5), a);
  }
`;

const pointVertex = /* glsl */ `
  ${BREATHE_GLSL}
  ${STATE_GLSL}
  uniform float uScale;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAgent;
  attribute float aSeed;
  varying vec3 vColor;
  varying float vA;
  void main() {
    int i = int(aAgent + 0.5);
    vec4 mv = modelViewMatrix * vec4(breathe(position), 1.0);
    gl_Position = projectionMatrix * mv;
    float act = uAct[i];
    float tw = 0.75 + 0.25 * sin(uTime * (0.6 + aSeed) + aSeed * 40.0);
    vec3 c = aColor;
    c = mix(c, vec3(0.4, 1.0, 0.6), uOk[i] * 0.85);
    c = mix(c, vec3(1.0, 0.3, 0.35), uErr[i] * 0.9);
    vColor = c;
    vA = (0.5 + act * 0.9 + uHot[i] * 0.4 + uOk[i] * 0.5 + uErr[i] * 0.5) * tw * (1.0 - uOff[i] * 0.7);
    gl_PointSize = aSize * (1.0 + act * 0.5 + uHot[i] * 0.25) * uScale / -mv.z;
  }
`;
const pointFragment = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor;
  varying float vA;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    if (t.a < 0.01) discard;
    gl_FragColor = vec4(vColor * t.rgb * 1.4, t.a * min(1.0, vA));
  }
`;

const zero = () => new Array(SLOTS).fill(0);

export function EnergyNetwork({ low }: { low: boolean }) {
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const { lines, points } = useMemo(() => build(low), [low]);
  const state = useMemo(() => ({ uAct: { value: zero() }, uOk: { value: zero() }, uErr: { value: zero() }, uHot: { value: zero() }, uOff: { value: zero() } }), []);
  const lineUniforms = useMemo(() => ({ ...state, uTime: { value: 0 }, uGain: { value: 1 } }), [state]);
  const pointUniforms = useMemo(() => ({ ...state, uTime: { value: 0 }, uScale: { value: 1 }, uMap: { value: nodeSprite() } }), [state]);
  const smooth = useRef(zero());

  useFrame(({ clock }, delta) => {
    const t = clock.elapsedTime;
    const now = performance.now();
    const dt = Math.min(delta, 0.25);
    const up = 1 - Math.exp(-dt * 9); // tez yonadi
    const down = 1 - Math.exp(-dt * 2.2); // silliq so'nadi (kadr tezligidan qat'i nazar)
    lineUniforms.uTime.value = t;
    pointUniforms.uTime.value = t;
    pointUniforms.uScale.value = (size.height * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    for (const a of AGENTS) {
      const i = AGENT_INDEX[a.id];
      const v = agentVisual(a.id, now);
      // faollik silliq yonadi/so'nadi
      // kutyapti: yo'l sekin, xira pulsatsiya qiladi (rejada, hali boshlanmagan)
      const target = Math.max(v.act, v.wait * (0.18 + 0.14 * Math.sin(t * 2.2)));
      smooth.current[i] = THREE.MathUtils.lerp(smooth.current[i], target, target > smooth.current[i] ? up : down);
      state.uAct.value[i] = smooth.current[i];
      state.uOk.value[i] = v.ok;
      state.uErr.value[i] = v.err;
      state.uHot.value[i] = v.hot;
      state.uOff.value[i] = v.off;
    }
    // ambient: yadro band bo'lsa (oxirgi daqiqadagi real hodisalar) biroz yorqinroq
    const s = getState();
    const n = s.scene.recent.filter((x) => now - x < 60_000).length;
    const coreAct = Math.min(1, n / 25) * 0.5 + (isThinking("core", now) ? 0.3 : 0);
    smooth.current[AMBIENT] = THREE.MathUtils.lerp(smooth.current[AMBIENT], coreAct, down * 0.5);
    state.uAct.value[AMBIENT] = smooth.current[AMBIENT] * 0.35;
  });

  return (
    <group>
      <lineSegments geometry={lines} frustumCulled={false}>
        <shaderMaterial uniforms={lineUniforms} vertexShader={lineVertex} fragmentShader={lineFragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </lineSegments>
      <points geometry={points} frustumCulled={false}>
        <shaderMaterial uniforms={pointUniforms} vertexShader={pointVertex} fragmentShader={pointFragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </points>
    </group>
  );
}
