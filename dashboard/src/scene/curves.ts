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

  if (a === "core" || b === "core") {
    // core'dan chiqadigan nur: biroz yuqoriga egiladi
    mid.y += dist * 0.12;
  } else {
    // agentlar orasidagi aloqa: markazdan tashqariga va yuqoriga
    const outward = mid.clone().setY(0);
    if (outward.length() < 0.5) outward.set(0, 0, 1);
    outward.normalize().multiplyScalar(dist * 0.35);
    mid.add(outward);
    mid.y += dist * 0.25;
  }
  const c = new THREE.QuadraticBezierCurve3(A, mid, B);
  cache.set(key, c);
  return c;
}
