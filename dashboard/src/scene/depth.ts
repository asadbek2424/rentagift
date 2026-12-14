import * as THREE from "three";

/**
 * SAYYORA CHUQURLIGI: kameraga qaragan (old) tomondagi narsalar yorqin va katta,
 * orqa tomondagilar xira (≈0.22) va kichikroq. Shar hissini shu beradi.
 * Hisob — ko'rinish fazosida markaz (yadro, 0,0,0) ga nisbatan z.
 */
export const DEPTH_SPAN = 7.0;
export const DEPTH_GLSL = /* glsl */ `
  float depthFade(vec3 mvp) {
    vec4 c0 = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float f = clamp((mvp.z - c0.z) / ${DEPTH_SPAN.toFixed(1)} * 0.5 + 0.5, 0.0, 1.0);
    return mix(0.22, 1.0, smoothstep(0.08, 0.85, f));
  }
`;

const fwd = new THREE.Vector3();
/** 0 — eng orqa, 1 — eng old (shaderdagi bilan bir xil) */
export function frontness(p: THREE.Vector3 | [number, number, number], camera: THREE.Camera) {
  camera.getWorldDirection(fwd);
  const x = Array.isArray(p) ? p[0] : p.x, y = Array.isArray(p) ? p[1] : p.y, z = Array.isArray(p) ? p[2] : p.z;
  // ko'rinish z = -(p · forward) + const; markaz bilan farq:
  const d = -(x * fwd.x + y * fwd.y + z * fwd.z);
  return Math.min(1, Math.max(0, (d / DEPTH_SPAN) * 0.5 + 0.5));
}
export function depthFadeJs(f: number) {
  const t = Math.min(1, Math.max(0, (f - 0.08) / (0.85 - 0.08)));
  return 0.22 + 0.78 * t * t * (3 - 2 * t);
}
/** Yozuv faqat old yarim sharda (orqadagilar ustma-ust tushib chalkashtirmasin) */
export const FRONT_LABEL = 0.47;
export function setLabelVisible(el: HTMLElement | null | undefined, on: boolean) {
  if (!el) return;
  const v = on ? "" : "0";
  if (el.style.opacity !== v) {
    el.style.transition = "opacity 0.3s ease";
    el.style.opacity = v;
  }
}
