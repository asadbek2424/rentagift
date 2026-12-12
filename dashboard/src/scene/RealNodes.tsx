import { useEffect, useMemo, useRef } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { AGENT_MAP, type AgentId } from "../lib/agents";
import { getState, setState, useStore } from "../lib/store";
import { NODE_TYPES, type UNode } from "../lib/universe";
import { ELLIPSE } from "./layout";

/**
 * Dynamic Neural Universe: bazadagi HAQIQIY yulduzlar (loyiha, xotira, vazifa, integratsiya).
 * Force-directed: har bir yulduz o'z otasiga prujina bilan tortiladi, bir-biridan itariladi va o'z joyini topadi.
 * Yangi yulduz otasidan "tug'iladi", markazdan unga nur tortiladi; o'chirilgani so'nib yo'qoladi.
 * Agentlar va Core'ning joyi o'zgarmaydi (AgentNode chizadi), bu yerda ular faqat langar.
 */

const MAX = 400;
const MAX_EDGES = MAX * 3;
// Rasm palitrasi: faqat ko'k va binafsha. Xato — kuchli binafsha-oq miltillash, bajarildi — oq-moviy chaqnash.
const GREEN = new THREE.Color("#dff4ff"); // "bajarildi" chaqnashi
const RED = new THREE.Color("#c08cff"); // "xato" pulsatsiyasi
const WHITE = new THREE.Color("#ffffff");
const GREY = new THREE.Color("#33415e");

type Body = { node: UNode; p: THREE.Vector3; v: THREE.Vector3; born: number; dying: number | null };

const isAnchor = (n: UNode) => n.type === "core" || n.type === "agent";
const anchorPos = (id: string | null): THREE.Vector3 | null => {
  if (!id) return null;
  if (id === "core") return new THREE.Vector3(0, 0, 0);
  if (id.startsWith("agent:")) {
    const a = AGENT_MAP[id.slice(6) as AgentId];
    return a ? new THREE.Vector3(...a.position) : null;
  }
  return null;
};
const REST: Record<string, number> = { project: 2.7, integration: 1.8, memory: 1.35, task: 1.35 };
const easeOutBack = (t: number) => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2);

function fxAmount(id: string, kind: "error" | "done" | "new", dur: number, now: number) {
  const f = getState().nodeFx[id];
  if (!f || f.kind !== kind) return 0;
  const t = (now - f.at) / dur;
  return t < 0 || t > 1 ? 0 : 1 - t;
}

