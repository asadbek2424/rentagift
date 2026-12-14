import { useMemo } from "react";
import * as THREE from "three";
import { BOUND_R, ORBIT_R } from "./layout";

/**
 * Dumaloq chegara: butun tizim (ARES yadrosi, agentlar orbitasi, ularning tool'lari va tarmoq tugunlari) shu doira ichida.
 *  - tashqi chegara: yorqin ingichka halqa + yumshoq nur + gradus belgilari;
 *  - ichki orbita: agentlar turgan aylana (xira, uzuq chiziq).
 * Bu — tartib chizig'i (statik), faoliyat sifatida ko'rsatilmaydi.
 */
function circle(r: number, n = 256) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(t) * r, Math.sin(t) * r, 0));
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

export function BoundaryRing() {
  const { outer, orbit, ticks, glow } = useMemo(() => {
    const outer = circle(BOUND_R);
    const orbit = circle(ORBIT_R, 192);
    const tk: number[] = [];
    for (let i = 0; i < 120; i++) {
      const t = (i / 120) * Math.PI * 2;
      const major = i % 15 === 0; // har 45°
      const a = BOUND_R * (major ? 0.965 : 0.982);
      const b = BOUND_R * 1.0;
      tk.push(Math.cos(t) * a, Math.sin(t) * a, 0, Math.cos(t) * b, Math.sin(t) * b, 0);
    }
    const ticks = new THREE.BufferGeometry();
    ticks.setAttribute("position", new THREE.Float32BufferAttribute(tk, 3));
    const glow = new THREE.RingGeometry(BOUND_R * 0.985, BOUND_R * 1.05, 192, 1);
    return { outer, orbit, ticks, glow };
  }, []);
  const glowMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uIn: { value: BOUND_R * 0.985 }, uOut: { value: BOUND_R * 1.05 } },
        vertexShader: "varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader:
          "uniform float uIn; uniform float uOut; varying vec2 vP; void main(){ float r = length(vP); float k = 1.0 - abs((r - (uIn + (uOut-uIn)*0.25)) / ((uOut-uIn)*0.75)); gl_FragColor = vec4(0.23,0.56,1.0, clamp(k,0.0,1.0)*0.22); }",
      }),
    []
  );
  return (
    <group>
      <mesh geometry={glow} material={glowMat} />
      <lineLoop geometry={outer}>
        <lineBasicMaterial color="#6fc0ff" transparent opacity={0.75} blending={THREE.AdditiveBlending} depthWrite={false} />
      </lineLoop>
      <lineSegments geometry={ticks}>
        <lineBasicMaterial color="#8fd0ff" transparent opacity={0.45} blending={THREE.AdditiveBlending} depthWrite={false} />
      </lineSegments>
      <lineLoop geometry={orbit} onUpdate={(l) => l.computeLineDistances()}>
        <lineDashedMaterial color="#5aa8ff" dashSize={0.18} gapSize={0.22} transparent opacity={0.28} depthWrite={false} />
      </lineLoop>
    </group>
  );
}
