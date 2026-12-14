import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { AGENT_MAP, type AgentId } from "../lib/agents";
import { getState, setState, toolKey, useStore, type ToolInfo } from "../lib/store";
import { BREATHE_GLSL, breatheJs } from "./layout";
import { toolLayout, toolVisual } from "./network";
import { nodeSprite } from "./textures";
import { dimFor, focus } from "../lib/focus";
import { DEPTH_GLSL, FRONT_LABEL, frontness, setLabelVisible } from "./depth";
import { timeAgo } from "../ui/format";

/**
 * Agent tool'lari — agent klasteri atrofidagi kichik tugunlar (backend /api/neural/tools: ro'yxat koddan).
 * Agent → tool: ingichka OLTIN egri ip (ikkinchi darajali bog'lanish). Tool chaqirilganda (real WS "tool") ip bo'ylab
 * oqim yuradi va tugun yonadi; muvaffaqiyat — yashil, xato — qizil; ishlatilmagan — xira.
 * Bitta InstancedMesh (bosish/hover), bitta Points va bitta LineSegments — tool soni ko'paysa ham yengil.
 */
const MAX = 96;
const GOLD = new THREE.Color("#ffb648");

const agentPos = (id: AgentId) => new THREE.Vector3(...AGENT_MAP[id].position);

const lineVertex = /* glsl */ `
  ${BREATHE_GLSL}
  uniform float uAct[${MAX}];
  uniform float uOk[${MAX}];
  uniform float uErr[${MAX}];
  uniform float uHot[${MAX}];
  uniform float uDim[${MAX}];
  attribute float aT;
  attribute float aTool;
  varying float vT; varying float vAct; varying float vOk; varying float vErr; varying float vHot; varying float vDim;
  ${DEPTH_GLSL}
  void main() {
    int i = int(aTool + 0.5);
    vec4 mv = modelViewMatrix * vec4(breathe(position), 1.0);
    vT = aT; vAct = uAct[i]; vOk = uOk[i]; vErr = uErr[i]; vHot = uHot[i]; vDim = uDim[i] * depthFade(mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const lineFragment = /* glsl */ `
  uniform float uTime;
  uniform vec3 uGold;
  varying float vT; varying float vAct; varying float vOk; varying float vErr; varying float vHot; varying float vDim;
  void main() {
    float f = fract(vT * 1.5 - uTime * 1.3);
    float spark = exp(-pow((f - 0.5) * 10.0, 2.0)) * vAct;
    vec3 c = mix(uGold, vec3(0.4, 1.0, 0.6), vOk * 0.85);
    c = mix(c, vec3(1.0, 0.3, 0.35), vErr * 0.9);
    float a = 0.16 + vHot * 0.35 + vAct * 0.45 + spark * 1.2 + (vOk + vErr) * 0.5;
    gl_FragColor = vec4(c * (1.0 + spark) * vDim, a * (1.0 - vT * 0.25) * vDim);
  }
`;
const pointVertex = /* glsl */ `
  ${BREATHE_GLSL}
  uniform float uScale;
  uniform float uAct[${MAX}];
  uniform float uOk[${MAX}];
  uniform float uErr[${MAX}];
  uniform float uHot[${MAX}];
  uniform float uDim[${MAX}];
  attribute float aTool;
  attribute float aUsed;
  varying vec3 vColor; varying float vA;
  ${DEPTH_GLSL}
  void main() {
    int i = int(aTool + 0.5);
    vec4 mv = modelViewMatrix * vec4(breathe(position), 1.0);
    gl_Position = projectionMatrix * mv;
    vec3 c = mix(vec3(1.0, 0.78, 0.42), vec3(0.75, 0.9, 1.0), 0.45);
    c = mix(c, vec3(0.4, 1.0, 0.6), uOk[i] * 0.9);
    c = mix(c, vec3(1.0, 0.3, 0.35), uErr[i] * 0.9);
    vColor = c;
    float pulse = 0.5 + 0.5 * sin(uTime * 6.0);
    vA = (0.35 + aUsed * 0.25 + uAct[i] * (0.9 + pulse * 0.4) + uHot[i] * 0.6 + uOk[i] + uErr[i]) * uDim[i];
    float fade = depthFade(mv.xyz);
    vColor *= uDim[i] * fade;
    vA *= fade;
    gl_PointSize = (0.34 + uAct[i] * 0.2 + uHot[i] * 0.16) * uScale / -mv.z * mix(0.65, 1.0, fade);
  }
`;
const pointFragment = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor; varying float vA;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    if (t.a < 0.01) discard;
    gl_FragColor = vec4(vColor * t.rgb * 1.5, t.a * min(1.0, vA));
  }
`;

