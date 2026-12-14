import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

/** ARES Core'ning ekrandagi joyi (piksel) — chat energiya tolasi shu nuqtadan chiqadi. Har kadrda yangilanadi. */
export const coreScreen = { x: 0, y: 0, visible: false, scale: 1 };
const v = new THREE.Vector3();

export function CoreProjector() {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  useFrame(() => {
    v.set(0, 0, 0).project(camera);
    coreScreen.x = ((v.x + 1) / 2) * size.width;
    coreScreen.y = ((1 - v.y) / 2) * size.height;
    coreScreen.visible = v.z < 1;
    coreScreen.scale = Math.min(1.6, Math.max(0.5, 26 / camera.position.distanceTo(v.set(0, 0, 0))));
  });
  return null;
}
