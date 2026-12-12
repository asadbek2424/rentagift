import * as THREE from "three";
import { AGENT_MAP, type AgentId } from "../lib/agents";

/** Ikki agent orasidagi egri chiziq. Core'dan o'tib ketmasligi uchun o'rtasi tashqariga/yuqoriga egiladi. */
const cache = new Map<string, THREE.QuadraticBezierCurve3>();

export function linkCurve(a: AgentId, b: AgentId): THREE.QuadraticBezierCurve3 {
  const key = `${a}>${b}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const A = new THREE.Vector3(...AGENT_MAP[a].position);
  const B = new THREE.Vector3(...AGENT_MAP[b].position);
  const mid = A.clone().add(B).multiplyScalar(0.5);
  const dist = A.distanceTo(B);

  // Hamma narsa ekran tekisligida (XY): egri chiziq tekislik ichida yon tomonga egiladi
  const d = B.clone().sub(A);
  const perp = new THREE.Vector3(-d.y, d.x, 0).normalize();
  if (a === "core" || b === "core") {
    // markazdan chiqadigan iplar kabi: avval tepaga/pastga, keyin yon tomonga
    mid.y += Math.sign((a === "core" ? B : A).y || 1) * dist * 0.22;
  } else {
    // agentlar orasida: markazdan tashqariga egiladi
    if (perp.dot(mid) < 0) perp.negate();
    mid.add(perp.multiplyScalar(dist * 0.25));
  }
  mid.z += dist * 0.05;
  const c = new THREE.QuadraticBezierCurve3(A, mid, B);
  cache.set(key, c);
  return c;
}
