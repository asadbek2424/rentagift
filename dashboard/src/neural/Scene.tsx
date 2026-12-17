import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { CameraControls } from "@react-three/drei";
import * as THREE from "three";
import { AGENTS, type AgentId } from "../lib/agents";
import { effWeight, graph, TYPE_INFO, useGraphVersion, visibleAt, type GNode } from "../lib/graph";
import { coreScreen } from "../lib/coreScreen";
import { getState, useStore } from "../lib/store";
import { radialTexture } from "../lib/textures";
import { TRUNKS, type Tree } from "./tree";
import { agentSlots, hash, layoutReal } from "./layout";
import { HOME, nu, nuGet, nuSet, useNu, type Filter } from "./state";
import * as S from "./shaders";
import { buildCables, cableFrag, cableVert, skyFrag, skyVert } from "./cables";

/** Agent holati → rang (o'ng paneldagi "Holatlar" bilan bir xil) */
export const STATUS = {
  online: { label: "Faol", color: "#3dff8e" },
  working: { label: "Ishlayapti", color: "#3ab8ff" },
  idle: { label: "Kutilmoqda", color: "#ffc94d" },
  off: { label: "O'chirilgan", color: "#7a8699" },
} as const;
export type StatusKey = keyof typeof STATUS;
export function agentStatus(agentNodeId: string): StatusKey | null {
  const rt = getState().agentsRt[agentNodeId.replace(/^agent:/, "") as AgentId];
  if (!rt) return null;
  if (rt.status === "online") return "online";
  if (rt.status === "working") return "working";
  if (rt.status === "idle") return "idle";
  return "off";
}

/** Filtr bo'yicha qaysi tugunlar ajratib ko'rsatiladi */
export function inFilter(n: GNode, f: Filter) {
  if (f === "koinot") return true;
  if (f === "agentlar") return n.type === "agent" || n.type === "core";
  if (f === "loyihalar") return n.type === "project" || n.type === "file" || n.type === "task" || n.type === "workflow";
  return n.type === "memory";
}

const blend = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;

/** Barcha skelet materiallari bir xil uniform obyektlarini bo'lishadi */
const U = {
  uTime: { value: 0 },
  uGrow: { value: 0 },
  uLod: { value: 1 },
  uDim: { value: 1 },
  uScale: { value: 800 },
  uOn: { value: new Array(TRUNKS).fill(0) as number[] },
  uBorn: { value: new Array(TRUNKS).fill(0) as number[] },
  uAct: { value: new Array(TRUNKS).fill(0) as number[] },
  /** tolalar: uyg'onish to'lqini, oqim qatlami, agent yorqinligi (silliq), hodisa chaqnashi */
  uWave: { value: 0 },
  uFlow: { value: 1 },
  uLevel: { value: new Array(TRUNKS).fill(0) as number[] },
  uHit: { value: new Array(TRUNKS).fill(0) as number[] },
};
/** Holat → tola yorqinligi */
const LEVEL: Record<StatusKey, number> = { working: 1, online: 0.7, idle: 0.3, off: 0 };
const HIT_GAP = 10_000; // bitta agent 10 soniyada ko'pi bilan bir marta chaqnaydi
const mat = (vert: string, frag: string, extra: Record<string, { value: unknown }> = {}) =>
  new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: { ...U, ...extra }, ...blend });

