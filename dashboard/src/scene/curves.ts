import * as THREE from "three";
import { AGENT_MAP, type AgentId } from "../lib/agents";

/**
 * Yadro → agent ASOSIY energiya yo'li (3D): markazdan to'g'ri chiqib, yon tomonga yumshoq yoy bilan buriladi
 * (reference'dagi oqimli tolalar kabi). Energiya tolalari to'plami, ip va impulslar shu egri bo'ylab yuradi.
 */
const cache = new Map<string, THREE.CubicBezierCurve3>();

export function agentCurve(agent: AgentId): THREE.CubicBezierCurve3 {
  const hit = cache.get(agent);
  if (hit) return hit;
  const B = new THREE.Vector3(...AGENT_MAP[agent].position);
  const dir = B.clone().normalize();
  const L = B.length();
  // yoy yo'nalishi: XY tekisligida perpendikulyar (agentlar navbat bilan har xil tomonga egiladi)
  // shar ichidan o'tadigan yumshoq yoy: radialga perpendikulyar (3D) tomonga egiladi
  const ang = Math.atan2(B.z, B.x) + B.y;
  const side = Math.sin(ang * 3.0) >= 0 ? 1 : -1;
  let perp = new THREE.Vector3(0, 1, 0).cross(dir);
  if (perp.lengthSq() < 1e-3) perp = new THREE.Vector3(1, 0, 0);
  perp.normalize().multiplyScalar(side);
  const A = dir.clone().multiplyScalar(0.45);
  const c1 = dir.clone().multiplyScalar(L * 0.34).addScaledVector(perp, L * 0.11);
  const c2 = dir.clone().multiplyScalar(L * 0.7).addScaledVector(perp, L * 0.07);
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
  // shar sirti bo'ylab yoy (sayyora yuzasidagi yo'l): oraliq nuqtalar sirtga "bosiladi"
  const R = (A.length() + B.length()) / 2;
  const onSurf = (t: number) => {
    const p = A.clone().lerp(B, t);
    if (p.lengthSq() < 0.25) p.add(new THREE.Vector3(0, 0, 1)); // qarama-qarshi qutblar
    return p.normalize().multiplyScalar(R * 1.12);
  };
  const c1 = onSurf(1 / 3);
  const c2 = onSurf(2 / 3);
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
