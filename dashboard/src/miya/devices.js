/**
 * QURILMALAR MIYADA — bot va har qurilma nuqtalardan yasalgan 3D shakl: qog'oz samolyot, noutbuk, monitor, telefon.
 * Joyi ekranga bog'langan (yurak yonida), shuning uchun miya aylansa ham uni to'smaydi. Hamma harakat serverdagi haqiqiy hodisadan:
 *   ulandi → zarralar yig'iladi, tola miyaga o'sadi, yurak kuchli uradi     uzildi → xiralashadi, tola tortiladi
 *   buyruq → impuls miyadan qurilmaga, ekrani yonadi                        natija → impuls miyaga qaytadi
 */
import * as T from 'three';

const TRI = { // qog'oz samolyot: ikki qanot va o'rtadagi buklam
  plane: [[[-.95,.1,-.55],[1,.32,0],[-.6,-.02,-.08]],[[-.95,.1,.55],[1,.32,0],[-.6,-.02,.08]],[[-.6,-.02,-.08],[1,.32,0],[-.5,-.5,0]],[[-.6,-.02,.08],[1,.32,0],[-.5,-.5,0]]]};
const quad=(a,b,c,d,s)=>({q:[a,b,c,d],s});
const SHAPE={ // to'rtburchaklar: s=1 — ekran (yonadigan qismi)
  laptop:[quad([-.8,-.35,-.1],[.8,-.35,-.1],[.8,.62,-.42],[-.8,.62,-.42],1),quad([-.95,-.42,-.05],[.95,-.42,-.05],[1.08,-.62,.72],[-1.08,-.62,.72],0)],
  monitor:[quad([-1,-.3,0],[1,-.3,0],[1,.78,0],[-1,.78,0],1),quad([-.1,-.62,-.05],[.1,-.62,-.05],[.1,-.3,-.05],[-.1,-.3,-.05],0),quad([-.42,-.68,-.22],[.42,-.68,-.22],[.42,-.68,.2],[-.42,-.68,.2],0)],
  phone:[quad([-.46,-.9,0],[.46,-.9,0],[.46,.9,0],[-.46,.9,0],1),quad([-.46,-.9,-.12],[.46,-.9,-.12],[.46,.9,-.12],[-.46,.9,-.12],0)]};
const mix=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t);

function points(kind,rnd,N){
  const pos=[],scr=[],add=(p,s)=>{pos.push(...p.map(x=>x+(rnd()-.5)*.018));scr.push(s)};
  if(kind==='plane'){for(const t of TRI.plane){for(let i=0;i<N*.13;i++){let u=rnd(),v=rnd();if(u+v>1){u=1-u;v=1-v}add(t[0].map((x,k)=>x+(t[1][k]-x)*u+(t[2][k]-x)*v),.55)}
      for(const[a,b]of[[0,1],[1,2],[2,0]])for(let i=0;i<N*.05;i++)add(mix(t[a],t[b],rnd()),0)}return{pos,scr}}
  const l=SHAPE[kind],w=N/l.length;
  for(const{q,s}of l){for(let i=0;i<w*.55;i++){const e=i%4;add(mix(q[e],q[(e+1)%4],rnd()),0)}
    for(let i=0;i<w*(s?.75:.3);i++)add(mix(mix(q[0],q[1],.05+rnd()*.9),mix(q[3],q[2],.05+rnd()*.9),.06+rnd()*.88),s?1:.25)}
  return{pos,scr}}

const VS=`attribute vec3 rd;attribute float scr;uniform float uTime,uPx,uForm,uOn,uScr,uInside,uSize;uniform vec3 uTint;varying vec3 vC;
 void main(){float e=clamp(uForm*1.5-rd.y*.5,0.,1.);e=e*e*(3.-2.*e);
  float a=rd.x*6.283+(1.-e)*3.,r=mix(1.6,4.6,rd.z);vec3 p=mix(vec3(cos(a)*r,(rd.y-.5)*3.6,sin(a)*r),position,e);
  vec4 m=modelViewMatrix*vec4(p,1.);float d=max(-m.z,.05),tw=.75+.25*sin(uTime*(1.+rd.z*2.)+rd.x*40.);
  gl_PointSize=clamp(uSize*(.7+.6*rd.z+uScr*scr*.5)*uPx/d,1.2,uPx*.03);
  vC=(mix(uTint,vec3(1.),.25+.4*uScr*scr)*(scr>.9?.42:1.05)+uTint*uScr*scr*2.2)*tw*uOn*mix(.7,1.,e)*(1.-uInside);
  gl_Position=projectionMatrix*m;}`;
const FS=`varying vec3 vC;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;gl_FragColor=vec4(vC*(exp(-d*d*4.)-.018),1.);}`;
// tola: qurilmadan miya ustuniga
const LS=`attribute vec2 l;attribute vec3 o;uniform vec3 uP,uB;uniform float uGrow,uOn,uInside,uFlow;uniform vec3 uTint;varying vec3 vC;
 void main(){float s=l.x*uGrow;vec3 L=uB-uP,c=uP+L*.45+vec3(0.,-.28,.12)+o*.16,r=mix(mix(uP,c,s),mix(c,uB+o*.05,s),s);
  float f=s-uFlow;vC=uTint*(.10+.22*l.y+.9*exp(-f*f*70.))*uOn*(1.-uInside);gl_Position=projectionMatrix*modelViewMatrix*vec4(r,1.);}`;

