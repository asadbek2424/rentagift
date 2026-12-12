import * as THREE from "three";
import { AGENT_MAP, type AgentId } from "../lib/agents";

/**
 * Yadro → agent egri ipi (3D): markazdan avval yuqoriga/pastga chiqib, keyin agent tomon buriladi
 * (to'rdagi egri iplar kabi) va biroz oldinga (kameraga) egiladi — to'r ichida ko'rinib tursin.
 */
const cache = new Map<string, THREE.CubicBezierCurve3>();

export function agentCurve(agent: AgentId): THREE.CubicBezierCurve3 {
  const hit = cache.get(agent);
  if (hit) return hit;
  const B = new THREE.Vector3(...AGENT_MAP[agent].position);
  const dir = B.clone().normalize();
  const up = new THREE.Vector3(0, Math.sign(B.y || 1), 0);
  const L = B.length();
  const A = dir.clone().lerp(up, 0.5).normalize().multiplyScalar(0.6);
  const c1 = A.clone().add(dir.clone().lerp(up, 0.45).normalize().multiplyScalar(L * 0.38)).add(new THREE.Vector3(0, 0, 1.2));
  const c2 = B.clone().sub(dir.clone().multiplyScalar(L * 0.3)).add(new THREE.Vector3(0, 0, 0.8));
  const curve = new THREE.CubicBezierCurve3(A, c1, c2, B);
  cache.set(agent, curve);
  return curve;
}

/** Eski nom (moslik uchun) */
export const linkCurve = (a: AgentId, b: AgentId) => agentCurve(a === "core" ? b : a);
