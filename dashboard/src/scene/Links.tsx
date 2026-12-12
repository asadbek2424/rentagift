import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { AGENTS, AGENT_MAP, type AgentId } from "../lib/agents";
import { getState, isThinking, useStore, type Pulse } from "../lib/store";
import { agentCurve } from "./curves";
import { nodeSprite } from "./textures";

/**
 * Agent ↔ yadro iplari. Doimiy animatsiya YO'Q — faqat holatga bog'liq:
 *   oddiy: xira; o'ylayapti (ai_thinking): yonadi va ip bo'ylab yorug'lik oqadi;
 *   xato/uzilgan: o'chadi; sozlanmagan: deyarli ko'rinmaydi.
 */
const vertex = /* glsl */ `
  varying float vT;
  void main() { vT = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const fragment = /* glsl */ `
  uniform float uBase;
  uniform float uActive;
  uniform float uTime;
  varying float vT;
  void main() {
    vec3 core = vec3(0.85, 0.94, 1.0);
    vec3 edge = vec3(0.35, 0.62, 1.0);
    vec3 c = mix(core, edge, vT);
    float flow = uActive > 0.0 ? smoothstep(0.75, 1.0, sin((vT * 9.0 - uTime * 3.0))) : 0.0;
    float a = uBase * (1.0 - vT * 0.4) + uActive * (0.35 + flow * 0.65);
    gl_FragColor = vec4(c * (1.0 + flow * uActive), a);
  }
`;

export const agentState = (id: AgentId) => {
  const s = getState();
  const st = s.snapshot?.status?.[id]?.state;
  const now = performance.now();
  const recentErr = (s.scene.errorAt[id] ?? -1e9) > now - 10 * 60_000;
  if (st === "error" || recentErr) return "error" as const;
  if (st === "not_configured") return "not_configured" as const;
  return "ok" as const;
};

function AgentLink({ id }: { id: AgentId }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const geo = useMemo(() => new THREE.TubeGeometry(agentCurve(id), 64, 0.035, 6, false), [id]);
  const uniforms = useMemo(() => ({ uBase: { value: 0.12 }, uActive: { value: 0 }, uTime: { value: 0 } }), []);
  useFrame(({ clock }) => {
    const m = mat.current;
    if (!m) return;
    const st = agentState(id);
    const s = getState();
    const hot = s.selected === id || s.hovered === id ? 0.3 : 0;
    const think = st === "ok" && isThinking(id) ? 1 : 0;
    const base = st === "error" ? 0 : st === "not_configured" ? 0.025 : 0.12 + hot;
    m.uniforms.uBase.value = THREE.MathUtils.lerp(m.uniforms.uBase.value, base, 0.1);
    m.uniforms.uActive.value = THREE.MathUtils.lerp(m.uniforms.uActive.value, think, 0.08);
    m.uniforms.uTime.value = clock.elapsedTime;
  });
  const line = useMemo(() => {
    const m = new THREE.ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const l = new THREE.Mesh(geo, m);
    l.frustumCulled = false;
    return l;
  }, [geo, uniforms]);
  (mat as React.MutableRefObject<THREE.ShaderMaterial | null>).current = line.material as THREE.ShaderMaterial;
  return <primitive object={line} />;
}

export function AgentLinks() {
  return (
    <>
      {AGENTS.filter((a) => a.id !== "core").map((a) => (
        <AgentLink key={a.id} id={a.id} />
      ))}
    </>
  );
}

/**
 * Impuls: message_received — agent sharidan yadroga (~1.2 s);
 *         reply_sent — yadrodan agentga, so'ng sahna tashqarisiga uchib ketadi.
 */
const IN_MS = 1200;
const OUT_MS = 1000;
const EXIT_MS = 800;
const TRAIL = 6;

function PulseMover({ agent, dir, born, freezeAt }: Pulse) {
  const group = useRef<THREE.Group>(null);
  const trail = useRef<(THREE.Group | null)[]>([]);
  const curve = useMemo(() => agentCurve(agent), [agent]);
  const exitDir = useMemo(() => new THREE.Vector3(...AGENT_MAP[agent].position).normalize(), [agent]);
  const color = dir === "in" ? "#7fd4ff" : "#e6f6ff";
  const total = dir === "in" ? IN_MS : OUT_MS + EXIT_MS;

  useFrame(() => {
    const el = freezeAt ?? performance.now() - born;
    const visible = el >= 0 && el <= total + 200 && agentState(agent) !== "error";
    if (group.current) group.current.visible = visible;
    if (!visible) return;
    for (let i = 0; i < TRAIL; i++) {
      const g = trail.current[i];
      if (!g) continue;
      const e = Math.max(0, el - i * 35);
      let p: THREE.Vector3;
      let fade = 1;
      if (dir === "in") {
        const t = Math.min(1, e / IN_MS);
        const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        p = curve.getPoint(1 - eased);
        if (el > IN_MS) fade = Math.max(0, 1 - (el - IN_MS) / 200);
      } else if (e < OUT_MS) {
        const t = e / OUT_MS;
        p = curve.getPoint(t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
      } else {
        const t = Math.min(1, (e - OUT_MS) / EXIT_MS);
        p = curve.getPoint(1).clone().addScaledVector(exitDir, t * 9); // sahna tashqarisiga
        fade = 1 - t;
      }
      g.position.copy(p);
      g.scale.setScalar((1 - i / TRAIL) * fade + 0.0001);
    }
  });

  return (
    <group ref={group}>
      {Array.from({ length: TRAIL }, (_, i) => (
        <group key={i} ref={(el) => void (trail.current[i] = el)}>
          <sprite scale={i === 0 ? [1.5, 1.5, 1] : [0.8, 0.8, 1]} renderOrder={5}>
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