/** Sahna: daraxt skeleti + real ma'lumot */
export function NeuralScene({ tree, low }: { tree: Tree; low: boolean }) {
  const ver = useGraphVersion();
  const agentsRt = useStore((s) => s.agentsRt);
  const filter = useNu((s) => s.filter);
  const layers = useNu((s) => s.layers);

  // agent → shox; real tugunlar joyi
  const slot = useMemo(() => agentSlots(), [ver]); // eslint-disable-line react-hooks/exhaustive-deps
  useMemo(() => {
    nu.pos = layoutReal(tree, slot);
  }, [tree, slot, ver]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const on = U.uOn.value;
    const born = U.uBorn.value;
    on.fill(0);
    born.fill(0);
    for (const [id, t] of slot) {
      on[t] = 1;
      const b = graph.bornAt.get(id);
      if (b) born[t] = b / 1000; // yangi agent — shoxi o'sib chiqadi
    }
  }, [slot, ver]);

  useEffect(() => {
    U.uDim.value = filter === "koinot" ? 1 : 0.4;
  }, [filter]);

  return (
    <>
      <Driver tree={tree} slot={slot} low={low} />
      {layers.tuman && <Sky />}
      <Cables tree={tree} low={low} visible={layers.aloqa} flow={layers.oqim} />
      <Skeleton tree={tree} layers={layers} />
      {layers.yadro && <Core />}
      {layers.zarracha && <Stars count={low ? 1800 : 4000} />}
      <RealNodes ver={ver} filter={filter} agentsRt={agentsRt} visible={layers.tugun} />
      <Links ver={ver} visible={layers.aloqa} />
      {layers.oqim && <Sparks />}
    </>
  );
}

