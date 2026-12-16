import { useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { getState, isThinking, setState, useStore } from "../lib/store";
import { graph } from "../lib/graph";
import { coreGlowSprite, nodeSprite } from "./textures";

/**
 * ARES Core: energiya tarmog'i markazidagi juda yorqin oq-ko'k yulduz (reference kabi).
 * Qatlamlar: oq qaynoq o'zak → moviy porlash → keng yumshoq tuman + gorizontal ingichka nur.
 * Vertikal uzun nur YO'Q (faqat qisqa, simmetrik yaltirash).
 * Yorqinlik — oxirgi daqiqadagi real hodisalar soni va yadro "o'ylayotgani"ga qarab.
 */

/** Ekranga parallel ingichka nur (lens flare): x bo'yicha sekin, y bo'yicha keskin so'nadi */
const flareVertex = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const flareFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uSharp;
  uniform float uFall;
  varying vec2 vUv;
  void main() {
    float x = abs(vUv.x - 0.5) * 2.0;
    float y = abs(vUv.y - 0.5) * 2.0;
    float i = exp(-y * y * uSharp) * pow(1.0 - x, uFall) * uIntensity;
    i += exp(-y * y * uSharp * 6.0) * pow(1.0 - x, uFall * 3.0) * uIntensity * 1.5; // yorqin o'zak
    gl_FragColor = vec4(uColor * i, i);
  }
`;
function Flare({ w, h, color, intensity, sharp, fall, mref }: { w: number; h: number; color: string; intensity: number; sharp: number; fall: number; mref?: React.Ref<THREE.ShaderMaterial> }) {
  const uniforms = useMemo(
    () => ({ uColor: { value: new THREE.Color(color) }, uIntensity: { value: intensity }, uSharp: { value: sharp }, uFall: { value: fall } }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  return (
    <mesh renderOrder={3}>
      <planeGeometry args={[w, h]} />
      <shaderMaterial
        ref={mref}
        uniforms={uniforms}
        vertexShader={flareVertex}
        fragmentShader={flareFragment}
        transparent
        depthWrite={false}
        side={THREE.DoubleSide}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </mesh>
  );
}

export function CoreCrystal() {
  const hot = useRef<THREE.Sprite>(null);
  const glowSpr = useRef<THREE.Sprite>(null);
  const haze = useRef<THREE.Sprite>(null);
  const hflare = useRef<THREE.ShaderMaterial>(null);
  const [hover, setHover] = useState(false);
  const selected = useStore((s) => s.selected === "core");

  useFrame(({ clock }) => {
    const s = getState();
    const now = performance.now();
    const n = s.scene.recent.filter((t) => now - t < 60_000).length;
    const busy = Math.min(1, n / 20);
    const last = s.scene.activeAt.core;
    const act = Math.max(isThinking("core") ? 0.6 : 0, last === undefined ? 0 : Math.max(0, 1 - (now - last) / 3000));
    // Chat ochiq — yadro yorqinroq; xabar yadroga yetganda (real yuborish) — impuls
    const chatPulse = s.chatPulse ? Math.max(0, 1 - (now - s.chatPulse) / 900) : 0;
    // yangi ma'lumot yadroga yetib keldi (real "grow" impulsi) — yadro chaqnaydi
    const fl = graph.flashAt.get("core");
    const absorb = fl ? Math.max(0, 1 - (now - fl.t) / 1100) : 0;
    const k = busy * 0.7 + act + (hover || selected ? 0.35 : 0) + (s.chatOpen ? 0.35 : 0) + chatPulse * 1.4 + absorb * 1.2;
    const breath = 1 + Math.sin(clock.elapsedTime * 1.3) * 0.03;
    hot.current?.scale.setScalar((1.7 + k * 0.5) * breath);
    if (glowSpr.current) {
      (glowSpr.current.material as THREE.SpriteMaterial).opacity = 0.75 + k * 0.2;
      glowSpr.current.scale.setScalar((6.5 + k * 2.5) * breath);
    }
    if (haze.current) (haze.current.material as THREE.SpriteMaterial).opacity = 0.28 + k * 0.12;
    if (hflare.current) hflare.current.uniforms.uIntensity.value = 0.38 + k * 0.3;
  });

  return (
    <group>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          setState({ selected: "core", selectedNode: null, selectedTool: null });
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          setState({ hovered: "core" });
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setHover(false);
          setState({ hovered: null });
          document.body.style.cursor = "";
        }}
      >
        <sphereGeometry args={[1.3, 16, 16]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {/* keng moviy tuman */}
      <sprite ref={haze} scale={[16, 16, 1]} renderOrder={1}>
        <spriteMaterial map={coreGlowSprite()} color="#3d7dff" transparent opacity={0.28} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
      {/* moviy-oq porlash */}
      <sprite ref={glowSpr} scale={[6.5, 6.5, 1]} renderOrder={2}>
        <spriteMaterial map={coreGlowSprite()} color="#ffb547" transparent opacity={0.8} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
      {/* qaynoq oq o'zak */}
      <sprite ref={hot} scale={[1.7, 1.7, 1]} renderOrder={4}>
        <spriteMaterial map={nodeSprite()} color={new THREE.Color(3, 2.5, 1.5)} transparent depthWrite={false} depthTest={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
      {/* gorizontal ingichka nur va qisqa simmetrik yaltirash (uzun vertikal nur yo'q) */}
      <Flare mref={hflare} w={46} h={0.3} color="#ffc066" intensity={0.38} sharp={14} fall={3.6} />
      <Flare w={3.2} h={0.16} color="#fff1c8" intensity={0.9} sharp={6} fall={1.4} />
      <Flare w={0.16} h={2.4} color="#ffe3a0" intensity={0.55} sharp={6} fall={2.2} />
      <Html center position={[0, -1.7, 0]} style={{ pointerEvents: "none" }} zIndexRange={[20, 0]}>
        <div className={`node-label core ${hover || selected ? "on" : ""}`}>ARES Core</div>
      </Html>
    </group>
  );
}
