import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { dimFor } from "../lib/focus";
import { DEPTH_GLSL } from "./depth";
import { AGENTS, AGENT_MAP, type AgentId } from "../lib/agents";
import { getState, hasConnection, isThinking, nodeId, pairKey, setState, useStore, type Pulse } from "../lib/store";
import { agentCurve, eventPath, pairCurve } from "./curves";
import { nodeSprite } from "./textures";

/**
 * NEURAL ENGINE iplari. Ip faqat bazada (neural_connections) haqiqiy bog'lanish bo'lsa chiziladi.
 * Doimiy animatsiya YO'Q — faqat holatga bog'liq:
 *   bo'sh: xira; faol oqim (oxirgi hodisa ≤ 4 s yoki agent ishlayapti): yonadi va ip bo'ylab yorug'lik oqadi;
 *   xato hodisasi: 2 daqiqa davomida qizil; agent sozlanmagan: deyarli ko'rinmaydi.
 * Ipni bossangiz — bog'lanish kartasi (manba, nishon, tur, holat, so'nggi hodisalar).
 */
const vertex = /* glsl */ `
  varying float vT;
  varying float vFade;
  ${DEPTH_GLSL}
  void main() { vT = uv.x; vec4 mv = modelViewMatrix * vec4(position, 1.0); vFade = depthFade(mv.xyz); gl_Position = projectionMatrix * mv; }
`;
const fragment = /* glsl */ `
  uniform float uBase;
  uniform float uActive;
  uniform float uTime;
  uniform float uError;
  uniform float uGold;
  varying float vT;
  varying float vFade;
  void main() {
    vec3 core = vec3(0.85, 0.94, 1.0);
    vec3 edge = vec3(0.3, 0.6, 1.0);
    vec3 c = mix(core, edge, vT);
    c = mix(c, vec3(1.0, 0.72, 0.3), uGold); // agent ↔ agent: oltin ikkinchi darajali bog'lanish
    c = mix(c, vec3(1.0, 0.3, 0.37), uError);
    float flow = uActive > 0.0 ? smoothstep(0.75, 1.0, sin((vT * 9.0 - uTime * 3.0))) : 0.0;
    float a = uBase * (1.0 - vT * 0.4) + uActive * (0.35 + flow * 0.65) + uError * 0.35;
    gl_FragColor = vec4(c * (1.0 + flow * uActive), a * vFade);
  }
`;
export const agentState = (id: AgentId) => {
  const s = getState();
  const rt = s.agentsRt[id]?.status;
  if (rt === "error") return "error" as const;
  if (rt === "offline") return "not_configured" as const;
  if (rt) {
    const recentErr0 = (s.scene.errorAt[id] ?? -1e9) > performance.now() - 10 * 60_000;
    return recentErr0 ? ("error" as const) : ("ok" as const);
  }
  const st = s.snapshot?.status?.[id]?.state;
  const now = performance.now();
  const recentErr = (s.scene.errorAt[id] ?? -1e9) > now - 10 * 60_000;
  if (st === "error" || recentErr) return "error" as const;
  if (st === "not_configured") return "not_configured" as const;
  return "ok" as const;
};

const FLOW_MS = 4000;
const ERROR_MS = 120_000;

function linkFx(a: string, b: string, now: number) {
  const f = getState().connFx[pairKey(a, b)];
  const active = f ? Math.max(0, 1 - (now - f.at) / FLOW_MS) : 0;
  const err = f?.errorAt !== undefined && now - f.errorAt < ERROR_MS ? 1 - (now - f.errorAt) / ERROR_MS : 0;
  return { active, err };
}

function useTube(curve: THREE.Curve<THREE.Vector3>, radius: number, onClick: () => void, gold = 0) {
  const uniforms = useMemo(() => ({ uBase: { value: 0.12 }, uActive: { value: 0 }, uTime: { value: 0 }, uError: { value: 0 }, uGold: { value: gold } }), [gold]);
  const line = useMemo(() => {
    const geo = new THREE.TubeGeometry(curve, 64, radius, 6, false);
    const m = new THREE.ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const l = new THREE.Mesh(geo, m);
    l.frustumCulled = false;
    return l;
  }, [curve, radius, uniforms]);
  // bosish uchun ko'rinmas, yo'g'onroq "tutqich"
  const hit = useMemo(() => {
    const h = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, radius * 6, 5, false), new THREE.MeshBasicMaterial({ visible: false }));
    return h;
  }, [curve, radius]);
  const handlers = {
    onClick: (e: any) => (e.stopPropagation(), onClick()),
    onPointerOver: (e: any) => (e.stopPropagation(), (document.body.style.cursor = "pointer")),
    onPointerOut: () => (document.body.style.cursor = ""),
  };
  return { uniforms, line, hit, handlers };
}