/** Vaqt, o'sish, kamera, bosqich, nomlar — har kadr */
function Driver({ tree, slot, low }: { tree: Tree; slot: Map<string, number>; low: boolean }) {
  const { camera, size, gl } = useThree();
  const probeTick = useRef(0);
  const t0 = useRef(performance.now());
  const hits = useRef(new Map<string, { seen: number; at: number }>());
  const boxes = useRef<number[][]>([]);
  const seen = useRef(new WeakSet<object>());
  const v = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    nu.camera = camera;
  }, [camera]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const now = performance.now();
    U.uTime.value = now / 1000;
    // kirish: olam yadrodan o'sib chiqadi (~4 s)
    const g = Math.min(1, (now - t0.current) / 4200);
    U.uGrow.value = 260 * (1 - Math.pow(1 - g, 3));
    // uyg'onish: avval qorong'i tolalar, keyin yadrodan yorug'lik to'lqini
    U.uWave.value = Math.min(600, Math.max(0, (now - t0.current) / 1000 - 0.8) * 62 - 20);
    const cam = camera as THREE.PerspectiveCamera;
    U.uScale.value = (size.height * gl.getPixelRatio()) / (2 * Math.tan((cam.fov * Math.PI) / 360));
    nu.size = { w: size.width, h: size.height };
    // chat energiya tolasi uchun yadroning ekrandagi joyi
    v.set(0, 0, 0).project(camera);
    coreScreen.x = ((v.x + 1) / 2) * size.width;
    coreScreen.y = ((1 - v.y) / 2) * size.height;
    coreScreen.visible = v.z < 1;
    coreScreen.scale = Math.min(1.6, Math.max(0.5, 60 / camera.position.length()));

    // faol agentlar: real holat "working" yoki yaqindagi hodisa
    const st = getState();
    const act = U.uAct.value;
    act.fill(0);
    for (const [id, t] of slot) {
      const a = id.slice(6);
      const rt = st.agentsRt[a as AgentId];
      const last = st.activity[a as AgentId] ?? 0;
      if (rt?.status === "working" || now - last < 6000) act[t] = 1;
      const target = act[t] ? 1 : LEVEL[agentStatus(id) ?? "idle"];
      U.uLevel.value[t] += (target - U.uLevel.value[t]) * Math.min(1, dt * 2);
      const h = hits.current.get(id) ?? { seen: last, at: -HIT_GAP };
      if (last !== h.seen) {
        h.seen = last;
        if (now - h.at > HIT_GAP) (h.at = now), (U.uHit.value[t] = 1);
      }
      hits.current.set(id, h);
      U.uHit.value[t] *= Math.exp(-dt * 1.8);
    }

    // real impulslar hisobi (Tarmoq dinamikasi → Oqim)
    let added = false;
    const ft = nuGet().flowTimes;
    for (const p of graph.pulses) if (!seen.current.has(p)) (seen.current.add(p), ft.push(now), (added = true));
    for (const p of st.pulses) if (!seen.current.has(p)) (seen.current.add(p), ft.push(now), (added = true));
    if (added || (ft.length && now - ft[0] > 60000)) nuSet({ flowTimes: ft.filter((t) => now - t < 60000) });

    // bosqich: eng yaqin shoxlanish nuqtasigacha masofa
    if (++probeTick.current % 8 === 0) {
      const pr = tree.probe;
      const c = camera.position;
      let m = Infinity;
      for (let i = 0; i < pr.length; i += 3) {
        const dx = pr[i] - c.x, dy = pr[i + 1] - c.y, dz = pr[i + 2] - c.z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < m) m = d;
      }
      m = Math.min(Math.sqrt(m), c.length());
      const stage = m > 40 ? 0 : m > 9 ? 1 : 2;
      if (stage !== nuGet().stage) nuSet({ stage });
    }

    // nomlar: agentlar + yaqin real tugunlar
    const els = nu.labelEls;
    if (!els.length) return;
    const show = nuGet().labels;
    const f = nuGet().filter;
    const cands: { id: string; d: number }[] = [];
    if (show) {
      for (const [id, p] of nu.pos) {
        const n = graph.nodes.get(id);
        const isAgent = id.startsWith("agent:") || id === "core";
        if (!isAgent && !n) continue;
        if (n && !inFilter(n, f) && !isAgent) continue;
        const d = p.distanceTo(camera.position);
        if (!isAgent && d > 45) continue;
        if (isAgent && d > 520) continue;
        cands.push({ id, d: isAgent ? d * 0.25 : d });
      }
      cands.sort((a, b) => (a.id === "core" ? -1 : b.id === "core" ? 1 : a.d - b.d));
    }
    const lim = low ? 18 : els.length;
    // nomlar bir-birini yopmasin: yaqinrog'i qoladi, ustiga tushgani yashirinadi
    const used = boxes.current;
    used.length = 0;
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      const c = i < lim ? cands[i] : undefined;
      if (!c) {
        if (el.style.display !== "none") el.style.display = "none";
        continue;
      }
      v.copy(nu.pos.get(c.id)!).project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) {
        el.style.display = "none";
        continue;
      }
      const x = (v.x * 0.5 + 0.5) * size.width;
      const y = (-v.y * 0.5 + 0.5) * size.height;
      const n = graph.nodes.get(c.id);
      const agent = AGENTS.find((a) => `agent:${a.id}` === c.id);
      const text = c.id === "core" ? "ARES Core" : (agent?.name ?? n?.label ?? c.id);
      if (el.textContent !== text) el.textContent = text;
      el.style.opacity = c.id.startsWith("agent:") ? String(Math.max(0.35, Math.min(1, 1.6 - c.d * 4 / 420))) : "1";
      el.className = `nu-label ${c.id.startsWith("agent:") || c.id === "core" ? "agent" : ""}`;
      const w = text.length * 7.4 + 14;
      if (used.some((u) => x < u[0] + u[2] && x + w > u[0] && Math.abs(y - u[1]) < 24)) {
        el.style.display = "none";
        continue;
      }
      used.push([x, y, w]);
      el.style.display = "block";
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  });
  return null;
}

/** Yo'g'on shoxlar: o'ralgan hajmli tolalar */
function Cables({ tree, low, visible, flow }: { tree: Tree; low: boolean; visible: boolean; flow: boolean }) {
  const geo = useMemo(() => buildCables(tree.branches, low), [tree, low]);
  const m = useMemo(() => new THREE.ShaderMaterial({ vertexShader: cableVert, fragmentShader: cableFrag, uniforms: U }), []);
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => () => m.dispose(), [m]);
  useEffect(() => {
    U.uFlow.value = flow ? 1 : 0;
  }, [flow]);
  return <mesh geometry={geo} material={m} visible={visible} frustumCulled={false} />;
}

