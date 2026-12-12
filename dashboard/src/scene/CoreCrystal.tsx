import { useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Billboard, Html } from "@react-three/drei";
import * as THREE from "three";
import { getState, setState, useStore } from "../lib/store";

/**
 * ARES Core: oq tikanli kristall (displaced icosahedron), kuchli oq-moviy porlash
 * va 4 nurli yulduz: qisqa vertikal nur + butun ekran bo'ylab ingichka gorizontal lens flare.
 */

function crystalGeometry() {
  const g = new THREE.IcosahedronGeometry(0.9, 3);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  // bir xil nuqtalar (non-indexed) bir xil siljisin — koordinatadan hash
  const hash = (x: number, y: number, z: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = v.clone().normalize();
    const h = hash(Math.round(n.x * 1000), Math.round(n.y * 1000), Math.round(n.z * 1000));
    let k = 0.86 + h * 0.18; // notekis, "pufakchali" qirralar
    if (h > 0.9) k += 0.18 + (h - 0.9) * 3.2; // ko'p mayda o'tkir uchlar
    k += 0.75 * Math.pow(Math.abs(n.y), 6); // olmos shakli: tepaga va pastga cho'zilgan
    k += 0.32 * Math.pow(Math.abs(n.x), 10); // yon uchlar
    k *= 1 - 0.12 * Math.pow(Math.abs(n.z), 2); // old tomondan biroz yassi
    v.copy(n).multiplyScalar(0.9 * k);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  // qirrali (faceted) ko'rinish: har yuzning o'z normali
  const flat = g.index ? g.toNonIndexed() : g;
  flat.computeVertexNormals();
  return flat;
}

const crystalVertex = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const crystalFragment = /* glsl */ `
  uniform float uBoost;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float f = pow(1.0 - abs(dot(vN, vV)), 1.4);
    // kristall qirralari: bir nechta yorug'lik manbasi, qirralar orasida aniq farq
    float l1 = max(dot(vN, normalize(vec3(-0.4, 0.7, 0.6))), 0.0);
    float l2 = max(dot(vN, normalize(vec3(0.6, -0.3, 0.7))), 0.0);
    float l3 = pow(max(dot(reflect(-vV, vN), normalize(vec3(0.1, 0.4, 1.0))), 0.0), 18.0);
    float facet = 0.55 + 0.45 * l1 + 0.25 * l2 + 0.7 * l3;
    vec3 c = mix(vec3(1.0, 1.0, 1.0), vec3(0.5, 0.76, 1.0), f) * facet * (1.0 + uBoost * 0.5);
    gl_FragColor = vec4(c, 1.0);
  }
`;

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
        depthTest={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </mesh>
  );
}

