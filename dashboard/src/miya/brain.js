/**
 * ARES MIYASI — egasi bergan «Agent miyasi» prototipi (miya, yurak, shaderlar o'zgartirilmagan).
 * ARES uchun qo'shilgani: namuna ma'lumot olib tashlandi, bir xil id yangilanadi (nusxa emas),
 * va 8-bo'lim — JONLI OQIM: kelgan ma'lumot fazodan bo'lagiga uchib kiradi, o'qilgan xotiradan nur yurakka oqadi.
 * Ma'lumot ulanishi: live.js. Geometriya: public/miya/models.js (build_models.py bilan yaratilgan).
 */
import '@fontsource/manrope/latin-400.css';
import '@fontsource/manrope/latin-600.css';
import '@fontsource/manrope/latin-700.css';
import '@fontsource/manrope/latin-ext-600.css';
import {coreScreen} from '../lib/coreScreen';
import {makeDevices} from './devices.js';
import * as T from 'three';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';

// Yangi sahnalar (galaktika…) hozircha faqat ?sahna=1 yoki Menyu → «Yangi ko'rinish» bilan. Tanlov shu qurilmada saqlanadi
const SAHNA=(()=>{const q=new URLSearchParams(location.search).get('sahna');try{return q??localStorage.getItem('sahna')??''}catch{return q??''}})(); // '1' — sahnalar, '2' — koinot joylashuvi (tasdiq kutyapti)
let SC=null; // scenes.js ulanganda
await window.MIYA_GEO; // geometriya (loader.ts) kelguncha kutadi
/* ───────── 1. SOZLAMALAR: boshqa loyihaga moslash uchun shu yerni o'zgartiring ───────── */
const REGIONS=[ // tartib miya bo'laklariga mos: peshona, tepa, chakka, ensa, miyacha
  {id:'chats', name:'Suhbatlar', off:[-.55,.22,0]},
  {id:'facts', name:'Bilimlar',  off:[.12,.6,0]},
  {id:'files', name:'Fayllar',   off:[-.12,-.42,0]},
  {id:'tasks', name:'Vazifalar', off:[.65,.12,0]},
  {id:'skills',name:'Ko‘nikmalar',off:[.42,-.42,0]}];
const THEMES=[ // 5 bo'lak, miya ustuni, yurak, fon
  ['#a6dcff','#74bcfb','#2f86ff','#2468f2','#62adff','#3f86ee','#4f9cff','#0f3f8c'],
  ['#ffe9d2','#ffc08a','#ff7a3c','#e8482a','#ffa45e','#d9683a','#ff5a4a','#5a1f1c'],
  ['#e9fff6','#9cf0d0','#22c79a','#0f9f8c','#6fe3bd','#2aa58a','#3fd6b0','#0d4a49']];
// t — yozuv, bpm — urish, k — urish kuchi, dim — umumiy yorug'lik, fib — tolalar, tau — o'tish silliqligi (soniya)
const STATES={idle:{t:'Kutmoqda',bpm:56,k:1,dim:1,fib:1},sleep:{t:'Uyquda',bpm:40,k:.7,dim:.55,fib:.6},thinking:{t:'O‘ylamoqda',bpm:118,k:1,dim:1,fib:1.25},
  approval:{t:'Ruxsat kutmoqda',bpm:44,k:1.1,dim:1,fib:.8,heart:'#ffc23a'},error:{t:'Xato',bpm:50,k:1.1,dim:1,fib:.28,heart:'#ff2a2a'},paused:{t:'To‘xtatilgan',bpm:20,k:.35,dim:.6,fib:.35}};
const SLEEP_AFTER=600; // 10 daqiqa
const PHONE=Math.min(innerWidth,innerHeight)<600, DOTS=PHONE?15000:32000, CALM=matchMedia('(prefers-reduced-motion:reduce)').matches;

const $=i=>document.getElementById(i), V3=(...a)=>new T.Vector3(...a), clamp=T.MathUtils.clamp, lerp=T.MathUtils.lerp;
const ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
let seed=7;const rnd=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};

/* ───────── 2. SAHNA ───────── */
const gl=new T.WebGLRenderer({canvas:$('c'),antialias:false,powerPreference:'high-performance'});
gl.toneMapping=T.NoToneMapping;
let dpr=Math.min(devicePixelRatio,PHONE?1.75:2);
const scene=new T.Scene(), cam=new T.PerspectiveCamera(38,1,.02,60);
const comp=new EffectComposer(gl), bloom=new UnrealBloomPass(new T.Vector2(256,256),.5,.6,.45);
comp.addPass(new RenderPass(scene,cam));comp.addPass(bloom);comp.addPass(new OutputPass());

const cols=THEMES[0].slice(0,7).map(c=>new T.Color(c));
const U={ // barcha shaderlar uchun umumiy qiymatlar
  uTime:{value:0},uPx:{value:1},uDpr:{value:1},uCol:{value:cols},uOff:{value:Array.from({length:7},()=>V3())},uHi:{value:new Array(7).fill(0)},
  uDimB:{value:1},uDimH:{value:1},uBeat:{value:0},uWaveR:{value:9},uWaveA:{value:0},uInside:{value:0},uA:{value:V3()},uB:{value:V3(.25,-1.0,.1)},uGrow:{value:0},uPulse:{value:0},uFib:{value:1},uBg:{value:new T.Color(THEMES[0][7])}};
const mat=(o,own={})=>new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,...o,uniforms:{...U,...own}});

const dec=(s,A)=>{const b=atob(s),u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return new A(u.buffer)};
function geo(m){
  const g=new T.BufferGeometry(),p=dec(m.pos,Int16Array),n=dec(m.nor,Int8Array);
  g.setAttribute('position',new T.BufferAttribute(Float32Array.from(p,v=>v/32767*m.scale),3));
  g.setAttribute('normal',new T.BufferAttribute(Float32Array.from(n,v=>v/127),3));
  g.setAttribute('shade',new T.BufferAttribute(Float32Array.from(dec(m.shade,Uint8Array),v=>v/255),1));
  g.setAttribute('part',new T.BufferAttribute(Float32Array.from(dec(m.part,Uint8Array)),1));
  g.setIndex(new T.BufferAttribute(dec(m.idx,Uint16Array),1));return g}
const gBrain=geo(BRAIN_MODELS.brain),gHeart=geo(BRAIN_MODELS.heart);

// Sirt: chetlari yonadigan shaffof qobiq
const MOVE=`uniform vec3 uOff[7];uniform float uBeat,uHeart;
 vec3 move(vec3 p,vec3 n,float part){int k=int(part+.5);
  if(uHeart>.5){float w=smoothstep(.75,-.2,p.y);p*=1.-.045*uBeat*w;p+=n*.03*uBeat*w;}
  return p+uOff[k];}`;
const SURF_V=`attribute float shade,part;varying vec3 vN,vV,vW;varying float vS,vP;${MOVE}
 void main(){vec3 p=move(position,normal,part);vec4 m=modelViewMatrix*vec4(p,1.);vN=normalMatrix*normal;vV=-m.xyz;vW=p;vS=shade;vP=part;gl_Position=projectionMatrix*m;}`;
const SURF_F=`uniform float uDimB,uDimH;uniform vec3 uCol[7];uniform float uHi[7],uSolid,uInside,uWaveR,uWaveA,uHeart,uBeat,uBack;varying vec3 vN,vV,vW;varying float vS,vP;
 void main(){vec3 V=normalize(vV),N=normalize(vN);float f=dot(N,V);if(uBack>.5)f=-f;f=clamp(f,0.,1.);int k=int(vP+.5);vec3 c=uCol[k];
  float rim=pow(1.-f,2.4),d=max(dot(N,normalize(vec3(-.55,.75,.5))),0.),crown=1.-smoothstep(.3,.75,vS);
  float fol=0.;if(int(vP+.5)==4){vec3 q=vW-vec3(.15,-.52,0.);fol=pow(.5+.5*sin((q.y*1.0-.32*length(q.xz))*78.),3.);}
  vec3 o=c*(.022+.10*d*(.3+.7*crown)+rim*.85+fol*(.05+.16*rim));
  o+=c*uHi[k]*(.12+.4*rim);
  if(uHeart<.5){float w=distance(vW,vec3(.2,-.8,0.))-uWaveR;o+=c*exp(-w*w*30.)*uWaveA*.3;}else o+=c*uBeat*(.05+.35*rim);
  o*=uHeart>.5?uDimH:uDimB;float near=smoothstep(.12,.8,length(vV));
  if(uBack>.5){gl_FragColor=vec4(c*(.004+rim*.05)*uSolid*uInside,1.);return;}
  gl_FragColor=vec4(o,.93*uSolid*near);}`;
