import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { AGENTS } from "../lib/agents";
import { dustFragment, dustVertex, starsFragment, starsVertex } from "./shaders";

/** Deterministik tasodif — har safar bir xil koinot. */
function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r());

const STAR_COLORS = ["#ffffff", "#cfe3ff", "#9cc8ff", "#d7c2ff", "#ffe6c7"].map((c) => new THREE.Color(c));

/** 1) Uzoq yulduzlar sferasi + galaktika lentasi. */
function StarField({ low }: { low: boolean }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const dpr = useThree((s) => s.viewport.dpr);
  const geo = useMemo(() => {
    const r = rng(7);
    const N = low ? 1800 : 6000;
    const pos = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const phase = new Float32Array(N);
    const col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      let x: number, y: number, z: number;
      if (i < N * 0.45) {
        // Somon yo'li kabi qiya lenta
        const a = r() * Math.PI * 2;
        const rad = 70 + r() * 60;
        x = Math.cos(a) * rad;
        z = Math.sin(a) * rad;
        y = gauss(r) * 9 + x * 0.25;
      } else {
        const u = r() * 2 - 1;
        const a = r() * Math.PI * 2;
        const rad = 80 + r() * 70;
        const s = Math.sqrt(1 - u * u);
        x = s * Math.cos(a) * rad;
        y = u * rad;
        z = s * Math.sin(a) * rad;
      }
      pos.set([x, y, z], i * 3);
      size[i] = r() < 0.97 ? 1 + r() * 2.2 : 4 + r() * 5;
      phase[i] = r();
      const c = STAR_COLORS[Math.floor(r() * STAR_COLORS.length)];
      col.set([c.r, c.g, c.b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    g.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
    g.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
    return g;
  }, [low]);
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uPixelRatio: { value: dpr } }), [dpr]);
  useFrame(({ clock }) => {
    if (mat.current) mat.current.uniforms.uTime.value = clock.elapsedTime;
  });
  return (
    <points geometry={geo}>
      <shaderMaterial
        ref={mat}
        uniforms={uniforms}
        vertexShader={starsVertex}
        fragmentShader={starsFragment}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
}

/** 2) Neyron to'r: har agent atrofida rangli chang nuqtalari va ularni bog'lovchi ingichka chiziqlar. */
function NeuralWeb({ low }: { low: boolean }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const dpr = useThree((s) => s.viewport.dpr);

  const { points, lines } = useMemo(() => {
    const r = rng(42);
    const P: THREE.Vector3[] = [];
    const C: THREE.Color[] = [];
    const S: number[] = [];

    for (const a of AGENTS) {
      const center = new THREE.Vector3(...a.position);
      const color = new THREE.Color(a.color);
      const n = a.id === "core" ? (low ? 90 : 260) : low ? 40 : 120;
      const spread = a.id === "core" ? 2.6 : 1.7;
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3(gauss(r), gauss(r) * 0.55, gauss(r)).multiplyScalar(spread * (0.5 + r() * 0.6));
        P.push(center.clone().add(v));
        C.push(color.clone().lerp(new THREE.Color("#9fd0ff"), 0.35 + r() * 0.3));
        S.push(r() < 0.92 ? 1.2 + r() * 2 : 4 + r() * 3);
      }
    }
    // agentlar orasidagi bo'shliqni to'ldiruvchi "filament"lar
    for (let i = 0; i < (low ? 200 : 700); i++) {
      const a = AGENTS[1 + Math.floor(r() * (AGENTS.length - 1))];
      const end = new THREE.Vector3(...a.position);
      const t = r();
      const p = end.clone().multiplyScalar(t);
      p.add(new THREE.Vector3(gauss(r), gauss(r) * 0.6, gauss(r)).multiplyScalar(0.9 + t * 0.8));
      P.push(p);
      C.push(new THREE.Color(a.color).lerp(new THREE.Color("#7fb6ff"), 0.6));
      S.push(1 + r() * 1.6);
    }

    const N = P.length;
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const phase = new Float32Array(N);
    P.forEach((p, i) => {
      pos.set([p.x, p.y, p.z], i * 3);
      col.set([C[i].r, C[i].g, C[i].b], i * 3);
      size[i] = S[i];
      phase[i] = r();
    });
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    pg.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
    pg.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    pg.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));

    // Yaqin qo'shnilarni bog'lash (har nuqta → 2 ta eng yaqin, 1.15 dan yaqin)
    const seg: number[] = [];
    const segCol: number[] = [];
    for (let i = 0; i < N; i++) {
      const best: [number, number][] = [];
      for (let j = 0; j < N; j++) {
        if (i === j) continue;
        const d = P[i].distanceToSquared(P[j]);
        if (d > 1.3) continue;
        best.push([d, j]);
      }
      best.sort((x, y) => x[0] - y[0]);
      for (const [, j] of best.slice(0, 2)) {
        if (j < i) continue;
        seg.push(P[i].x, P[i].y, P[i].z, P[j].x, P[j].y, P[j].z);
        segCol.push(C[i].r, C[i].g, C[i].b, C[j].r, C[j].g, C[j].b);
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute(seg, 3));
    lg.setAttribute("color", new THREE.Float32BufferAttribute(segCol, 3));
    return { points: pg, lines: lg };
  }, [low]);

  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uPixelRatio: { value: dpr } }), [dpr]);
  useFrame(({ clock }) => {
    if (mat.current) mat.current.uniforms.uTime.value = clock.elapsedTime;
  });

  return (
    <group>
      <lineSegments geometry={lines}>
        <lineBasicMaterial vertexColors transparent opacity={0.16} depthWrite={false} blending={THREE.AdditiveBlending} />
      </lineSegments>
      <points geometry={points}>
        <shaderMaterial
          ref={mat}
          uniforms={uniforms}
          vertexShader={dustVertex}
          fragmentShader={dustFragment}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </group>
  );
}

/** 3) Core'dan tarqaluvchi binafsha nurlar (rasmdagi vertikal tolalar). */
function CoreFilaments() {
  const ref = useRef<THREE.LineSegments>(null);
  const geo = useMemo(() => {
    const r = rng(99);
    const pts: number[] = [];
    const cols: number[] = [];
    const purple = new THREE.Color("#8a6bff");
    const blue = new THREE.Color("#5fb4ff");
    for (let i = 0; i < 60; i++) {
      const dir = new THREE.Vector3(gauss(r) * 0.35, r() < 0.5 ? 1 : -1, gauss(r) * 0.35).normalize();
      const len = 4 + r() * 9;
      const steps = 14;
      const bend = new THREE.Vector3(gauss(r), 0, gauss(r)).multiplyScalar(0.12);
      let prev = new THREE.Vector3();
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const p = dir.clone().multiplyScalar(len * t).add(bend.clone().multiplyScalar(t * t * len));
        pts.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
        const c = purple.clone().lerp(blue, r()).multiplyScalar(1 - t * 0.9);
        const cp = purple.clone().lerp(blue, r()).multiplyScalar(1 - (t - 1 / steps) * 0.9);
        cols.push(cp.r, cp.g, cp.b, c.r, c.g, c.b);
        prev = p;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
    return g;
  }, []);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * 0.02;
  });
  return (
    <lineSegments ref={ref} geometry={geo}>
      <lineBasicMaterial vertexColors transparent opacity={0.13} depthWrite={false} blending={THREE.AdditiveBlending} />
    </lineSegments>
  );
}

export function Background({ low = false }: { low?: boolean }) {
  return (
    <>
      <StarField low={low} />
      {!low && <CoreFilaments />}
      <NeuralWeb low={low} />
    </>
  );
}