/** Yadro porlashi: kuchli oq markaz + keng oq-moviy halo + xira binafsha qatlam */
const coreGlowFragment = /* glsl */ `
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    vec2 q = (vUv - 0.5) * 2.0;
    q.y *= 0.85; // ozgina vertikal cho'zilgan
    float r2 = dot(q, q);
    float white = exp(-r2 * 70.0) * 0.9;
    float blue = exp(-r2 * 14.0) * 0.5;
    float wide = exp(-r2 * 4.0) * 0.2;
    vec3 c = vec3(1.0) * white + vec3(0.55, 0.8, 1.0) * blue + vec3(0.45, 0.42, 1.0) * wide;
    float a = (white + blue + wide) * uIntensity * smoothstep(1.0, 0.7, sqrt(r2));
    gl_FragColor = vec4(c * uIntensity * smoothstep(1.0, 0.7, sqrt(r2)), a);
  }
`;
function CoreGlow({ size, mref }: { size: number; mref?: React.Ref<THREE.ShaderMaterial> }) {
  const uniforms = useMemo(() => ({ uIntensity: { value: 1 } }), []);
  return (
    <mesh renderOrder={2} position={[0, 0, -1.4]}>
      <planeGeometry args={[size, size]} />
      <shaderMaterial ref={mref} uniforms={uniforms} vertexShader={flareVertex} fragmentShader={coreGlowFragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </mesh>
  );
}

/** Kristallning o'tkir uchlari: bloom ichida ham ko'rinadigan ingichka tikanlar (tepa/past uzun, yonlari qisqaroq) */
const SPIKES: [number, number, number][] = [
  // [burchak (gradus, 0 = tepaga), uzunlik, qalinlik]
  [0, 3.3, 0.22], [180, 2.9, 0.2], [90, 2.7, 0.17], [270, 2.7, 0.17],
  [26, 2.1, 0.13], [-30, 2.0, 0.13], [152, 1.9, 0.13], [-150, 1.95, 0.13],
  [60, 1.8, 0.11], [-63, 1.75, 0.11], [120, 1.75, 0.11], [-117, 1.8, 0.11],
];
function Spikes() {
  return (
    <group>
      {SPIKES.map(([deg, len, w], i) => {
        const a = THREE.MathUtils.degToRad(deg);
        return (
          <mesh key={i} position={[Math.sin(a) * len * 0.5, Math.cos(a) * len * 0.5, 0.2]} rotation={[0, 0, -a]}>
            <coneGeometry args={[w, len, 6, 1, true]} />
            <meshBasicMaterial color={new THREE.Color(1.05, 1.15, 1.35)} transparent opacity={0.9} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        );
      })}
    </group>
  );
}

export function CoreCrystal() {
  const geo = useMemo(crystalGeometry, []);
  const body = useRef<THREE.Mesh>(null);
  const mat = useRef<THREE.ShaderMaterial>(null);
  const glow = useRef<THREE.ShaderMaterial>(null);
  const hflare = useRef<THREE.ShaderMaterial>(null);
  const [hover, setHover] = useState(false);
  const selected = useStore((s) => s.selected === "core");
  const uniforms = useMemo(() => ({ uBoost: { value: 0 } }), []);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    const last = getState().activity.core;
    const act = last === undefined ? 0 : Math.max(0, 1 - (performance.now() - last) / 4000);
    const breathe = 0.5 + 0.5 * Math.sin(t * 1.1);
    if (body.current) {
      body.current.rotation.y += dt * 0.12;
      body.current.scale.setScalar(1 + breathe * 0.03 + act * 0.12);
    }
    if (mat.current) mat.current.uniforms.uBoost.value = act * 1.5 + (hover || selected ? 0.6 : 0);
    if (glow.current) {
      glow.current.uniforms.uIntensity.value = 1 + breathe * 0.1 + act * 0.5;
    }
    if (hflare.current) hflare.current.uniforms.uIntensity.value = 0.3 + breathe * 0.05 + act * 0.3;
  });

  return (
    <group>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          setState({ selected: "core", selectedNode: null });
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
        <sphereGeometry args={[1.6, 16, 16]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <mesh ref={body} geometry={geo}>
        <shaderMaterial ref={mat} uniforms={uniforms} vertexShader={crystalVertex} fragmentShader={crystalFragment} toneMapped={false} />
      </mesh>
      {/* oq-moviy porlash: ichki oq + tashqi moviy */}
      <Billboard>
        <CoreGlow mref={glow} size={14} />
        <Spikes />
      </Billboard>
      {/* 4 nurli yulduz */}
      <Billboard>
        <Flare mref={hflare} w={90} h={0.4} color="#7fbfff" intensity={0.3} sharp={12} fall={2.6} />
        <Flare w={0.4} h={5.5} color="#cfe8ff" intensity={0.5} sharp={10} fall={2.8} />
        <Flare w={3.4} h={0.18} color="#ffffff" intensity={0.9} sharp={6} fall={1.4} />
      </Billboard>
      <Html center position={[0, -2.2, 0]} style={{ pointerEvents: "none" }} zIndexRange={[20, 0]}>
        <div className={`node-label ${hover || selected ? "on" : ""}`}>ARES Core</div>
      </Html>
    </group>
  );
}