function body(g,heart){
  const own={uHeart:{value:heart},uSolid:{value:0},uBack:{value:0}},grp=new T.Group();
  const pre=new T.Mesh(g,mat({vertexShader:SURF_V,fragmentShader:'void main(){gl_FragColor=vec4(0.);}',colorWrite:false,depthWrite:true,blending:T.NoBlending,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:2},own));
  const sh=new T.Mesh(g,mat({vertexShader:SURF_V,fragmentShader:SURF_F,blending:T.NormalBlending},own));
  const bk=new T.Mesh(g,mat({vertexShader:SURF_V,fragmentShader:SURF_F,side:T.BackSide},{...own,uBack:{value:1}}));
  pre.renderOrder=1;sh.renderOrder=2;bk.renderOrder=2;[pre,sh,bk].forEach(m=>{m.frustumCulled=false;grp.add(m)});scene.add(grp);
  return{grp,pre,sh,bk,own}}
const brain=body(gBrain,0),heart=body(gHeart,1);

// Nuqtalar: sirt bo'ylab tasodifiy sochiladi
function sampler(g){
  const p=g.attributes.position.array,n=g.attributes.normal.array,a=g.attributes.part.array,s=g.attributes.shade.array,ix=g.index.array,cum=[],A=V3(),B=V3(),C=V3();let t=0;
  for(let i=0;i<ix.length;i+=3){A.fromArray(p,ix[i]*3);B.fromArray(p,ix[i+1]*3).sub(A);C.fromArray(p,ix[i+2]*3).sub(A);
    const deep=(s[ix[i]]+s[ix[i+1]]+s[ix[i+2]])/3;cum.push(t+=B.cross(C).length()*(a[ix[i]]==5?.12:a[ix[i]]==4?.8:1.25-deep))}
  return()=>{let r=rnd()*t,l=0,h=cum.length-1;while(l<h){const m=l+h>>1;cum[m]<r?l=m+1:h=m}
    let u=rnd(),v=rnd();if(u+v>1){u=1-u;v=1-v}const w=1-u-v,i=l*3,j=[ix[i]*3,ix[i+1]*3,ix[i+2]*3];
    const at=(q,k)=>q[j[0]+k]*w+q[j[1]+k]*u+q[j[2]+k]*v;
    return{p:[at(p,0),at(p,1),at(p,2)],n:[at(n,0),at(n,1),at(n,2)],part:a[ix[i]]}}}
const DOT_V=`uniform float uDimB,uDimH;attribute vec3 nrm,rd;attribute float part,size,hot;uniform float uTime,uPx,uForm,uSolid,uInside,uWaveR,uWaveA,uSpread,uBig;uniform float uHi[7];uniform vec3 uCol[7];varying vec3 vC;${MOVE}
 void main(){float e=clamp(uForm*1.55-rd.y*.55,0.,1.);e=e*e*(3.-2.*e);
  float a=rd.x*6.283+(1.-e)*(1.6+uTime*.12),r=mix(1.2,5.2,rd.z);
  vec3 sc=vec3(cos(a)*r,(rd.y-.5)*(.5+r*.55)+sin(a*3.)*.15,sin(a)*r)*uSpread;
  vec3 q=move(position,nrm,part)+nrm*.006;vec3 p=mix(sc,q,e);vec4 m=modelViewMatrix*vec4(p,1.);
  float f=dot(normalize(normalMatrix*nrm),normalize(-m.xyz)),solid=uSolid*(1.-uInside);
  float vis=mix(1.,smoothstep(-.05,.2,f),solid);
  float tw=.65+.35*sin(uTime*(1.+rd.z*2.)+rd.x*40.);
  float w=distance(position,vec3(.2,-.8,0.))-uWaveR,wave=uHeart>.5?uBeat*.8:exp(-w*w*30.)*uWaveA;
  float h=hot<0.?0.:exp(-max(uTime-hot,0.)*.75)*step(hot,uTime);int k=int(part+.5);
  float dist=max(-m.z,.05);
  gl_PointSize=clamp(size*(1.+h*1.6+wave*.35)*uPx/dist*mix(1.,.6,uInside),1.,uPx*.05);
  vC=mix(uCol[k],vec3(1.),uBig>.5?.65:.28)*vis*tw*(uBig>.5?1.9:1.25)*(1.+wave*1.3+uHi[k]*.9+h*3.)*smoothstep(.04,.3,dist)*mix(.55,1.,e)*mix(1.,.36,uInside)*(uHeart>.5?uDimH:uDimB);
  gl_Position=projectionMatrix*m;}`;
const DOT_F=`varying vec3 vC;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;float a=exp(-d*d*4.5)-.011;gl_FragColor=vec4(vC*a,1.);}`;
function dots(list,own,big,parent,spread=1){
  const g=new T.BufferGeometry(),N=list.length,f=(k,s,fn)=>{const a=new Float32Array(N*s);list.forEach((d,i)=>{const v=fn(d,i);s==1?a[i]=v:a.set(v,i*s)});g.setAttribute(k,new T.BufferAttribute(a,s))};
  f('position',3,d=>d.p);f('nrm',3,d=>d.n);f('rd',3,()=>[rnd(),rnd(),rnd()]);f('part',1,d=>d.part);f('size',1,d=>d.s??(.012+.016*rnd()**3));f('hot',1,()=>-1);
  const m=new T.Points(g,mat({vertexShader:DOT_V,fragmentShader:DOT_F},{...own,uForm:{value:0},uSpread:{value:spread},uBig:{value:big}}));
  m.frustumCulled=false;m.renderOrder=3;parent.add(m);return m}
const sB=sampler(gBrain),sH=sampler(gHeart);
const dBrain=dots(Array.from({length:DOTS},sB),brain.own,0,brain.grp);
const dHeart=dots(Array.from({length:DOTS*.17|0},()=>{const d=sH();d.s=.007+.009*rnd()**2;return d}),heart.own,0,heart.grp,.32);

// Toj tomirlar
{const pos=[],pt=[];for(const l of BRAIN_MODELS.heart.vessels)for(let i=0;i+5<l.length;i+=3){pos.push(...l.slice(i,i+6));
  for(let k=0;k<(PHONE?3:5);k++){const u=rnd();pt.push({p:[0,1,2].map(j=>lerp(l[i+j],l[i+3+j],u)+(rnd()-.5)*.018),n:[0,0,Math.sign(l[i+2])||1],part:6,s:.009+.007*rnd()})}}
 heart.ves=dots(pt,heart.own,1,heart.grp,.32)}

// Yurakdan miyaga boradigan tolalar
const BEZ=`attribute vec3 o1,o2;attribute float t,ph;uniform vec3 uA,uB,uCol[7];uniform float uTime,uGrow,uPulse,uInside,uFib;varying vec3 vC;
 vec3 bez(float s){vec3 a=uA+o1*.05,d=uB+o2*.05,L=d-a;vec3 b=a+vec3(L.x*.42,-.10,.12)+o1*.17,c=d+vec3(-L.x*.10,-.62,.10)+o2*.17;float r=1.-s;return r*r*r*a+3.*r*r*s*b+3.*r*s*s*c+s*s*s*d;}`;
