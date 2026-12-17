/**
 * Neural Universe shaderlari. Barchasida bir xil LOD qoidasi: lvl darajadagi detal
 * kamera unga yetarlicha yaqin kelgandagina ochiladi (L = 60·0.6^lvl).
 */

const LOD = /* glsl */ `
uniform float uTime;
uniform float uGrow;
uniform float uLod;
uniform float uDim;
uniform float uOn[20];
uniform float uBorn[20];
uniform float uAct[20];
float lenAt(float lvl) { return 60.0 * pow(0.6, lvl); }
/** uzoqlashganda mayda daraja so'nadi */
float lodVis(float lvl, float d) {
  float L = lenAt(lvl) * uLod;
  return 1.0 - smoothstep(L * 9.0, L * 16.0, d);
}
/** trunk holati: agent bormi, yaqinda tug'ildimi (o'sish), faolmi */
float trunkGrow(float trunk, float path) {
  int ti = int(trunk + 0.5);
  float born = uBorn[ti];
  float g = step(path, uGrow);
  if (born > 0.0) g *= smoothstep(path - 4.0, path, (uTime - born) * 45.0);
  return g;
}
`;

export const linesVert = /* glsl */ `
${LOD}
attribute vec3 aCol;
attribute float aLvl;
attribute float aPath;
attribute float aSeed;
attribute float aTrunk;
varying vec3 vCol;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = -mv.z;
  int ti = int(aTrunk + 0.5);
  float on = uOn[ti];
  float act = uAct[ti];
  // chiziq bo'ylab yorug'lik impulsi (yadrodan tashqariga)
  float ph = fract(aPath / 48.0 - uTime * (0.10 + 0.22 * act) + aSeed * 0.35);
  float pulse = pow(max(0.0, 1.0 - abs(ph - 0.5) * 12.0), 3.0);
  vA = lodVis(aLvl, d) * trunkGrow(aTrunk, aPath) * (0.24 + 0.62 * on) * (1.0 - aLvl * 0.06) * uDim;
  vA *= smoothstep(0.05, 0.8, d);
  vCol = aCol * (1.0 + pulse * (1.4 + 2.2 * on));
  gl_Position = projectionMatrix * mv;
}`;

export const linesFrag = /* glsl */ `
varying vec3 vCol;
varying float vA;
void main() {
  if (vA < 0.004) discard;
  gl_FragColor = vec4(vCol * vA, 1.0);
}`;

/** Nuqtalar (tola porlashi, tugunlar, klasterlar): mode 0 — tola, 1 — tugun, 2 — klaster */
export const pointsVert = /* glsl */ `
${LOD}
uniform float uScale;
uniform float uMode;
attribute vec3 aCol;
attribute float aLvl;
attribute float aSize;
attribute float aPath;
attribute float aTrunk;
varying vec3 vCol;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(-mv.z, 0.01);
  int ti = int(aTrunk + 0.5);
  float on = uOn[ti];
  float L = lenAt(aLvl);
  float a;
  float size = aSize;
  if (uMode < 0.5) {
    // tola porlashi: yaqinlashganda yo'qoladi — ingichka tolalar ochiladi
    a = lodVis(aLvl, d) * smoothstep(L * 0.12, L * 0.7, d) * (0.18 + 0.32 * on);
    a *= trunkGrow(aTrunk, aPath);
  } else if (uMode < 1.5) {
    // tugun: yaqinda aniqlashadi, sekin miltillaydi
    float tw = 0.75 + 0.25 * sin(uTime * (1.2 + fract(aPath) * 2.0) + aPath);
    a = lodVis(aLvl + 0.6, d) * (0.45 + 0.55 * on) * tw;
    a *= trunkGrow(aTrunk, aPath);
    size *= 1.0 + 0.6 * on;
  } else {
    // klaster: uzoqdan bitta yorqin nuqta; yaqinlashganda mayda tugunlarga ajraladi
    a = smoothstep(L * 4.0, L * 9.0, d) * (0.18 + 0.3 * on) * step(80.0, uGrow);
  }
  a *= uDim * smoothstep(0.1, 1.2, d);
  vA = a;
  vCol = aCol;
  gl_PointSize = clamp(size * uScale / d, 0.0, 90.0);
  gl_Position = projectionMatrix * mv;
}`;

export const pointsFrag = /* glsl */ `
varying vec3 vCol;
varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0 || vA < 0.004) discard;
  float core = exp(-r * r * 18.0);
  float halo = exp(-r * r * 3.5) * 0.55;
  gl_FragColor = vec4((vCol * halo + vec3(1.0) * core * 0.9) * vA, 1.0);
}`;

/** Tuman (nebula): juda katta, juda shaffof; ichiga kirganda yo'qoladi */
export const nebulaVert = /* glsl */ `
uniform float uScale;
uniform float uGrow;
uniform float uDim;
attribute vec3 aCol;
attribute float aSize;
varying vec3 vCol;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(-mv.z, 0.01);
  vA = 0.055 * smoothstep(aSize * 0.25, aSize * 1.1, d) * smoothstep(20.0, 120.0, uGrow) * uDim;
  vCol = aCol;
  gl_PointSize = clamp(aSize * uScale / d, 0.0, 420.0);
  gl_Position = projectionMatrix * mv;
}`;

export const nebulaFrag = /* glsl */ `
varying vec3 vCol;
varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;
  float a = pow(1.0 - r, 2.2);
  gl_FragColor = vec4(vCol * a * vA, 1.0);
}`;

/** Real tugunlar (agentlar va ARES ma'lumotlari): tug'ilganda kattalashib chaqnaydi */
export const realVert = /* glsl */ `
uniform float uTime;
uniform float uScale;
attribute vec3 aCol;
attribute float aSize;
attribute float aBorn;
attribute float aDim;
varying vec3 vCol;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(-mv.z, 0.01);
  float age = aBorn > 0.0 ? uTime - aBorn : 99.0;
  float birth = smoothstep(0.0, 0.8, age);
  float flash = 1.0 + 3.0 * exp(-age * 1.4);
  vA = birth * aDim * smoothstep(0.05, 0.6, d);
  vCol = aCol * flash;
  gl_PointSize = clamp(aSize * flash * uScale / d, 2.5 * aDim, 110.0);
  gl_Position = projectionMatrix * mv;
}`;

export const realFrag = pointsFrag;

/** Real bog'lanishlar (chiziq): vazn bo'yicha shaffoflik */
export const linkVert = /* glsl */ `
uniform float uTime;
attribute vec3 aCol;
attribute float aA;
attribute float aT;
varying vec3 vCol;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float flow = pow(max(0.0, 1.0 - abs(fract(aT - uTime * 0.35) - 0.5) * 8.0), 2.0);
  // kamera yonidan o'tgan chiziq ekranni kesib o'tmasin
  vA = aA * (0.55 + flow * 1.6) * smoothstep(2.0, 18.0, -mv.z);
  vCol = aCol;
  gl_Position = projectionMatrix * mv;
}`;

export const linkFrag = linesFrag;

/** Harakatlanuvchi energiya impulslari (real hodisalar) */
export const sparkVert = /* glsl */ `
uniform float uScale;
attribute vec3 aCol;
attribute float aSize;
attribute float aA;
varying vec3 vCol;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(-mv.z, 0.01);
  vA = aA;
  vCol = aCol * 2.2;
  gl_PointSize = clamp(aSize * uScale / d, 3.0 * step(0.01, aA), 70.0);
  gl_Position = projectionMatrix * mv;
}`;

export const sparkFrag = pointsFrag;