export function makeDevices({scene,U,mat,shoot,cam,rnd,view,fx,at,beat,wake,PHONE,CALM,cols}){
  const items=new Map(),box=document.getElementById('devs'),N=PHONE?520:900,v=new T.Vector3(),tilt=new T.Quaternion(),eu=new T.Euler();
  const RED=new T.Color('#ff4a4a'),YEL=new T.Color('#ffc23a');
  let order=[],slots=[];

  function make(d){
    const{pos,scr}=points(d.shape,rnd,N),g=new T.BufferGeometry(),n=scr.length;
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('scr',new T.Float32BufferAttribute(scr,1));
    g.setAttribute('rd',new T.Float32BufferAttribute(Array.from({length:n*3},rnd),3));
    const own={uForm:{value:0},uOn:{value:0},uScr:{value:0},uSize:{value:.05},uTint:{value:cols[1].clone()},uP:{value:new T.Vector3()},uGrow:{value:0},uFlow:{value:-9}};
    const pts=new T.Points(g,mat({vertexShader:VS,fragmentShader:FS,depthTest:false},own));
    const l=[],o=[],S=30;for(let i=0;i<(PHONE?6:9);i++){const w=[rnd()-.5,rnd()-.5,rnd()-.5].map(x=>x*2),b=rnd();for(let s=0;s<S;s++)for(const k of[s,s+1]){l.push(k/S,b);o.push(...w)}}
    const lg=new T.BufferGeometry();lg.setAttribute('position',new T.BufferAttribute(new Float32Array(l.length/2*3),3));lg.setAttribute('l',new T.Float32BufferAttribute(l,2));lg.setAttribute('o',new T.Float32BufferAttribute(o,3));
    const line=new T.LineSegments(lg,mat({vertexShader:LS,fragmentShader:'varying vec3 vC;void main(){gl_FragColor=vec4(vC,1.);}'},own));
    for(const m of[pts,line]){m.frustumCulled=false;m.renderOrder=4;scene.add(m)}
    const b=document.createElement('button');b.type='button';b.append(document.createElement('span'));box.append(b);
    const it={d,pts,line,own,b,form:0,on:0,grow:0,scr:0,hot:0,flash:0,yel:false,flow:-9,kill:false};
    b.onclick=()=>api.onOpen?.(it.d.key);
    return it}
  const label=it=>{const s=it.d.online?'ulangan':'o‘chiq';it.b.firstChild.textContent=it.d.name;it.b.dataset.on=it.d.online?'1':'0';it.b.setAttribute('aria-label',`${it.d.name}: ${s}`);it.b.title=`${it.d.name}: ${s}`};

  const api={
    onOpen:null,off:false, // off — boshqa sahna ochiq: shakllar ko'rinmaydi
    /** Serverdagi ro'yxat. first — sahifa ochilgandagi holat (ulanish animatsiyasi emas) */
    set(list,first){
      const max=PHONE||innerWidth/innerHeight<.85?4:6,show=[...list].sort((a,b)=>(b.key==='bot')-(a.key==='bot')||b.online-a.online).slice(0,max);
      for(const[k,it]of items)if(!show.some(d=>d.key===k)){it.kill=true;it.d={...it.d,online:false}}
      for(const d of show){
        let it=items.get(d.key);
        if(it&&(it.kill||it.d.shape!==d.shape)&&it.d.shape!==d.shape){dispose(it);it=null}
        const isNew=!it;if(isNew)items.set(d.key,it=make(d));
        const was=!isNew&&it.d.online;it.d=d;it.kill=false;label(it);
        if(d.online&&!was&&!first){it.form=0;it.grow=0;wake();at(1.5,()=>{if(it.d.online)beat()})} // yig'ildi, tola yetdi — yurak kuchli uradi
      }
      order=show.map(d=>d.key);place()},
    has:k=>items.has(k),
    /** Buyruq shu joydan miyaga: bot, telefon yoki pastdagi yozuv maydoni */
    toBrain(key){const it=items.get(key),a=it?it.own.uP.value.clone():field();if(it)it.scr=Math.max(it.scr,1);send(a,U.uB.value.clone(),it?.own.uTint.value??cols[1],it,0,1)},
    /** Miyadan qurilmaga (buyruq ketdi) yoki botga (javob) */
    toDevice(key){const it=items.get(key);if(!it||it.kill)return;send(U.uB.value.clone(),it.own.uP.value.clone(),it.own.uTint.value,it,1,0);at(CALM?0:.65,()=>{it.scr=1.2})},
    phase(key,phase){const it=items.get(key);if(!it)return;
      if(phase==='cmd'){it.busy=true;api.toDevice(key)}
      else if(phase==='ask'){it.busy=false;it.yel=true;at(6,()=>it.yel=false)}
      else{it.busy=false;if(phase==='error')it.flash=1;api.toBrain(key)}},
    layout:place,
    _get:()=>[...items.values()].map(i=>({key:i.d.key,online:i.d.online,form:i.form,on:i.on,grow:i.grow,scr:i.scr,busy:!!i.busy,x:i.x,y:i.y})),
    frame(dt){
      const k=1-Math.exp(-dt/.45),px=U.uPx.value/gdpr(),depth=view.d*.92,ins=U.uInside.value;
      for(const it of[...items.values()]){
        const on=it.d.online&&!it.kill;
        it.form=Math.min(1,it.form+dt/(CALM?.01:1.3));it.on+=((it.kill?0:on?1:.2)-it.on)*k;it.grow+=((on&&it.form>.8?1:0)-it.grow)*(1-Math.exp(-dt/.35));
        it.scr+=((it.busy?.8:0)-it.scr)*(1-Math.exp(-dt/(it.busy?.3:.7)));it.flash=Math.max(0,it.flash-dt*.5);it.flow+=dt*1.5*(it.dir||0);
        if(it.kill&&it.on<.02){dispose(it);items.delete(it.d.key);continue}
        const s=slots[order.indexOf(it.d.key)];if(s){it.x=it.x===undefined?s[0]:it.x+(s[0]-it.x)*k;it.y=it.y===undefined?s[1]:it.y+(s[1]-it.y)*k}
        if(it.x===undefined)continue;
        // ekran nuqtasi → fazo: miya aylansa ham joyida turadi
        v.set(it.x/innerWidth*2-1,1-it.y/innerHeight*2,.5).unproject(cam).sub(cam.position).normalize();
        const dir=v.dot(fw.set(0,0,-1).applyQuaternion(cam.quaternion));it.pts.position.copy(cam.position).addScaledVector(v,depth/dir);
        const size=(s?.[2]??44)*.5*depth/px;it.pts.scale.setScalar(size);it.own.uSize.value=(PHONE?2.1:2.3)*depth/px;
        eu.set(it.d.shape==='plane'?.42:.16,(it.d.shape==='plane'?.62:-.42)-Math.sin(view.yaw)*.35,it.d.shape==='plane'?.12:0);it.pts.quaternion.copy(cam.quaternion).multiply(tilt.setFromEuler(eu));
        const o=it.own;o.uP.value.copy(it.pts.position);o.uForm.value=it.form;o.uOn.value=it.show=(it.show??1)+((api.off?0:1)-(it.show??1))*k;o.uOn.value*=it.on;o.uScr.value=it.scr;o.uGrow.value=it.grow;o.uFlow.value=it.flow;
        tint.copy(cols[it.d.key==='bot'?0:1]);if(it.yel)tint.lerp(YEL,.8);if(it.flash)tint.lerp(RED,Math.min(1,it.flash*1.6));o.uTint.value.lerp(tint,Math.min(1,dt*8));
        it.b.style.transform=`translate(${(it.x-32).toFixed(1)}px,${(it.y-(s?.[2]??44)*.62).toFixed(1)}px)`;it.b.style.opacity=(ins>.4||it.kill?0:on?1:.6);it.b.style.pointerEvents=ins>.4?'none':'';
      }}};
  const fw=new T.Vector3(),tint=new T.Color(),gdpr=()=>U.uDpr.value;
  function send(a,b,color,it,from,to){ // impuls: 0,7 s
    if(it){it.flow=from?1:0;it.dir=from?-1:1} // tolada ham shu yo'nalishda nur yuradi
    const m=a.clone().lerp(b,.5).add(new T.Vector3(0,-.25,.12));shoot(a,m,b,PHONE?14:26,{dur:.7,tail:.2,spread:.03,size:.055,color})}
  /** Pastdagi yozuv maydoni — saytdan berilgan buyruq shu yerdan chiqadi */
  function field(){const r=document.getElementById('ask').getBoundingClientRect(),x=(r.left+r.width*.3)/innerWidth*2-1,y=1-r.top/innerHeight*2,p=new T.Vector3(x,y,.5).unproject(cam).sub(cam.position).normalize();
    return cam.position.clone().addScaledVector(p,view.d*.92/p.dot(new T.Vector3(0,0,-1).applyQuaternion(cam.quaternion)))}
  function dispose(it){for(const m of[it.pts,it.line]){scene.remove(m);m.geometry.dispose();m.material.dispose()}it.b.remove()}
  /** Joylar: [x, y, o'lcham] piksel. Telefonda yurakning o'ng yonida 2×2, kompyuterda o'ng chetda ustun */
  function place(){const w=innerWidth,h=innerHeight,n=order.length;
    slots=w/h<.85?[[w*.555,h-210,48],[w*.745,h-210,48],[w*.555,h-134,48],[w*.745,h-134,48]]
      :Array.from({length:n},(_,i)=>[w-74-(i>=Math.floor((h-330)/104)?104:0),292+(i%Math.max(1,Math.floor((h-330)/104)))*104,62])}
  return api}