const fib=[];{const N=PHONE?46:64,S=56,o1=[],o2=[],t=[],ph=[];
 for(let i=0;i<N;i++){const r=()=>{const v=V3(rnd()-.5,rnd()-.5,rnd()-.5).multiplyScalar(2);return i<N*.85?v.multiplyScalar(.6).toArray():v.toArray()},a=r(),b=r(),p=rnd();
  for(let s=0;s<S;s++)for(const k of[s,s+1]){o1.push(...a);o2.push(...b);t.push(k/S);ph.push(p)}}
 const mk=(o1,o2,t,ph)=>{const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(new Float32Array(t.length*3),3));
  g.setAttribute('o1',new T.Float32BufferAttribute(o1,3));g.setAttribute('o2',new T.Float32BufferAttribute(o2,3));g.setAttribute('t',new T.Float32BufferAttribute(t,1));g.setAttribute('ph',new T.Float32BufferAttribute(ph,1));return g};
 fib.push(new T.LineSegments(mk(o1,o2,t,ph),mat({vertexShader:BEZ+`void main(){vec4 m=modelViewMatrix*vec4(bez(t),1.);float d=t-uPulse+ph*.08;
   vC=mix(uCol[5],vec3(.6,.84,1.),.45)*(.2+.8*ph)*(.20+.75*exp(-d*d*60.))*(1.+1.2*exp(-t*9.))*step(t,uGrow)*uFib;gl_Position=projectionMatrix*m;}`,fragmentShader:'varying vec3 vC;void main(){gl_FragColor=vec4(vC,1.);}'})));
 const M=PHONE?500:900,q=[[],[],[],[]];for(let i=0;i<M;i++){for(const a of[q[0],q[1]])a.push(...[0,0,0].map(()=>(rnd()-.5)*1.5));q[2].push(rnd());q[3].push(rnd())}
 fib.push(new T.Points(mk(...q),mat({vertexShader:BEZ+`uniform float uPx;void main(){float s=fract(t+uTime*(.10+.12*ph));vec4 m=modelViewMatrix*vec4(bez(s),1.);float d=s-uPulse;
   vC=vec3(.55,.82,1.)*(.28+.8*exp(-d*d*60.))*step(s,uGrow)*uFib;gl_PointSize=clamp((.010+.012*ph)*uPx/-m.z,1.,uPx*.03);gl_Position=projectionMatrix*m;}`,fragmentShader:DOT_F})));
 fib.forEach(m=>{m.frustumCulled=false;m.renderOrder=3;scene.add(m)})}

