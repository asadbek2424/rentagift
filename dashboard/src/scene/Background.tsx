import { useMemo } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { rng } from "./layout";

/** Fon: deyarli qora, juda xira, mayda va kam sonli yulduzlar. Rangli tuman va bulutlar yo'q. */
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

export function Background({ low = false }: { low?: boolean }) {
  const dpr = useThree((s) => s.viewport.dpr);
  const geo = useMemo(() => {
    const r = rng(11);
    const N = low ? 260 : 520;
    const pos = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const bright = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      // to'r ortidagi keng tekislik
      pos.set([(r() * 2 - 1) * 70, (r() * 2 - 1) * 40, -25 - r() * 40], i * 3);
      size[i] = 1 + r() * (r() < 0.05 ? 2.2 : 1);
      bright[i] = 0.12 + r() * 0.3;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    g.setAttribute("aBright", new THREE.BufferAttribute(bright, 1));
    return g;
  }, [low]);
  const uniforms = useMemo(() => ({ uPixelRatio: { value: dpr } }), [dpr]);
  return (
    <points geometry={geo} frustumCulled={false}>
      <shaderMaterial uniforms={uniforms} vertexShader={vertex} fragmentShader={fragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}
