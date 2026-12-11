import { forwardRef, useMemo } from "react";
import * as THREE from "three";
import { Billboard } from "@react-three/drei";
import { glowFragment, glowVertex } from "./shaders";

type Props = {
  color: string;
  size: number;
  rays?: number;
  intensity?: number;
  seed?: number;
  renderOrder?: number;
};

/** Kameraga doim qaragan porlovchi yulduz. Ref orqali uniform'larni (uIntensity, uTime) har kadrda yangilash mumkin. */
export const Glow = forwardRef<THREE.ShaderMaterial, Props>(function Glow(
  { color, size, rays = 0, intensity = 1, seed = 0, renderOrder = 1 },
  ref
) {
  const uniforms = useMemo(
    () => ({
      uColor: { value: new THREE.Color(color) },
      uTime: { value: 0 },
      uIntensity: { value: intensity },
      uRays: { value: rays },
      uSeed: { value: seed },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [color]
  );
  return (
    <Billboard renderOrder={renderOrder}>
      <mesh renderOrder={renderOrder}>
        <planeGeometry args={[size, size]} />
        <shaderMaterial
          ref={ref}
          uniforms={uniforms}
          vertexShader={glowVertex}
          fragmentShader={glowFragment}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </Billboard>
  );
});
