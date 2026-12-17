// ARES "Tirik tolalar" — namuna. Faqat Three.js. Sahnani ARES ma'lumotiga ulash: setStatus(), pulse(), awaken()
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

// ---------- 1. SOZLAMALAR ----------
const AGENTS = ['Telegram AI','Research AI','Developer AI','Computer AI','Business AI','Secretary AI','Memory AI','Sticker Studio','Planner AI','Stick War Video Studio','Critic/QA AI','Data/Analyst AI','Social Media AI','Monitor/Ops AI','Browser AI','DevOps AI','Kompyuter agenti','CS2 Highlights AI'];
const TOTAL_NODES = 426;
const CFG = { strands: 26, seg: 90, radial: 5, cableR: 0.56, twist: 1.7, loose: 0.2, bloom: 0.62, bloomRadius: 0.75, bloomThreshold: 0.55 };
const V = (x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
let sd = 7; const rnd = ()=>{ sd=(sd*1664525+1013904223)>>>0; return sd/4294967296; };
const rr=(a,b)=>a+(b-a)*rnd();

// ---------- 2. SAHNA ----------
const renderer = new THREE.WebGLRenderer({ antialias:false, powerPreference:'high-performance', preserveDrawingBuffer:true });
renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
document.getElementById('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(48,1,0.05,400); cam.position.set(0,4,29.5);
const ctl = new OrbitControls(cam, renderer.domElement);
ctl.enableDamping=true; ctl.autoRotate=true; ctl.autoRotateSpeed=.28; ctl.minDistance=1.5; ctl.maxDistance=60;

const U = { uT:{value:0}, uWave:{value:99}, uAct:{value:new Float32Array(AGENTS.length).fill(.3)}, uHit:{value:new Float32Array(AGENTS.length)} };

// ---------- 3. TOLA GEOMETRIYASI (hammasi bitta mesh = 1 draw call) ----------
const buf={p:[],n:[],a:[],i:[]};                       // a = (markazdan masofa, seed, agent, tur)
function tube(pts, r0, r1, seed, agent, d0, kind, radial=CFG.radial){
  const n=pts.length, base=buf.p.length/3; let N=V(0,1,0), T=V(), d=d0;
  T.subVectors(pts[1],pts[0]).normalize(); if(Math.abs(T.y)>.9) N.set(1,0,0); N.cross(T).normalize();
  const B=V();
  for(let k=0;k<n;k++){
    if(k<n-1) T.subVectors(pts[k+1],pts[k]).normalize();
    if(k) d+=pts[k].distanceTo(pts[k-1]);
    N.addScaledVector(T,-N.dot(T)).normalize(); B.crossVectors(T,N);
    const r=r0+(r1-r0)*(k/(n-1));
    for(let j=0;j<=radial;j++){ const a=j/radial*6.2832,c=Math.cos(a),s=Math.sin(a);
      const x=N.x*c+B.x*s,y=N.y*c+B.y*s,z=N.z*c+B.z*s;
      buf.p.push(pts[k].x+x*r,pts[k].y+y*r,pts[k].z+z*r); buf.n.push(x,y,z); buf.a.push(d,seed,agent,kind+.98*j/radial);
      if(k<n-1&&j<radial){ const R=radial+1,q=base+k*R+j,w=q+1; buf.i.push(q,w,q+R,w,w+R,q+R); } }
  } return d;
}
const agents=[], nodePos=[], nodeAtt=[];
const G=Math.PI*(3-Math.sqrt(5));
AGENTS.forEach((name,i)=>{
  const y=1-2*(i+.5)/AGENTS.length, q=Math.sqrt(1-y*y), th=i*G+.6, R=rr(8.2,10.8);
  const end=V(Math.cos(th)*q*R*1.25, y*R*.78, Math.sin(th)*q*R), dir=end.clone().normalize();
  const side=V(rr(-1,1),rr(-1,1),rr(-1,1)).cross(dir).normalize();
  const path=new THREE.CatmullRomCurve3([V().addScaledVector(dir,.5), end.clone().multiplyScalar(.3).addScaledVector(side,rr(.7,1.5)), end.clone().multiplyScalar(.66).addScaledVector(side,-rr(.5,1.3)), end]);
  const P=path.getPoints(CFG.seg), F=path.computeFrenetFrames(CFG.seg,false);
  // 3a. O'ralgan kabel: har bir tola umumiy yo'l atrofida spiral bo'lib aylanadi
  for(let s=0;s<CFG.strands;s++){
    const a0=s/CFG.strands*6.2832+rr(-.3,.3), rad=s<3?.18:rr(.5,1), loose=rnd()<CFG.loose, f1=rr(1,3), f2=rr(0,6.28), tw=CFG.twist*rr(.75,1.2);
    const pts=P.map((p,k)=>{ const u=k/CFG.seg, env=CFG.cableR*(.6+.4*Math.min(1,u*5))*(1-.5*u)*(1-.85*Math.pow(Math.max(0,(u-.82)/.18),1.5));
      const a=a0+tw*6.2832*u+.35*Math.sin(u*f1*6.28+f2), r=env*rad*(loose?1+1.5*Math.sin(u*3.1416):1);
      return p.clone().addScaledVector(F.normals[k],Math.cos(a)*r).addScaledVector(F.binormals[k],Math.sin(a)*r); });
    const thick=s<3?.1:rr(.022,.072); tube(pts,thick*1.15,thick*.35,rnd(),i,.5,loose?1:0);
  }
  const len=path.getLength(); agents.push({name,pos:end,dir,len,path});
  nodePos.push(end.x,end.y,end.z); nodeAtt.push(len,rnd(),i,1);
});
// 3b. Agentdan keyin shoxlanish -> kichik tugunlar
let left=TOTAL_NODES-1-AGENTS.length;
agents.forEach((A,i)=>{ const c=Math.round(left/(AGENTS.length-i)); left-=c; let parents=[];
  for(let k=0;k<c;k++){
    const main=k<6||!parents.length, from=main?{p:A.pos,d:A.dir,l:A.len}:parents[Math.floor(rnd()*parents.length)];
    const d=from.d.clone().addScaledVector(V(rr(-1,1),rr(-1,1),rr(-1,1)),main?.95:.8).normalize(), L=main?rr(2,4.2):rr(.9,2.3);
    const j=()=>V(rr(-1,1),rr(-1,1),rr(-1,1)).multiplyScalar(L*.17);
    const e=from.p.clone().addScaledVector(d,L), cv=new THREE.CatmullRomCurve3([from.p,from.p.clone().addScaledVector(from.d,L*.3).add(j()),from.p.clone().addScaledVector(d,L*.7).add(j()),e]);
    const m=main?3:2, sg=26; const pt=cv.getPoints(sg), seedA=rr(0,6.28);
    for(let s=0;s<m;s++){ const w=main?.1:.05; tube(pt.map((p,q)=>{const u=q/sg,a=seedA+s/m*6.28+u*9;return p.clone().add(V(Math.cos(a),Math.sin(a),Math.sin(a+1)).multiplyScalar(w*(1-u)));}),main?.06:.032,.008,rnd(),i,from.l,0,4); }
    const l=from.l+L; if(main)parents.push({p:e,d,l});
    nodePos.push(e.x,e.y,e.z); nodeAtt.push(l,rnd(),i,main?.5:.28);
  }});
// 3c. Agentlararo ingichka qorong'i "lianalar" (chuqurlik beradi)
for(let k=0;k<46;k++){ const a=agents[Math.floor(rnd()*18)],b=agents[Math.floor(rnd()*18)]; if(a===b)continue;
  const m=a.pos.clone().add(b.pos).multiplyScalar(.5).add(V(rr(-5,5),rr(-5,5),rr(-5,5)));
  tube(new THREE.CatmullRomCurve3([a.pos,m,b.pos]).getPoints(50),.025,.02,rnd(),agents.indexOf(a),a.len,2,4); }

const g=new THREE.BufferGeometry();
g.setAttribute('position',new THREE.Float32BufferAttribute(buf.p,3)); g.setAttribute('normal',new THREE.Float32BufferAttribute(buf.n,3));
g.setAttribute('aD',new THREE.Float32BufferAttribute(buf.a,4)); g.setIndex(buf.i);

// ---------- 4. TOLA SHADERI: qorong'i po'stloq + ichidan oqadigan nur ----------
const NA=AGENTS.length;
const common=`uniform float uT,uWave; uniform float uAct[${NA}]; uniform float uHit[${NA}];`;
const fiber=new THREE.ShaderMaterial({ uniforms:U,
 vertexShader:`${common} attribute vec4 aD; varying vec3 vN,vP,vW; varying vec4 vD; varying float vAct,vHit;
 void main(){ vD=aD; int id=int(aD.z+.5); vAct=uAct[id]; vHit=uHit[id];
  vec3 p=position; float w=smoothstep(1.,12.,aD.x);
  p+=w*.16*vec3(sin(uT*.5+p.y*.6+aD.y*2.),sin(uT*.43+p.x*.5),cos(uT*.47+p.z*.6));
  vW=p; vec4 m=modelViewMatrix*vec4(p,1.); vP=m.xyz; vN=normalMatrix*normal; gl_Position=projectionMatrix*m; }`,
 fragmentShader:`${common} varying vec3 vN,vP,vW; varying vec4 vD; varying float vAct,vHit;
 void main(){ vec3 N=normalize(vN),E=normalize(-vP); float d=vD.x,s=vD.y;
  float alive=smoothstep(uWave+.6,uWave-3.,d);                       // to'lqin o'tgan joy tirik
  float front=exp(-pow((d-uWave)*.75,2.));                          // to'lqin cho'qqisi
  float vine=step(2.,vD.w), ang=fract(vD.w)/.98*6.2832;
  float g1=sin(ang*5.+d*2.6+s*50.+1.3*sin(d*3.1+s*9.)), g2=sin(ang*9.-d*4.3+s*80.+sin(d*7.));   // po'stloq tolachalari
  float groove=smoothstep(-.5,.9,g1*.6+g2*.4), thread=pow(max(g1*.65+g2*.35,0.),7.);
  vec3 core=(viewMatrix*vec4(0,0,0,1)).xyz-vP; float cd=length(core); vec3 L=core/cd;
  float dif=max(dot(N,L),0.), rim=pow(1.-max(dot(N,E),0.),2.5), spec=pow(max(dot(N,normalize(L+E)),0.),38.);
  vec3 bark=vec3(.006,.018,.016);
  float lit=(.25+.75*alive)/(1.+cd*cd*.013);
  vec3 c=bark+(vec3(.01,.34,.13)*dif*lit*.8+vec3(.008,.1,.095)*rim*(.35+.65*alive)+vec3(.6,1.,.4)*spec*lit*.9)*(.15+.85*groove);
  float sp=mix(.10,.34,vAct);                                       // ishlayotgan agent tezroq oqadi
  float f=fract(d*.085-uT*sp+s*7.3);
  float head=pow(f,9.)*smoothstep(1.,.95,f);                      // boshi yorqin, dumi uzun
  float on=step(1.-mix(.28,.95,vAct),fract(s*91.7+floor(d*.085-uT*sp+s*7.3)*.37));
  float pulse=head*on*alive*(1.-vine*.75);
  float vein=(.5+.5*sin(d*9.+s*40.))*.5+.5;
  vec3 green=vec3(.02,1.,.28), gold=vec3(.85,1.,.42);
  c+=mix(green,gold,head*head)*pulse*mix(2.1,4.2,vAct)*(.35+.4*groove+1.2*thread);
  c+=green*alive*(1.-vine)*vein*(.07+.3*vAct*vAct)*(.15+2.2*thread)*(.5+step(.55,s));  // doimiy ichki nur
  c+=mix(green,gold,.6)*(front*3.4*(1.-vine*.6)+vHit*.9*(1.-vine));
  float fog=1.-exp(-max(-vP.z-22.,0.)*.034); c=mix(c,vec3(.006,.045,.05),fog*.85);
  gl_FragColor=vec4(c,1.); }`});
scene.add(new THREE.Mesh(g,fiber));

// ---------- 5. TUGUNLAR ----------
const ng=new THREE.BufferGeometry(); ng.setAttribute('position',new THREE.Float32BufferAttribute(nodePos,3)); ng.setAttribute('aD',new THREE.Float32BufferAttribute(nodeAtt,4));
const sprite=(vs,fs,u=U)=>new THREE.ShaderMaterial({uniforms:u,vertexShader:vs,fragmentShader:fs,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending});
U.uPx={value:900};
scene.add(new THREE.Points(ng,sprite(`${common} uniform float uPx; attribute vec4 aD; varying float vI; varying float vB;
 void main(){ int id=int(aD.z+.5); float al=smoothstep(uWave+.6,uWave-2.,aD.x); vB=aD.w;
 vI=al*(.45+.8*uAct[id]+uHit[id]*1.5)*(.8+.2*sin(uT*1.5+aD.y*40.))+.06+2.*exp(-pow(aD.x-uWave,2.));
 vec3 p=position; p+=smoothstep(1.,12.,aD.x)*.16*vec3(sin(uT*.5+p.y*.6),sin(uT*.43+p.x*.5),cos(uT*.47+p.z*.6));
 vec4 m=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*m; gl_PointSize=min(uPx*aD.w*.95/-m.z,130.); }`,
 `varying float vI,vB; void main(){ float r=length(gl_PointCoord-.5)*2.; float a=exp(-r*r*26.)*2.6+exp(-r*r*5.)*.26; a*=smoothstep(1.,.75,r);
 gl_FragColor=vec4(mix(vec3(.12,1.,.5),vec3(.85,1.,.6),exp(-r*r*20.))*a*vI,1.); }`)));

// ---------- 6. YADRO ----------
const core=new THREE.Mesh(new THREE.PlaneGeometry(13,13),sprite(`uniform float uWave; varying vec2 v; varying float vC; void main(){ vC=smoothstep(3.,26.,length(cameraPosition)); v=uv*2.-1.; vec4 m=modelViewMatrix*vec4(0,0,0,1); m.xy+=position.xy; gl_Position=projectionMatrix*m; }`,
 `uniform float uT,uWave; varying vec2 v; varying float vC; void main(){ float r=length(v),a=atan(v.y,v.x); float ray=.6+.4*sin(a*9.+uT*.3)*sin(a*5.-uT*.2);
 float k=mix(.18,1.,smoothstep(0.,4.,uWave))*(.93+.07*sin(uT*1.7)); float e=smoothstep(1.,.5,r);
 vec3 c=vec3(1.,1.,.72)*exp(-r*r*260.)*1.5+vec3(.2,1.,.42)*exp(-r*10.)*.75*ray+vec3(.02,.45,.22)*exp(-r*3.6)*.3; gl_FragColor=vec4(c*k*e*mix(.12,1.,vC),1.); }`));
core.frustumCulled=false; core.material.depthTest=false; scene.add(core);

// ---------- 7. TUMANLIK (fon) + CHANG ----------
scene.add(new THREE.Mesh(new THREE.SphereGeometry(180,48,32),new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,uniforms:U,
 vertexShader:`varying vec3 v; void main(){ v=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
 fragmentShader:`uniform float uT,uWave; varying vec3 v;
 float h(vec3 p){p=fract(p*.3183+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
 float n(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}
 float fb(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}
 void main(){ vec3 p=v*2.6+20.; p.x+=uT*.006; float w=fb(p); float a=fb(p+w*1.7), b=fb(p*1.7-w+9.);
 vec3 c=vec3(.002,.008,.012); c+=vec3(.0,.115,.11)*pow(smoothstep(.38,.8,a),1.4); c+=vec3(.004,.04,.085)*pow(smoothstep(.42,.8,b),1.5);
 c*=1.-.9*smoothstep(.5,.72,fb(p*1.3+31.));                          // qora bulutlar
 c*=mix(.4,1.,smoothstep(2.,16.,uWave)); gl_FragColor=vec4(c,1.); }`})));
{ const p=[],a=[]; for(let i=0;i<900;i++){ const d=V(rr(-1,1),rr(-1,1),rr(-1,1)).normalize().multiplyScalar(rr(3,24)); p.push(d.x,d.y,d.z); a.push(rnd()); }
 const q=new THREE.BufferGeometry(); q.setAttribute('position',new THREE.Float32BufferAttribute(p,3)); q.setAttribute('s',new THREE.Float32BufferAttribute(a,1));
 scene.add(new THREE.Points(q,sprite(`uniform float uT,uPx,uWave; attribute float s; varying float vA; void main(){ vec3 p=position; p.y+=sin(uT*.15+s*40.)*.6; p.x+=cos(uT*.11+s*30.)*.6;
 vec4 m=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*m; gl_PointSize=min(uPx*.05*(.5+s)/-m.z*2.,26.); vA=(.12+.25*s)*smoothstep(.6,3.,-m.z)*mix(.35,1.,smoothstep(0.,14.,uWave)); }`,
 `varying float vA; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vec3(.35,1.,.6)*vA*smoothstep(1.,.3,r),1.); }`))); }

// ---------- 8. BLOOM ----------
const rt=new THREE.WebGLRenderTarget(4,4,{type:THREE.HalfFloatType,samples:4});
const comp=new EffectComposer(renderer,rt); comp.addPass(new RenderPass(scene,cam));
const bloom=new UnrealBloomPass(new THREE.Vector2(4,4),CFG.bloom,CFG.bloomRadius,CFG.bloomThreshold); comp.addPass(bloom); comp.addPass(new OutputPass());

// ---------- 9. YORLIQLAR: ustma-ust tushmaydi ----------
const lab=document.getElementById('labels');
const L=[{name:'ARES Core',pos:V(0,0,0),core:1},...agents].map((a,i)=>{ const e=document.createElement('button'); e.textContent=a.name; if(a.core)e.className='core'; lab.appendChild(e);
  e.onclick=()=>a.core?home():focus(i-1); return {a,e,w:0,h:0}; });
function labels(){ const W=innerWidth,H=innerHeight,used=[]; const p=V();
  L.map(l=>{ p.copy(l.a.pos).project(cam); l.x=(p.x*.5+.5)*W; l.y=(-p.y*.5+.5)*H; l.z=p.z; l.d=cam.position.distanceTo(l.a.pos); return l; })
   .sort((a,b)=>(b.a.core?1:0)-(a.a.core?1:0)||a.d-b.d).forEach(l=>{ if(!l.w){l.w=l.e.offsetWidth;l.h=l.e.offsetHeight;}
    let ok=false,bx; if(l.z<1&&l.d>2.2) for(const [ox,oy] of [[0,24],[0,-24],[l.w/2+18,0],[-l.w/2-18,0],[0,46],[0,-46]]){ bx=[l.x+ox-l.w/2,l.y+oy-l.h/2,l.w,l.h];
      if(bx[0]>6&&bx[1]>66&&bx[0]+l.w<W-6&&bx[1]+l.h<H-70&&!used.some(u=>bx[0]<u[0]+u[2]+6&&bx[0]+l.w+6>u[0]&&bx[1]<u[1]+u[3]+4&&bx[1]+l.h+4>u[1])){ok=true;break;} }
    if(ok){used.push(bx);l.e.style.transform=`translate(${bx[0]}px,${bx[1]}px)`;} l.e.style.opacity=ok?(l.a.core?1:Math.max(.5,Math.min(1,1.75-l.d/32))):0; l.e.style.pointerEvents=ok?'auto':'none'; }); }

// ---------- 10. BOSHQARUV API ----------
let waving=false, fly=null; const still=matchMedia('(prefers-reduced-motion: reduce)').matches; if(still) ctl.autoRotate=false;
const LEVEL={ ishlayapti:1, faol:.75, kutilmoqda:.3, ochirilgan:0 };
// Sekin kompyuterda aniqlikni o'zi pasaytiradi
let slowT=0, ratio=renderer.getPixelRatio();
function quality(dt){ slowT=dt>.03?slowT+dt:Math.max(0,slowT-dt); if(slowT>2.5&&ratio>.6){ ratio=Math.max(.6,ratio*.75); renderer.setPixelRatio(ratio); size(); slowT=0; } }
const target=new Float32Array(NA).fill(.3);
const idx=n=>typeof n==='number'?n:AGENTS.indexOf(n);
function setStatus(n,st){ const i=idx(n); if(i>=0&&st in LEVEL) target[i]=LEVEL[st]; }
function pulse(n){ const i=idx(n); if(i>=0) U.uHit.value[i]=1; }
function awaken(){ U.uWave.value=0; waving=true; }
function sleep(){ waving=false; U.uWave.value=-3; }
function focus(n){ const i=idx(n); if(i<0)return; const A=agents[i]; const out=A.dir.clone().multiplyScalar(3.2).add(V(0,1,0)).add(V(A.dir.z,0,-A.dir.x).normalize().multiplyScalar(8.5)); fly={p:A.pos.clone().add(out),t:A.pos.clone()}; ctl.autoRotate=false; pulse(i); }
function home(){ fly={p:V(0,4,29.5),t:V()}; ctl.autoRotate=!still; }
function inside(){ const A=agents[9], s=A.path.getPoint(.5), t=A.path.getPoint(.2); fly={p:s.add(V(.5,.75,1.25)),t}; ctl.autoRotate=false; }
setStatus('CS2 Highlights AI','faol');
window.ARES={triangles:buf.i.length/3,setStatus,pulse,awaken,sleep,focus,home,inside,agents,cam,ctl,U,target,names:AGENTS};
for(const b of document.querySelectorAll('[data-do]')) b.onclick=()=>window.ARES[b.dataset.do]();

function size(){ const w=innerWidth,h=innerHeight; renderer.setSize(w,h); comp.setPixelRatio(renderer.getPixelRatio()); comp.setSize(w,h); cam.aspect=w/h; cam.updateProjectionMatrix(); U.uPx.value=h*renderer.getPixelRatio()*.55; }
addEventListener('resize',size); size();
function step(dt){ U.uT.value+=dt*(still?.25:1);
  if(waving){ U.uWave.value+=dt*7; if(U.uWave.value>30){waving=false;U.uWave.value=99;} }
  for(let i=0;i<NA;i++){ U.uAct.value[i]+=(target[i]-U.uAct.value[i])*Math.min(1,dt*2); U.uHit.value[i]*=Math.exp(-dt*1.8); }
  if(fly){ const k=1-Math.exp(-dt*2.6); cam.position.lerp(fly.p,k); ctl.target.lerp(fly.t,k); if(cam.position.distanceTo(fly.p)<.05) fly=null; }
  ctl.update(); comp.render(dt); labels(); }
ctl.addEventListener('start',()=>fly=null);
window.ARES.step=step;
if(!location.hash.includes('still')){ awaken(); let last=performance.now(); (function loop(n){ requestAnimationFrame(loop); if(document.hidden){last=n;return;} const dt=Math.max(0,(n-last)/1000); quality(dt); step(Math.min(.05,dt)); last=n; })(last); }
