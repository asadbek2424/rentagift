import { BOUND_R } from "./layout";
import { DEPTH_GLSL, FRONT_LABEL, frontness, setLabelVisible } from "./depth";
import { dimFor, focus } from "../lib/focus";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { AGENT_MAP, type AgentId } from "../lib/agents";
import { effWeight, graph, TYPE_INFO, useGraphVersion, visibleAt, type GEdge, type GNode } from "../lib/graph";
import { getState, setState, toolKey, useStore } from "../lib/store";
import { toolLayout } from "./network";
import { nodeSprite } from "./textures";

/**
 * TIRIK TARMOQ — ekrandagi har bir tola va tugun bazadagi HAQIQIY bog'lanish (graph_edges) va obyekt (graph_nodes).
 *  - Tola qalinligi (iplar soni) va yorqinligi = bog'lanishning hozirgi vazni (ishlatilgan sari kuchayadi, kunlar davomida so'nadi).
 *  - Yangi tugun otasidan unib chiqadi, yangi bog'lanish uchidan uchiga "o'sib" boradi.
 *  - Impuls = real ish qadami (model yozayotgan bo'lak, tool chaqiruvi, Telegram xabari) — o'z yo'li bo'ylab yuguradi.
 * GPU: tugun joylashuvlari teksturada; tola egri chiziqlari vertex shader'da hisoblanadi (minglab bog'lanish — bitta chizish).
 */

const TEX_W = 64; // 64×64 = 4096 tugun
const MAXN = TEX_W * TEX_W;
const ETEX_W = 128; // 128×64 = 8192 bog'lanish
const MAXE = ETEX_W * 64;
const SEG = 14; // egri chiziq bo'laklari
const MAXP = 2400; // impuls zarralari

const agentPos = (id: AgentId) => new THREE.Vector3(...AGENT_MAP[id].position);
const REST: Partial<Record<string, number>> = { contact: 3.0, group: 3.6, memory: 2.7, project: 3.6, task: 2.4, video: 2.6, file: 2.3, domain: 2.9, tool: 2.0, service: 1.7, skill: 1.2, workflow: 1.6 };

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
}

const vertexLine = /* glsl */ `
  uniform sampler2D uPos;
  uniform sampler2D uEdge;
  uniform float uTime;
  attribute vec2 aEnds;   // src, dst indekslari
  attribute float aT;
  attribute vec2 aSeed;   // ip ofseti, ikkinchi tasodif
  attribute float aEdge;
  attribute vec3 aColA;
  attribute vec3 aColB;
  varying float vT;
  varying vec4 vE;
  varying vec3 vCol;
  varying float vSeed;
  varying float vFade;
  ${DEPTH_GLSL}
  vec4 texN(float i) { return texture2D(uPos, vec2((mod(i, ${TEX_W}.0) + 0.5) / ${TEX_W}.0, (floor(i / ${TEX_W}.0) + 0.5) / ${TEX_W}.0)); }
  vec4 texE(float i) { return texture2D(uEdge, vec2((mod(i, ${ETEX_W}.0) + 0.5) / ${ETEX_W}.0, (floor(i / ${ETEX_W}.0) + 0.5) / 64.0)); }
  void main() {
    vec4 A = texN(aEnds.x);
    vec4 B = texN(aEnds.y);
    vE = texE(aEdge);
    vec3 d = B.xyz - A.xyz;
    float len = length(d) + 1e-4;
    vec3 mid = (A.xyz + B.xyz) * 0.5;
    vec3 out1 = length(mid) > 0.01 ? normalize(mid) : vec3(0.0, 1.0, 0.0);
    vec3 side = normalize(cross(d / len, out1 + vec3(0.0, 0.0, 0.31)));
    vec3 up2 = normalize(cross(d / len, side));
    // iplar to'plami: vazn kattaroq — keng, uchlarida yig'iladi
    vec3 ctrl = mid + out1 * len * 0.10 + (side * aSeed.x + up2 * aSeed.y) * len * (0.05 + 0.05 * vE.r);
    float t = aT;
    vec3 p = mix(mix(A.xyz, ctrl, t), mix(ctrl, B.xyz, t), t);
    vT = t;
    vSeed = aSeed.x;
    vCol = mix(aColA, aColB, t);
    // ikki uchi ham ko'rinmasa (tarix rejimi / o'chgan) — chizilmaydi
    float vis = step(0.001, A.w) * step(0.001, B.w) * vE.a;
    vec4 mvp = modelViewMatrix * vec4(p, 1.0);
    vFade = depthFade(mvp.xyz);
    gl_Position = projectionMatrix * mvp;
    gl_Position.w = vis > 0.5 ? gl_Position.w : 0.0;
  }
`;
const fragmentLine = /* glsl */ `
  uniform float uTime;
  varying float vT;
  varying vec4 vE;   // r: vazn (0..1), g: faollik (0..1), b: o'sish (0..1), a: ko'rinish
  varying vec3 vCol;
  varying float vSeed;
  varying float vFade;
  void main() {
    if (vT > vE.b) discard;                       // yangi bog'lanish uchidan uchiga o'sadi
    float base = 0.05 + 0.55 * vE.r;              // so'ngan bog'lanish — juda xira, kuchli — yorqin
    float flow = pow(fract(vT * 2.0 - uTime * 1.6 + vSeed), 6.0) * vE.g;   // faol paytda yorug'lik oqadi
    float tip = smoothstep(0.08, 0.0, abs(vT - vE.b)) * step(vE.b, 0.999) * 1.5; // o'sayotgan uch
    float ends = 0.55 + 0.45 * smoothstep(0.0, 0.18, min(vT, 1.0 - vT));
    float dimK = vE.a > 0.97 ? 1.0 : clamp((vE.a - 0.5) * 2.0, 0.12, 1.0); // fokus: boshqa agentlarning iplari xiralashadi
    vec3 c = (vCol * (base + vE.g * 0.5) * ends + vec3(0.85, 0.95, 1.0) * (flow * 1.4 + tip)) * dimK;
    gl_FragColor = vec4(c * vFade, 1.0);
  }
`;

