import { useEffect, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { CameraControls } from "@react-three/drei";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import * as THREE from "three";
import { AGENTS, AGENT_MAP } from "../lib/agents";
import { getState, setState, useStore } from "../lib/store";
import { AgentNode } from "./AgentNode";
import { AgentLinks, Pulses } from "./Links";
import { LivingGraph } from "./LivingGraph";
import { CoreProjector } from "./coreScreen";
import { ToolNodes } from "./ToolNodes";
import { CoreCrystal } from "./CoreCrystal";
import { Atmosphere } from "./Atmosphere";
import { ELLIPSE, PALETTE } from "./layout";
import { devPanelAllowed } from "../ui/DevPanel";
import { stepFocus } from "../lib/focus";

const FOV = 50;
const IDLE_RETURN_SEC = 4.5;
/** Sayyora biroz qiya ko'rinadi (≈17°) — chiroyliroq */
const HOME_TILT = 0.3;
/** Sekin o'z-o'zidan aylanish (rad/s); sudrab qo'yib yuborilgach 1.5 s dan keyin davom etadi */
const SPIN = 0.11;
const SPIN_RESUME_MS = 1500;
const reducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Butun ellips ekranga sig'adigan masofa (old tomondan) */
function homeDistance(aspect: number) {
  const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const byHeight = (ELLIPSE.b * 1.5) / t; // shar + tepa/pastdagi agent yozuvlari sig'sin
  // sayyora (shar) + sirtdagi tool'lar; tor ekranda (telefon) shar ekran kengligini to'ldiradi
  const byWidth = (ELLIPSE.a * (aspect < 0.8 ? 0.98 : aspect < 1.3 ? 1.3 : 1.28)) / (t * aspect);
  return Math.max(byHeight, byWidth);
}

/**
 * Kamera: boshida rasmdagidek to'g'ridan-to'g'ri old ko'rinish.
 * Sichqoncha bilan aylantirish mumkin; bir necha soniya harakatsizlikdan keyin old ko'rinishga silliq qaytadi.
 * Agent bosilsa — unga uchib boradi.
 */
function CameraRig() {
  const controls = useRef<CameraControls>(null);
  const selected = useStore((s) => s.selected);
  const size = useThree((s) => s.size);
  const dom = useThree((s) => s.gl.domElement);
  const away = useRef(false);
  const dragging = useRef(false);
  const lastTouch = useRef(0);

  // Foydalanuvchi harakatini o'zimiz kuzatamiz: sudrash/aylantirish/zoom
  useEffect(() => {
    const down = () => ((dragging.current = true), (away.current = true), (lastTouch.current = performance.now()));
    const up = () => ((dragging.current = false), (lastTouch.current = performance.now()));
    const wheel = () => ((away.current = true), (lastTouch.current = performance.now()));
    dom.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    dom.addEventListener("wheel", wheel, { passive: true });
    return () => {
      dom.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      dom.removeEventListener("wheel", wheel);
    };
  }, [dom]);

  const chatOpen = useStore((s) => s.chatOpen);
  const goHome = (smooth = true) => {
    const c = controls.current;
    if (!c) return;
    const chat = getState().chatOpen;
    // Chat ochiq: biroz uzoqroqdan, Core ekranning yuqori qismiga suriladi (pastda — chat oynasi)
    const d = homeDistance(size.width / size.height) * (chat ? (size.width < 860 ? 1.25 : 1.55) : 1);
    // aylanish burchagi (azimut) saqlanadi — sayyora qayerga aylangan bo'lsa, o'sha yerdan davom etadi
    const az = c.azimuthAngle;
    const pol = Math.PI / 2 - HOME_TILT;
    c.setLookAt(d * Math.sin(pol) * Math.sin(az), d * Math.cos(pol), d * Math.sin(pol) * Math.cos(az), 0, 0, 0, smooth);
    const half = d * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    c.setFocalOffset(0, chat ? half * (size.width < 860 ? 0.6 : 0.36) : 0, 0, smooth);
    away.current = false;
  };
  useEffect(() => {
    if (!getState().selected) goHome();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOpen]);

  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    if (!selected) return goHome();
    const p = new THREE.Vector3(...AGENT_MAP[selected].position);
    const eye = selected === "core" ? new THREE.Vector3(0, 0.4, 11) : p.clone().multiplyScalar(0.82).add(new THREE.Vector3(0, 0.3, 7.5));
    c.setLookAt(eye.x, eye.y, eye.z, p.x, p.y, p.z, true);
    const narrow = window.innerWidth < 860;
    c.setFocalOffset(narrow ? 0 : selected === "core" ? 2.4 : 1.6, narrow ? -1.2 : 0, 0, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, size.width, size.height]);

  // Test uchun (faqat dev/demo): window.__aresView(azimut°, qiyalik°) — kamerani aniq burchakka qo'yadi
  useEffect(() => {
    if (!devPanelAllowed) return;
    (window as any).__aresView = (az: number, tilt: number) => {
      const c = controls.current;
      if (!c) return;
      c.rotateTo(THREE.MathUtils.degToRad(az), THREE.MathUtils.degToRad(90 - tilt), false);
      away.current = true;
      lastTouch.current = performance.now() + 60_000; // test paytida qaytmasin
    };
  }, []);

  useFrame((_, dt) => {
    const c = controls.current;
    if (!c || getState().selected || dragging.current) return;
    const idle = performance.now() - lastTouch.current;
    // sekin aylanish: drag qilinganda to'xtaydi, qo'yib yuborilgach o'zi davom etadi
    if (!reducedMotion && !(window as any).__aresNoSpin && idle > SPIN_RESUME_MS) c.rotate(SPIN * Math.min(dt, 0.05), 0, false);
    if (away.current && idle > IDLE_RETURN_SEC * 1000) goHome(); // zoom/qiyalik asl holatga silliq qaytadi
  });

  return (
    <CameraControls
      ref={controls}
      minDistance={3}
      maxDistance={110}
      smoothTime={0.8}
      draggingSmoothTime={0.15}
    />
  );
}

