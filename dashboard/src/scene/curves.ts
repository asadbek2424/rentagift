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

/** Ikki agent orasidagi egri ip (faqat bazada shu juftlik bog'lanishi bo'lsa chiziladi) */
const pairCache = new Map<string, THREE.CubicBezierCurve3>();
export function pairCurve(a: AgentId, b: AgentId): THREE.CubicBezierCurve3 {
  const k = `${a}|${b}`;
  const hit = pairCache.get(k);
  if (hit) return hit;
  const A = new THREE.Vector3(...AGENT_MAP[a].position);
  const B = new THREE.Vector3(...AGENT_MAP[b].position);
  const c1 = A.clone().multiplyScalar(0.55).add(new THREE.Vector3(0, 0, 1.6));
  const c2 = B.clone().multiplyScalar(0.55).add(new THREE.Vector3(0, 0, 1.6));
  const curve = new THREE.CubicBezierCurve3(A, c1, c2, B);
  pairCache.set(k, curve);
  return curve;
}

/** Hodisa yo'li: manba → nishon (yadro bilan bo'lsa — yadro iplari bo'ylab) */
export function eventPath(from: AgentId, to: AgentId): (t: number) => THREE.Vector3 {
  if (from === "core") {
    const c = agentCurve(to);
    return (t) => c.getPoint(t);
  }
  if (to === "core") {
    const c = agentCurve(from);
    return (t) => c.getPoint(1 - t);
  }
  const c = pairCurve(from, to);
  return (t) => c.getPoint(t);
}