function AgentLink({ id }: { id: AgentId }) {
  const a = "core";
  const b = nodeId(id);
  const raw = useRef({ base: 0, active: 0 });
  const { uniforms, line, hit, handlers } = useTube(useMemo(() => agentCurve(id), [id]), 0.02, () => setState({ selectedLink: { a, b }, selectedEvent: null, selectedNode: null }));
  useFrame(({ clock }) => {
    const st = agentState(id);
    const s = getState();
    const now = performance.now();
    const hot = s.selected === id || s.hovered === id || (s.selectedLink?.a === a && s.selectedLink?.b === b) ? 0.3 : 0;
    const fx = linkFx(a, b, now);
    const think = st === "ok" && (isThinking(id) || s.agentsRt[id]?.status === "working") ? 1 : 0;
    const base = st === "error" ? 0.05 : st === "not_configured" ? 0.025 : 0.16 + hot;
    raw.current.base = THREE.MathUtils.lerp(raw.current.base, base, 0.1);
    raw.current.active = THREE.MathUtils.lerp(raw.current.active, Math.max(think, fx.active), 0.08);
    const dimL = dimFor(id); // fokus boshqa agentda — bu ip xiralashadi
    uniforms.uBase.value = raw.current.base * dimL;
    uniforms.uActive.value = raw.current.active * dimL;
    uniforms.uError.value = THREE.MathUtils.lerp(uniforms.uError.value, fx.err > 0 ? 0.85 : 0, 0.1);
    uniforms.uTime.value = clock.elapsedTime;
  });
  return (
    <>
      <primitive object={line} />
      <primitive object={hit} {...handlers} />
    </>
  );
}

function PairLink({ a, b }: { a: AgentId; b: AgentId }) {
  const na = nodeId(a);
  const nb = nodeId(b);
  const raw = useRef({ base: 0, active: 0 });
  const { uniforms, line, hit, handlers } = useTube(useMemo(() => pairCurve(a, b), [a, b]), 0.012, () => setState({ selectedLink: { a: na, b: nb }, selectedEvent: null, selectedNode: null }), 1);
  useFrame(({ clock }) => {
    const s = getState();
    const fx = linkFx(na, nb, performance.now());
    const hot = s.selectedLink && pairKey(s.selectedLink.a, s.selectedLink.b) === pairKey(na, nb) ? 0.3 : 0;
    raw.current.base = THREE.MathUtils.lerp(raw.current.base, 0.1 + hot, 0.1);
    raw.current.active = THREE.MathUtils.lerp(raw.current.active, fx.active, 0.08);
    uniforms.uError.value = THREE.MathUtils.lerp(uniforms.uError.value, fx.err > 0 ? 0.85 : 0, 0.1);
    uniforms.uTime.value = clock.elapsedTime;
    const dimP = Math.max(dimFor(a), dimFor(b));
    uniforms.uBase.value = raw.current.base * dimP;
    uniforms.uActive.value = raw.current.active * dimP;
  });
  return (
    <>
      <primitive object={line} />
      <primitive object={hit} {...handlers} />
    </>
  );
}

const agentOf = (n: string): AgentId | null => (n === "core" ? "core" : n.startsWith("agent:") && AGENT_MAP[n.slice(6) as AgentId] ? (n.slice(6) as AgentId) : null);