const zeros = () => new Array(MAX).fill(0);

export function ToolNodes() {
  const tools = useStore((s) => s.tools);
  const hoveredTool = useStore((s) => s.hoveredTool);
  const selectedAgent = useStore((s) => s.selected);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const hits = useRef<THREE.InstancedMesh>(null);
  const list = useMemo(() => tools.filter((t) => t.agent !== "core" && AGENT_MAP[t.agent]).slice(0, MAX), [tools]);
  const layout = useMemo(() => toolLayout(list, agentPos), [list]);
  const index = useMemo(() => new Map(list.map((t, i) => [toolKey(t.agent, t.tool), i])), [list]);

  const fx = useMemo(() => ({ uAct: { value: zeros() }, uOk: { value: zeros() }, uErr: { value: zeros() }, uHot: { value: zeros() }, uDim: { value: new Array(MAX).fill(1) } }), []);
  const lineUniforms = useMemo(() => ({ ...fx, uTime: { value: 0 }, uGold: { value: GOLD.clone() } }), [fx]);
  const pointUniforms = useMemo(() => ({ ...fx, uTime: { value: 0 }, uScale: { value: 1 }, uMap: { value: nodeSprite() } }), [fx]);

  const { lines, points } = useMemo(() => {
    const lp: number[] = [];
    const lt: number[] = [];
    const li: number[] = [];
    const pp: number[] = [];
    const pi: number[] = [];
    const pu: number[] = [];
    list.forEach((t, i) => {
      const L = layout.get(toolKey(t.agent, t.tool));
      if (!L) return;
      const pts = new THREE.QuadraticBezierCurve3(L.anchor, L.ctrl, L.pos).getPoints(10);
      for (let s = 0; s < pts.length - 1; s++) {
        lp.push(pts[s].x, pts[s].y, pts[s].z, pts[s + 1].x, pts[s + 1].y, pts[s + 1].z);
        lt.push(s / 10, (s + 1) / 10);
        li.push(i, i);
      }
      pp.push(L.pos.x, L.pos.y, L.pos.z);
      pi.push(i);
      pu.push(t.calls > 0 ? 1 : 0);
    });
    const lines = new THREE.BufferGeometry();
    lines.setAttribute("position", new THREE.Float32BufferAttribute(lp, 3));
    lines.setAttribute("aT", new THREE.Float32BufferAttribute(lt, 1));
    lines.setAttribute("aTool", new THREE.Float32BufferAttribute(li, 1));
    const points = new THREE.BufferGeometry();
    points.setAttribute("position", new THREE.Float32BufferAttribute(pp, 3));
    points.setAttribute("aTool", new THREE.Float32BufferAttribute(pi, 1));
    points.setAttribute("aUsed", new THREE.Float32BufferAttribute(pu, 1));
    return { lines, points };
  }, [list, layout]);

  // bosish hududlari (ko'rinmas) — joylashuv o'zgarganda yangilanadi
  useEffect(() => {
    const m = hits.current;
    if (!m) return;
    const o = new THREE.Object3D();
    list.forEach((t, i) => {
      const L = layout.get(toolKey(t.agent, t.tool));
      if (!L) return;
      o.position.copy(L.pos);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.count = list.length;
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [list, layout]);

  useFrame(({ clock }) => {
    const now = performance.now();
    lineUniforms.uTime.value = clock.elapsedTime;
    pointUniforms.uTime.value = clock.elapsedTime;
    pointUniforms.uScale.value = (size.height * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const sel = getState().selected;
    const health = getState().health;
    list.forEach((t, i) => {
      const v = toolVisual(t, now);
      // xizmati ishlamayapti (real tekshiruv) — doimiy qizil pulsatsiya; sozlanmagan — o'chiq
      const hs = (t.services ?? []).map((s) => health[s]?.state);
      const down = hs.includes("down") ? 0.55 + 0.25 * Math.sin(clock.elapsedTime * 3) : hs.includes("warn") ? 0.25 : 0;
      const off = hs.length > 0 && hs[0] === "off";
      fx.uAct.value[i] = off ? 0 : v.act;
      fx.uOk.value[i] = v.ok;
      fx.uErr.value[i] = Math.max(v.err, down);
      fx.uHot.value[i] = Math.max(v.hot, sel === t.agent || focus.agent === t.agent ? 0.45 * (focus.agent === t.agent ? focus.amount : 1) : 0);
      fx.uDim.value[i] = dimFor(t.agent);
    });
  });

  const keyOf = (e: ThreeEvent<PointerEvent | MouseEvent>) => (e.instanceId !== undefined && list[e.instanceId] ? toolKey(list[e.instanceId].agent, list[e.instanceId].tool) : null);

  const hovered = hoveredTool ? list[index.get(hoveredTool) ?? -1] : undefined;
  const hoveredPos = hoveredTool ? layout.get(hoveredTool)?.pos : undefined;
  // tanlangan agentning tool nomlari (yaqindan ko'rilganda) — boshqa paytda yozuv yo'q (ustma-ust tushmasin)
  // fokusdagi agent (ustiga kelingan, bosilgan yoki tool'i ustida) — tool nomlari kichik shriftda; "Nomlarni ko'rsatish" — hammasi
  const hoverAgent = useStore((s) => (s.hovered && s.hovered !== "core" ? s.hovered : s.hoveredTool ? s.hoveredTool.split(":")[0] : null));
  const showAll = useStore((s) => s.showLabels);
  const fa = hoverAgent ?? selectedAgent;
  const labelled = showAll ? list : fa ? list.filter((t) => t.agent === fa) : [];

  return (
    <group>
      <lineSegments geometry={lines} frustumCulled={false}>
        <shaderMaterial uniforms={lineUniforms} vertexShader={lineVertex} fragmentShader={lineFragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </lineSegments>
      <points geometry={points} frustumCulled={false}>
        <shaderMaterial uniforms={pointUniforms} vertexShader={pointVertex} fragmentShader={pointFragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </points>
      <instancedMesh
        ref={hits}
        args={[undefined, undefined, MAX]}
        onPointerMove={(e) => {
          e.stopPropagation();
          const k = keyOf(e);
          if (k && getState().hoveredTool !== k) setState({ hoveredTool: k });
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setState({ hoveredTool: null });
          document.body.style.cursor = "";
        }}
        onClick={(e) => {
          e.stopPropagation();
          const k = keyOf(e);
          if (k) setState({ selectedTool: k, selectedEvent: null, selectedLink: null, selectedNode: null });
        }}
      >
        <sphereGeometry args={[0.3, 8, 8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </instancedMesh>

      {labelled.map((t) => {
        const p = layout.get(toolKey(t.agent, t.tool))?.pos;
        if (!p) return null;
        const [x, y, z] = breatheJs(p.x, p.y, p.z, 0);
        return (
          <ToolLabel key={t.tool} pos={[x, y - 0.34, z]} label={t.label} />
        );
      })}

      {hovered && hoveredPos && <ToolTip t={hovered} pos={hoveredPos} />}
    </group>
  );
}

/** Tool nomi — faqat sayyoraning old tomonida */
function ToolLabel({ pos, label }: { pos: [number, number, number]; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  useFrame(({ camera }) => setLabelVisible(el.current, frontness(pos, camera) > FRONT_LABEL));
  return (
    <Html ref={el} center position={pos} style={{ pointerEvents: "none" }} zIndexRange={[18, 0]}>
      <div className="tool-label">{label}</div>
    </Html>
  );
}

function ToolTip({ t, pos }: { t: ToolInfo; pos: THREE.Vector3 }) {
  return (
    <Html center position={[pos.x, pos.y + 0.9, pos.z]} style={{ pointerEvents: "none" }} zIndexRange={[30, 0]}>
      <div className="agent-tip tool">
        <b>{t.label}</b>
        <span className={`st ${t.running ? "st-working" : t.errors && t.last_error ? "st-idle" : "st-idle"}`}>{t.running ? "ishlayapti" : t.calls ? "tayyor" : "ishlatilmagan"}</span>
        <small className="task">{t.desc}</small>
        <ToolHealthLine t={t} />
        <small>
          {AGENT_MAP[t.agent].name} · {t.calls} chaqiruv{t.errors ? ` · ${t.errors} xato` : ""}
        </small>
        {t.last_at && <small>Oxirgi: {timeAgo(t.last_at)}</small>}
      </div>
    </Html>
  );
}

const HS_UZ: Record<string, string> = { ok: "ulangan", warn: "diqqat", down: "ISHLAMAYAPTI", off: "sozlanmagan" };
function ToolHealthLine({ t }: { t: ToolInfo }) {
  const health = useStore((s) => s.health);
  const labels = useStore((s) => s.healthLabels);
  if (!t.services?.length) return null;
  return (
    <small className="hline">
      {t.services.map((s) => (
        <span key={s} className={`hs hs-${health[s]?.state ?? "unk"}`}>
          {labels[s] ?? s}: {health[s] ? HS_UZ[health[s].state] : "tekshirilmoqda"}
        </span>
      ))}
    </small>
  );
}
