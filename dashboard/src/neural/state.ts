import { useSyncExternalStore } from "react";
import * as THREE from "three";
import type { CameraControls } from "@react-three/drei";

/** Neural Universe ichki holati (sahna ↔ HUD). Sahna har kadrda o'qiydi, HUD — subscribe orqali. */

export type Filter = "koinot" | "agentlar" | "loyihalar" | "xotira";
export type Layer = "tugun" | "aloqa" | "oqim" | "tuman" | "zarracha" | "yadro";

type NU = {
  filter: Filter;
  stage: 0 | 1 | 2;
  labels: boolean;
  dynamics: boolean;
  layers: Record<Layer, boolean>;
  selected: string | null;
  /** boshqaruv menyusi ochiqmi */
  menu: boolean;
  /** o'sish tarixi paneli */
  history: boolean;
  /** tarmoqdagi real impulslar: oxirgi 60 s (performance.now) */
  flowTimes: number[];
};

let s: NU = {
  filter: "koinot",
  stage: 0,
  labels: true,
  dynamics: true,
  layers: { tugun: true, aloqa: true, oqim: true, tuman: true, zarracha: true, yadro: true },
  selected: null,
  menu: false,
  history: false,
  flowTimes: [],
};
const subs = new Set<() => void>();
export const nuGet = () => s;
export function nuSet(p: Partial<NU>) {
  s = { ...s, ...p };
  subs.forEach((f) => f());
}
export function useNu<T>(sel: (s: NU) => T): T {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => sel(s)
  );
}

/** Sahna obyektlari (React'siz) */
export const nu = {
  controls: null as CameraControls | null,
  camera: null as THREE.Camera | null,
  size: { w: 1, h: 1 },
  /** real tugun joylari */
  pos: new Map<string, THREE.Vector3>(),
  /** nomlar uchun DOM elementlar (HUD yaratadi, sahna joylashtiradi) */
  labelEls: [] as HTMLDivElement[],
  /** sichqoncha ostidagi tugun */
  hover: null as string | null,
  /** ko'p bog'langan tugunlar — nomi uzoqdan ham ko'rinadi */
  hubs: new Set<string>(),
};

export const HOME = { pos: new THREE.Vector3(0, 46, 370), target: new THREE.Vector3(0, 30, 0) };

export function goHome() {
  nu.controls?.setLookAt(HOME.pos.x, HOME.pos.y, HOME.pos.z, 0, 0, 0, true);
}

/** Tugunga uchib borish: agent — yondan, kattaroq masofadan, mayda tugun — juda yaqindan */
export function flyTo(id: string, dist?: number) {
  const p = nu.pos.get(id);
  const c = nu.controls;
  if (!p || !c || !nu.camera) return;
  if (id.startsWith("agent:") && dist === undefined) {
    // agentga tashqaridan va yondan qaraladi: kamera boshqa tolalar ichiga kirib qolmaydi
    const out = p.clone().normalize();
    const side = new THREE.Vector3(out.z, 0, -out.x);
    if (side.lengthSq() < 1e-3) side.set(1, 0, 0);
    const at = p.clone().addScaledVector(out, 26).addScaledVector(side.normalize(), 52);
    c.setLookAt(at.x, at.y + 8, at.z, p.x, p.y, p.z, true);
    return;
  }
  const d = dist ?? (id === "core" ? 60 : nu.hubs.has(id) ? 90 : 14);
  const dir = nu.camera.position.clone().sub(p);
  if (dir.lengthSq() < 1e-6) dir.set(0, 0.3, 1);
  dir.normalize();
  const to = p.clone().addScaledVector(dir, d);
  c.setLookAt(to.x, to.y, to.z, p.x, p.y, p.z, true);
}