const vertexNode = /* glsl */ `
  uniform sampler2D uPos;
  uniform sampler2D uFx;
  uniform float uPx;
  attribute float aIndex;
  attribute vec3 aCol;
  attribute float aSize;
  varying vec3 vCol;
  varying float vBright;
  ${DEPTH_GLSL}
  vec2 uvOf(float i) { return vec2((mod(i, ${TEX_W}.0) + 0.5) / ${TEX_W}.0, (floor(i / ${TEX_W}.0) + 0.5) / ${TEX_W}.0); }
  void main() {
    vec4 P = texture2D(uPos, uvOf(aIndex));
    vec4 F = texture2D(uFx, uvOf(aIndex));   // r: yorqinlik (yaqinda ishlatilgan), g: hover/tanlangan, b: tug'ilish chaqnashi
    vCol = aCol;
    vBright = (F.r + F.g * 0.8 + F.b * 2.0) * F.a;
    vCol = aCol * F.a;
    vec4 mv = modelViewMatrix * vec4(P.xyz, 1.0);
    float fade = depthFade(mv.xyz); // sayyoraning orqa tomoni xira va kichikroq
    vCol *= fade; vBright *= fade;
    gl_Position = projectionMatrix * mv;
    gl_PointSize = P.w * aSize * (1.0 + F.g * 0.6 + F.b * 1.2) * uPx * (230.0 / -mv.z) * mix(0.65, 1.0, fade);
  }
`;
const fragmentNode = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vCol;
  varying float vBright;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    gl_FragColor = vec4((vCol * (0.45 + vBright) + vec3(0.6) * vBright * 0.4) * t.a, t.a);
  }