/** Fon tumanligi */
function Sky() {
  const m = useMemo(() => new THREE.ShaderMaterial({ vertexShader: skyVert, fragmentShader: skyFrag, uniforms: U, side: THREE.BackSide, depthWrite: false }), []);
  useEffect(() => () => m.dispose(), [m]);
  return (
    <mesh material={m} renderOrder={-10} frustumCulled={false}>
      <sphereGeometry args={[3000, 32, 20]} />
    </mesh>
  );
}

/** Daraxt skeleti: mayda chiziqlar, tugunlar, klasterlar, tuman */
function Skeleton({ tree, layers }: { tree: Tree; layers: Record<string, boolean> }) {
  const m = useMemo(
    () => ({
      lines: mat(S.linesVert, S.linesFrag),
      joints: mat(S.pointsVert, S.pointsFrag, { uMode: { value: 1 } }),
      clusters: mat(S.pointsVert, S.pointsFrag, { uMode: { value: 2 } }),
      nebula: mat(S.nebulaVert, S.nebulaFrag),
    }),
    []
  );
  useEffect(() => () => Object.values(m).forEach((x) => x.dispose()), [m]);
  return (
    <group>
      <lineSegments geometry={tree.lines} material={m.lines} visible={layers.aloqa} frustumCulled={false} />
      <points geometry={tree.joints} material={m.joints} visible={layers.tugun} frustumCulled={false} />
      <points geometry={tree.clusters} material={m.clusters} visible={layers.tugun} frustumCulled={false} />
      <points geometry={tree.nebula} material={m.nebula} visible={layers.tuman} frustumCulled={false} />
    </group>
  );
}

/** Yadro: markazdagi yorqin oltin-oq porlash */
function Core() {
  const tex = useMemo(() => radialTexture([[0, "rgba(255,255,255,1)"], [0.18, "rgba(255,255,255,0.55)"], [0.45, "rgba(255,255,255,0.12)"], [1, "rgba(255,255,255,0)"]]), []);
  const a = useRef<THREE.Sprite>(null);
  const b = useRef<THREE.Sprite>(null);
  const { camera } = useThree();
  useFrame(() => {
    // yadroga juda yaqinlashganda porlash ekranni to'ldirmasin
    const cd = camera.position.length();
    const near = THREE.MathUtils.smoothstep(cd, 8, 90);
    if (a.current) (a.current.material as THREE.SpriteMaterial).opacity = 0.08 + 0.6 * near;
    if (b.current) (b.current.material as THREE.SpriteMaterial).opacity = 0.16 * near;
    const t = performance.now() / 1000;
    const g = Math.min(1, U.uGrow.value / 40);
    const act = getState().pulses.length ? 1.15 : 1;
    a.current?.scale.setScalar((14 + Math.sin(t * 1.6) * 1.2) * g * act * (0.25 + 0.75 * near));
    b.current?.scale.setScalar((58 + Math.sin(t * 0.7) * 4) * g);
  });
  return (
    <group>
      <sprite ref={b}>
        <spriteMaterial map={tex} color="#2fd6a0" transparent opacity={0.28} depthTest={false} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
      <sprite ref={a}>
        <spriteMaterial map={tex} color="#fff3c4" transparent opacity={1} depthTest={false} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
    </group>
  );
}