// Miya ichidagi neyron yulduzlar (ichkariga kirganda ko'rinadi)
{const pos=[],k=[],u=[];for(let h=0;h<13;h++){const s=sB(),c=V3(...s.p).multiplyScalar(.35+.4*rnd());for(let i=0;i<(PHONE?46:80);i++){const e=sB();if(V3(...e.p).distanceTo(c)>1.25)continue;
   pos.push(...c.toArray(),...e.p);k.push(e.part,e.part);u.push(0,1)}}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('part',new T.Float32BufferAttribute(k,1));g.setAttribute('t',new T.Float32BufferAttribute(u,1));
 const m=new T.LineSegments(g,mat({vertexShader:`attribute float part,t;uniform vec3 uCol[7];uniform float uInside;varying vec3 vC;varying float vT,vK;void main(){vT=t;vK=fract(position.x*7.);vC=uCol[int(part+.5)]*uInside;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`uniform float uTime;varying vec3 vC;varying float vT,vK;void main(){float p=fract(uTime*.35+vK)-vT;gl_FragColor=vec4(vC*(.035+.16*exp(-vT*6.)+.6*exp(-p*p*200.)),1.);}`}));
 m.frustumCulled=false;m.renderOrder=3;scene.add(m);var net=m}

// Fon: tuman va uzoq yulduzlar
{const W=512,H=256,c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d'),im=x.createImageData(W,H);
 const h3=(a,b,c)=>{let n=Math.imul(a,374761393)+Math.imul(b,668265263)+Math.imul(c,2147483647-1e6)|0;n=Math.imul(n^n>>>13,1274126177);return((n^n>>>16)>>>0)/4294967296};
 const ns=(X,Y,Z)=>{const a=Math.floor(X),b=Math.floor(Y),d=Math.floor(Z),s=t=>t*t*(3-2*t),u=s(X-a),v=s(Y-b),w=s(Z-d),L=lerp;
  return L(L(L(h3(a,b,d),h3(a+1,b,d),u),L(h3(a,b+1,d),h3(a+1,b+1,d),u),v),L(L(h3(a,b,d+1),h3(a+1,b,d+1),u),L(h3(a,b+1,d+1),h3(a+1,b+1,d+1),u),v),w)};
 for(let j=0;j<H;j++)for(let i=0;i<W;i++){const p=i/W*6.28318,t=j/H*3.14159,X=Math.sin(t)*Math.cos(p),Y=Math.cos(t),Z=Math.sin(t)*Math.sin(p);let s=0,a=.5,f=1.7;for(let o=0;o<5;o++){s+=a*ns(X*f+9,Y*f*1.3+4,Z*f+7);f*=2.1;a*=.5}
  const v=clamp((s-.42)*3.2,0,1)**1.4*255,k=(j*W+i)*4;im.data[k]=im.data[k+1]=im.data[k+2]=v+rnd();im.data[k+3]=255}
 x.putImageData(im,0,0);const tx=new T.CanvasTexture(c);tx.wrapS=T.RepeatWrapping;
 const s=new T.Mesh(new T.SphereGeometry(30,48,24),mat({side:T.BackSide,transparent:false,blending:T.NoBlending,vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:'uniform sampler2D tx;uniform vec3 uBg;uniform float uTime;varying vec2 v;void main(){float a=texture2D(tx,v+vec2(uTime*.0012,0.)).r;float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9,78.2)))*43758.5)/300.;gl_FragColor=vec4(uBg*(a*.62+.012)+n*uBg,1.);}'},{tx:{value:tx}}));
 s.renderOrder=0;scene.add(s);
 const st=[];for(let i=0;i<900;i++){const v=V3(rnd()-.5,(rnd()-.5)*.7,rnd()-.5).normalize().multiplyScalar(6+rnd()*12);st.push(...v.toArray())}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(st,3));
 const pm=new T.Points(g,mat({vertexShader:'uniform float uPx;uniform vec3 uCol[7];varying vec3 vC;void main(){vec4 m=modelViewMatrix*vec4(position,1.);vC=uCol[1]*.35;gl_PointSize=max(1.,.022*uPx/-m.z);gl_Position=projectionMatrix*m;}',fragmentShader:DOT_F}));pm.renderOrder=1;scene.add(pm)}

/* ───────── 3. XOTIRALAR ───────── */
const CAP=700,slots=REGIONS.map(()=>[]);{let g=0;while(slots.some(s=>s.length<CAP)&&g++<4e5){const d=sB();if(d.part<5&&slots[d.part].length<CAP)slots[d.part].push(d)}}
// yorliqlar tomoshabinga qaragan tomonda ko'proq bo'lsin
const flat=slots.flat();flat.forEach(d=>d.s=0);
const dMem=dots(flat,brain.own,1,brain.grp),aSize=dMem.geometry.attributes.size,aHot=dMem.geometry.attributes.hot;
const byId=new Map(),bySlot=new Map(),held=new Set();let mem=[],used=REGIONS.map(()=>0),nextId=1;
const sizeOf=m=>.024+.03*clamp(m.weight??.3,0,1);
const fill=(o,m)=>Object.assign(o,{title:String(m.title??'Nomsiz'),text:String(m.text??''),date:m.date??new Date().toISOString(),weight:m.weight??.3});
function addMemory(m,quiet){
  const r=Math.max(0,REGIONS.findIndex(q=>q.id===m.region)),same=m.id!=null&&byId.get(m.id);
  let o;
  if(same&&same.r===r){o=fill(same,m)}
  else{
    if(same)drop(same);
    const k=used[r]++;o=fill({id:m.id??'m'+nextId++,region:REGIONS[r].id,r,slot:r*CAP+k%CAP},m);
    const old=bySlot.get(o.slot);if(old)drop(old);
    mem.push(o);byId.set(o.id,o);bySlot.set(o.slot,o)}
  if(quiet)aSize.setX(o.slot,sizeOf(o));
  else{ // nur yetib borganda nuqta paydo bo'ladi va yonadi
    const wait=same?.35:settle(o.slot,r);at(wait,()=>{if(bySlot.get(o.slot)!==o)return;aSize.setX(o.slot,sizeOf(o));aSize.needsUpdate=true;recall([o.id],true)});counts()}
  aSize.needsUpdate=true;return o.id}
function drop(o){held.delete(o);mem.splice(mem.indexOf(o),1);byId.delete(o.id);if(bySlot.get(o.slot)===o){bySlot.delete(o.slot);aSize.setX(o.slot,0)}}
function setMemories(list){mem=[];byId.clear();bySlot.clear();used.fill(0);for(let i=0;i<aSize.count;i++){aSize.setX(i,0);aHot.setX(i,-1)}list.forEach(m=>addMemory(m,true));aSize.needsUpdate=aHot.needsUpdate=true;counts();pickTags()}
/** XOTIRA QIDIRISH: bo'lak yorishadi, nuqtalar 0,08 s oraliq bilan yonadi, orasida ingichka chiziq. Javob tugaguncha yoniq turadi */
function recall(ids,still){let n=0,prev=null;for(const id of new Set(ids)){const m=byId.get(id);if(!m)continue;aHot.setX(m.slot,U.uTime.value+.08*n);hi[m.r]=1;
    if(!still){held.add(m);const p=slotAt(m.slot,m.r).clone();if(prev)wire(prev,p,.08*n);prev=p;if(n<3)read(m.slot,m.r,.08*n+.2)}n++}
  aHot.needsUpdate=true;return n}
/** O'SISHI: xotiralar qo'shilgan sanasi bo'yicha paydo bo'ladi (6 s) */
function grow(){const l=[...mem].sort((a,b)=>a.date<b.date?-1:1);if(!l.length)return 0;const g=grow.n=(grow.n||0)+1;l.forEach(m=>aSize.setX(m.slot,0));aSize.needsUpdate=true;
  l.forEach((m,i)=>at(.2+6*i/l.length,()=>{if(g!==grow.n||bySlot.get(m.slot)!==m)return;aSize.setX(m.slot,sizeOf(m));aHot.setX(m.slot,U.uTime.value);aSize.needsUpdate=aHot.needsUpdate=true}));return l.length}
const day=d=>{const x=new Date(d);return isNaN(x)?'':x.getDate()+'-'+['yan','fev','mar','apr','may','iyn','iyl','avg','sen','okt','noy','dek'][x.getMonth()]};

/* ───────── 4. KAMERA VA BOSHQARUV ───────── */
let devs=null;let D=8,phoneView=false;const base=V3(),view={yaw:0,pitch:.05,d:8,t:V3()},want={yaw:0,pitch:.05,d:8,t:V3()};
let swing=0,lastTouch=-1e9,film=null,now=0;
function layout(){
  const w=innerWidth,h=innerHeight;gl.setPixelRatio(dpr);gl.setSize(w,h,false);comp.setPixelRatio(dpr);comp.setSize(w,h);{const k=dpr>1.3?.6:1;bloom.setSize(w*dpr*k,h*dpr*k)}
  cam.aspect=w/h;const asp=w/h;phoneView=asp<.85;
  if(phoneView){heart.grp.position.set(-.72,-2.2,.3);heart.grp.scale.setScalar(.8)}else{heart.grp.position.set(-1.62,-1.42,.3);heart.grp.scale.setScalar(.68)}
  const tan=Math.tan(cam.fov*Math.PI/360);
  // sig'ishi kerak bo'lgan quti
  const bw=phoneView?3.15:4.1,bh=phoneView?5.6:3.7;
  D=Math.max(bh/2/tan,bw/2/tan/asp)+1;base.set(phoneView?0:-.22,phoneView?-.72:-.42,0);
  cam.updateProjectionMatrix();U.uPx.value=h*dpr/(2*tan);U.uDpr.value=dpr;devs?.layout();
  SC?.fit();
  heart.grp.updateMatrixWorld();U.uA.value.set(.34,.3,.1).applyMatrix4(heart.grp.matrixWorld);
  if(!film&&now-lastTouch>5){want.d=D;want.t.copy(base)}}
const touch=()=>{lastTouch=now;if(swing){swing=0;want.yaw=view.yaw;want.d=view.d}if(film){film=null;Object.assign(want,{yaw:view.yaw,pitch:view.pitch,d:view.d});want.t.copy(view.t);finishIntro()}};
const zoomBy=f=>{touch();want.d=clamp(want.d*f,SC?.on?D*.3:.12,D*1.6);if(!SC?.on&&want.d<1.8)want.t.lerp(V3(0,.1,0),.35);else if(want.d>D*.8)want.t.lerp(base,.25)};
const ptr=new Map();let moved=0,pin=null;const cv=$('c');
cv.addEventListener('pointerdown',e=>{cv.setPointerCapture(e.pointerId);ptr.set(e.pointerId,[e.clientX,e.clientY]);if(ptr.size==1)moved=0;pin=null});
cv.addEventListener('pointermove',e=>{const p=ptr.get(e.pointerId);if(!p)return;const dx=e.clientX-p[0],dy=e.clientY-p[1];moved+=Math.abs(dx)+Math.abs(dy);if(moved<5&&ptr.size==1)return;p[0]=e.clientX;p[1]=e.clientY;touch();
  if(ptr.size==1&&!(e.buttons&2)&&!e.shiftKey){want.yaw-=dx*.0065;want.pitch=clamp(want.pitch+dy*.0055,-1.35,1.35)}
  else if(ptr.size==1)pan(dx,dy);
  else{moved=99;const[a,b]=[...ptr.values()],l=Math.hypot(a[0]-b[0],a[1]-b[1]);if(pin)zoomBy(pin/l);pin=l;pan(dx/2,dy/2)}});
const pan=(dx,dy)=>{const k=view.d*.0011;want.t.add(V3(-dx*k,dy*k,0).applyQuaternion(cam.quaternion));want.t.clampLength(0,2.4)};
const up=e=>{const tap=ptr.size==1&&moved<8&&e.type=='pointerup';ptr.delete(e.pointerId);pin=null;if(tap)pick(e.clientX,e.clientY)};
cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);cv.addEventListener('contextmenu',e=>e.preventDefault());
cv.addEventListener('wheel',e=>{e.preventDefault();zoomBy(Math.exp(clamp(e.deltaY,-120,120)*.0016))},{passive:false});

const v1=V3(),v2=V3();
function screen(m){const d=flat[m.slot];v1.set(...d.p).add(U.uOff.value[m.r]);v2.copy(cam.position).sub(v1);const f=v2.dot(v3.set(...d.n))/v2.length();v1.project(cam);
  return{x:(v1.x+1)/2*innerWidth,y:(1-v1.y)/2*innerHeight,f:U.uInside.value>.5?1:f,ok:v1.z<1}}
const v3=V3();
const ray=new T.Raycaster(),v2d=new T.Vector2();
/** Bosilgan miya bo'lagi (0–4) yoki -1 */
function lobeAt(x,y){
  if(split>.5){let b=-1,bd=innerHeight*.16;REGIONS.forEach((_,i)=>{const o=mid[i];v1.copy(o).add(U.uOff.value[i]).project(cam);const d=Math.hypot((v1.x+1)/2*innerWidth-x,(1-v1.y)/2*innerHeight-y);if(d<bd){bd=d;b=i}});return b}
  ray.setFromCamera(v2d.set(x/innerWidth*2-1,1-y/innerHeight*2),cam);const h=ray.intersectObject(brain.sh,false)[0];if(!h)return-1;
  const k=Math.round(gBrain.attributes.part.getX(h.face.a));return k<5?k:-1}
const mid=REGIONS.map((_,i)=>{const c=V3(),l=slots[i];l.forEach(d=>c.add(v1.set(...d.p)));return c.multiplyScalar(1/Math.max(1,l.length))});
function pick(x,y){if(SC?.on||SC?.tap?.(x,y)){touch();return SC.pick(x,y)}let b=null,bd=PHONE?20:16;for(const m of mem){const s=screen(m),d=Math.hypot(s.x-x,s.y-y);if(s.ok&&s.f>.1&&d<bd){bd=d;b=m}}touch();
  if(b)return show(b);
  // yurak bosildi (miya orqasida emas) — boshqaruv paneli
  const c=v1.set(0,0,0).applyMatrix4(heart.grp.matrixWorld).project(cam),hx=(c.x+1)/2*innerWidth,hy=(1-c.y)/2*innerHeight,hr=Math.max(46,U.uPx.value/dpr*.62*heart.grp.scale.x/view.d);
  if(c.z<1&&U.uInside.value<.5&&Math.hypot(hx-x,hy-y)<hr){hideCard();return AgentBrain.onHeart?.()}
  const k=lobeAt(x,y);if(k<0)return hideCard();
  hi[k]=1;const l=mem.filter(m=>m.r===k).sort((a,b)=>a.date<b.date?1:-1);answer(REGIONS[k].name+': '+(l.length?l.length+' ta':'hali bo‘sh'),l,60)}

/* ───────── 5. INTERFEYS ───────── */
const el=(t,x,p)=>{const e=document.createElement(t);if(x!=null)e.textContent=x;p?.append(e);return e};
const hi=new Array(7).fill(0);let focus=-1;
REGIONS.forEach((r,i)=>{const b=el('button',null,$('regs'));b.setAttribute('aria-pressed','false');r.i=el('i',null,b);el('span',r.name,b);r.b=el('b','0',b);r.el=b;
  b.onclick=()=>{focus=focus==i?-1:i;REGIONS.forEach((q,k)=>q.el.setAttribute('aria-pressed',focus==k));touch();if(focus<0)goHome();else{const y=[-.55,.25,.05,.85,.7][i],p=[.1,.45,-.1,.1,-.2][i];want.yaw=y;want.pitch=p;want.d=D*.72;want.t.copy(base).multiplyScalar(.4)}}});
const counts=()=>REGIONS.forEach((r,i)=>r.b.textContent=mem.filter(m=>m.r==i).length);
function hideCard(){$('card').hidden=true}
// boshqa xotira ochiq turganda kelgan javob kutadi: karta yopilganda ko'rinadi
let ready=null;const closeCard=()=>{hideCard();if(ready){const f=ready;ready=null;f()}};$('x').onclick=closeCard;
const reply=(text,list)=>{if(!$('card').hidden&&$('card').dataset.id)ready=()=>answer(text,list);else{ready=null;answer(text,list)}};
function show(m){const b=$('cardb');$('card').dataset.id=m.id;b.replaceChildren();el('h2',m.title,b);el('p',m.text,b).style.whiteSpace='pre-line';el('small',REGIONS[m.r].name+', '+day(m.date),b);AgentBrain.onCard?.(m,b);$('card').hidden=false;recall([m.id],true)}
function answer(text,list,max=6){$('card').dataset.id='';const b=$('cardb');b.replaceChildren();if(text.length<90&&!text.includes('\n'))el('h2',text,b);else el('p',text,b).style.whiteSpace='pre-wrap';const u=el('ul',null,b);list.slice(0,max).forEach(m=>{const x=el('button',m.title,el('li',null,u));el('small',REGIONS[m.r].name+', '+day(m.date),x);x.onclick=()=>show(m)});$('card').hidden=false}
let state='idle',asking=0;
let lastWork=Date.now(),openedAt=Date.now();
/** Holat. Navbat: effektlar (nur, chaqnash) fx() orqali birin-ketin o'ynaydi; holatning o'zi darrov, lekin silliq o'tadi */
function setState(s,text,last){if(!STATES[s])return;if(last)lastWork=last;const was=state;
  if(s=='idle'&&Date.now()-Math.max(lastWork,openedAt)>SLEEP_AFTER*1000)s='sleep';
  state=s;$('stat').dataset.s=s;$('stat').lastChild.textContent=text||STATES[s].t;paint();if(s===was)return;
  if(s=='error'){beats=[0,.38,1.5];cut()} // ikki marta notekis uradi
  if(s=='idle'&&was=='thinking')held.clear()}
let theme=0;const goal=THEMES[0].map(c=>new T.Color(c));
function paint(){THEMES[theme].forEach((c,i)=>goal[i].set(c));if(STATES[state].heart)goal[6].set(STATES[state].heart);REGIONS.forEach((r,i)=>r.i.style.setProperty('--k',THEMES[theme][i]))}
$('color').onclick=()=>{theme=(theme+1)%THEMES.length;paint()};
let split=0;$('split').onclick=()=>{split=+!split;$('split').setAttribute('aria-pressed',!!split);touch();want.d=split?D*(phoneView?1.12:1.25):D;want.t.copy(base)};
$('zin').onclick=()=>zoomBy(.68);$('zout').onclick=()=>zoomBy(1.47);
function goHome(){touch();Object.assign(want,{yaw:0,pitch:.05,d:D});want.t.copy(base)}
$('home').onclick=()=>{focus=-1;REGIONS.forEach(q=>q.el.setAttribute('aria-pressed',false));if(split)$('split').click();goHome();lastTouch=-1e9};
$('film').onclick=()=>startFilm(true);
const norm=s=>s.toLowerCase().replace(/[‘’ʻʼ`']/g,"'");
$('ask').onsubmit=async e=>{e.preventDefault();const q=$('q').value.trim();if(!q)return;const my=++asking;$('q').blur();$('q').value='';answer('Bajaryapman: '+q,[]);
  try{let r;if(AgentBrain.onAsk)r=await AgentBrain.onAsk(q);
    else throw new Error('ulanmagan');
    const s=new Set(r?.ids||[]);if(my!==asking)return;if(r?.quiet)return hideCard();reply(r?.text||'Javob yo‘q',mem.filter(m=>s.has(m.id)));
  }catch(x){if(!x?.userText)console.error(x);if(my===asking)reply(x?.userText||'ARES javob bermadi. Birozdan keyin qayta so‘rang.',[]);}};

// Yorliqlar
const TAGS=[],nT=PHONE?4:8,svg=document.querySelector('#tags svg');for(let i=0;i<nT;i++){const d=el('div',null,$('tags')),ns='http://www.w3.org/2000/svg',L=svg.appendChild(document.createElementNS(ns,'line')),U_=svg.appendChild(document.createElementNS(ns,'line')),C=svg.appendChild(document.createElementNS(ns,'circle'));C.setAttribute('r',5);TAGS.push({d,L,U_,C,m:null,a:0,name:el('span'),sub:null})}
let tagAt=0,tagVis=false;
function pickTags(){tagAt=now;const w=innerWidth,h=innerHeight,ok=[];if(!mem.length)return TAGS.forEach(t=>t.m=null);
  for(const m of [...mem].sort((a,b)=>b.weight-a.weight)){const s=screen(m);if(!s.ok||s.f<.25||s.x<(PHONE?130:300)||s.x>w-(PHONE?130:190)||s.y<(PHONE?170:80)||s.y>h-(PHONE?240:130))continue;
    if(ok.some(o=>Math.abs(o.s.y-s.y)<46&&Math.abs(o.s.x-s.x)<260||o.m.r==m.r&&ok.filter(q=>q.m.r==m.r).length>1))continue;ok.push({m,s});if(ok.length==nT)break}
  TAGS.forEach((t,i)=>{const o=ok[i];t.m=o?.m||null;if(!o)return;t.left=o.s.x<w/2;t.d.className=t.left?'l':'';t.d.replaceChildren(document.createTextNode(REGIONS[o.m.r].name),document.createElement('br'));el('span',PHONE?day(o.m.date):day(o.m.date)+', '+o.m.title,t.d)})}
function drawTags(dt){const vis=!SC?.on&&intro>=1&&U.uInside.value<.1&&!split&&Math.abs(view.d-want.d)<D*.25;if(vis&&(now-tagAt>7||!tagVis))pickTags();tagVis=vis;const W=PHONE?118:190;
  for(const t of TAGS){let on=0,s;if(t.m){s=screen(t.m);on=vis&&s.ok&&s.f>.12&&s.x>0&&s.x<innerWidth?1:0}
    t.a=clamp(t.a+(on?dt:-dt)*3,0,1);const o=t.a;t.d.style.opacity=t.L.style.opacity=t.U_.style.opacity=t.C.style.opacity=o;if(!s||!o)continue;
    const g=t.left?-1:1,ex=clamp(s.x+g*22,t.left?W+6:6,t.left?innerWidth-6:innerWidth-W-6),ey=s.y+20,set=(l,a,b,c,d)=>{l.setAttribute('x1',a);l.setAttribute('y1',b);l.setAttribute('x2',c);l.setAttribute('y2',d)};
    set(t.L,s.x+g*3.5,s.y+3.5,ex,ey);set(t.U_,ex,ey,ex+g*W*.6,ey);t.C.setAttribute('cx',s.x);t.C.setAttribute('cy',s.y);
    t.d.style.transform=`translate(${t.left?ex-W:ex}px,${ey-19}px)`}}

/* ───────── 6. ANIMATSIYA ───────── */
let intro=0,beatT=9,beatNow=false;
// ichki holat (serverdan): yuklama → yurak tezligi, ishonch → miya yorqinligi
const mood={ishonch:60,yuklama:0},tint=new T.Color();
let bpm=56,kick=1,dim=1,shownDim=1,lum=.94,power=1,awake=false,beats=[],heldAt=0,hopAt=0,sleepAt=0;
/* Effektlar navbati: muhimi oldin (kichik son), bittasi tugagach keyingisi. Ko'payib ketsa eng ahamiyatsizi tashlanadi */
// kechiktirilgan ishlar kadr soatida yuradi: animatsiya to'xtasa, ular ham to'xtaydi
let timed=[];const at=(s,run)=>{const t=[now+s,run];timed.push(t);return t};
function runTimed(){if(!timed.length)return;const due=timed.filter(t=>t[0]<=now);if(due.length){timed=timed.filter(t=>t[0]>now);due.forEach(t=>t[1]())}}
let queue=[],busyTo=0;
function fx(rank,dur,run){if(CALM&&rank>1)dur=0;queue.push({rank,dur,run,n:fx.n=(fx.n||0)+1});queue.sort((a,b)=>a.rank-b.rank||a.n-b.n);if(queue.length>14)queue.pop()}
function runFx(){if(!awake||now<busyTo||!queue.length)return;const q=queue.shift();busyTo=now+q.dur;q.run()}
const cut=()=>{queue=queue.filter(q=>q.rank<2);busyTo=0}; // xato kelsa mayda effektlar kutmaydi
const KEYS=[ // kino: soniya, burilish, qiyalik, masofa (D ga nisbatan)
  [0,-1.5,.25,.06],[1.1,-1.1,.2,.12],[3.1,-.25,.08,.92],[6.2,.12,.04,1],[8.4,.3,.05,.62],[10.4,.75,.12,.055],[13.2,1.7,.2,.05],[15.6,.5,.12,.8],[18,0,.05,1]];
function startFilm(full){film={t:0,end:full?18:5,full};intro=0;split=0;$('split').setAttribute('aria-pressed',false);focus=-1;REGIONS.forEach(q=>q.el.setAttribute('aria-pressed',false));hideCard()}
function finishIntro(){intro=Math.max(intro,.999)}
function setIntro(t){ // t: soniya
  const f=ease(t/2.4);dBrain.material.uniforms.uForm.value=dMem.material.uniforms.uForm.value=f;brain.own.uSolid.value=ease((t-1.7)/1.1);
  const h=ease((t-2.4)/1.5);dHeart.material.uniforms.uForm.value=heart.ves.material.uniforms.uForm.value=h;heart.own.uSolid.value=ease((t-3.3)/.8);dHeart.visible=heart.ves.visible=t>2.2;U.uGrow.value=clamp((t-3.3)/1.2,0,1)*1.02}
let introT=0;
function frame(dt){
  now+=dt;U.uTime.value=now;
  introT=intro>=1?9:film?film.t:introT+dt*2.5;if(introT>=5)intro=1;setIntro(introT);SC?.before(dt);
  // yurak urishi: "lub-dub", keyin impuls tolalar bo'ylab miyaga ketadi
  const S=STATES[state],to=(a,b,t)=>a+(b-a)*(1-Math.exp(-dt/t));
  // tezlik: yuklama ko'paysa tinch paytda ham tezroq; 118 dan 56 ga 2 soniyada qaytadi, qolgan o'tishlar 0,4–1 s
  const goalBpm=S.bpm+(state=='idle'||state=='thinking'?mood.yuklama*.22:0);
  bpm=to(bpm,goalBpm,goalBpm<bpm&&state=='idle'?.55:.25);kick=to(kick,S.k,.25);dim=to(dim,S.dim,.28);U.uFib.value=to(U.uFib.value,S.fib,.28);lum=to(lum,.74+.34*mood.ishonch/100,.8);
  if(Math.abs(dim-shownDim)>.004){shownDim=dim;gl.domElement.style.opacity=dim.toFixed(3)}
  const alive=intro>=1||introT>4.3;if(alive&&!awake){awake=true;beatT=0;power=1.5} // birinchi urish
  beatT+=dt;let hit=false;
  if(beats.length){beats=beats.map(x=>x-dt);if(beats[0]<=0){beats.shift();hit=true}}else hit=beatT>60/bpm;
  if(hit||beatNow&&beatT>.3){beatT=0;power=beatNow?1.9:1;beatNow=false}
  if(!alive)beatT=9;
  const b=beatT,pk=(c,w)=>Math.exp(-(((b-c)/w)**2));U.uBeat.value=(pk(.09,.05)+.6*pk(.27,.06))*(CALM?.4:1)*kick*power;
  if(held.size&&state=='thinking'&&now-heldAt>.4){heldAt=now;for(const m of held)if(aHot.getX(m.slot)<=now)aHot.setX(m.slot,now);aHot.needsUpdate=true}
  if(state=='thinking'&&!CALM&&alive&&now-hopAt>.42){hopAt=now;hop()}
  if(state=='idle'&&now-sleepAt>5){sleepAt=now;if(Date.now()-Math.max(lastWork,openedAt)>SLEEP_AFTER*1000)setState('idle')}
  runTimed();runFx();
  U.uPulse.value=b<.08?-1:(b-.08)*2.1;const wv=b-.5;U.uWaveR.value=wv>0?wv*4.4:-9;U.uWaveA.value=wv>0?Math.exp(-wv*2.4):0;
  for(let i=0;i<7;i++){hi[i]=Math.max(0,hi[i]-dt*.45);const g=Math.max(hi[i]*.8,focus==i?1:0);U.uHi.value[i]+=(g-U.uHi.value[i])*Math.min(1,dt*5);cols[i].lerp(i<6?tint.copy(goal[i]).multiplyScalar(lum):goal[i],Math.min(1,dt*4));
    if(i<5)U.uOff.value[i].lerp(v1.set(...REGIONS[i].off).multiply(v2.set(phoneView?.42:1,phoneView?.85:1,1)).multiplyScalar(split),Math.min(1,dt*3.5))}
  U.uBg.value.lerp(goal[7],Math.min(1,dt*3));
  // kamera
  if(film){film.t+=dt;const t=Math.min(film.t,film.end)*(film.full?1:1.24);let i=0;while(i<KEYS.length-2&&t>KEYS[i+1][0])i++;const a=KEYS[i],c=KEYS[i+1],u=ease((t-a[0])/(c[0]-a[0]));
    view.yaw=lerp(a[1],c[1],u);view.pitch=lerp(a[2],c[2],u);view.d=D*Math.exp(lerp(Math.log(a[3]),Math.log(c[3]),u));view.t.copy(base).multiplyScalar(ease((view.d/D-.1)/.7));
    if(film.t>=film.end){film=null;Object.assign(want,{yaw:view.yaw,pitch:view.pitch,d:view.d});want.t.copy(view.t);swing=0}}
  else{let y=want.yaw,d=want.d;if(!CALM&&!SC&&now-lastTouch>7&&focus<0&&!split){swing+=dt;const k=Math.min(1,swing/4);y+=Math.sin(swing*.13)*.38*k;d*=1-(.5-.5*Math.cos(swing*.16))*(phoneView?.08:.22)*k}
    const s=1-Math.exp(-dt*6);view.yaw+=(y-view.yaw)*s;view.pitch+=(want.pitch-view.pitch)*s;view.d*=Math.pow(d/view.d,s);view.t.lerp(want.t,s)}
  const cp=Math.cos(view.pitch);cam.position.set(Math.sin(view.yaw)*cp,Math.sin(view.pitch),Math.cos(view.yaw)*cp).multiplyScalar(view.d).add(view.t);cam.lookAt(view.t);cam.updateMatrixWorld();
  const q=cam.position,r=Math.hypot(q.x/1.42,(q.y-.2)/.98,q.z/1.12),ins=SC?.on?0:1-ease((r-.82)/.3);U.uInside.value=ins;
  brain.pre.visible=brain.own.uSolid.value>.9&&ins<.35;brain.bk.visible=net.visible=ins>.01;brain.sh.visible=ins<.98;
  heart.pre.visible=heart.own.uSolid.value>.9;heart.bk.visible=false;
  SC?.after(dt);
  devs.frame(dt);comp.render(dt);drawTags(dt);
  // chat tolasi miyadan tushadi (ChatFiber)
  v1.set(0,.1,0).project(cam);coreScreen.x=(v1.x+1)/2*innerWidth;coreScreen.y=(1-v1.y)/2*innerHeight;coreScreen.visible=v1.z<1;coreScreen.scale=clamp(D/view.d,.5,2)*(phoneView?.8:1.5)}

/* ───────── 8. JONLI OQIM (ARES) ───────── */
// Bitta zarra: a → (b egri nuqta) → c yo'li bo'ylab t0 da chiqib, dur soniyada yetib boradi. Hamma oqim bitta geometriyada.
const FN=PHONE?1100:2600,FL={};
const flowPts=(()=>{const g=new T.BufferGeometry();
  for(const[k,s]of[['position',3],['fb',3],['fc',3],['fd',4],['fk',3]]){const at=new T.BufferAttribute(new Float32Array(FN*s),s);at.setUsage(T.DynamicDrawUsage);g.setAttribute(k,at);FL[k]=at}
  FL.fd.array.fill(-99);
  const m=new T.Points(g,mat({depthTest:false,vertexShader:`attribute vec3 fb,fc,fk;attribute vec4 fd;uniform float uTime,uPx,uInside;varying vec3 vC;
   void main(){float u=(uTime-fd.x)/max(fd.y,.01);if(u<=0.||u>=1.){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;vC=vec3(0.);return;}
    float e=u*u*(3.-2.*u),r=1.-e;vec3 p=r*r*position+2.*r*e*fb+e*e*fc;
    p+=.05*sin(6.283*u)*vec3(sin(fd.w*40.),cos(fd.w*57.),sin(fd.w*23.));
    vec4 v=modelViewMatrix*vec4(p,1.);float d=max(-v.z,.05);
    gl_PointSize=clamp(fd.z*uPx/d,1.5,uPx*.04);
    vC=fk*smoothstep(0.,.12,u)*(1.-smoothstep(.9,1.,u))*smoothstep(.1,.5,d)*mix(1.,.6,uInside);
    gl_Position=projectionMatrix*v;}`,fragmentShader:DOT_F}));
  m.frustumCulled=false;m.renderOrder=4;scene.add(m);return m})();
let fi=0;
const white=new T.Color('#ffffff'),fc=new T.Color();
function shoot(a,b,c,n,o){if(CALM)return; // n ta zarra: boshi yirik va yorqin, dumi mayda — kometa
  const s0=o.spread??.05,t=U.uTime.value+(o.delay??0);
  for(let i=0;i<n;i++){const k=fi++%FN,q=i/n,J=s=>(rnd()-.5)*s;
    FL.position.setXYZ(k,a.x+J(s0),a.y+J(s0),a.z+J(s0));FL.fb.setXYZ(k,b.x+J(s0*2.4),b.y+J(s0*2.4),b.z+J(s0*2.4));FL.fc.setXYZ(k,c.x+J(.02),c.y+J(.02),c.z+J(.02));
    FL.fd.setXYZW(k,t+q*(o.tail??.5),o.dur,(o.size??.062)*(1-q*.7)*(.75+rnd()*.5),rnd());
    fc.copy(o.color).lerp(white,.7*(1-q)).multiplyScalar(2.4-1.5*q);FL.fk.setXYZ(k,fc.r,fc.g,fc.b)}
  for(const k in FL)FL[k].needsUpdate=true}
const fp=V3(),fn=V3(),fq=V3(),fe=V3();
const slotAt=(slot,r)=>{const d=flat[slot];fn.set(...d.n);return fp.set(...d.p).add(U.uOff.value[r])};
/** KELISH: fazodan shu nuqtaga. Qaytaradi: necha soniyadan keyin yetadi */
function arrive(slot,r,n=PHONE?34:60){
  const c=slotAt(slot,r),side=fe.set(rnd()-.5,rnd()*.6-.1,rnd()-.2).applyQuaternion(cam.quaternion);
  fq.copy(fn).multiplyScalar(1.3).add(side.multiplyScalar(1.6)).normalize().multiplyScalar(phoneView?2.3:3.1);
  const a=fq.clone().add(c),b=c.clone().addScaledVector(fn,1.1).add(V3((rnd()-.5)*.9,(rnd()-.5)*.6,(rnd()-.5)*.9));
  shoot(a,b,c,n,{dur:1.7,tail:.55,spread:.09,color:cols[r]});return 1.75}
/** YANGI XOTIRA: yurakdan bitta zarra tola bo'ylab chiqib, o'z joyiga qo'nadi. Qaytaradi: qo'nguncha soniya */
function settle(slot,r){
  const h=U.uA.value,st=U.uB.value,m=st.clone().lerp(h,.5).add(V3(-.1,-.42,.12)),c=slotAt(slot,r).clone(),o={tail:.16,spread:.006,size:.085,color:cols[r]};
  if(CALM)return .1;
  shoot(h,m,st,7,{...o,dur:1});shoot(st,st.clone().lerp(c,.5).addScaledVector(fn,.5),c,7,{...o,dur:1,delay:.92});return 1.9}
/** XOTIRA O'CHDI: nuqta mayda zarralarga sochiladi */
function burst(slot,r){const a=slotAt(slot,r).clone();for(let i=0;i<(PHONE?14:26);i++){const d=V3(rnd()-.5,rnd()-.5,rnd()-.5).normalize().addScaledVector(fn,.6).multiplyScalar(.25+rnd()*.4);
  shoot(a,a.clone().addScaledVector(d,.7),a.clone().add(d),1,{dur:.7+rnd()*.5,tail:0,spread:.01,size:.03,color:cols[r]})}}
/** O'YLASH: bo'laklar orasidagi impuls */
function hop(){const a=rnd()*5|0,b=(a+1+(rnd()*4|0))%5,p=k=>v1.set(...slots[k][rnd()*CAP|0].p).add(U.uOff.value[k]).clone(),A=p(a),B=p(b);hi[b]=Math.max(hi[b],.35);
  shoot(A,A.clone().lerp(B,.5).multiplyScalar(.55),B,PHONE?8:14,{dur:.8,tail:.3,spread:.015,size:.036,color:cols[b]})}
// Topilgan xotiralar orasidagi ingichka chiziq
const WN=48,WL={};let wi=0;
{const g=new T.BufferGeometry();for(const[k,n]of[['position',3],['w',2]]){const at=new T.BufferAttribute(new Float32Array(WN*2*n),n);g.setAttribute(k,at);WL[k]=at}WL.w.array.fill(-99);
 const m=new T.LineSegments(g,mat({depthTest:false,vertexShader:`attribute vec2 w;uniform float uTime;uniform vec3 uCol[7];varying float vA,vT;void main(){float a=uTime-w.x;vT=w.y-smoothstep(0.,.25,a)*1.001;vA=step(0.,a)*exp(-a*.55);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:'varying float vA,vT;void main(){if(vT>0.)discard;gl_FragColor=vec4(vec3(.62,.84,1.)*vA*.75,1.);}'}));m.frustumCulled=false;m.renderOrder=4;scene.add(m)}
function wire(a,b,delay){const k=wi++%WN*2,t=U.uTime.value+delay;WL.position.setXYZ(k,a.x,a.y,a.z);WL.position.setXYZ(k+1,b.x,b.y,b.z);WL.w.setXY(k,t,0);WL.w.setXY(k+1,t,1);WL.position.needsUpdate=WL.w.needsUpdate=true}
/** BUYRUQ KELDI: bitta kuchli urish, impuls 0,5 s da tolalardan chiqib, peshona yonadi */
function command(){lastWork=Date.now();if(state=='sleep')setState('idle');fx(3,.9,()=>{beatNow=true;const h=U.uA.value,st=U.uB.value;shoot(h,st.clone().lerp(h,.5).add(V3(-.1,-.42,.12)),st,PHONE?16:30,{dur:.5,tail:.18,spread:.04,size:.06,color:cols[5]});at(.5,()=>{hi[0]=1.3})})}
/** VOSITA: miyacha yonadi, impuls miyadan yurakka qaytadi */
function tool(){fx(4,.7,()=>{hi[4]=1.2;const h=U.uA.value,st=U.uB.value,c=mid[4];shoot(c,c.clone().lerp(st,.5),st,PHONE?8:14,{dur:.45,tail:.2,spread:.03,size:.045,color:cols[4]});shoot(st,st.clone().lerp(h,.5).add(V3(-.1,-.42,.12)),h,PHONE?12:22,{dur:.7,tail:.3,delay:.42,spread:.04,size:.05,color:cols[4]})})}

/** O'QISH: xotiradan miya ustuniga, u yerdan tolalar bo'ylab yurakka */
function read(slot,r,delay=0){
  const a=slotAt(slot,r).clone(),stem=U.uB.value,b=a.clone().addScaledVector(fn,.55).lerp(stem,.35);
  shoot(a,b,stem,PHONE?22:36,{dur:1.4,tail:.5,delay,spread:.025,size:.05,color:cols[r]});
  const h=U.uA.value,m=stem.clone().lerp(h,.5).add(V3(-.1,-.42,.12));
  shoot(stem,m,h,PHONE?12:18,{dur:1.1,tail:.4,delay:delay+1.35,spread:.045,size:.045,color:cols[5]});
  timed=timed.filter(t=>t!==read.t);read.t=at(delay+2.5,()=>{beatNow=true})}
/** Umumiy oqim: ARES bo'limi ishladi (yangi yozuvsiz) — in: natija keldi, out: ishga tushdi */
function stream(region,dir='in',n=3){const r=REGIONS.findIndex(q=>q.id===region);if(r<0)return;hi[r]=Math.max(hi[r],.8);
  const own=mem.filter(m=>m.r===r);
  for(let i=0;i<n;i++){const slot=own.length?own[rnd()*own.length|0].slot:r*CAP+(rnd()*CAP|0);
    if(dir==='in')at(i*.18,()=>arrive(slot,r,PHONE?16:30));
    else{const c=slotAt(slot,r).clone(),h=U.uB.value;shoot(h,h.clone().lerp(c,.5).multiplyScalar(.55),c,PHONE?14:22,{dur:1.1,tail:.4,delay:i*.15,spread:.03,size:.045,color:cols[r]})}}}

devs=makeDevices({scene,U,mat,shoot,cam,rnd,view,fx,at,beat:()=>{beatNow=true},wake:()=>{lastWork=Date.now();if(state=='sleep')setState('idle')},PHONE,CALM,cols});

/* ───────── 7. AGENT ULANADIGAN JOY ───────── */
window.AgentBrain={
  regions:REGIONS.map(({id,name})=>({id,name})),
  setMemories,                       // [{id,region,title,text,date,weight}]
  removeMemory:id=>{const m=byId.get(id);if(m){if(!CALM)burst(m.slot,m.r);drop(m);aSize.needsUpdate=true;counts();pickTags();if($('card').dataset.id===id)hideCard()}},
  onHeart:null,                      // yurak bosildi
  onCard:null,                       // (xotira, element) — kartaga tugmalar qo'shish
  close:closeCard,
  addMemory:m=>fx(5,.5,()=>addMemory(m)), // yurakdan uchib, o'z bo'lagiga qo'nadi (bir xil id — yangilanadi)
  recall:ids=>{const l=ids.filter(id=>byId.has(id));if(l.length)fx(2,Math.min(1.6,.4+l.length*.08),()=>recall(l));return l.length}, // topilgan xotiralar birin-ketin yonadi
  command,tool,                      // buyruq keldi / vosita ishladi
  // qurilmalar: ro'yxat (first — sahifa ochilganda), buyruq qayerdan keldi, qurilmadagi amal
  setDevices:(l,first)=>devs.set(l,first),from:key=>{lastWork=Date.now();fx(3,.35,()=>devs.toBrain(key))},reply:key=>fx(4,.35,()=>devs.toDevice(key)),device:(key,phase)=>{lastWork=Date.now();fx(phase=='error'?1:4,.3,()=>devs.phase(key,phase))},
  onDevice:f=>{devs.onOpen=f},
  setInner:m=>Object.assign(mood,m), // {ishonch, yuklama} 0–100
  // bot, sayt chati yoki telefondagi ish javobi: o'zimiz so'ramagan paytda ko'rsatiladi; ochiq xotira kartasi almashtirilmaydi
  tell:(text,ids,done)=>{const c=$('card');if(!c.hidden&&c.dataset.id)return void(done&&reply(text,mem.filter(m=>ids.includes(m.id))));answer(text,done?mem.filter(m=>ids.includes(m.id)):[])},
  partial:text=>{if(asking&&!$('card').hidden&&$('card').dataset.id==='')answer(text,[])}, // oqib chiqayotgan javob
  setState,                          // idle | thinking | approval | error | paused (uyqu — o'zi)
  pulse(){beatNow=true},             // bitta qo'shimcha urish
  play:()=>startFilm(true),
  stream:(...a)=>fx(6,.6,()=>stream(...a)), // ('facts','in'|'out') bo'lim ishladi, yozuvsiz oqim
  show:id=>{const m=byId.get(id);if(m)show(m)},
  has:id=>byId.has(id),
  onAsk:null,                        // async savol => ({text:'javob', ids:['id1']})
  _frame:frame,_get:()=>({state,bpm,dim,lum,fib:U.uFib.value,beat:U.uBeat.value,held:held.size,queue:queue.length,intro,awake,hi:[...hi],devs:devs._get()}),_sleep:s=>{lastWork=openedAt=Date.now()-s*1000;setState('idle')}};

addEventListener('resize',layout);layout();Object.assign(view,{yaw:KEYS[0][1],pitch:KEYS[0][2],d:D*KEYS[0][3]});want.d=D;want.t.copy(base);
setMemories([]);paint();if(CALM){intro=1;awake=true;view.d=D;view.yaw=0;view.t.copy(base)}else startFilm(false);
if(SAHNA==='1'||SAHNA==='2'){const m=await(SAHNA==='2'?import('./cosmos.js'):import('./scenes.js'));
  SC=m.makeScenes({T,scene,cam,U,mat,DOT_F,cols,rnd,view,want,base,PHONE,CALM,bloom,dots:dBrain,brain,heart,fib,flowPts,ease,clamp,lerp,el,day,hideCard,closeCard,goHome,grow,
    sizes:()=>[gBrain,gHeart].map(g=>{g.computeBoundingBox();return g.boundingBox}),pickBrain:(x,y)=>lobeAt(x,y)>=0,get D(){return D},set D(v){D=v},get now(){return now},get film(){return film},devsOff:v=>{if(devs)devs.off=v},get busy(){return intro<1||!!film},get phoneView(){return phoneView},touch,still:()=>{swing=0;lastTouch=now}});layout()}
devs.layout();$('load').classList.add('off');import('./live.js').then(m=>m.start(window.AgentBrain));
let last=0,slow=0;
/* Tezlik: telefonda tinch paytda kadr soni 30 ga, uyquda 20 ga tushadi (qizimaydi); sekin qurilmada avval aniqlik, keyin nuqtalar soni kamayadi.
   Sahifa yopiq yoki boshqa oynada bo'lsa brauzer kadr bermaydi — animatsiya butunlay to'xtaydi. */
const calmGap=()=>state=='sleep'||state=='paused'?1/20:PHONE&&state=='idle'&&!film&&intro>=1&&now-lastTouch>2?1/30:0;
function lighter(){SC?.lighter();if(dpr>1){dpr=Math.max(1,dpr*.8);layout()}else if(dBrain.geometry.drawRange.count===Infinity){dBrain.geometry.setDrawRange(0,DOTS*.55|0);flowPts.geometry.setDrawRange(0,FN*.6|0)}else bloom.enabled=false}
if(!window.__MANUAL)gl.setAnimationLoop(t=>{if(window.__miyaPaused||document.hidden){last=t;return}
  const raw=(t-last)/1000,gap=calmGap();if(gap&&raw<gap-.004)return;last=t;frame(Math.min(raw,.05)||.016);
  if(!gap&&raw<.5){slow=raw>(PHONE?.034:.02)?slow+1:Math.max(0,slow-1);if(slow>60){slow=0;lighter()}}});