`;

type Body = { p: THREE.Vector3; v: THREE.Vector3; anchor: boolean };

export function LivingGraph({ low }: { low: boolean }) {
  useGraphVersion(); // grafdagi o'zgarishlarda qayta chizish (struktura)
  const tools = useStore((s) => s.tools);
  const { camera, size, gl } = useThree();
  const dpr = gl.getPixelRatio();
  const bodies = useRef(new Map<string, Body>());
  const [hover, setHover] = useState<string | null>(null);
  const selected = useStore((s) => s.selectedGraph);

  // ---- teksturalar
  const tex = useMemo(() => {
    const pos = new THREE.DataTexture(new Float32Array(MAXN * 4), TEX_W, TEX_W, THREE.RGBAFormat, THREE.FloatType);
    const fx = new THREE.DataTexture(new Float32Array(MAXN * 4), TEX_W, TEX_W, THREE.RGBAFormat, THREE.FloatType);
    const edge = new THREE.DataTexture(new Float32Array(MAXE * 4), ETEX_W, 64, THREE.RGBAFormat, THREE.FloatType);
    for (const t of [pos, fx, edge]) {
      t.minFilter = t.magFilter = THREE.NearestFilter;
      t.needsUpdate = true;
    }
    return { pos, fx, edge };
  }, []);
  const lineMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vertexLine,
        fragmentShader: fragmentLine,
        uniforms: { uPos: { value: tex.pos }, uEdge: { value: tex.edge }, uTime: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [tex]
  );
  const nodeMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vertexNode,
        fragmentShader: fragmentNode,
        uniforms: { uPos: { value: tex.pos }, uFx: { value: tex.fx }, uPx: { value: dpr }, uMap: { value: nodeSprite() } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [tex, dpr]
  );
  const pulseGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAXP * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(MAXP), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aCol", new THREE.BufferAttribute(new Float32Array(MAXP * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    return g;
  }, []);
  const pulseMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `
          attribute float aSize; attribute vec3 aCol; varying vec3 vCol; uniform float uPx;
          ${DEPTH_GLSL}
          void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vCol = aCol * depthFade(mv.xyz); gl_Position = projectionMatrix * mv; gl_PointSize = aSize * uPx * (200.0 / -mv.z); }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMap; varying vec3 vCol;
          void main() { vec4 t = texture2D(uMap, gl_PointCoord); gl_FragColor = vec4(vCol * t.a * 1.6, t.a); }`,
        uniforms: { uPx: { value: dpr }, uMap: { value: nodeSprite() } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [dpr]
  );

  // ---- langarlar: yadro, agentlar, ro'yxatdagi tool'lar (ularni boshqa komponentlar chizadi)
  const anchors = useMemo(() => {
    const m = new Map<string, THREE.Vector3>();
    m.set("core", new THREE.Vector3(0, 0, 0));
    for (const id of Object.keys(AGENT_MAP) as AgentId[]) if (id !== "core") m.set(`agent:${id}`, agentPos(id));
    const list = tools.filter((t) => t.agent !== "core" && AGENT_MAP[t.agent]);
    const L = toolLayout(list, agentPos);
    for (const t of list) {
      const l = L.get(toolKey(t.agent, t.tool));
      if (l) m.set(`tool:${t.agent}:${t.tool}`, l.pos.clone());
    }
    return m;
  }, [tools]);

  // ---- struktura: tugun indekslari, tola geometriyasi, tugun nuqtalari
  const struct = useMemo(() => {
    const order: GNode[] = [];
    const idx = new Map<string, number>();
    // langarlar har doim (bog'lanish uchlari uchun), keyin eng yangi ishlatilganlar
    const all = [...graph.nodes.values()].sort((a, b) => (anchors.has(b.id) ? 1 : 0) - (anchors.has(a.id) ? 1 : 0) || Date.parse(b.last_at) - Date.parse(a.last_at));
    for (const n of all) {
      if (order.length >= MAXN) break;
      idx.set(n.id, order.length);
      order.push(n);
    }
    for (const [id] of anchors) if (!idx.has(id) && order.length < MAXN) {
      idx.set(id, order.length);
      order.push({ id, type: id === "core" ? "core" : id.startsWith("agent:") ? "agent" : "tool", label: id, parent: null, born_at: new Date(0).toISOString(), last_at: new Date(0).toISOString(), hits: 0 });
    }
    // tolalar
    const edges = [...graph.edges.values()].filter((e) => idx.has(e.src) && idx.has(e.dst)).sort((a, b) => effWeight(b) - effWeight(a)).slice(0, MAXE);
    const eIdx = new Map<string, number>();
    const ends: number[] = [];
    const ts: number[] = [];
    const seeds: number[] = [];
    const eAttr: number[] = [];
    const ca: number[] = [];
    const cb: number[] = [];
    const strandsBudget = low ? 60_000 : 160_000;
    let used = 0;
    const colOf = (n: GNode) => new THREE.Color(TYPE_INFO[n.type]?.color ?? "#7fd0ff");
    edges.forEach((e, i) => {
      eIdx.set(`${e.src}>${e.dst}`, i);
      const w = effWeight(e);
      // iplar soni — vaznning logarifmi: 1 marta ishlatilgan — 1 ip, ko'p ishlatilgan — to'plam
      let k = Math.max(1, Math.min(low ? 4 : 9, Math.round(1 + Math.log2(1 + w) * 1.6)));
      if (used + k * SEG * 2 > strandsBudget) k = 1;
      if (used + k * SEG * 2 > strandsBudget) return;
      used += k * SEG * 2;
      const r = hash(e.src + e.dst);
      const A = colOf(order[idx.get(e.src)!]);
      const B = colOf(order[idx.get(e.dst)!]);
      for (let s = 0; s < k; s++) {
        const sx = k === 1 ? 0 : (r() * 2 - 1) * 1.0;
        const sy = k === 1 ? 0 : (r() * 2 - 1) * 1.0;
        for (let j = 0; j < SEG; j++) {
          for (const tt of [j / SEG, (j + 1) / SEG]) {
            ends.push(idx.get(e.src)!, idx.get(e.dst)!);
            ts.push(tt);
            seeds.push(sx, sy);
            eAttr.push(i);
            ca.push(A.r, A.g, A.b);
            cb.push(B.r, B.g, B.b);
          }
        }
      }
    });
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(ts.length * 3), 3)); // joylashuv shader'da
    lineGeo.setAttribute("aEnds", new THREE.Float32BufferAttribute(ends, 2));
    lineGeo.setAttribute("aT", new THREE.Float32BufferAttribute(ts, 1));
    lineGeo.setAttribute("aSeed", new THREE.Float32BufferAttribute(seeds, 2));
    lineGeo.setAttribute("aEdge", new THREE.Float32BufferAttribute(eAttr, 1));
    lineGeo.setAttribute("aColA", new THREE.Float32BufferAttribute(ca, 3));
    lineGeo.setAttribute("aColB", new THREE.Float32BufferAttribute(cb, 3));
    lineGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    // tugun nuqtalari: langar bo'lmaganlar (yadro/agent/ro'yxatdagi tool'larni o'z komponentlari chizadi)
    const pIdx: number[] = [];
    const pCol: number[] = [];
    const pSize: number[] = [];
    const degree = new Map<string, number>();
    for (const e of edges) {
      const w = effWeight(e);
      degree.set(e.src, (degree.get(e.src) ?? 0) + w);
      degree.set(e.dst, (degree.get(e.dst) ?? 0) + w);
    }
    order.forEach((n, i) => {
      if (anchors.has(n.id)) return;
      const c = new THREE.Color(TYPE_INFO[n.type]?.color ?? "#7fd0ff");
      pIdx.push(i);
      pCol.push(c.r, c.g, c.b);
      // yadroning qobiliyatlari va Workflows — kattaroq, doim ko'rinadigan yulduzlar
      pSize.push(n.type === "skill" || n.id === "workflow" ? 2.6 : 0.9 + Math.min(2.2, Math.log2(1 + (degree.get(n.id) ?? 0) + n.hits * 0.3) * 0.55));
    });
    const nodeGeo = new THREE.BufferGeometry();
    nodeGeo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(pIdx.length * 3), 3));
    nodeGeo.setAttribute("aIndex", new THREE.Float32BufferAttribute(pIdx, 1));
    nodeGeo.setAttribute("aCol", new THREE.Float32BufferAttribute(pCol, 3));
    nodeGeo.setAttribute("aSize", new THREE.Float32BufferAttribute(pSize, 1));
    nodeGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    // eng og'ir 8 tugun — doimiy yozuv
    const top = order
      .filter((n) => !anchors.has(n.id))
      .sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0))
      .slice(0, low ? 4 : 8)
      .map((n) => n.id);
    // KLASTER: loyihaga bog'langan narsalar (xotira, fayl, vazifa, kontakt) o'sha loyiha atrofida to'planadi
    const cluster = new Map<string, string>();
    const bestW = new Map<string, number>();
    for (const e of edges) {
      const a = graph.nodes.get(e.src), b = graph.nodes.get(e.dst);
      if (!a || !b) continue;
      const [p, o] = a.type === "project" ? [a, b] : b.type === "project" ? [b, a] : [null, null];
      if (!p || !o || o.type === "project" || o.type === "agent" || o.type === "core" || o.type === "tool") continue;
      const w = effWeight(e);
      if (w > (bestW.get(o.id) ?? -1)) bestW.set(o.id, w), cluster.set(o.id, p.id);
    }
    // har tugun qaysi agentga tegishli (fokus effekti uchun): ota zanjiri bo'ylab agent:* gacha
    const rootOf = new Map<string, string>();
    const root = (id: string, guard = 0): string => {
      if (rootOf.has(id)) return rootOf.get(id)!;
      let r = "core";
      if (id.startsWith("agent:")) r = id.slice(6);
      else if (id.startsWith("tool:")) r = id.split(":")[1];
      else {
        const n = graph.nodes.get(id);
        const p = cluster.get(id) ?? n?.parent;
        r = p && guard < 8 ? root(p, guard + 1) : "core";
      }
      rootOf.set(id, r);
      return r;
    };
    for (const n of order) root(n.id);
    // YADRO ORBITASI: qobiliyatlar va Workflows yadro atrofida bitta qiya aylanada (1-rasmdagidek halqa)
    const ringIds = order.filter((n) => n.type === "skill" || n.id === "workflow").map((n) => n.id).sort();
    const ring = new Map<string, THREE.Vector3>();
    const RR = 4.1, tilt = THREE.MathUtils.degToRad(62);
    ringIds.forEach((id, i) => {
      const t = (i / ringIds.length) * Math.PI * 2 + 0.2;
      ring.set(id, new THREE.Vector3(Math.cos(t) * RR, Math.sin(t) * RR * Math.sin(tilt), Math.sin(t) * RR * Math.cos(tilt)));
    });
    return { order, idx, edges, eIdx, lineGeo, nodeGeo, top, cluster, rootOf, ring };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph.structure, anchors, low]);

  useEffect(() => () => (struct.lineGeo.dispose(), struct.nodeGeo.dispose()), [struct]);

  // ---- jismlar: yangi tugun otasining yonida tug'iladi
  const parentOf = (n: GNode): string | null => {
    const cl = struct.cluster.get(n.id);
    if (cl && graph.nodes.has(cl)) return cl;
    if (n.parent && graph.nodes.has(n.parent)) return n.parent;
    // eng kuchli qo'shni
    let best: string | null = null;
    let bw = -1;
    for (const e of struct.edges) {
      const o = e.src === n.id ? e.dst : e.dst === n.id ? e.src : null;
      if (o && effWeight(e) > bw) (bw = effWeight(e)), (best = o);
    }
    return best ?? "core";
  };
  const ensureBody = (n: GNode): Body => {
    let b = bodies.current.get(n.id);
    if (b) return b;
    const a = anchors.get(n.id);
    if (a) {
      b = { p: a.clone(), v: new THREE.Vector3(), anchor: true };
    } else {
      const par = parentOf(n);
      const r = hash(n.id);
      const born = graph.bornAt.get(n.id);
      if (born !== undefined && performance.now() - born < 6000) {
        // hozirgina tug'ilgan: yadroning ichidan chiqib, otasi tomon uchib boradi
        const target = (par && (anchors.get(par) ?? bodies.current.get(par)?.p)) || new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5);
        const dir = target.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.6)).normalize();
        b = { p: dir.clone().multiplyScalar(0.4), v: dir.multiplyScalar(0.2), anchor: false };
        bodies.current.set(n.id, b);
        return b;
      }
      const pp = (par && (anchors.get(par) ?? bodies.current.get(par)?.p)) || new THREE.Vector3();
      const out = pp.lengthSq() > 0.01 ? pp.clone().normalize() : new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      const dir = out.add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.6)).normalize();
      b = { p: pp.clone().addScaledVector(dir, 0.3), v: dir.multiplyScalar(0.04), anchor: false };
    }
    bodies.current.set(n.id, b);
    return b;
  };

  // ---- sichqoncha: eng yaqin tugun (ekran bo'yicha)
  const mouse = useRef<{ x: number; y: number; down: { x: number; y: number } | null; clicked: boolean }>({ x: -1e4, y: -1e4, down: null, clicked: false });
  useEffect(() => {
    const el = gl.domElement;
    const mv = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      mouse.current.x = e.clientX - r.left;
      mouse.current.y = e.clientY - r.top;
    };
    const dn = (e: PointerEvent) => (mouse.current.down = { x: e.clientX, y: e.clientY });
    const up = (e: PointerEvent) => {
      const d = mouse.current.down;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) mouse.current.clicked = true;
      mouse.current.down = null;
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerdown", dn);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointerleave", () => ((mouse.current.x = -1e4), (mouse.current.y = -1e4)));
    return () => {
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerdown", dn);
      el.removeEventListener("pointerup", up);
    };
  }, [gl]);

  const tmp = useMemo(() => new THREE.Vector3(), []);
  const cell = useMemo(() => new Map<string, number[]>(), []);

  useFrame((state, delta) => {
    const now = performance.now();
    const nowMs = Date.now();
    const dt = Math.min(delta, 1 / 30);
    lineMat.uniforms.uTime.value = state.clock.elapsedTime;
    const { order, idx, edges } = struct;

    // 1) fizika: otaga prujina, bog'lanishlar bo'ylab yengil tortish, qo'shnilardan itarilish
    const list: Body[] = order.map((n) => ensureBody(n));
    for (let i = 0; i < order.length; i++) {
      const a = anchors.get(order[i].id);
      if (a) list[i].p.copy(a), (list[i].anchor = true);
    }
    cell.clear();
    const C = 1.5;
    for (let i = 0; i < list.length; i++) {
      const p = list[i].p;
      const k = `${Math.floor(p.x / C)},${Math.floor(p.y / C)},${Math.floor(p.z / C)}`;
      (cell.get(k) ?? cell.set(k, []).get(k)!).push(i);
    }
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.anchor) continue;
      const n = order[i];
      const ringAt = struct.ring.get(n.id);
      if (ringAt) {
        // orbitadagi joyiga silliq boradi (yadrodan chiqib)
        b.p.lerp(ringAt, 1 - Math.pow(0.02, dt));
        b.v.set(0, 0, 0);
        continue;
      }
      const par = parentOf(n);
      const pi = par ? idx.get(par) : undefined;
      const pp = pi !== undefined ? list[pi].p : anchors.get("core")!;
      const L = REST[n.type] ?? 1.8;
      tmp.subVectors(b.p, pp);
      const d = tmp.length() + 1e-6;
      b.v.addScaledVector(tmp, (-(d - L) / d) * 2.2 * dt);
      // itarilish
      const cx = Math.floor(b.p.x / C), cy = Math.floor(b.p.y / C), cz = Math.floor(b.p.z / C);
      for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
        const arr = cell.get(`${cx + x},${cy + y},${cz + z}`);
        if (!arr) continue;
        for (const j of arr) {
          if (j === i) continue;
          tmp.subVectors(b.p, list[j].p);
          const dd = tmp.length();
          if (dd < C && dd > 1e-4) b.v.addScaledVector(tmp, ((C - dd) / dd) * (list[j].anchor ? 3.5 : 1.6) * dt);
        }
      }
      // DUMALOQ CHEGARA: tugunlar yadrodan biroz uzoqlashadi, lekin chegara doirasidan chiqmaydi; disk shaklida (yassi)
      // SAYYORA: shar ichida, yadrodan biroz uzoqda; chegara — ko'rinmas shar devori (3D)
      const r = b.p.length();
      tmp.copy(b.p);
      b.v.addScaledVector(tmp, (0.25 / Math.max(r, 0.5)) * dt);
      if (r < 3.2) b.v.addScaledVector(tmp, ((3.2 - r) / Math.max(r, 0.1)) * 2 * dt);
      // ko'rinmas shisha devor: chetga yaqinlashgan sari kuchayib boradigan qaytaruvchi kuch — tugunlar devorga yopishib "halqa" hosil qilmaydi,
      // ichkariga, yadro atrofidagi bo'sh joylarga to'lib boradi (idishga suv quyilgandek)
      const lim = BOUND_R * 0.94;
      if (r > lim * 0.72) b.v.addScaledVector(tmp, (-Math.pow((r - lim * 0.72) / (lim * 0.28), 2) * 2.6) / Math.max(r, 0.1) * dt);
    }
    for (const e of edges) {
      const ia = idx.get(e.src)!, ib = idx.get(e.dst)!;
      const A = list[ia], B = list[ib];
      if (A.anchor && B.anchor) continue;
      tmp.subVectors(B.p, A.p);
      const f = Math.min(0.6, Math.log2(1 + effWeight(e, nowMs)) * 0.06) * dt;
      if (!A.anchor) A.v.addScaledVector(tmp, f);
      if (!B.anchor) B.v.addScaledVector(tmp, -f);
    }
    for (const b of list) {
      if (b.anchor) continue;
      b.v.multiplyScalar(Math.pow(0.05, dt)); // so'nish
      if (b.v.length() > 0.25) b.v.setLength(0.25);
      b.p.add(b.v);
      // qattiq chegara: doiradan tashqariga chiqmaydi
      const rr = b.p.length();
      const lim = BOUND_R * 0.94;
      if (rr > lim) b.p.multiplyScalar(lim / rr), b.v.multiplyScalar(0.5);
    }

    // 2) teksturalar
    const P = tex.pos.image.data as Float32Array;
    const F = tex.fx.image.data as Float32Array;
    const sel = getState().selectedGraph;
    for (let i = 0; i < order.length; i++) {
      const n = order[i];
      const p = list[i].p;
      const born = graph.bornAt.get(n.id);
      const grow = born === undefined ? 1 : Math.min(1, (now - born) / 900);
      const vis = anchors.has(n.id) || visibleAt(n.born_at) ? 1 : 0;
      P[i * 4] = p.x;
      P[i * 4 + 1] = p.y;
      P[i * 4 + 2] = p.z;
      P[i * 4 + 3] = vis * (0.15 + 0.85 * grow);
      const ageH = (nowMs - Date.parse(n.last_at)) / 3.6e6;
      F[i * 4] = 0.15 + 0.85 * Math.exp(-ageH / 24); // oxirgi kun ichida ishlatilgan — yorqinroq
      F[i * 4 + 1] = n.id === sel ? 1 : n.id === hover ? 0.7 : 0;
      const fl = graph.flashAt.get(n.id);
      const flash = fl ? Math.max(0, 1 - (now - fl.t) / 900) * 0.8 : 0;
      F[i * 4 + 2] = Math.max(born === undefined ? 0 : Math.max(0, 1 - (now - born) / 2200), flash);
      F[i * 4 + 3] = n.id === "core" ? 1 : dimFor(struct.rootOf.get(n.id));
    }
    tex.pos.needsUpdate = true;
    tex.fx.needsUpdate = true;
    const E = tex.edge.image.data as Float32Array;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const k = `${e.src}>${e.dst}`;
      const w = effWeight(e, nowMs);
      const hot = graph.hotAt.get(k);
      const born = graph.bornAt.get(k);
      const foc = graph.focus.has(`${e.src}|${e.dst}`) || graph.focus.has(`${e.dst}|${e.src}`);
      E[i * 4] = foc ? 1 : Math.tanh(Math.log2(1 + w) / 3.2);
      E[i * 4 + 1] = hot === undefined ? 0 : Math.max(0, 1 - (now - hot) / 2600);
      E[i * 4 + 2] = born === undefined ? 1 : Math.min(1, (now - born) / 1100);
      // ko'rinish (0/1) + fokus xiraligi: 1 — to'liq; 0.5..0.97 — ko'rinadi, lekin xira
      const ra = e.src === "core" ? null : struct.rootOf.get(e.src), rb = e.dst === "core" ? null : struct.rootOf.get(e.dst);
      const ed = Math.max(ra ? dimFor(ra) : 0, rb ? dimFor(rb) : 0, !ra && !rb ? 1 : 0);
      E[i * 4 + 3] = visibleAt(e.born_at) ? (ed >= 0.999 ? 1 : 0.5 + ed * 0.46) : 0;
    }
    tex.edge.needsUpdate = true;

    // 3) impulslar: har hop ~0.42 s, boshi va izi
    const pos = pulseGeo.attributes.position.array as Float32Array;
    const sz = pulseGeo.attributes.aSize.array as Float32Array;
    const col = pulseGeo.attributes.aCol.array as Float32Array;
    let m = 0;
    const HOP = 420;
    graph.pulses = graph.pulses.filter((q) => now - q.t0 < Math.max(1, q.path.length - 1) * HOP + 300);
    for (const q of graph.pulses) {
      const bad = q.kind === "tool_error" || q.kind === "heartbeat_err";
      const c = new THREE.Color(
        bad ? "#ff5a6e" : q.kind === "birth" || q.kind === "skill" ? "#ffc54d" : q.kind === "absorb" ? "#ffd98a" : q.kind === "heartbeat" ? "#7ee2a8" : q.kind === "message_in" ? "#62e6c8" : q.kind.startsWith("tool") ? "#9fd8ff" : q.kind === "memory" ? "#c9a8ff" : q.kind === "think" ? "#e4f5ff" : "#bfe6ff"
      );
      if (q.path.length === 1) {
        // bitta tugun (masalan yadro "yozyapti") — chaqnash
        const i = idx.get(q.path[0]);
        if (i === undefined || m >= MAXP) continue;
        const p = list[i].p;
        const k = (now - q.t0) / 300;
        pos.set([p.x, p.y, p.z], m * 3);
        sz[m] = 3.2 * Math.max(0, 1 - k);
        col.set([c.r, c.g, c.b], m * 3);
        m++;
        continue;
      }
      const tt = (now - q.t0) / HOP;
      const hop = Math.floor(tt);
      if (hop >= q.path.length - 1) {
        // impuls manziliga yetdi — o'sha tugun chaqnaydi (bir marta)
        const end = q.path[q.path.length - 1];
        if (!(q as any).landed) ((q as any).landed = true), graph.flashAt.set(end, { t: now, err: bad });
        continue;
      }
      const a = idx.get(q.path[hop]), b = idx.get(q.path[hop + 1]);
      if (a === undefined || b === undefined) continue;
      const k1 = `${q.path[hop]}>${q.path[hop + 1]}`, k2 = `${q.path[hop + 1]}>${q.path[hop]}`;
      if (graph.edges.has(k1)) graph.hotAt.set(k1, now);
      else if (graph.edges.has(k2)) graph.hotAt.set(k2, now);
      const A = list[a].p, B = list[b].p;
      const mid = tmp.addVectors(A, B).multiplyScalar(0.5);
      const len = A.distanceTo(B);
      const out = mid.lengthSq() > 1e-4 ? mid.clone().normalize() : new THREE.Vector3(0, 1, 0);
      const ctrl = mid.clone().addScaledVector(out, len * 0.1);
      for (let s = 0; s < 7 && m < MAXP; s++) {
        const t = THREE.MathUtils.clamp(tt - hop - s * 0.035, 0, 1);
        const u = 1 - t;
        pos.set([u * u * A.x + 2 * u * t * ctrl.x + t * t * B.x, u * u * A.y + 2 * u * t * ctrl.y + t * t * B.y, u * u * A.z + 2 * u * t * ctrl.z + t * t * B.z], m * 3);
        sz[m] = (s === 0 ? 2.6 : 1.8 * (1 - s / 7)) * (q.kind === "think" ? 0.75 : 1);
        col.set([c.r, c.g, c.b], m * 3);
        m++;
      }
    }
    pulseGeo.setDrawRange(0, m);
    pulseGeo.attributes.position.needsUpdate = true;
    pulseGeo.attributes.aSize.needsUpdate = true;
    pulseGeo.attributes.aCol.needsUpdate = true;

    // 4) hover / bosish (ekranda eng yaqin tugun, 14 px)
    const mx = mouse.current.x, my = mouse.current.y;
    let best: string | null = null;
    let bd = 14 * 14;
    if (mx > -1e3) {
      for (let i = 0; i < order.length; i++) {
        if (anchors.has(order[i].id) || P[i * 4 + 3] === 0) continue;
        tmp.copy(list[i].p).project(camera);
        if (tmp.z > 1) continue;
        const sx = (tmp.x * 0.5 + 0.5) * size.width, sy = (-tmp.y * 0.5 + 0.5) * size.height;
        const d = (sx - mx) ** 2 + (sy - my) ** 2;
        if (d < bd) (bd = d), (best = order[i].id);
      }
    }
    if (best !== hover) setHover(best);
    gl.domElement.style.cursor = best ? "pointer" : "";
    if (mouse.current.clicked) {
      mouse.current.clicked = false;
      if (best) setState({ selectedGraph: best, selected: null, selectedNode: null });
    }
  });

  // Nomlar: odatda yo'q ("yulduzli osmon"); "Nomlarni ko'rsatish" yoqilganda — eng muhimlari; fokusdagi agentning asosiy tugunlari
  const showAll = useStore((s) => s.showLabels);
  const fAgent = useStore((s) => (s.hovered && s.hovered !== "core" ? s.hovered : s.selected && s.selected !== "core" ? s.selected : null));
  const focusTop = fAgent
    ? struct.order
        .filter((n) => !anchors.has(n.id) && !n.id.startsWith("tool:") && struct.rootOf.get(n.id) === fAgent)
        .sort((a, b) => b.hits - a.hits)
        .slice(0, 6)
        .map((n) => n.id)
    : [];
  // yadro ustiga kelinsa yoki tanlansa — uning qobiliyatlari va Workflows nomlari chiqadi
  const coreFocus = useStore((s) => s.hovered === "core" || s.selected === "core");
  const coreKids = coreFocus || showAll ? struct.order.filter((n) => n.type === "skill" || n.id === "workflow").map((n) => n.id) : [];
  const labelIds = [...new Set([...(showAll ? struct.top : []), ...coreKids, ...focusTop, ...(hover ? [hover] : []), ...(selected ? [selected] : [])])];
  return (
    <group>
      <lineSegments geometry={struct.lineGeo} material={lineMat} frustumCulled={false} renderOrder={1} />
      <points geometry={struct.nodeGeo} material={nodeMat} frustumCulled={false} renderOrder={2} />
      <points geometry={pulseGeo} material={pulseMat} frustumCulled={false} renderOrder={3} />
      {labelIds.map((id) => {
        const n = graph.nodes.get(id);
        const b = bodies.current.get(id);
        if (!n || !b || anchors.has(id) || !visibleAt(n.born_at)) return null;
        return <NodeLabel key={id} node={n} body={b} strong={id === hover || id === selected} />;
      })}
    </group>
  );
}

function NodeLabel({ node, body, strong }: { node: GNode; body: Body; strong: boolean }) {
  const g = useRef<THREE.Group>(null);
  const el = useRef<HTMLDivElement>(null);
  useFrame(({ camera }) => {
    g.current?.position.copy(body.p);
    setLabelVisible(el.current, strong || frontness(body.p, camera) > FRONT_LABEL);
  });
  return (
    <group ref={g}>
      <Html ref={el} center style={{ pointerEvents: "none" }} zIndexRange={[5, 0]}>
        <div className={`glabel ${strong ? "on" : ""}`} style={{ ["--c" as any]: TYPE_INFO[node.type]?.color }}>
          {node.label}
        </div>
      </Html>
    </group>
  );
}

export type { GEdge };
