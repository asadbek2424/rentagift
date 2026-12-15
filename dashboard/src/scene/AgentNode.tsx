import { useEffect, useMemo, useRef, useState } from "react";
import { dimFor } from "../lib/focus";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { AgentDef } from "../lib/agents";
import { getState, setState, useStore } from "../lib/store";
import { breatheJs, PALETTE } from "./layout";
import { agentVisual } from "./network";
import { coreGlowSprite, nodeSprite, ringSprite } from "./textures";
import { depthFadeJs, FRONT_LABEL, frontness, setLabelVisible } from "./depth";

/**
 * Agent — energiya tarmog'idagi yorqin neural klasterning markazi (shaffof shar/pufak YO'Q).
 * Klaster tolalari va mayda tugunlari EnergyNetwork'da; bu yerda: yorqin markaziy tugun, porlash,
 * bosish/hover hududi, yozuv va hover kartasi (nomi, holati, hozirgi vazifasi).
 * Holatlar faqat real ma'lumotdan: ishlayapti — yorqin pulsatsiya; tugadi — yashil; xato — qizil;
 * bo'sh — xira; sozlanmagan — kulrang; tasdiq kutilmoqda — atrofida aylanuvchi sariq uchqun.
 */
const BLUE = new THREE.Color("#8fd2ff");
const GREEN = new THREE.Color("#58ff9a");
const RED = new THREE.Color(PALETTE.error);
const GREY = new THREE.Color(PALETTE.idleGrey);
const AMBER = new THREE.Color(PALETTE.escalated);
const SPAWN_DELAY = 600; // ms: sahna yuklanib bo'lgach
const SPAWN_GROW = 1700; // ms: o'sib chiqish
const SPAWN_WAVE = 2600; // ms: to'lqin halqasi
const easeOutBack = (x: number) => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2);

const STATUS_UZ: Record<string, string> = { waiting: "kutyapti (rejada)", working: "ishlayapti", online: "faol", idle: "tayyor", error: "xato", offline: "sozlanmagan" };

function todayNumbers(id: string): string[] {
  const s = getState().snapshot;
  if (!s) return [];
  if (id === "telegram") return [`Bugun: ${s.telegram.received} xabar · AI javob: ${s.telegram.replies}`, `Navbatda: ${s.telegram.queue?.total ?? 0}`];
  if (id === "memory") return [`Xotira: ${s.telegram.memory} yozuv · qoidalar: ${s.telegram.rules}`];
  if (id === "studio" && s.studio) return [`Videolar: ${s.studio.total} · ishlanmoqda: ${s.studio.working} · tasdiq: ${s.studio.awaiting}`];
  if (id === "pc" && s.pc) return [s.pc.devices ? `Kompyuterlar: ${s.pc.online}/${s.pc.devices} onlayn` : "Kompyuter ulanmagan", ...s.pc.list.slice(0, 3).map((d) => `${d.online ? "🟢" : "⚪"} ${d.name}${d.default ? " ⭐" : ""}`)];
  if (id === "stickers" && s.stickers) return [`Stikerlar: ${s.stickers.total} · bugun: ${s.stickers.today} · paketda: ${s.stickers.in_pack}`];
  const a = s.agents?.[id];
  return a ? [`24 soatda: ${a.tasks_24h} topshiriq · jami: ${a.tasks}`] : [];
}

