import { useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { AgentDef } from "../lib/agents";
import { getState, isThinking, setState, useStore } from "../lib/store";
import { Glow } from "./Glow";
import { breatheJs, PALETTE } from "./layout";
import { agentState } from "./Links";

/**
 * Agent — halqa chetidagi shaffof shishasimon shar (fresnel: chetlari yorqin moviy, o'rtasi shaffof).
 * Holatlar (faqat real hodisalardan):
 *   faol (o'ylayapti / yaqinda ishlagan) — sekin pulsatsiya; faol emas — xiraroq
 *   escalated — bir marta to'q sariq miltillaydi; pending — atrofida aylanuvchi halqa
 *   xato/uzilgan — qizil va xira; sozlanmagan — kulrang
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
    float rim = pow(1.0 - ndv, 2.2);
    float edge = pow(1.0 - ndv, 6.0);
    float inner = pow(ndv, 1.6) * 0.07;
    float spec = pow(max(dot(vN, normalize(vec3(-0.55, 0.62, 0.56))), 0.0), 140.0) * 0.9;
    vec3 c = uRim * (rim * 3.6 + inner) + vec3(0.7, 0.9, 1.0) * edge * 1.8 + vec3(0.9, 0.97, 1.0) * spec;
    float a = clamp(rim * 1.2 + edge + inner + spec, 0.0, 1.0);
    gl_FragColor = vec4(c * uIntensity, a * uIntensity);
  }
`;

const RIM = new THREE.Color("#4fb8ff");
const ORANGE = new THREE.Color(PALETTE.escalated);
const RED = new THREE.Color(PALETTE.error);
const GREY = new THREE.Color(PALETTE.idleGrey);
const STATE_LABEL = { ok: "", error: "xato / uzilgan", not_configured: "sozlanmagan" } as const;

function todayNumbers(id: string): string[] {
  const s = getState().snapshot;
  if (!s) return [];
  if (id === "telegram")
    return [`Bugun: ${s.telegram.received} xabar`, `AI javob: ${s.telegram.replies}`, `Navbatda: ${s.telegram.queue?.total ?? 0}`];
  if (id === "memory") return [`Xotira: ${s.telegram.memory} yozuv`, `Qoidalar: ${s.telegram.rules}`];
  if (id === "studio" && s.studio)
    return [`Videolar: ${s.studio.total} (bugun ${s.studio.today})`, `Ishlanmoqda: ${s.studio.working} · tasdiq: ${s.studio.awaiting}`, `YouTube'da: ${s.studio.on_youtube}`];
  const a = s.agents?.[id];
  if (!a) return [];
  return [`24 soatda: ${a.tasks_24h} topshiriq`, `Jami: ${a.tasks}`];
}

export function AgentNode({ agent }: { agent: AgentDef }) {
  const group = useRef<THREE.Group>(null);
  const shell = useRef<THREE.Mesh>(null);
  const mat = useRef<THREE.ShaderMaterial>(null);
  const glow = useRef<THREE.ShaderMaterial>(null);
  const ring = useRef<THREE.Mesh>(null);
  const pendingRing = useRef<THREE.Group>(null);
  const [hover, setHover] = useState(false);
  const selected = useStore((s) => s.selected === agent.id);
  // primitiv qiymatlar (har renderda yangi obyekt qaytarmaslik uchun)
  const stState = useStore((s) => {
    const rt = s.agentsRt[agent.id];
    if (rt) return rt.status === "working" ? "active" : rt.status === "offline" ? "not_configured" : rt.status === "error" ? "error" : "idle";
    return s.snapshot?.status?.[agent.id]?.state;
  });
  const stReason = useStore((s) => s.agentsRt[agent.id]?.reason ?? s.snapshot?.status?.[agent.id]?.reason);
  const status = stState ? { state: stState, reason: stReason ?? undefined } : undefined;
  const uniforms = useMemo(() => ({ uRim: { value: RIM.clone() }, uIntensity: { value: 1 } }), []);
  const R = agent.size;
  // yozuv sharning tashqi tomonida (markazdan uzoqroq)
  const out = useMemo(() => new THREE.Vector3(...agent.position).normalize(), [agent]);
  const labelPos: [number, number, number] = [out.x * (R + 0.75), out.y * (R + 0.75) - (Math.abs(out.y) < 0.4 ? R * 0.2 : 0), 0];
  const st = useStore((s) => {
    // Real holat (neural runtime) ustun; bo'lmasa (demo) — snapshot
    const rt = s.agentsRt[agent.id]?.status;
    if (rt) return rt === "error" ? "error" : rt === "offline" ? "not_configured" : "ok";
    const sst = s.snapshot?.status?.[agent.id]?.state;
    return sst === "error" ? "error" : sst === "not_configured" ? "not_configured" : "ok";
  });

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const now = performance.now();
    const s = getState();
    const state = agentState(agent.id);
    const lastAct = s.scene.activeAt[agent.id];
    const active = state === "ok" && (isThinking(agent.id) || (lastAct !== undefined && now - lastAct < 6000));
    const flashT = s.scene.flash[agent.id];
    const frozen = (window as any).__aresFlashFreeze as number | undefined; // faqat test
    const flash = flashT === undefined ? 0 : Math.max(0, 1 - ((frozen ?? now - flashT)) / 1400);
    const hot = hover || selected;

    if (group.current) {
      const [x, y, z] = breatheJs(agent.position[0], agent.position[1], agent.position[2], t);
      group.current.position.set(x, y, z);
    }
    const pulse = active ? 0.5 + 0.5 * Math.sin(t * 2.4) : 0;
    shell.current?.scale.setScalar(1 + pulse * 0.07 + (hot ? 0.06 : 0) + flash * 0.12);

    const m = mat.current;
    if (m) {
      const c = m.uniforms.uRim.value as THREE.Color;
      c.copy(state === "error" ? RED : state === "not_configured" ? GREY : RIM);
      if (flash > 0) c.lerp(ORANGE, Math.sin(flash * Math.PI)); // bir marta miltillash
      const base = state === "error" ? 0.5 : state === "not_configured" ? 0.4 : active ? 1.0 + pulse * 0.25 : 0.62;
      m.uniforms.uIntensity.value = base + (hot ? 0.25 : 0) + flash * 0.6;
    }
    if (glow.current) {
      glow.current.uniforms.uTime.value = t;
      glow.current.uniforms.uIntensity.value = state === "ok" ? (active ? 0.3 + pulse * 0.15 : 0.12) + (hot ? 0.12 : 0) + flash * 0.4 : 0.04;
    }
    if (ring.current) {
      const rm = ring.current.material as THREE.MeshBasicMaterial;
      rm.opacity = THREE.MathUtils.lerp(rm.opacity, selected ? 0.8 : hover ? 0.35 : 0, 0.12);
    }
    const pend = s.scene.pending[agent.id] ?? 0;
    if (pendingRing.current) {
      pendingRing.current.visible = pend > 0;
      pendingRing.current.rotation.z -= 0.025;
    }
  });

  return (
    <group ref={group} position={agent.position}>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          setState({ selected: agent.id, selectedNode: null, selectedEvent: null, selectedLink: null });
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
        <sphereGeometry args={[R * 1.25, 16, 16]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      <Glow ref={glow} color="#4aa8ff" size={R * 4} rays={0} />
      <mesh ref={shell}>
        <sphereGeometry args={[R, 48, 32]} />
        <shaderMaterial ref={mat} uniforms={uniforms} vertexShader={bubbleVertex} fragmentShader={bubbleFragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>

      {/* tanlanganda ingichka halqa */}
      <mesh ref={ring}>
        <torusGeometry args={[R * 1.32, 0.015, 8, 96]} />
        <meshBasicMaterial color="#9fd8ff" transparent opacity={0} toneMapped={false} />
      </mesh>

      {/* tasdiq kutilmoqda: aylanuvchi (uzuq) halqa */}
      <group ref={pendingRing} visible={false}>
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i} rotation={[0, 0, (i * Math.PI) / 2]}>
            <torusGeometry args={[R * 1.48, 0.035, 6, 32, Math.PI / 3]} />
            <meshBasicMaterial color="#cfeeff" transparent opacity={0.9} toneMapped={false} />
          </mesh>
        ))}
      </group>

      <Html center position={labelPos} style={{ pointerEvents: "none" }} zIndexRange={[20, 0]}>
        <div className={`node-label ${hover || selected ? "on" : ""} ${st !== "ok" ? "dim" : ""}`}>
          {agent.name}
          {st !== "ok" && <small> · {STATE_LABEL[st]}</small>}
        </div>
      </Html>

      {hover && (
        <Html center position={[0, R + 1.1, 0]} style={{ pointerEvents: "none" }} zIndexRange={[30, 0]}>
          <div className="agent-tip">
            <b>{agent.name}</b>
            <span className={`st st-${status?.state ?? "idle"}`}>
              {status?.state === "active" ? "faol" : status?.state === "error" ? "xato" : status?.state === "not_configured" ? "sozlanmagan" : "tayyor"}
            </span>
            {todayNumbers(agent.id).map((l) => (
              <small key={l}>{l}</small>
            ))}
            {status?.reason && <small className="why">{status.reason}</small>}
          </div>
        </Html>
      )}
    </group>
  );
}
