/** GLSL shaderlar: yulduz porlashi, fon yulduzlari, neyron chang, oqayotgan aloqa iplari. */

export const glowVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** Yulduz: issiq markaz + halo + 4/8 nurli "spike" (rasmdagi kabi). */
export const glowFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uRays;
  uniform float uSeed;
  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p);
    if (d > 1.0) discard;
    float ang = atan(p.y, p.x) + uTime * 0.05 + uSeed;

    float core = exp(-d * d * 60.0);
    float inner = exp(-d * 9.0) * 0.9;
    float halo = exp(-d * 3.2) * 0.35;

    float r1 = pow(max(0.0, cos(ang * 2.0)), 90.0) * exp(-d * 2.4);
    float r2 = pow(max(0.0, cos(ang * 2.0 + 1.5708)), 90.0) * exp(-d * 2.4);
    float r3 = pow(max(0.0, cos(ang * 4.0 + 0.785)), 140.0) * exp(-d * 4.5) * 0.5;
    float rays = (r1 + r2 + r3) * uRays;

    float edge = 1.0 - smoothstep(0.75, 1.0, d);
    float a = (core + inner + halo + rays) * uIntensity * edge;
    vec3 col = mix(uColor, vec3(1.0), clamp(core * 1.4 + inner * 0.35, 0.0, 1.0));
    gl_FragColor = vec4(col * a, a);
  }
`;

/** Fon yulduzlari: miltillash va turli o'lcham. */
export const starsVertex = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vTw;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vTw = 0.55 + 0.45 * sin(uTime * (0.6 + aPhase) + aPhase * 30.0);
    vColor = aColor;
    gl_PointSize = aSize * uPixelRatio * (220.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;

export const starsFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vTw;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;
    float a = (exp(-d * d * 10.0) + exp(-d * 4.0) * 0.25) * vTw;
    gl_FragColor = vec4(vColor * a, a);
  }
`;

/** Neyron chang nuqtalari (agentlar atrofidagi to'r). */
export const dustVertex = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aPhase;
  uniform float uTime;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vA;
  void main() {
    vec3 p = position;
    p += 0.06 * vec3(sin(uTime * 0.4 + aPhase * 7.0), cos(uTime * 0.35 + aPhase * 5.0), sin(uTime * 0.3 + aPhase * 3.0));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vA = 0.6 + 0.4 * sin(uTime * 1.3 + aPhase * 20.0);
    vColor = aColor;
    gl_PointSize = aSize * uPixelRatio * (160.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;

export const dustFragment = starsFragment.replaceAll("vTw", "vA");

/** Aloqa ipi: oqayotgan yorug'lik (ma'lumot oqimi), ikki agent rangi orasida gradient. */
export const linkVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const linkFragment = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uTime;
  uniform float uActive;
  uniform float uBase;
  varying vec2 vUv;
  void main() {
    float t = vUv.x;
    float flow = pow(fract(t * 3.0 - uTime * (0.25 + uActive * 0.6)), 6.0);
    float ends = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.92, t);
    float a = (uBase + flow * (0.35 + uActive * 1.2) + uActive * 0.25) * ends;
    vec3 col = mix(uColorA, uColorB, t);
    gl_FragColor = vec4(col * a, a);
  }
`;