export function RealNodes() {
  const universe = useStore((s) => s.universe);
  const hovered = useStore((s) => s.hoveredNode);
  const bodies = useRef(new Map<string, Body>());
  const order = useRef<string[]>([]); // instance index → id
  const core = useRef<THREE.InstancedMesh>(null);
  const halo = useRef<THREE.InstancedMesh>(null);
  const tip = useRef<THREE.Group>(null);
  const firstLoad = useRef(true);

  const lineGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_EDGES * 6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(MAX_EDGES * 6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    return g;
  }, []);

  // ---- Bazadagi ro'yxat → jismlar (yangilari tug'iladi, yo'qolganlari so'nadi) ----
  useEffect(() => {
    const now = performance.now();
    const seen = new Set<string>();
    let stagger = 0;
    const dyn = universe.filter((n) => !isAnchor(n));
    // otalar bolalardan oldin yaratilsin (xotira loyihadan tug'iladi)
    dyn.sort((a, b) => (a.type === "project" ? -1 : 0) - (b.type === "project" ? -1 : 0));
    for (const n of dyn) {
      seen.add(n.id);
      const b = bodies.current.get(n.id);
      if (b) {
        b.node = n;
        b.dying = null;
        continue;
      }
      if (bodies.current.size >= MAX) continue;
      const parent = bodies.current.get(n.parent ?? "")?.p ?? anchorPos(n.parent) ?? new THREE.Vector3();
      const jitter = new THREE.Vector3(Math.random() - 0.5, (Math.random() - 0.5) * 0.4, Math.random() - 0.5).multiplyScalar(0.3);
      // birinchi yuklanishda yulduzlar ketma-ket paydo bo'ladi ("big bang"), keyin — darhol
      const born = firstLoad.current ? now + 400 + stagger++ * 35 : now;
      bodies.current.set(n.id, { node: n, p: parent.clone().add(jitter), v: new THREE.Vector3(), born, dying: null });
    }
    for (const [id, b] of bodies.current) if (!seen.has(id) && b.dying === null) b.dying = now;
    if (universe.length) firstLoad.current = false;
  }, [universe]);

  useFrame(({ clock }, delta) => {
    const now = performance.now();
    const dt = Math.min(delta, 0.05);
    const t = clock.elapsedTime;
    const list = [...bodies.current.values()];
    const s = getState();

    // ---- Fizika ----
    const f = new THREE.Vector3();
    const d = new THREE.Vector3();
    for (const b of list) {
      if (now < b.born) continue;
      f.set(0, 0, 0);
      const parentBody = bodies.current.get(b.node.parent ?? "");
      const P = parentBody?.p ?? anchorPos(b.node.parent) ?? new THREE.Vector3();
      // otaga prujina
      d.subVectors(b.p, P);
      const dist = Math.max(0.001, d.length());
      const rest = b.node.parent === "core" ? 2.6 : REST[b.node.type] ?? 1.5;
      f.addScaledVector(d, (-(dist - rest) * 4) / dist);
      // agent sharlari halqa chetida — ularning yulduzlari to'r ichkarisiga tortiladi; Core'nikilar tashqariga
      const out = P.clone().setZ(0);
      if (out.lengthSq() < 0.01) out.copy(b.p).setZ(0);
      f.addScaledVector(out.normalize(), parentBody || b.node.parent === "core" ? 0.9 : -2.2);
      // to'r ellipsidan tashqariga chiqmasin
      const ru = b.p.x / ELLIPSE.a;
      const rv = b.p.y / ELLIPSE.b;
      const re = Math.sqrt(ru * ru + rv * rv);
      if (re > 0.9) f.addScaledVector(d.set(-ru, -rv * (ELLIPSE.a / ELLIPSE.b), 0).normalize(), (re - 0.9) * 40);
      // to'r tekisligida (XY) qoladi
      f.z += -(b.p.z - P.z) * 0.9;
      // qo'shimcha bog'lanishlar — kuchsiz
      for (const l of b.node.links) {
        const L = bodies.current.get(l)?.p ?? anchorPos(l);
        if (!L) continue;
        d.subVectors(b.p, L);
        const ld = Math.max(0.001, d.length());
        if (ld > 4) f.addScaledVector(d, (-(ld - 4) * 0.12) / ld);
      }
      // bir-biridan itarilish
      for (const o of list) {
        if (o === b || now < o.born) continue;
        d.subVectors(b.p, o.p);
        const q = d.lengthSq();
        if (q > 5) continue;
        f.addScaledVector(d, 0.55 / (q + 0.04) / Math.sqrt(q + 0.0001));
      }
      // agentlar va Core'dan itarilish
      for (const id of ["core", ...Object.keys(AGENT_MAP).filter((a) => a !== "core").map((a) => `agent:${a}`)]) {
        const A = anchorPos(id)!;
        const R = id === "core" ? 2.3 : AGENT_MAP[id.slice(6) as AgentId].size * 1.9;
        d.subVectors(b.p, A);
        const ad = d.length();
        if (ad < R) f.addScaledVector(d, ((R - ad) * 6) / Math.max(ad, 0.001));
      }
      b.v.addScaledVector(f, dt);
      b.v.multiplyScalar(Math.exp(-3.2 * dt));
      if (b.v.length() > 6) b.v.setLength(6);
      b.p.addScaledVector(b.v, dt);
    }

    // ---- Yulduzlar ----
    const mesh = core.current;
    const hmesh = halo.current;
    if (!mesh || !hmesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const c = new THREE.Color();
    order.current = [];
    let i = 0;
    for (const b of list) {
      let k = 0;
      if (now >= b.born) {
        const age = (now - b.born) / 650;
        k = age < 1 ? Math.max(0, easeOutBack(age)) : 1;
      }
      if (b.dying !== null) {
        const x = (now - b.dying) / 900;
        if (x >= 1) {
          bodies.current.delete(b.node.id);
          continue;
        }
        k *= 1 - x;
      }
      const n = b.node;
      const def = NODE_TYPES[n.type];
      const hot = s.hoveredNode === n.id || s.selectedNode === n.id;
      const size = def.size * (n.status === "off" ? 0.8 : 1) * (hot ? 1.55 : 1) * k;

      c.set(def.color);
      if (n.status === "done") c.lerp(GREEN, 0.55).multiplyScalar(0.75);
      if (n.status === "off") c.lerp(GREY, 0.7);
      if (n.status === "active") c.multiplyScalar(1.1 + 0.2 * Math.sin(t * 3 + i));
      const err = n.status === "error" ? 1 : fxAmount(n.id, "error", 6000, now);
      if (err > 0) c.lerp(RED, Math.min(1, err * (0.65 + 0.35 * Math.sin(t * 8)))); // qizil pulsatsiya
      const done = fxAmount(n.id, "done", 3000, now);
      if (done > 0) c.lerp(GREEN, done).multiplyScalar(1 + done);
      const fresh = Math.max(fxAmount(n.id, "new", 2500, now), now - b.born < 1500 && now >= b.born ? 1 - (now - b.born) / 1500 : 0);
      if (fresh > 0) c.lerp(WHITE, fresh * 0.7).multiplyScalar(1 + fresh);
      if (hot) c.multiplyScalar(1.4);

      sc.setScalar(Math.max(size, 0.0001));
      m.compose(b.p, q, sc);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c);
      sc.setScalar(Math.max(size * (1.9 + err * 1.6 * (0.5 + 0.5 * Math.sin(t * 8))), 0.0001));
      m.compose(b.p, q, sc);
      hmesh.setMatrixAt(i, m);
      hmesh.setColorAt(i, c.multiplyScalar(0.35));
      order.current[i] = n.id;
      i++;
    }
    mesh.count = i;
    hmesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    hmesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (hmesh.instanceColor) hmesh.instanceColor.needsUpdate = true;

    // ---- Bog'lanishlar (nurli iplar) ----
    const pos = lineGeo.attributes.position as THREE.BufferAttribute;
    const col = lineGeo.attributes.color as THREE.BufferAttribute;
    let e = 0;
    const edge = (a: THREE.Vector3, bp: THREE.Vector3, color: THREE.Color, ka: number, kb: number) => {
      if (e >= MAX_EDGES) return;
      pos.setXYZ(e * 2, a.x, a.y, a.z);
      pos.setXYZ(e * 2 + 1, bp.x, bp.y, bp.z);
      col.setXYZ(e * 2, color.r * ka, color.g * ka, color.b * ka);
      col.setXYZ(e * 2 + 1, color.r * kb, color.g * kb, color.b * kb);
      e++;
    };
    const ORIGIN = new THREE.Vector3();
    for (const b of bodies.current.values()) {
      if (now < b.born) continue;
      const n = b.node;
      const alive = b.dying === null ? 1 : Math.max(0, 1 - (now - b.dying) / 900);
      const P = bodies.current.get(n.parent ?? "")?.p ?? anchorPos(n.parent);
      c.set(NODE_TYPES[n.type].color);
      const err = n.status === "error" ? 1 : fxAmount(n.id, "error", 6000, now);
      const done = fxAmount(n.id, "done", 3000, now);
      if (err) c.lerp(RED, err);
      if (done) c.lerp(GREEN, done);
      const birth = now - b.born < 1600 ? 1 - (now - b.born) / 1600 : 0;
      const hot = s.hoveredNode === n.id || s.selectedNode === n.id ? 0.5 : 0;
      const base = (0.22 + birth * 1.2 + done * 1.2 + err * 0.6 + hot) * alive;
      if (P) edge(P, b.p, c, base * 0.6, base);
      for (const l of n.links) {
        const L = bodies.current.get(l)?.p ?? anchorPos(l);
        if (L) edge(L, b.p, c, 0.05 * alive + hot * 0.3, 0.12 * alive + hot * 0.4);
      }
      // tug'ilish: markazdan unga nurli chiziq
      if (birth > 0) edge(ORIGIN, b.p, WHITE, birth * 0.9, birth * 1.4);
    }
    lineGeo.setDrawRange(0, e * 2);
    pos.needsUpdate = true;
    col.needsUpdate = true;

    // hover yorlig'i
    const hb = s.hoveredNode ? bodies.current.get(s.hoveredNode) : null;
    if (tip.current) {
      tip.current.visible = !!hb;
      if (hb) tip.current.position.copy(hb.p);
    }
  });

  const pick = (e: ThreeEvent<PointerEvent | MouseEvent>) => (e.instanceId === undefined ? null : order.current[e.instanceId] ?? null);
  const hoveredNode = hovered ? universe.find((n) => n.id === hovered) : null;

  return (
    <group>
      <lineSegments geometry={lineGeo} frustumCulled={false}>
        <lineBasicMaterial vertexColors transparent opacity={0.85} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </lineSegments>
      <instancedMesh ref={halo} args={[undefined, undefined, MAX]} frustumCulled={false} raycast={() => null}>
        <sphereGeometry args={[1, 12, 10]} />
        <meshBasicMaterial transparent opacity={0.1} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </instancedMesh>
      <instancedMesh
        ref={core}
        args={[undefined, undefined, MAX]}
        frustumCulled={false}
        onPointerMove={(e) => {
          e.stopPropagation();
          const id = pick(e);
          if (id !== getState().hoveredNode) setState({ hoveredNode: id });
          document.body.style.cursor = id ? "pointer" : "";
        }}
        onPointerOut={() => {
          setState({ hoveredNode: null });
          document.body.style.cursor = "";
        }}
        onClick={(e) => {
          e.stopPropagation();
          const id = pick(e);
          if (id) setState({ selectedNode: id, selected: null, drawer: null });
        }}
      >
        <sphereGeometry args={[1, 16, 12]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <group ref={tip} visible={false}>
        {hoveredNode && (
          <Html center distanceFactor={14} style={{ pointerEvents: "none" }} position={[0, 0.45, 0]}>
            <div className="node-tip">
              <i style={{ background: NODE_TYPES[hoveredNode.type].color }} />
              {hoveredNode.name}
            </div>
          </Html>
        )}
      </group>
      <AgentAlarms />
    </group>
  );
}