export function AgentNode({ agent }: { agent: AgentDef }) {
  const group = useRef<THREE.Group>(null);
  const core = useRef<THREE.Sprite>(null);
  const glow = useRef<THREE.Sprite>(null);
  const pend = useRef<THREE.Group>(null);
  const [hover, setHover] = useState(false);
  const selected = useStore((s) => s.selected === agent.id);
  const rtStatus = useStore((s) => s.agentsRt[agent.id]?.status ?? null);
  const legacy = useStore((s) => s.snapshot?.status?.[agent.id]?.state ?? null);
  const reason = useStore((s) => s.agentsRt[agent.id]?.reason ?? s.snapshot?.status?.[agent.id]?.reason ?? null);
  const task = useStore((s) => s.agentsRt[agent.id]?.current_task?.title ?? null);
  const waiting = useStore((s) => s.scene.planned[agent.id] !== undefined);
  const status0 = rtStatus ?? (legacy === "active" ? "online" : legacy === "not_configured" ? "offline" : legacy === "error" ? "error" : "idle");
  const status = waiting && status0 !== "working" ? "waiting" : status0;
  const showAll = useStore((s) => s.showLabels);
  const peek = useStore((s) => s.hovered === agent.id); // telefonda bir marta bosish ham shu
  const toolCount = useStore((s) => s.tools.filter((t) => t.agent === agent.id).length);
  const tasks24 = useStore((s) => s.agentsRt[agent.id]?.resource_usage?.tasks_24h ?? null);
  // Ishlay boshlagan agent nomi o'zi chiqadi va ~3 soniyadan keyin so'nadi
  const [flashName, setFlashName] = useState(false);
  const prevStatus = useRef(status);
  useEffect(() => {
    const was = prevStatus.current;
    prevStatus.current = status;
    if (status === "working" && was !== "working") {
      setFlashName(true);
      const t = window.setTimeout(() => setFlashName(false), 3000);
      return () => clearTimeout(t);
    }
  }, [status]);
  const labelOn = showAll || hover || peek || selected || flashName;
  const R = agent.size;
  // yozuv tugun ostida (sayyora aylanganda ham joyi o'zgarmaydi); tanlanganda — ustida, tool nomlari bilan to'qnashmasin
  const k = R * 0.5 + 0.75;
  const labelPos: [number, number, number] = selected ? [0, k + 0.2, 0] : [0, -k, 0];
  const labelRef = useRef<HTMLDivElement>(null);
  const wpos = useMemo(() => new THREE.Vector3(), []);
  const color = useMemo(() => new THREE.Color(), []);
  const glowColor = useMemo(() => new THREE.Color(), []);
  const base = useMemo(() => (agent.glow ? new THREE.Color(agent.glow) : BLUE), [agent.glow]);
  // Yangi agent: sahifa ochilganda yadrodan "tug'iladi" — o'sib chiqadi va atrofga to'lqin tarqatadi
  const born = useMemo(() => performance.now() + SPAWN_DELAY, []);
  const wave = useRef<THREE.Sprite>(null);

  useFrame(({ clock, camera }) => {
    const t = clock.elapsedTime;
    const now = performance.now();
    const v = agentVisual(agent.id, now);
    // sayyora chuqurligi: orqa tomondagi agent xira va kichikroq; nomi faqat old tomonda (yoki hover/tanlanganda)
    wpos.set(agent.position[0], agent.position[1], agent.position[2]);
    const front = frontness(wpos, camera);
    const depth = depthFadeJs(front);
    const st = getState();
    setLabelVisible(labelRef.current, front > FRONT_LABEL || st.hovered === agent.id || st.selected === agent.id);
    const flashT = getState().scene.flash[agent.id];
    const flash = flashT === undefined ? 0 : Math.max(0, 1 - (now - flashT) / 1400);
    if (group.current) {
      const [x, y, z] = breatheJs(agent.position[0], agent.position[1], agent.position[2], t);
      group.current.position.set(x, y, z);
    }
    const pulse = v.act > 0.5 ? 0.5 + 0.5 * Math.sin(t * 3) : 0;
    const age = now - born;
    const grow = !agent.spawn ? 1 : age <= 0 ? 0 : age >= SPAWN_GROW ? 1 : Math.max(0, easeOutBack(age / SPAWN_GROW));
    const birthGlow = agent.spawn && age > 0 && age < SPAWN_GROW * 1.5 ? 1 - age / (SPAWN_GROW * 1.5) : 0;
    color.copy(v.off ? GREY : base);
    if (v.ok > 0) color.lerp(GREEN, v.ok);
    if (v.err > 0) color.lerp(RED, Math.min(1, v.err * 1.2));
    if (flash > 0) color.lerp(AMBER, Math.sin(flash * Math.PI));
    // bo'sh — xira; ishlayapti — yorqin
    const waitPulse = v.wait ? 0.25 + 0.25 * Math.sin(t * 2.2) : 0;
    const level = (v.off ? 0.45 : 0.75 + v.act * 1.4 + waitPulse + pulse * 0.5 + v.hot * 0.6 + v.ok * 0.8 + v.err * 0.6 + flash) + birthGlow * 1.5;
    const dim = dimFor(agent.id) * depth;
    if (core.current) {
      (core.current.material as THREE.SpriteMaterial).color.copy(color).multiplyScalar(level * 1.6 * dim);
      core.current.scale.setScalar(Math.max(1e-4, grow * (0.7 + 0.3 * depth) * R * (0.85 + v.act * 0.18 + pulse * 0.12 + v.hot * 0.15)));
    }
    if (glow.current) {
      glowColor.copy(color);
      const m = glow.current.material as THREE.SpriteMaterial;
      m.color.copy(glowColor);
      // o'ziga xos rangli agent biroz kuchliroq porlaydi (koinotda ajralib tursin)
      m.opacity = ((v.off ? 0.08 : 0.16 + v.act * 0.32 + v.hot * 0.15 + v.ok * 0.35 + v.err * 0.3) * (agent.glow ? 1.35 : 1) + birthGlow * 0.5) * dim;
      glow.current.scale.setScalar(Math.max(1e-4, grow * R * (3.4 + v.act * 1.2 + pulse * 0.4)));
    }
    if (wave.current) {
      const x = agent.spawn ? age / SPAWN_WAVE : 1;
      wave.current.visible = x > 0 && x < 1;
      if (wave.current.visible) {
        wave.current.scale.setScalar(R * (1 + x * 9));
        const wm = wave.current.material as THREE.SpriteMaterial;
        wm.color.copy(base);
        wm.opacity = (1 - x) * (1 - x) * 0.9 * dim;
      }
    }
    const pn = getState().scene.pending[agent.id] ?? 0;
    if (pend.current) {
      pend.current.visible = pn > 0;
      pend.current.rotation.z = t * 1.6;
    }
  });

  const pick = () => setState({ selected: agent.id, selectedNode: null, selectedEvent: null, selectedLink: null, selectedTool: null });

  return (
    <group ref={group} position={agent.position}>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          // Telefon: 1-bosish — nom va fokus, 2-bosish — panel. Sichqoncha: darhol panel (pin)
          const touch = (e.nativeEvent as PointerEvent).pointerType === "touch";
          if (touch && getState().hovered !== agent.id && getState().selected !== agent.id) setState({ hovered: agent.id });
          else pick();
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          setState({ hovered: agent.id });
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setHover(false);
          setState({ hovered: null });
          document.body.style.cursor = "";
        }}
      >
        <sphereGeometry args={[Math.max(0.9, R * 0.95), 12, 12]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      <sprite ref={glow} renderOrder={2}>
        <spriteMaterial map={coreGlowSprite()} transparent opacity={0.2} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
      {agent.spawn && (
        <sprite ref={wave} renderOrder={1} visible={false}>
          <spriteMaterial map={ringSprite()} transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </sprite>
      )}
      <sprite ref={core} renderOrder={3}>
        <spriteMaterial map={nodeSprite()} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>

      {/* tasdiq kutilmoqda: klaster atrofida aylanuvchi 3 ta sariq uchqun */}
      <group ref={pend} visible={false}>
        {[0, 1, 2].map((i) => {
          const a = (i * Math.PI * 2) / 3;
          return (
            <sprite key={i} position={[Math.cos(a) * R * 0.9, Math.sin(a) * R * 0.9, 0]} scale={[0.35, 0.35, 1]}>
              <spriteMaterial map={nodeSprite()} color={AMBER.clone().multiplyScalar(2)} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
            </sprite>
          );
        })}
      </group>

      <Html ref={labelRef} center position={labelPos} style={{ pointerEvents: "none" }} zIndexRange={[20, 0]}>
        <div className={`node-label ${labelOn ? "show" : "hidden"} ${hover || selected || peek ? "on" : ""} ${flashName && !hover && !selected ? "flash" : ""} ${status === "offline" || status === "error" ? "dim" : ""}`}>{agent.name}</div>
      </Html>

      {(hover || (peek && !selected)) && (
        <Html center position={[0, R * 0.7 + 1.2, 0]} style={{ pointerEvents: "none" }} zIndexRange={[30, 0]}>
          <div className="agent-tip">
            <b>{agent.name}</b>
            <small className="sum">
              {toolCount} tool{tasks24 != null ? ` · 24 soatda ${tasks24} vazifa` : ""}
            </small>
            <span className={`st st-${status}`}>{STATUS_UZ[status] ?? status}</span>
            <small className="task">{task ? `Vazifa: ${task}` : agent.subtitle}</small>
            {todayNumbers(agent.id).map((l) => (
              <small key={l}>{l}</small>
            ))}
            {reason && status !== "idle" && <small className="why">{reason}</small>}
          </div>
        </Html>
      )}
    </group>
  );
}
