/**
 * KOINOT — hammasi bitta 3D fazoda, har birining doimiy joyi bor. Miya markazda, qolganlari tola bilan unga ulangan.
 * TAYYOR: miya, yurak, galaktika (spiral.js), qora tuynuk (hole.js). DNK, shar va halqalar hali oddiy chizma — SHOW ga qo'shilmaguncha ko'rinmaydi.
 * pct — bosh ko'rinishda ekrandagi kattaligi, miyaga nisbatan. Uzoqdagisi shunga moslab kattaroq yasaladi.
 */
import{makeHole,OUT}from'./hole.js';
import{makeSpiral}from'./spiral.js';
const $=i=>document.getElementById(i);
const FLY=1.2,REST=.3,FAR=.1; // uchish vaqti, tinch yorqinlik, birortasi ochiq paytda qolganlariniki
const BR=1.42; // miyaning yarim eni — 100%
// at — kompyuter, ph — tik telefon
const SHOW=['miya','yurak','galaktika','tuynuk']; // egasi 2026-12-26: hozircha faqat shu to'rttasi
const BODIES=[ // joylashuv — egasining chizmasi (2026-12-26)
  {id:'miya',name:'Miya',sub:'hozirgi ish',pct:1,at:[0,0,0],c:0},
  {id:'halqalar',name:'Halqalar',sub:'limit, qurilma, joriy ish',pct:1.3,at:[0,0,0],c:0},
  {id:'galaktika',name:'Galaktika',sub:'loyihalar',pct:.85,at:[0,2.42,-1.5],ph:[0,2.62,-1.5],c:1},
  {id:'dnk',name:'DNK',sub:'shaxsiyat',pct:.6,at:[.5,-2.92,0],c:1},
  {id:'shar',name:'Shar',sub:'reja',pct:.3,at:[2.95,.55,0],ph:[2.26,.78,0],c:2},
  {id:'tuynuk',name:'Qora tuynuk',sub:'eskirganlar',pct:.72,at:[2.62,-1.95,0],ph:[1.72,-2.6,0],c:1},
  {id:'yurak',name:'Yurak',sub:'agent holati',pct:.45,at:[-2.4,-2.15,.2],ph:[-1.98,-2.5,.2],c:5}].filter(b=>SHOW.includes(b.id));
const TABS=['miya','yurak','galaktika','dnk','shar','tuynuk','halqalar'].filter(i=>SHOW.includes(i));