/** Agent yoki Core'da xato bo'lsa — atrofida qizil pulsatsiya */
function AgentAlarms() {
  const refs = useRef<Record<string, THREE.Mesh | null>>({});
  const ids = useMemo(() => Object.keys(AGENT_MAP).map((a) => (a === "core" ? "core" : `agent:${a}`)), []);
  useFrame(({ clock }) => {
    const now = performance.now();
    const s = getState();
    for (const id of ids) {
      const mesh = refs.current[id];
      if (!mesh) continue;
      const status = s.universe.find((n) => n.id === id)?.status;
      const k = status === "error" ? 1 : fxAmount(id, "error", 6000, now);
      mesh.visible = k > 0;
      if (!k) continue;
      const a = AGENT_MAP[(id === "core" ? "core" : id.slice(6)) as AgentId];
      const pulse = 0.5 + 0.5 * Math.sin(clock.elapsedTime * 6);
      mesh.scale.setScalar(a.size * (1.6 + pulse * 0.8));
      (mesh.material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.25 * pulse * k;
    }
  });
  return (
    <>
      {ids.map((id) => {
        const a = AGENT_MAP[(id === "core" ? "core" : id.slice(6)) as AgentId];
        return (
          <mesh key={id} ref={(r) => void (refs.current[id] = r)} position={a.position} visible={false} raycast={() => null}>
            <sphereGeometry args={[1, 24, 18]} />
            <meshBasicMaterial color={RED} transparent opacity={0.2} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        );
      })}
    </>
  );
}