export function AgentLinks() {
  const conns = useStore((s) => s.connections);
  const demo = useStore((s) => s.link === "demo");
  // agent ↔ agent juftliklari (yadrodan tashqari), faqat bazada mavjudlari
  const pairs = useMemo(() => {
    const m = new Map<string, [AgentId, AgentId]>();
    for (const c of conns) {
      if (c.status === "removed" || c.origin === "data") continue;
      const x = agentOf(c.source_node_id);
      const y = agentOf(c.target_node_id);
      if (!x || !y || x === "core" || y === "core" || x === y) continue;
      m.set(pairKey(x, y), x < y ? [x, y] : [y, x]);
    }
    return [...m.values()];
  }, [conns]);
  return (
    <>
      {AGENTS.filter((a) => a.id !== "core" && (demo || hasConnection(conns, "core", nodeId(a.id)))).map((a) => (
        <AgentLink key={a.id} id={a.id} />
      ))}
      {pairs.map(([x, y]) => (
        <PairLink key={`${x}|${y}`} a={x} b={y} />
      ))}
    </>
  );
}

/**
 * Impuls = bitta real hodisa (events.id): manbadan nishonga bog'lanish bo'ylab (~1.2 s).
 * Bosilsa — hodisa kartasi. Telegram'ga ketgan javob nishondan keyin sahna tashqarisiga uchadi.
 */
const IN_MS = 1200;
const EXIT_MS = 800;
const TRAIL = 6;

function PulseMover({ eventId, from, to, kind, status, size, born, freezeAt }: Pulse) {
  const group = useRef<THREE.Group>(null);
  const trail = useRef<(THREE.Group | null)[]>([]);
  const path = useMemo(() => eventPath(from, to), [from, to]);
  // tashqi dunyoga ketadigan javob (Telegram'ga) — nishondan keyin sahna tashqarisiga uchadi
  const exits = kind === "reply" && to !== "core";
  const exitDir = useMemo(() => new THREE.Vector3(...AGENT_MAP[to === "core" ? from : to].position).normalize(), [from, to]);
  const err = status === "error";
  // natija muvaffaqiyatli qaytdi — yashil; xato — qizil; qolganlari — elektr-ko'k / oq
  const done = !err && (kind === "agent_done" || kind === "task_done" || kind === "result");
  const color = err ? "#ff5d6c" : done ? "#5dff9c" : to === "core" ? "#7fd4ff" : "#e6f6ff";
  // ma'lumot hajmi → impuls kattaligi (1x … 1.8x)
  const k = 1 + Math.min(0.8, Math.log10(Math.max(1, size)) / 5);
  const total = IN_MS + (exits ? EXIT_MS : 0);

  useFrame(() => {
    const el = freezeAt ?? performance.now() - born;
    const visible = el >= 0 && el <= total + 200;
    if (group.current) group.current.visible = visible;
    if (!visible) return;
    for (let i = 0; i < TRAIL; i++) {
      const g = trail.current[i];
      if (!g) continue;
      const e = Math.max(0, el - i * 35);
      let p: THREE.Vector3;
      let fade = 1;
      if (e < IN_MS) {
        const t = e / IN_MS;
        p = path(t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
      } else if (exits) {
        const t = Math.min(1, (e - IN_MS) / EXIT_MS);
        p = path(1).clone().addScaledVector(exitDir, t * 9);
        fade = 1 - t;
      } else {
        p = path(1);
        fade = Math.max(0, 1 - (e - IN_MS) / 200);
      }
      g.position.copy(p);
      g.scale.setScalar(((1 - i / TRAIL) * fade + 0.0001) * k);
    }
  });

  return (
    <group ref={group}>
      {Array.from({ length: TRAIL }, (_, i) => (
        <group key={i} ref={(el) => void (trail.current[i] = el)}>
          <sprite
            scale={i === 0 ? [1.5, 1.5, 1] : [0.8, 0.8, 1]}
            renderOrder={5}
            onClick={i === 0 && eventId ? (e) => (e.stopPropagation(), setState({ selectedEvent: eventId, selectedLink: null, selectedNode: null })) : undefined}
            onPointerOver={i === 0 && eventId ? () => (document.body.style.cursor = "pointer") : undefined}
            onPointerOut={i === 0 && eventId ? () => (document.body.style.cursor = "") : undefined}
          >
            <spriteMaterial map={nodeSprite()} color={new THREE.Color(color).multiplyScalar(i === 0 ? 3 : 1.6)} transparent opacity={i === 0 ? 1 : 0.6} depthWrite={false} depthTest={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
        </group>
      ))}
    </group>
  );
}

export function Pulses() {
  const pulses = useStore((s) => s.pulses);
  return (
    <>
      {pulses.map((p) => (
        <PulseMover key={p.id} {...p} />
      ))}
    </>
  );
}
