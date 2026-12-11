import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { AGENT_MAP, LINKS, type AgentId } from "../lib/agents";
import { getState } from "../lib/store";
import { linkCurve } from "./curves";
import { linkFragment, linkVertex } from "./shaders";
import { Glow } from "./Glow";

/** Ingichka iplar — agentlar orasidagi aloqa. Faol bo'lsa yorug'lik tezroq oqadi. */
function Link({ a, b }: { a: AgentId; b: AgentId }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const isCore = a === "core";
  const geo = useMemo(() => new THREE.TubeGeometry(linkCurve(a, b), 80, isCore ? 0.018 : 0.01, 6, false), [a, b, isCore]);
  const uniforms = useMemo(
    () => ({
      uColorA: { value: new THREE.Color(AGENT_MAP[a].color) },
      uColorB: { value: new THREE.Color(AGENT_MAP[b].color) },
      uTime: { value: Math.random() * 10 },
      uActive: { value: 0 },
      uBase: { value: isCore ? 0.18 : 0.08 },
    }),
    [a, b, isCore]
  );
  useFrame(({ clock }) => {
    if (!mat.current) return;
    const s = getState();
    const now = performance.now();
    const act = (id: AgentId) => {
      const t = s.activity[id];
      return t === undefined ? 0 : Math.max(0, 1 - (now - t) / 3500);
    };
    const highlight = s.selected === a || s.selected === b || s.hovered === a || s.hovered === b ? 0.5 : 0;
    const target = Math.min(1, Math.min(act(a), act(b)) + highlight);
    mat.current.uniforms.uActive.value = THREE.MathUtils.lerp(mat.current.uniforms.uActive.value, target, 0.1);
    mat.current.uniforms.uTime.value = clock.elapsedTime;
  });
  return (
    <mesh geometry={geo}>
      <shaderMaterial
        ref={mat}
        uniforms={uniforms}
        vertexShader={linkVertex}
        fragmentShader={linkFragment}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </mesh>
  );
}

export function Links() {
  return (
    <>
      {LINKS.map(([a, b]) => (
        <Link key={`${a}-${b}`} a={a} b={b} />
      ))}
    </>
  );
}

/**
 * Harakatlanuvchi nur — ma'lumot uzatilishi.
 * Telegram'da xabar kelsa: telegram → core; javob ketsa: core → telegram.
 */
const DURATION = 1300;
const TRAIL = 7;

function PulseMover({ from, to, color, born }: { from: AgentId; to: AgentId; color: string; born: number }) {
  const group = useRef<THREE.Group>(null);
  const trail = useRef<(THREE.Group | null)[]>([]);
  const curve = useMemo(() => {
    // agar to'g'ridan-to'g'ri ip bo'lmasa, core orqali uchadi
    const direct = LINKS.some(([x, y]) => (x === from && y === to) || (x === to && y === from));
    if (direct) {
      const c = LINKS.some(([x, y]) => x === from && y === to) ? linkCurve(from, to) : linkCurve(to, from);
      const reversed = !LINKS.some(([x, y]) => x === from && y === to);
      return { get: (t: number) => c.getPoint(reversed ? 1 - t : t) };
    }
    const c1 = linkCurve("core", from);
    const c2 = linkCurve("core", to);
    return { get: (t: number) => (t < 0.5 ? c1.getPoint(1 - t * 2) : c2.getPoint((t - 0.5) * 2)) };
  }, [from, to]);

  useFrame(() => {
    const raw = (performance.now() - born) / DURATION;
    const visible = raw >= 0 && raw <= 1.15;
    if (group.current) group.current.visible = visible;
    if (!visible) return;
    for (let i = 0; i < TRAIL; i++) {
      const g = trail.current[i];
      if (!g) continue;
      const t = THREE.MathUtils.clamp(raw - i * 0.025, 0, 1);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      g.position.copy(curve.get(eased));
      const fade = raw > 1 ? Math.max(0, 1 - (raw - 1) / 0.15) : 1;
      g.scale.setScalar((1 - i / TRAIL) * fade + 0.0001);
    }
  });

  return (
    <group ref={group}>
      {Array.from({ length: TRAIL }, (_, i) => (
        <group key={i} ref={(el) => (trail.current[i] = el)}>
          <Glow color={color} size={i === 0 ? 1.5 : 0.9} rays={i === 0 ? 1 : 0} intensity={i === 0 ? 1.6 : 0.7} />
        </group>
      ))}
    </group>
  );
}

export function Pulses({ pulses }: { pulses: { id: number; from: AgentId; to: AgentId; color: string; born: number }[] }) {
  return (
    <>
      {pulses.map((p) => (
        <PulseMover key={p.id} {...p} />
      ))}
    </>
  );
}