/** Uzoq yulduzlar (chuqurlik hissi) */
function Stars({ count }: { count: number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(count * 3);
    const c = new Float32Array(count * 3);
    const s = new Float32Array(count);
    const col = new THREE.Color();
    let a = 99;
    const r = () => ((a = (a * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < count; i++) {
      const z = r() * 2 - 1;
      const th = r() * Math.PI * 2;
      const rr = Math.sqrt(1 - z * z);
      const R = 900 + r() * 700;
      p.set([Math.cos(th) * rr * R, z * R, Math.sin(th) * rr * R], i * 3);
      col.set(r() < 0.7 ? "#7fb8ff" : r() < 0.6 ? "#7dffc4" : "#ffd98a").multiplyScalar(0.35 + r() * 0.5);
      c.set([col.r, col.g, col.b], i * 3);
      s[i] = 1.2 + r() * 2.6;
    }
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.setAttribute("aCol", new THREE.BufferAttribute(c, 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(s, 1));
    g.setAttribute("aA", new THREE.BufferAttribute(new Float32Array(count).fill(0.32), 1));
    return g;
  }, [count]);
  const m = useMemo(() => new THREE.ShaderMaterial({ vertexShader: S.sparkVert.replace("vCol = aCol * 2.2;", "vCol = aCol;"), fragmentShader: S.sparkFrag, uniforms: { uScale: { value: 1 } }, ...blend }), []);
  useEffect(() => () => (geo.dispose(), m.dispose()), [geo, m]);
  return <points geometry={geo} material={m} frustumCulled={false} />;
}

const tmpC = new THREE.Color();
function nodeColor(n: GNode) {
  if (n.type === "agent") {
    const s = agentStatus(n.id);
    return tmpC.set(s ? STATUS[s].color : "#9fdcff");
  }
  return tmpC.set(TYPE_INFO[n.type]?.color ?? "#9fdcff");
}

/** Real ARES tugunlari: agentlar, tool'lar, kontaktlar, loyihalar, xotira… */
function RealNodes({ ver, filter, agentsRt, visible }: { ver: number; filter: Filter; agentsRt: unknown; visible: boolean }) {
  const m = useMemo(() => new THREE.ShaderMaterial({ vertexShader: S.realVert, fragmentShader: S.realFrag, uniforms: { uTime: U.uTime, uScale: U.uScale }, ...blend }), []);
  const geo = useMemo(() => {
    const ids: string[] = [];
    const all = new Map<string, GNode>(graph.nodes);
    // grafda hali bo'lmagan ma'lum agentlar ham ko'rinadi
    for (const a of AGENTS) {
      const id = a.id === "core" ? "core" : `agent:${a.id}`;
      if (!all.has(id)) all.set(id, { id, type: a.id === "core" ? "core" : "agent", label: a.name, parent: a.id === "core" ? null : "core", born_at: "", last_at: "", hits: 0 });
    }
    const n = all.size;
    const p = new Float32Array(n * 3);
    const c = new Float32Array(n * 3);
    const s = new Float32Array(n);
    const b = new Float32Array(n);
    const d = new Float32Array(n);
    let i = 0;
    for (const node of all.values()) {
      if (node.type === "core") continue;
      if (node.born_at && !visibleAt(node.born_at)) continue; // o'sish tarixi rejimi
      const pos = nu.pos.get(node.id);
      if (!pos) continue;
      ids.push(node.id);
      p.set([pos.x, pos.y, pos.z], i * 3);
      const col = nodeColor(node);
      c.set([col.r, col.g, col.b], i * 3);
      const base = node.type === "agent" ? 3.2 : 0.55 + Math.min(1.1, Math.log10(1 + node.hits) * 0.45);
      s[i] = base * (0.9 + (hash(node.id) % 20) / 100);
      b[i] = (graph.bornAt.get(node.id) ?? 0) / 1000;
      d[i] = inFilter(node, filter) ? 1 : 0.14;
      i++;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(p.subarray(0, i * 3), 3));
    g.setAttribute("aCol", new THREE.BufferAttribute(c.subarray(0, i * 3), 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(s.subarray(0, i), 1));
    g.setAttribute("aBorn", new THREE.BufferAttribute(b.subarray(0, i), 1));
    g.setAttribute("aDim", new THREE.BufferAttribute(d.subarray(0, i), 1));
    return g;
  }, [ver, filter, agentsRt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => () => m.dispose(), [m]);
  return <points geometry={geo} material={m} visible={visible} frustumCulled={false} />;
}

/** Agentlar orasida vazifa uzatilganda paydo bo'lgan aloqalar (sessiya davomida) */
const handoffs = new Map<string, number>();
let handoffVer = 0;

function arc(a: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3) {
  // markazdan biroz tashqariga egilgan kvadratik yoy
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, mz = (a.z + b.z) / 2;
  const k = 1.12 + Math.min(0.25, a.distanceTo(b) / 900);
  const mt = 1 - t;
  return out.set(mt * mt * a.x + 2 * mt * t * mx * k + t * t * b.x, mt * mt * a.y + 2 * mt * t * my * k + t * t * b.y, mt * mt * a.z + 2 * mt * t * mz * k + t * t * b.z);
}

/** Real bog'lanishlar (graf qirralari + agentlararo vazifa uzatishlar) */
function Links({ ver, visible }: { ver: number; visible: boolean }) {
  const m = useMemo(() => new THREE.ShaderMaterial({ vertexShader: S.linkVert, fragmentShader: S.linkFrag, uniforms: { uTime: U.uTime }, ...blend }), []);
  const pulses = useStore((s) => s.pulses);
  // yangi agent→agent uzatishlar
  for (const p of pulses) {
    if (p.from === p.to || p.from === "core" || p.to === "core") continue;
    const k = [p.from, p.to].sort().join("|");
    if (!handoffs.has(k)) (handoffs.set(k, performance.now()), handoffVer++);
  }
  const hv = handoffVer;
  const geo = useMemo(() => {
    const SEG = 10;
    const pos: number[] = [];
    const col: number[] = [];
    const al: number[] = [];
    const tt: number[] = [];
    const a = new THREE.Vector3();
    const now = Date.now();
    const add = (A: THREE.Vector3, B: THREE.Vector3, c: THREE.Color, alpha: number, seed: number) => {
      for (let i = 0; i < SEG; i++) {
        for (const k of [i, i + 1]) {
          arc(A, B, k / SEG, a);
          pos.push(a.x, a.y, a.z);
          col.push(c.r, c.g, c.b);
          al.push(alpha);
          tt.push(k / SEG + seed);
        }
      }
    };
    const edges = [...graph.edges.values()].map((e) => ({ e, w: effWeight(e, now) })).sort((x, y) => y.w - x.w).slice(0, 3000);
    const c = new THREE.Color();
    for (const { e, w } of edges) {
      if (!visibleAt(e.born_at)) continue;
      const A = nu.pos.get(e.src);
      const B = nu.pos.get(e.dst);
      if (!A || !B) continue;
      const ag = e.src.startsWith("agent:") && e.dst.startsWith("agent:");
      c.set(ag ? "#ffc94d" : "#5fe8ff");
      add(A, B, c, Math.min(0.55, 0.08 + Math.log10(1 + w) * 0.18) * (ag ? 1.4 : 1), (hash(e.src + e.dst) % 100) / 100);
    }
    c.set("#ffc94d");
    for (const k of handoffs.keys()) {
      const [x, y] = k.split("|");
      const A = nu.pos.get(`agent:${x}`);
      const B = nu.pos.get(`agent:${y}`);
      if (A && B) add(A, B, c, 0.5, (hash(k) % 100) / 100);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aCol", new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute("aA", new THREE.Float32BufferAttribute(al, 1));
    g.setAttribute("aT", new THREE.Float32BufferAttribute(tt, 1));
    return g;
  }, [ver, hv]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => () => m.dispose(), [m]);
  return <lineSegments geometry={geo} material={m} visible={visible} frustumCulled={false} />;
}

/** Harakatlanuvchi energiya impulslari: graf yo'llari va agentlararo hodisalar */
const MAX_SPARK = 160;
function Sparks() {
  const { geo, mat: m } = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_SPARK * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aCol", new THREE.BufferAttribute(new Float32Array(MAX_SPARK * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(MAX_SPARK), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aA", new THREE.BufferAttribute(new Float32Array(MAX_SPARK), 1).setUsage(THREE.DynamicDrawUsage));
    const mm = new THREE.ShaderMaterial({ vertexShader: S.sparkVert, fragmentShader: S.sparkFrag, uniforms: { uScale: U.uScale }, ...blend });
    return { geo: g, mat: mm };
  }, []);
  useEffect(() => () => (geo.dispose(), m.dispose()), [geo, m]);
  const v = useMemo(() => new THREE.Vector3(), []);
  const c = useMemo(() => new THREE.Color(), []);
  useFrame(() => {
    const now = performance.now();
    const P = geo.attributes.position.array as Float32Array;
    const C = geo.attributes.aCol.array as Float32Array;
    const Z = geo.attributes.aSize.array as Float32Array;
    const A = geo.attributes.aA.array as Float32Array;
    let n = 0;
    const put = (a: THREE.Vector3, b: THREE.Vector3, t: number, col: string, size: number, alpha: number) => {
      if (n >= MAX_SPARK) return;
      arc(a, b, t, v);
      c.set(col);
      P.set([v.x, v.y, v.z], n * 3);
      C.set([c.r, c.g, c.b], n * 3);
      Z[n] = size;
      A[n] = alpha;
      n++;
    };
    // graf impulslari: yo'l bo'ylab har bo'g'in ~0.5 s
    for (const p of graph.pulses) {
      const hop = (now - p.t0) / 500;
      const i = Math.floor(hop);
      if (hop < 0 || i >= p.path.length - 1) continue;
      const a = nu.pos.get(p.path[i]);
      const b = nu.pos.get(p.path[i + 1]);
      if (a && b) put(a, b, hop - i, p.kind === "error" ? "#ff5a6e" : "#bfffe9", 1.6, 1);
    }
    // agentlararo hodisalar (vazifa uzatish, javob …)
    for (const p of getState().pulses) {
      const t = (now - p.born) / 1600;
      if (t < 0 || t > 1) continue;
      const a = nu.pos.get(p.from === "core" ? "core" : `agent:${p.from}`);
      const b = nu.pos.get(p.to === "core" ? "core" : `agent:${p.to}`);
      if (!a || !b) continue;
      const col = p.status === "error" ? "#ff5a6e" : p.from !== "core" && p.to !== "core" ? "#ffd97a" : "#9ff7ff";
      put(a, b, t, col, 2.6, 1);
      put(a, b, Math.max(0, t - 0.04), col, 1.6, 0.5);
    }
    A.fill(0, n);
    geo.setDrawRange(0, Math.max(n, 1));
    for (const k of ["position", "aCol", "aSize", "aA"]) geo.attributes[k].needsUpdate = true;
  });
  return <points geometry={geo} material={m} frustumCulled={false} />;
}

/** Kamera: drag — aylantirish, scroll/pinch — yaqinlashish (kursor tomon), o'ng tugma/ikki barmoq — siljitish */
export function Camera() {
  const ref = useRef<CameraControls>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    nu.controls = c;
    // kirish: uzoqdan olamga suzib kelish
    c.setLookAt(0, 160, 720, 0, 0, 0, false);
    c.setLookAt(HOME.pos.x, HOME.pos.y, HOME.pos.z, 0, 0, 0, true);
    return () => {
      if (nu.controls === c) nu.controls = null;
    };
  }, []);
  return <CameraControls ref={ref} makeDefault minDistance={1.2} maxDistance={900} smoothTime={0.55} draggingSmoothTime={0.18} dollyToCursor infinityDolly dollySpeed={0.6} />;
}
