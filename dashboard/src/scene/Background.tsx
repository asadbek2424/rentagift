import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { rng } from "./layout";

/** Fon: deyarli qora, juda xira, mayda va kam sonli yulduzlar. Ikki qatlam — sichqoncha bilan parallaks. */
const vertex = /* glsl */ `
  uniform float uPixelRatio;
  attribute float aSize;
  attribute float aBright;
  varying float vBright;
  void main() {
    vBright = aBright;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uPixelRatio;
  }
`;
const fragment = /* glsl */ `
  varying float vBright;
  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float c = exp(-dot(q, q) * 30.0);
    gl_FragColor = vec4(vec3(0.75, 0.85, 1.0) * c * vBright, c * vBright);
  }
`;

function Layer({ low, seed, depth, count }: { low: boolean; seed: number; depth: [number, number]; count: number }) {
  const dpr = useThree((s) => s.viewport.dpr);
  const geo = useMemo(() => {
    const r = rng(seed);
    const N = Math.round(low ? count / 2 : count);
    const pos = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const bright = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      // to'r ortidagi keng tekislik
      pos.set([(r() * 2 - 1) * 90, (r() * 2 - 1) * 55, -depth[0] - r() * (depth[1] - depth[0])], i * 3);
      size[i] = 1 + r() * (r() < 0.05 ? 2.2 : 1);
      bright[i] = 0.12 + r() * 0.3;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    g.setAttribute("aBright", new THREE.BufferAttribute(bright, 1));
    return g;
  }, [low, seed, depth, count]);
  const uniforms = useMemo(() => ({ uPixelRatio: { value: dpr } }), [dpr]);
  return (
    <points geometry={geo} frustumCulled={false}>
      <shaderMaterial uniforms={uniforms} vertexShader={vertex} fragmentShader={fragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}

export function Background({ low = false }: { low?: boolean }) {
  const near = useRef<THREE.Group>(null);
  const far = useRef<THREE.Group>(null);
  const pointer = useThree((s) => s.pointer);
  useFrame(() => {
    // sichqoncha tomonga yengil siljish: yaqin qatlam ko'proq, uzoq qatlam kamroq
    if (near.current) near.current.position.lerp(new THREE.Vector3(-pointer.x * 2.2, -pointer.y * 1.4, 0), 0.04);
    if (far.current) far.current.position.lerp(new THREE.Vector3(-pointer.x * 0.8, -pointer.y * 0.5, 0), 0.04);
  });
  return (
    <>
      <group ref={far}>
        <Layer low={low} seed={11} depth={[55, 90]} count={380} />
      </group>
      <group ref={near}>
        <Layer low={low} seed={23} depth={[22, 45]} count={200} />
      </group>
    </>
  );
}
