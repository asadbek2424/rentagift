import { useEffect, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { CameraControls } from "@react-three/drei";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import * as THREE from "three";
import { AGENTS, AGENT_MAP } from "../lib/agents";
import { getState, setState, useStore } from "../lib/store";
import { Background } from "./Background";
import { AgentNode } from "./AgentNode";
import { Links, Pulses } from "./Links";

const HOME = { pos: new THREE.Vector3(0, 6, 15.5), target: new THREE.Vector3(0, 0, 0) };

/** Kamera: bosilgan yulduzga uchib boradi, bo'sh vaqtda koinot sekin aylanadi. */
function CameraRig() {
  const controls = useRef<CameraControls>(null);
  const selected = useStore((s) => s.selected);
  const busy = useRef(0);

  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    if (!selected) {
      c.setLookAt(HOME.pos.x, HOME.pos.y, HOME.pos.z, 0, 0, 0, true);
      c.setFocalOffset(0, 0, 0, true);
      return;
    }
    const p = new THREE.Vector3(...AGENT_MAP[selected].position);
    let eye: THREE.Vector3;
    if (selected === "core") {
      eye = new THREE.Vector3(0, 3.5, 10.5);
    } else {
      // tashqaridan, yon tomondan qaraymiz — Core orqada qolib ko'rinishni yoritib yubormasin
      const out = p.clone().setY(0).normalize();
      const side = out.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 1.05);
      eye = p.clone().add(out.multiplyScalar(2.6)).add(side.multiplyScalar(3.4)).add(new THREE.Vector3(0, 1.6, 0));
    }
    c.setLookAt(eye.x, eye.y, eye.z, p.x, p.y, p.z, true);
    // o'ng tomonda panel bor — yulduzni ekranning chap-markaziga suramiz
    c.setFocalOffset(selected === "core" ? 2.4 : 1.5, 0, 0, true);
  }, [selected]);

  useFrame((_, dt) => {
    const c = controls.current;
    if (!c) return;
    busy.current = Math.max(0, busy.current - dt);
    if (!getState().selected && busy.current === 0) c.azimuthAngle += dt * 0.035;
  });

  return (
    <CameraControls
      ref={controls}
      minDistance={3}
      maxDistance={45}
      smoothTime={0.6}
      draggingSmoothTime={0.15}
      onStart={() => (busy.current = 6)}
    />
  );
}

function PulseLayer() {
  const pulses = useStore((s) => s.pulses);
  return <Pulses pulses={pulses} />;
}

export function Universe() {
  return (
    <Canvas
      dpr={[1, 2]}
      camera={{ position: HOME.pos.toArray(), fov: 50, near: 0.1, far: 600 }}
      gl={{ antialias: false, powerPreference: "high-performance" }}
      onPointerMissed={() => setState({ selected: null })}
    >
      <color attach="background" args={["#02030a"]} />
      <fog attach="fog" args={["#02030a", 40, 160]} />
      <CameraRig />
      <Background />
      <Links />
      {AGENTS.map((a) => (
        <AgentNode key={a.id} agent={a} />
      ))}
      <PulseLayer />
      <EffectComposer multisampling={0}>
        <Bloom mipmapBlur intensity={0.95} luminanceThreshold={0.16} luminanceSmoothing={0.3} radius={0.75} />
        <Vignette offset={0.25} darkness={0.75} />
      </EffectComposer>
    </Canvas>
  );
}
