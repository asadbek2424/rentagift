import * as THREE from "three";

/**
 * Radial gradient tekstura (markazda oq, chetga qarab shaffoflikka silliq o'tadi).
 * Keskin chegara bo'lmasligi uchun eng chetdagi to'xtash nuqtasi to'liq shaffof.
 */
const cache = new Map<string, THREE.Texture>();
export function radialTexture(stops: [number, string][], size = 256): THREE.Texture {
  const key = JSON.stringify(stops) + size;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) grd.addColorStop(o, col);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, t);
  return t;
}

/** To'r tugunlari uchun: yorqin o'zak + yumshoq porlash */
export const nodeSprite = () =>
  radialTexture([
    [0, "rgba(255,255,255,1)"],
    [0.12, "rgba(255,255,255,0.95)"],
    [0.25, "rgba(200,232,255,0.55)"],
    [0.5, "rgba(120,190,255,0.16)"],
    [1, "rgba(80,150,255,0)"],
  ], 64);

/** Yadro porlashi: oq markaz → moviy → shaffof */
export const coreGlowSprite = () =>
  radialTexture([
    [0, "rgba(255,255,255,1)"],
    [0.08, "rgba(255,255,255,0.9)"],
    [0.22, "rgba(190,225,255,0.45)"],
    [0.45, "rgba(110,170,255,0.14)"],
    [0.7, "rgba(90,140,255,0.04)"],
    [1, "rgba(80,120,255,0)"],
  ]);

/** Juda yengil binafsha tus (yadro atrofida) */
export const violetHazeSprite = () =>
  radialTexture([
    [0, "rgba(150,120,255,0.35)"],
    [0.4, "rgba(130,105,255,0.1)"],
    [1, "rgba(120,100,255,0)"],
  ]);

/** Halqa (to'lqin): markazi shaffof, ingichka yorqin aylana — yangi agent "tug'ilganda" tarqaladi */
export const ringSprite = () =>
  radialTexture([
    [0, "rgba(255,255,255,0)"],
    [0.62, "rgba(255,255,255,0)"],
    [0.78, "rgba(255,255,255,0.35)"],
    [0.86, "rgba(255,255,255,1)"],
    [0.92, "rgba(255,255,255,0.3)"],
    [1, "rgba(255,255,255,0)"],
  ], 256);
