import { useMemo } from "react";
import * as THREE from "three";
import { BOUND_R } from "./layout";

/**
 * Sayyora "tanasi": qattiq chiziq emas — chetga tomon kuchayadigan juda yengil ko'k atmosfera nuri (fresnel)
 * va ichkarida zo'rg'a sezilarli to'q ko'k hajm. Sichqoncha bosishlarini ushlamaydi.
 */
export function Atmosphere() {
  const [halo, body] = useMemo(() => {
    const halo = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec3 vN; varying vec3 vV;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vN; varying vec3 vV;
        void main() {
          float rim = 1.0 - abs(dot(vN, vV));
          float a = pow(rim, 3.0) * 0.06;            // chetida yumshoq nur, aniq chiziq yo'q
          gl_FragColor = vec4(vec3(0.25, 0.55, 1.0) * a, a);
        }`,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const body = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec3 vN; varying vec3 vV;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vN; varying vec3 vV;
        void main() {
          float f = abs(dot(vN, vV));
          float a = 0.035 * f * f;                    // markazga tomon to'qroq ko'k hajm
          gl_FragColor = vec4(vec3(0.12, 0.3, 0.8) * a, a);
        }`,
      side: THREE.FrontSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return [halo, body];
  }, []);
  return (
    <group renderOrder={0}>
      <mesh material={halo} raycast={() => null}>
        <sphereGeometry args={[BOUND_R * 1.02, 64, 48]} />
      </mesh>
      <mesh material={body} raycast={() => null}>
        <sphereGeometry args={[BOUND_R * 0.96, 48, 32]} />
      </mesh>
    </group>
  );
}
