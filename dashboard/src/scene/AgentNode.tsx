import { useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { AgentDef } from "../lib/agents";
import { getState, setState, useStore } from "../lib/store";
import { Glow } from "./Glow";
import { breatheJs } from "./layout";

/**
 * Agent — halqa chetidagi shaffof shishasimon shar (pufakcha):
 * chetida yorqin moviy halqa (fresnel), o'rtasi shaffof, ichida yengil porlash va yaltiroq nuqta.
 * Faol agent kattaroq va yorqinroq.
 */
const bubbleVertex = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const bubbleFragment = /* glsl */ `
  uniform vec3 uRim;
  uniform float uIntensity;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float ndv = abs(dot(vN, vV));
    float rim = pow(1.0 - ndv, 2.4);
    float inner = pow(ndv, 1.5) * 0.22;
    float spec = pow(max(dot(vN, normalize(vec3(-0.55, 0.62, 0.56))), 0.0), 140.0) * 0.9;
    vec3 c = uRim * (rim * 3.2 + inner) + vec3(0.6, 0.85, 1.0) * pow(rim, 5.0) * 1.5 + vec3(0.85, 0.95, 1.0) * spec;
    float a = clamp(rim * 1.1 + inner + spec, 0.0, 1.0);
    gl_FragColor = vec4(c * uIntensity, a * uIntensity);
  }
`;

export function AgentNode({ agent }: { agent: AgentDef }) {
  const group = useRef<THREE.Group>(null);
  const shell = useRef<THREE.Mesh>(null);
  const mat = useRef<THREE.ShaderMaterial>(null);
  const glow = useRef<THREE.ShaderMaterial>(null);
  const ring = useRef<THREE.Mesh>(null);
  const [hover, setHover] = useState(false);
  const selected = useStore((s) => s.selected === agent.id);
  const dim = useStore((s) => s.snapshot?.status?.[agent.id]?.state === "not_configured");
  const seed = useMemo(() => agent.position[0] * 1.7 + agent.position[1], [agent]);
  const uniforms = useMemo(() => ({ uRim: { value: new THREE.Color("#4fb8ff") }, uIntensity: { value: 1 } }), []);
  const R = agent.size;

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const last = getState().activity[agent.id];
    const act = last === undefined ? 0 : Math.max(0, 1 - (performance.now() - last) / 4000);
    const breathe = 0.5 + 0.5 * Math.sin(t * 1.3 + seed);
    // to'r bilan birga "nafas oladi"
    if (group.current) {
      const [x, y, z] = breatheJs(agent.position[0], agent.position[1], agent.position[2], t);
      group.current.position.set(x, y, z);
    }
    shell.current?.scale.setScalar(1 + breathe * 0.025 + act * 0.35 + (hover || selected ? 0.08 : 0));
    const base = dim ? 0.45 : 1;
    if (mat.current) mat.current.uniforms.uIntensity.value = base * (0.85 + breathe * 0.1 + act * 0.7 + (hover || selected ? 0.3 : 0));
    if (glow.current) {
      glow.current.uniforms.uTime.value = t;
      glow.current.uniforms.uIntensity.value = base * (0.24 + breathe * 0.05 + act * 0.5 + (hover || selected ? 0.15 : 0));
    }
    if (ring.current) {
      ring.current.rotation.z += 0.004;
      const m = ring.current.material as THREE.MeshBasicMaterial;
      m.opacity = THREE.MathUtils.lerp(m.opacity, selected ? 0.8 : hover ? 0.35 : 0, 0.12);
    }
  });

  return (
    <group ref={group} position={agent.position}>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          setState({ selected: agent.id, selectedNode: null });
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
        <sphereGeometry args={[R * 1.35, 16, 16]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      <Glow ref={glow} color="#4aa8ff" size={R * 4.2} rays={0} seed={seed} />
      <mesh ref={shell}>
        <sphereGeometry args={[R, 48, 32]} />
        <shaderMaterial
          ref={mat}
          uniforms={uniforms}
          vertexShader={bubbleVertex}
          fragmentShader={bubbleFragment}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* tanlanganda ekranga parallel ingichka halqa */}
      <mesh ref={ring}>
        <torusGeometry args={[R * 1.4, 0.012, 8, 96]} />
        <meshBasicMaterial color="#9fd8ff" transparent opacity={0} toneMapped={false} />
      </mesh>

      <Html center position={[0, -R - 0.42, 0]} style={{ pointerEvents: "none" }} zIndexRange={[20, 0]}>
        <div className={`node-label ${hover || selected ? "on" : ""} ${dim ? "dim" : ""}`}>
          {agent.name}
          {dim && <small> · ulanmagan</small>}
        </div>
      </Html>
    </group>
  );
}