export function makeScenes(C){
  const{T,scene,cam,U,mat,cols,view,want,base,PHONE,CALM,ease,clamp,lerp,el,day,rnd}=C,root=$('miya');
  root.classList.add('sahna','koinot');root.dataset.body='';root.dataset.scene='miya';
  const B=Object.fromEntries(BODIES.map(b=>[b.id,b])),hb=C.sizes()[1],heartH=(hb.max.y-hb.min.y)/2,heartC=(hb.max.y+hb.min.y)/2;
  BODIES.forEach(b=>{b.pos=new T.Vector3();b.r=1;b.dim=b.id==='miya'||b.id==='yurak'?1:REST});

  // ---- namuna shakllar: chizmadagidek oddiy chiziqlar
  const VS='varying vec3 vN,vV;void main(){vec4 m=modelViewMatrix*vec4(position,1.);vN=normalMatrix*normal;vV=-m.xyz;gl_Position=projectionMatrix*m;}',SG=PHONE?72:140;
  const LINE='uniform float uD;uniform vec3 uK;varying vec3 vN,vV;void main(){gl_FragColor=vec4(uK*(.4+.6*clamp(dot(normalize(vN),normalize(vV)),0.,1.))*uD,1.);}',GLASS='uniform float uD;uniform vec3 uK;varying vec3 vN,vV;void main(){float f=clamp(dot(normalize(vN),normalize(vV)),0.,1.);gl_FragColor=vec4(uK*(pow(1.-f,2.2)*.9+.07)*uD,1.);}';
  const add=(b,g,frag=LINE,o={})=>{const m=new T.Mesh(g,mat({vertexShader:VS,fragmentShader:frag,...o},b.own));m.frustumCulled=false;m.renderOrder=3;b.grp.add(m);return m},ring=(b,R,w=.014)=>add(b,new T.TorusGeometry(R,w,8,SG));
  for(const b of BODIES){if(b.id==='miya'||b.id==='yurak'||b.id==='galaktika'||b.id==='tuynuk')continue;b.own={uD:{value:0},uK:{value:cols[b.c]}};b.grp=new T.Group();scene.add(b.grp)}
  if(B.halqalar)B.halqalar.rings=[1,.945,.89].map(k=>ring(B.halqalar,k,.0085));
  if(B.dnk){const d=B.dnk,W=.24;for(const p of[0,Math.PI]){class H extends T.Curve{getPoint(t,o=new T.Vector3()){const a=p+t*Math.PI*3;return o.set(Math.cos(a)*W,1-2*t,Math.sin(a)*W)}}add(d,new T.TubeGeometry(new H(),PHONE?60:110,.026,7))}
    for(let i=1;i<12;i++){const t=i/12,a=t*Math.PI*3,m=add(d,new T.CylinderGeometry(.009,.009,W*2,5));m.position.y=1-2*t;m.rotation.set(0,-a,Math.PI/2,'YXZ')}}
  if(B.shar){const q=B.shar;add(q,new T.SphereGeometry(1,40,26),GLASS);for(const a of[0,Math.PI/3,-Math.PI/3])ring(q,1,.016).rotation.y=a;for(const y of[0,.5,-.5]){const m=ring(q,Math.sqrt(1-y*y),.016);m.rotation.x=Math.PI/2;m.position.y=y}q.grp.rotation.x=.22}
  // ---- tolalar: har biridan miyaga
  const fibers=[];
  // yurakdagidek egilgan ingichka tolalar; t=0 miyada, 1 — jismda. Impuls faqat haqiqiy voqeada yuradi
  const NF=14,SF=PHONE?30:44;
  for(const id of['galaktika','tuynuk'].filter(i=>B[i])){const g=new T.BufferGeometry(),own={uD:{value:0},uK:{value:cols[1]},uP:{value:-9},uR:{value:0}},m=new T.LineSegments(g,mat({vertexShader:'attribute float t,ph;varying float vT,vH;void main(){vT=t;vH=ph;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'uniform float uD,uP;uniform vec3 uK;varying float vT,vH;void main(){float d=vT-uP+vH*.07;gl_FragColor=vec4(mix(uK,vec3(.6,.84,1.),.4)*uD*((.16+.42*vH)*(1.+.9*exp(-vT*7.))*(1.-.55*smoothstep(.75,1.,vT))+exp(-d*d*130.)*1.9),1.);}'},own));m.frustumCulled=false;m.renderOrder=2;scene.add(m);
    fibers.push({b:B[id],g,own,m,seed:Array.from({length:NF},(_,i)=>({o:[rnd()-.5,rnd()-.5,rnd()-.5].map(x=>x*2),q:[rnd()-.5,rnd()-.5,rnd()-.5].map(x=>x*2),h:rnd()}))})}
  const V=(x,y,z)=>new T.Vector3(x,y,z);
  /** Har tolaning 4 ta tayanch nuqtasi: miyadan chiqadi, chetga egilib, jismga kiradi */
  const bend={galaktika:b=>{const a=V(.62,.72,.1),e=b.pos.clone().add(V(b.r*.05,-b.r*.03,0)),L=a.distanceTo(e);return[a,a.clone().add(V(.62*L,.18*L,.1)),e.clone().add(V(.5*L,-.3*L,.1)),e]},
    tuynuk:b=>{const a=V(1.02,-.62,.1),e=b.pos.clone().add(V(0,b.r*.34,0)),L=a.distanceTo(e);return e.x-a.x>a.y-e.y?[a,a.clone().add(V(.42*L,.2*L,.1)),e.clone().add(V(-.12*L,.42*L,.1)),e]:[a,a.clone().add(V(.52*L,.02*L,.1)),e.clone().add(V(.3*L,.5*L,.1)),e]}};
  function wires(){for(const f of fibers){const P=bend[f.b.id](f.b),pos=[],t=[],ph=[];f.curve=new T.CubicBezierCurve3(...P);
      for(const{o,q,h}of f.seed){const c=new T.CubicBezierCurve3(P[0].clone().addScaledVector(V(...o),.05),P[1].clone().addScaledVector(V(...o),.15),P[2].clone().addScaledVector(V(...q),.15),P[3].clone().addScaledVector(V(...q),.035)),l=c.getPoints(SF);
        for(let i=0;i<SF;i++)for(const k of[i,i+1]){pos.push(l[k].x,l[k].y,l[k].z);t.push(k/SF);ph.push(h)}}
      f.g.setAttribute('position',new T.Float32BufferAttribute(pos,3));f.g.setAttribute('t',new T.Float32BufferAttribute(t,1));f.g.setAttribute('ph',new T.Float32BufferAttribute(ph,1))}}

  // ---- interfeys
  const mk=(tag,id,cls='ui')=>{const e=document.createElement(tag);e.id=id;e.className=cls;root.append(e);return e};
  const tabs=mk('nav','tabs'),halt=mk('button','halt'),tagBox=mk('div','stags',''),fps=mk('div','fps',''),backB=mk('button','orqaga'),listB=mk('button','royxat'),empty=mk('div','bosh',''),recBox=mk('div','rtags','');fps.hidden=new URLSearchParams(location.search).get('test')!=='1';listB.type='button';listB.hidden=empty.hidden=true;
  tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Koinot');halt.type=backB.type='button';halt.textContent='STOP';$('ask').append(halt);backB.textContent='← Orqaga';backB.hidden=true;backB.onclick=()=>open('');
  const tab={};TABS.forEach(id=>{const b=el('button',B[id].name,tabs);b.type='button';b.setAttribute('role','tab');b.setAttribute('aria-selected',false);b.onclick=()=>open(id===cur?'':id);tab[id]=b});
  BODIES.forEach(b=>{b.tag=el('div',b.name,tagBox);el('small',b.sub,b.tag);b.tag.dataset.id=b.id;b.tag.style.opacity=0});$('q').placeholder='Aresdan so‘rang';
  const send=$('ask').querySelector('button:not(#halt)');send.textContent='➤';send.setAttribute('aria-label','Yuborish');
  // STOP doim ekranda: ish ketsa qizil, tinch paytda bosilsa ham ishlaydi (navbatdagi ishlar bekor bo'ladi)
  const stat=$('stat'),work=()=>{halt.dataset.on=/^(thinking|approval)$/.test(stat.dataset.s)?1:0;halt.disabled=false;halt.textContent='STOP'};new MutationObserver(work).observe(stat,{attributes:true,attributeFilter:['data-s']});work();
  halt.onclick=async()=>{const on=halt.dataset.on==='1';halt.disabled=true;halt.textContent='…';const r=await fetch('/api/miya/control',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:'{"action":"cancel"}'}).catch(()=>null);
    halt.disabled=false;halt.textContent=!r?.ok?'Qayta':on?'To‘xtadi':'Ish yo‘q';setTimeout(work,1500)};
  $('film').textContent='O‘sishi';$('film').onclick=()=>{C.closeCard();if(cur!=='miya')open('miya');C.grow()};
  const homeBtn=$('home').onclick,note=$('note');$('home').onclick=e=>{if(cur==='miya')return homeBtn(e);open('')};

  // ---- kamera
  let straight=false,cur='',fly=null,D0=8,miyaNote='',sum=0,cnt=0,t0=0;const v=new T.Vector3(),w=new T.Vector3();
  const tan=()=>Math.tan(cam.fov*Math.PI/360),ph=()=>C.phoneView;
  /** Shu jism ekranni to'ldiradigan masofa */
  const reach=b=>b.r/tan()/Math.min(1,cam.aspect)*(ph()?1.12:b.id==='miya'?1.45:1.38);
  function goal(id){if(!id)return{t:HOME.clone(),d:D0,pitch:0};const b=B[id],t=b.pos.clone();if(id==='miya'&&!ph())t.y-=.15;
    if(b.mod){const k=.9*tan()*cam.aspect,wide=!ph();t.y+=b.r*(id==='tuynuk'?wide?.1:.2:wide?-.1:0);const R=b.r*(id==='tuynuk'?.95:1.04);return{t,d:Math.max(R*Math.sqrt(1+1/(k*k)),wide?b.r*2.3:0),pitch:0}} // eni ekranning 90%
    return{t,d:reach(b),pitch:.05}}
  /** TELEFON: o'lchamlar ekran eniga nisbatan (egasi, 2026-12-26). Joylar pikselda hisoblanadi: tugma va yozuvlar band qilgan joydan tashqarida, ustma-ust tushmaydi */
  const SIZE={miya:.62,galaktika:.65,tuynuk:.48,yurak:.26},HOME=new T.Vector3(),bb=C.sizes()[0];
  function phonePlace(){const w=innerWidth,h=innerHeight,bw=bb.max.x-bb.min.x,bhh=bb.max.y-bb.min.y,hw=hb.max.x-hb.min.x;
    const top=64,foot=h-114,LAB=32,GAP=6,k0=SIZE.miya*w/bw*.955; // .955 — yaqin tomoni kattaroq ko'rinishi hisobga olinadi
    const gh=.27*SIZE.galaktika*w,bh=bhh*k0,tu=.27*SIZE.tuynuk*w,td=.17*SIZE.tuynuk*w; // galaktika yarim bo'yi, miya bo'yi, tuynukning tepasi va pasti
    const need=LAB+2*gh+20+bh+tu*.55+td+LAB+GAP*3,s=Math.min(1,(foot-top)/need),free=Math.max(0,foot-top-need*s),pad=free/4;
    const gy=top+LAB+GAP+pad*.5+gh*s,by=gy+gh*s+20+pad+bh*s/2,ty=by+bh*s/2+(tu*.55)*s+pad*1.1+GAP;
    const k=k0*s,q=1/k;D0=h*q/2/tan();
    HOME.set((bb.max.x+bb.min.x)/2,(bb.max.y+bb.min.y)/2+(by-h/2)*q,0);
    const put=(b,x,y,rp)=>{const z=b.id==='galaktika'?-1.2:b.id==='yurak'?.2:0,m=(D0-z)/D0;b.pos.set(HOME.x+(x-w/2)*q*m,HOME.y-(y-h/2)*q*m,z);b.r=rp*q*m};
    B.miya.pos.set(0,0,0);B.miya.r=SIZE.miya*w*s/2*q;
    const gr=SIZE.galaktika*w*s/2*1.02,tr=SIZE.tuynuk*w*s/2*1.03,hs=SIZE.yurak*w*s/hw*.97,hr=hs*heartH;
    put(B.galaktika,w/2,gy,gr);put(B.tuynuk,w-tr-8,ty,tr);
    put(B.yurak,12+SIZE.yurak*w*s/2,Math.min(ty+td*s-4,foot-LAB-34)-hr,hr)}
  /** KOMPYUTER: nisbatlar telefondagidek, o'lchov — ekran bo'yi. Tuynuk va yurak miyaning ikki yonida, pastroqda */
  function widePlace(){const w=innerWidth,h=innerHeight,bw=bb.max.x-bb.min.x,bhh=bb.max.y-bb.min.y,hw=hb.max.x-hb.min.x;
    const top=w<1240?66:14,foot=h-78,LAB=36,ar=bhh/bw*.955;
    const u=Math.min((h-22-top-LAB-34)/(.54*SIZE.galaktika+SIZE.miya*ar),w*.62),gh=.27*SIZE.galaktika*u,bh=SIZE.miya*u*ar; // u — «telefon eni»
    const slack=Math.max(0,h-22-top-LAB-34-2*gh-bh)/3,gy=top+LAB+4+gh+slack,by=gy+gh+26+slack+bh/2,k=SIZE.miya*u/bw*.955,q=1/k;D0=h*q/2/tan();
    HOME.set((bb.max.x+bb.min.x)/2,(bb.max.y+bb.min.y)/2+(by-h/2)*q,0);
    const put=(b,x,y,rp)=>{const z=b.id==='galaktika'?-1.2:b.id==='yurak'?.2:0,m=(D0-z)/D0;b.pos.set(HOME.x+(x-w/2)*q*m,HOME.y-(y-h/2)*q*m,z);b.r=rp*q*m};
    const tr=.27*u,hs=SIZE.yurak*u/hw*.97,hr=hs*heartH,side=SIZE.miya*u/2;B.miya.pos.set(0,0,0);B.miya.r=side*q;
    put(B.galaktika,w/2,gy,SIZE.galaktika*u/2);
    put(B.tuynuk,Math.min(w/2+side+tr*.98,w-tr-14),foot-LAB-.36*tr-8,tr);
    put(B.yurak,Math.max(w/2-side-SIZE.yurak*u*.72,SIZE.yurak*u/2+16),foot-LAB-hr-6,hr)}
  function place(){ph()?phonePlace():widePlace();
    BODIES.forEach(b=>{if(b.grp){b.grp.position.copy(b.pos);b.grp.scale.setScalar(b.r*(b.id==='tuynuk'?1/OUT:1))}});
    const s=B.yurak.r/heartH;C.heart.grp.scale.setScalar(s);C.heart.grp.position.copy(B.yurak.pos).y-=heartC*s;C.heart.grp.position.x-=(hb.max.x+hb.min.x)/2*s;wires()}
  function open(id){if(id===cur&&!fly||id&&!B[id])return;if(C.busy)C.touch();C.closeCard();if(!miyaNote)miyaNote=note.textContent;
    if($('split').getAttribute('aria-pressed')==='true')$('split').click();
    cur=id;const g=goal(id);C.D=g.d;base.copy(g.t);C.still();fly={t:0,y:view.yaw,p:view.pitch,d:view.d,a:view.t.clone(),g};
    root.dataset.body=id;backB.hidden=!id;for(const k in tab)tab[k].setAttribute('aria-selected',k===id);if(tab[id])tab[id].scrollIntoView({inline:'center',block:'nearest'});
    labelsOn();if(B[id]?.mod)load(B[id])}
  // ---- haqiqiy sahnalar: galaktika va qora tuynuk
  const req=async(u,body)=>{const r=await fetch(u,{credentials:'same-origin',cache:'no-store',...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})}).catch(()=>null);if(!r)throw Error('Aloqa yo‘q. Qayta urinib ko‘ring.');const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Bajarilmadi. Qayta urinib ko‘ring.');return d};
  const cardOpen=()=>!$('card').hidden;
  let guard=0;
  function card(title){const b=$('cardb');if($('card').hidden){$('card').style.pointerEvents='none';clearTimeout(guard);guard=setTimeout(()=>$('card').style.pointerEvents='',420)} // yulduzni bosgan barmoq karta tugmasini ham bosib yubormasin
    $('card').dataset.id='';b.replaceChildren();el('h2',title,b);$('card').hidden=false;$('card').scrollTop=0;return b}
  /** Yozuvlar bir-birini va tugmalarni yopmaydi: o'ng, chap, past, tepa — bo'sh joyiga qo'yiladi */
  function labels(box,l,max,area,no){const used=no?[no]:[],out=[],mine=new Set();let n=0;while(box.children.length<max){const d=el('div','',box);d.append('');el('small','',d);d.style.opacity=0}
    for(const it of l){if(n>=max)break;const k=it.key+it.t+it.s,d=[...box.children].find(e=>e.dataset.k===k)??[...box.children].find(e=>!mine.has(e)&&e.style.opacity==='0');if(!d)continue;if(d.dataset.k!==k){d.dataset.k=k;d.firstChild.data=it.t.length>24?it.t.slice(0,23)+'…':it.t;d.lastChild.textContent=it.s;d._w=d.offsetWidth;d._h=d.offsetHeight}
      const w=d._w,h=d._h;let q=null;if(area&&it.z<1)for(const[x,y]of[[it.x+14,it.y-h/2],[it.x-14-w,it.y-h/2],[it.x-w/2,it.y+12],[it.x-w/2,it.y-12-h]]){const r=[x,y,x+w,y+h];if(x>area[0]&&y>area[1]&&r[2]<area[2]&&r[3]<area[3]&&!used.some(u=>r[0]<u[2]+6&&r[2]>u[0]-6&&r[1]<u[3]+3&&r[3]>u[1]-3)){q=r;break}}
      if(!q)continue;used.push(q);out.push([...q,it.it]);d.style.transform=`translate(${q[0].toFixed(1)}px,${q[1].toFixed(1)}px)`;d.style.opacity=1;mine.add(d);n++}
    for(const d of box.children)if(!mine.has(d))d.style.opacity=0;return out}
  const ctx=b=>({...C,b,T,cam,U,mat,DOT_F:C.DOT_F,PHONE,CALM,clamp,lerp,el,day,rnd,card,cardOpen,labels,closeCard:C.closeCard,post:req,reload:()=>load(b),refresh:labelsOn,brainPos:()=>B.miya.pos,goHome:()=>open(''),landed:()=>{b.wake=U.uTime.value+1.5},flying:()=>!!fly||cur!==b.id,fibre:t=>fibers.find(f=>f.b===b).curve.getPoint(clamp(t,0,1)),send:s=>{b.pulse=0;b.wake=Math.max(b.wake??0,U.uTime.value+s+1.2)},
    ask:(t,go)=>{const q=$('q');q.value=t;q.focus();q.setSelectionRange(t.length,t.length);if(go)$('ask').requestSubmit()}});
  B.galaktika.mod=makeSpiral(ctx(B.galaktika));B.tuynuk.mod=makeHole(ctx(B.tuynuk));const MODS=[B.galaktika,B.tuynuk];
  for(const b of MODS){b.grp=b.mod.grp;b.own=null;b.f=0;scene.add(b.grp)}
  function labelsOn(){const b=B[cur],m=b?.mod;note.textContent=cur==='miya'?miyaNote:m?m.note:'';listB.hidden=!m||!b.ok||!m.count()&&cur!=='tuynuk';if(m)listB.textContent=m.listName();
    empty.hidden=!m||!(b.err||b.ok&&!m.count());if(!empty.hidden){empty.replaceChildren();if(b.err)el('b',b.err,empty);else{el('b',m.empty[0],empty);el('span',m.empty[1],empty)}}}
  listB.onclick=()=>B[cur]?.mod?.list();
  async function load(b){try{const d=await req(b.mod.url);b.ok=true;b.err='';if(b.mod.set(d)){b.wake=U.uTime.value+2.5;b.pulse=0}}catch(e){b.err=b.ok?'':e.message}b.tag.lastChild.textContent=b.mod.sub();b.tag._w=0;if(B[cur]===b)labelsOn()} // yangilansa: tolada bitta impuls, shakl 100% yonadi
  MODS.forEach(load);setInterval(()=>document.hidden||MODS.forEach(load),6e5);let light=false;const glow0=C.bloom.strength;let glowOff=false;
  const project=(p,out)=>{out.copy(p).project(cam);out.x=(out.x+1)/2*innerWidth;out.y=(1-out.y)/2*innerHeight;return out};
  const pxR=b=>b.r*U.uPx.value/U.uDpr.value/Math.max(.1,cam.position.distanceTo(b.pos));
  /** Bosilgan jism: eng yaqin turgani */
  function hit(x,y){let best=null,bd=1e9;for(const b of BODIES){if(b.id==='halqalar'||b.id==='miya'||b.dim<.15)continue;project(b.pos,v);if(v.z>1)continue;const d=Math.hypot(v.x-x,v.y-y),r=Math.max(24,pxR(b)*1.05);if(d<r&&d/r<bd){bd=d/r;best=b}
      const q=b.box;if(q&&x>q[0]-6&&x<q[2]+6&&y>q[1]-6&&y<q[3]+6)return b}
    if(best)return best;if(B.miya.dim>.15&&C.pickBrain(x,y))return B.miya;if(!B.halqalar)return null;project(B.halqalar.pos,v);const d=Math.hypot(v.x-x,v.y-y)/pxR(B.halqalar);return d>.7&&d<1.1?B.halqalar:null}
  // telefonda tez surish: keyingi yoki oldingi jism
  let sw=null;const cv=$('c');cv.addEventListener('pointerdown',e=>sw=e.isPrimary?[e.clientX,e.clientY,performance.now()]:null);
  cv.addEventListener('pointerup',e=>{if(!sw||e.pointerType==='mouse')return;const dx=e.clientX-sw[0],dy=e.clientY-sw[1],ms=performance.now()-sw[2];sw=null;if(ms<280&&Math.abs(dx)>70&&Math.abs(dx)>2*Math.abs(dy)){const i=TABS.indexOf(cur),n=(i+(dx<0?1:-1)+TABS.length)%TABS.length;open(i<0?(dx<0?'galaktika':'tuynuk'):TABS[n])}});

  const api=window.AresScenes={
    get on(){return cur!=='miya'},
    tap:()=>false,
    names:['miya',...TABS.filter(i=>i!=='miya')],open:id=>open(id==='miya'?'':id),
    fit(){MODS.forEach(b=>b.grp||(b.grp=b.mod.grp));place();const g=goal(cur);C.D=g.d;base.copy(g.t);if(!fly){want.d=g.d;want.t.copy(g.t)}},
    before(dt){
      if(fly){fly.t=Math.min(1,fly.t+dt/(CALM?.01:FLY));const k=ease(fly.t),g=fly.g;view.t.copy(fly.a).lerp(g.t,k);view.d=Math.exp(lerp(Math.log(fly.d),Math.log(g.d),k))*(1+.12*Math.sin(Math.PI*k));view.yaw=lerp(fly.y,0,k);view.pitch=lerp(fly.p,g.pitch,k);
        Object.assign(want,{yaw:view.yaw,pitch:view.pitch,d:view.d});want.t.copy(view.t);if(fly.t>=1)fly=null}
      else if(B[cur]?.mod)want.t.copy(goal(cur).t); // shakl doim markazda
      if(!straight&&!C.busy){straight=true;want.yaw=0;want.pitch=0} // kirish harakatidan keyin to'g'ri turadi
      const seen=C.film?0:1,s=1-Math.exp(-dt/.28),now=U.uTime.value,solo=B[cur]?.mod;
      for(const b of BODIES){const main=b.id==='miya'||b.id==='yurak',to=cur?(b.id===cur?1:solo?0:b.id==='miya'?.22:FAR):main||b.wake>now?1:REST;b.dim+=((to)*(main?1:seen)-b.dim)*s;if(b.own)b.own.uD.value=b.dim}
      for(const b of MODS){b.f+=((cur===b.id)-b.f)*(1-Math.exp(-dt/.35));const T_=b.mod.tilt,on=b.dim>.012;b.grp.visible=on;if(!on)continue;const k=ease(clamp(b.f,0,1));b.grp.rotation.x=lerp(T_.home,T_.focus,k);b.grp.rotation.z=T_.roll;b.mod.detail(b.f,light);b.mod.frame(dt,b.dim,b.f)}
      C.bloom.strength=lerp(glow0,B.tuynuk.f>B.galaktika.f?0:.16,ease(clamp(Math.max(B.galaktika.f,B.tuynuk.f),0,1)));{const off=C.bloom.strength<.012;if(off!==glowOff&&(off?C.bloom.enabled:true)){glowOff=off;C.bloom.enabled=!off}} // tuynuk ichi qop-qora qolsin
      C.brain.grp.visible=B.miya.dim>.012;C.heart.grp.visible=B.yurak.dim>.012;C.flowPts.visible=B.miya.dim>.012;
      U.uDimB.value=B.miya.dim;U.uDimH.value=B.yurak.dim;C.fib.forEach(f=>f.visible=B.yurak.dim>.5&&B.miya.dim>.5);
      for(const f of fibers){const b=f.b,o=f.own;o.uD.value+=((cur?0:.75)-o.uD.value)*s;f.m.visible=o.uD.value>.01;if(b.pulse>=0){b.pulse+=dt/1.05;if(b.pulse>1.3)b.pulse=-1}o.uP.value=b.pulse>=0?b.pulse:-9}
      const t=now,R=B.halqalar?.rings;if(R)for(let i=0;i<3;i++){const a=t*(.16-.03*i)+i*2.1;R[i].rotation.set(Math.cos(a)*(.24+.05*i),Math.sin(a)*(.24+.05*i),0)}if(B.dnk)B.dnk.grp.rotation.y=t*.25;if(B.shar)B.shar.grp.rotation.y=t*.12},
    after(dt){{const m=B[cur]?.mod,t=note.textContent;if(m&&t!==m.note){if(t)miyaNote=t;note.textContent=m.note}}C.devsOff(cur!==''&&cur!=='miya'||ph());
      const used=[];for(const b of BODIES){const g=b.tag,home=!cur;if(!g._w){g._w=g.offsetWidth;g._h=g.offsetHeight}project(b.pos,v);const r=pxR(b);let x=v.x,y=v.y+r+4;
        if(b.id==='miya')y=v.y-bb.max.y*r/b.r-5-g._h;else if(b.id==='galaktika')y=v.y-r*.54-g._h-2;else if(b.id==='halqalar'){x=v.x-r*.86-g._w/2;y=v.y-r*.98}else if(b.id==='tuynuk')y=v.y+r*.3+4;else if(b.id==='dnk'&&!ph()){x=v.x+r*.3+g._w/2+8;y=v.y-g._h/2}
        x=clamp(x,g._w/2+8,innerWidth-g._w/2-8);const top=ph()?58:8,bot=innerHeight-(ph()?b.id==='tuynuk'?98:126:72),q=[x-g._w/2,y,x+g._w/2,y+g._h],ok=home&&!fly&&!C.busy&&v.z<1&&y>top&&q[3]<bot&&!used.some(u=>q[0]<u[2]+4&&q[2]>u[0]-4&&q[1]<u[3]+2&&q[3]>u[1]-2);
        if(ok)used.push(q);b.box=ok?q:null;g.style.transform=`translate(${q[0].toFixed(1)}px,${y.toFixed(1)}px)`;g.style.opacity=ok?1:0}
      {const b=B[cur],m=b?.mod,on=m&&!fly&&!cardOpen();if(m&&b.grp.visible)m.tags(recBox,on?[ph()?6:200,ph()?118:70,innerWidth-(ph()?6:70),innerHeight-(ph()?170:110)]:null);else for(const d of recBox.children)d.style.opacity=0;recBox.style.visibility=on?'':'hidden'}
      if(!fps.hidden){cnt++;t0||=performance.now();const t=performance.now()-t0;if(t>1000){fps.textContent=Math.round(cnt*1000/t)+' FPS';t0+=t;cnt=0}}},
    pick(x,y){if(fly)return;if(B[cur]?.mod?.pick(x,y))return;const b=hit(x,y);if(b&&b.id!==cur)open(b.id);else if(!b)C.hideCard()},
    lighter(){light=true},work:id=>B.galaktika.mod.work(id),changed(){MODS.forEach(load)},
    _get:()=>({hole:B.tuynuk.mod._get(),galaxy:B.galaktika.mod._get(),pts:Object.fromEntries(MODS.map(b=>[b.id,b.mod.points()])),seen:BODIES.filter(b=>(b.grp??(b.id==='miya'?C.brain:C.heart).grp).visible).map(b=>b.id),cur,fly:!!fly,D0,d:view.d,bodies:BODIES.map(b=>{project(b.pos,v);return{id:b.id,x:v.x,y:v.y,r:pxR(b),dim:b.dim}})})};
  return api}
