import { useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { AgentDef } from "../lib/agents";
import { getState, setState, useStore } from "../lib/store";
import { Glow } from "./Glow";

/**
 * Agent yulduzi:
 *  - o'rtacha yulduz = agent, atrofida aylanadigan kichik yulduzlar = agent funksiyalari
 *  - pulsatsiya = agent faol ishlayapti (oxirgi hodisadan 0..4 soniya)
 */
export function AgentNode({ agent }: { agent: AgentDef }) {
  const isCore = agent.id === "core";
  const glow = useRef<THREE.ShaderMaterial>(null);
  const glow2 = useRef<THREE.ShaderMaterial>(null);
  const body = useRef<THREE.Mesh>(null);
  const shell = useRef<THREE.Mesh>(null);
  const orbit = useRef<THREE.Group>(null);
  const ring = useRef<THREE.Mesh>(null);
  const [hover, setHover] = useState(false);
  const selected = useStore((s) => s.selected === agent.id);
  // Sozlanmagan agent — kulrang va xira
  const dim = useStore((s) => s.snapshot?.status?.[agent.id]?.state === "not_configured");
  const tint = dim ? "#5d6677" : agent.color;

  const seed = useMemo(() => Math.random() * 6.28, []);
  const color = useMemo(() => new THREE.Color(tint), [tint]);
  const sats = useMemo(
    () =>
      agent.functions.map((name, i) => ({
        name,
        angle: (i / agent.functions.length) * Math.PI * 2,
        radius: agent.size * (isCore ? 2.6 : 2.4) + (i % 2) * agent.size * 0.5,
        tilt: (i % 3) * 0.35 - 0.35,
        size: agent.size * (0.55 + ((i * 37) % 10) / 25),
      })),
    [agent, isCore]
  );

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    const last = getState().activity[agent.id];
    const act = last === undefined ? 0 : Math.max(0, 1 - (performance.now() - last) / 4000);
    const breathe = 0.5 + 0.5 * Math.sin(t * (isCore ? 1.1 : 1.6) + seed);
    const boost = act * (0.9 + 0.6 * Math.sin(t * 14));

    if (glow.current) {
      glow.current.uniforms.uTime.value = t;
      glow.current.uniforms.uIntensity.value =
        ((isCore ? 0.62 : 0.9) + breathe * 0.12 + boost * 0.9 + (hover || selected ? 0.35 : 0)) * (dim ? 0.35 : 1);
    }
    if (glow2.current) {
      glow2.current.uniforms.uTime.value = -t * 0.7;
      glow2.current.uniforms.uIntensity.value = 0.22 + breathe * 0.08 + boost * 0.3;
    }
    const s = 1 + breathe * 0.04 + act * 0.18;
    body.current?.scale.setScalar(s);
    if (shell.current) {
      shell.current.rotation.y += dt * 0.25;
      shell.current.rotation.x += dt * 0.11;
    }
    if (orbit.current) orbit.current.rotation.y += dt * (0.18 + act * 0.8);
    if (ring.current) {
      ring.current.rotation.z += dt * 0.4;
      const m = ring.current.material as THREE.MeshBasicMaterial;
      m.opacity = THREE.MathUtils.lerp(m.opacity, selected ? 0.9 : hover ? 0.45 : 0, 0.12);
    }
  });

  const r = agent.size * (isCore ? 0.42 : 0.32);

  return (
    <group position={agent.position}>
      {/* bosiladigan zona */}
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          setState({ selected: agent.id });
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          setState({ hovered: agent.id });
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setHover(false);
          setState({ hovered: null });
          document.body.style.cursor = "";
        }}
      >
        <sphereGeometry args={[agent.size * 1.3, 16, 16]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* yorqin yadro */}
      <mesh ref={body}>
        <sphereGeometry args={[r, 32, 32]} />
        <meshBasicMaterial color={color.clone().lerp(new THREE.Color("#ffffff"), isCore ? 0.35 : 0.55)} toneMapped={false} />
      </mesh>

      {isCore && (
        <mesh ref={shell}>
          <icosahedronGeometry args={[r * 1.9, 1]} />
          <meshBasicMaterial color="#9fd2ff" wireframe transparent opacity={0.28} toneMapped={false} />
        </mesh>
      )}

      <Glow ref={glow} color={tint} size={agent.size * (isCore ? 5.4 : 6)} rays={isCore ? 0.8 : 0.7} seed={seed} />
      {isCore && <Glow ref={glow2} color="#8a6bff" size={agent.size * 8.5} rays={0.3} seed={seed + 0.4} />}

      {/* tanlanganda halqa */}
      <mesh ref={ring} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[agent.size * 1.55, 0.012, 8, 96]} />
        <meshBasicMaterial color={tint} transparent opacity={0} toneMapped={false} />
      </mesh>

      {/* funksiyalar — kichik yulduzlar */}
      <group ref={orbit}>
        {sats.map((st) => (
          <group key={st.name} rotation={[st.tilt, st.angle, 0]}>
            <group position={[st.radius, 0, 0]}>
              <mesh>
                <sphereGeometry args={[st.size * 0.07, 12, 12]} />
                <meshBasicMaterial color="#ffffff" toneMapped={false} />
              </mesh>
              <Glow color={tint} size={st.size * 1.6} intensity={dim ? 0.35 : 1} rays={0.5} seed={st.angle} />
              {selected && (
                <Html center style={{ pointerEvents: "none" }} zIndexRange={[10, 0]}>
                  <div className="sat-label">{st.name}</div>
                </Html>
              )}
            </group>
          </group>
        ))}
      </group>

      <Html
        center
        position={[0, -agent.size * (isCore ? 2.0 : 1.75), 0]}
        style={{ pointerEvents: "none" }}
        zIndexRange={[20, 0]}
      >
        <div className={`node-label ${hover || selected ? "on" : ""} ${dim ? "dim" : ""}`}>
          <span className="dot" style={{ background: tint, boxShadow: `0 0 8px ${tint}` }} />
          {agent.name}
          {dim && <small> · ulanmagan</small>}
        </div>
      </Html>
    </group>
  );
}