function DevSceneHook() {
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    if (devPanelAllowed) (window as any).__aresScene = scene;
  }, [scene]);
  return null;
}

/** Focus effektini har kadrda silliq yangilaydi */
function FocusDriver() {
  useFrame((_, dt) => stepFocus(dt));
  return null;
}

/** FPS o'lchagich: har 1 soniyada o'rtacha kadr tezligi. */
function FpsMeter() {
  const acc = useRef({ frames: 0, t: 0 });
  useFrame((_, dt) => {
    acc.current.frames++;
    acc.current.t += dt;
    if (acc.current.t >= 1) {
      setState({ fps: Math.round(acc.current.frames / acc.current.t) });
      acc.current = { frames: 0, t: 0 };
    }
  });
  return null;
}

export function Universe() {
  const low = useStore((s) => s.quality === "low");
  // Neural Universe ochiq — asosiy sahna to'xtaydi (GPU ikki marta ishlamasin)
  const paused = useStore((s) => s.neuralOpen);
  const aspect = typeof window === "undefined" ? 1.6 : window.innerWidth / window.innerHeight;
  return (
    <Canvas
      key={low ? "low" : "high"}
      frameloop={paused ? "never" : "always"}
      dpr={low ? [1, 1.25] : [1, 2]}
      camera={{ position: [0, 0, homeDistance(aspect)], fov: FOV, near: 0.1, far: 300 }}
      gl={{ antialias: !low, powerPreference: "high-performance" }}
      onPointerMissed={() => setState({ hovered: null, selected: null, selectedNode: null, selectedEvent: null, selectedLink: null, selectedTool: null })}
    >
      <color attach="background" args={[PALETTE.bg]} />
      <CameraRig />
      <FpsMeter />
      <FocusDriver />
      <DevSceneHook />
      <Atmosphere />
      <LivingGraph low={low} />
      <CoreCrystal />
      <CoreProjector />
      {AGENTS.filter((a) => a.id !== "core").map((a) => (
        <AgentNode key={a.id} agent={a} />
      ))}
      <ToolNodes />
      <AgentLinks />
      <Pulses />
      {/* Bloom: energiya tolalari va tugunlar porlaydi (reference'dagi elektr-ko'k nur) */}
      {!low && (
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur intensity={1.15} luminanceThreshold={0.32} luminanceSmoothing={0.25} radius={0.72} />
          <Vignette offset={0.35} darkness={0.45} />
        </EffectComposer>
      )}
    </Canvas>
  );
}
