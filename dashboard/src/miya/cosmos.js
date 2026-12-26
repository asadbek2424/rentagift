/**
 * KOINOT — hammasi bitta 3D fazoda, har birining doimiy joyi bor. Miya markazda, qolganlari tola bilan unga ulangan.
 * HOZIR: JOYLASHUV NAMUNASI. Miya va yurak haqiqiy, qolganlari oddiy chizma (haqiqiy shakllar egasi tasdiqlagandan keyin).
 * pct — bosh ko'rinishda ekrandagi kattaligi, miyaga nisbatan. Uzoqdagisi shunga moslab kattaroq yasaladi.
 */
const $=i=>document.getElementById(i);
const FLY=1.2,REST=.3,FAR=.1; // uchish vaqti, tinch yorqinlik, birortasi ochiq paytda qolganlariniki
const BR=1.42; // miyaning yarim eni — 100%
// at — kompyuter, ph — tik telefon
const BODIES=[ // joylashuv — egasining chizmasi (2026-12-26)
  {id:'miya',name:'Miya',sub:'hozirgi ish',pct:1,at:[0,0,0],c:0},
  {id:'halqalar',name:'Halqalar',sub:'limit, qurilma, joriy ish',pct:1.3,at:[0,0,0],c:0},
  {id:'galaktika',name:'Galaktika',sub:'loyihalar',pct:.85,at:[0,2.42,-1.5],ph:[0,2.62,-1.5],c:1},
  {id:'dnk',name:'DNK',sub:'shaxsiyat',pct:.6,at:[.5,-2.92,0],c:1},
  {id:'shar',name:'Shar',sub:'reja',pct:.3,at:[2.95,.55,0],ph:[2.26,.78,0],c:2},
  {id:'tuynuk',name:'Qora tuynuk',sub:'eskirganlar',pct:.42,at:[2.75,-2.05,0],ph:[2.12,-2.5,0],c:1},
  {id:'yurak',name:'Yurak',sub:'agent holati',pct:.45,at:[-2.4,-2.15,.2],ph:[-1.98,-2.5,.2],c:5}];
const TABS=['miya','galaktika','dnk','shar','tuynuk','halqalar'];

export function makeScenes(C){
  const{T,scene,cam,U,mat,cols,view,want,base,PHONE,CALM,ease,clamp,lerp,el,rnd}=C,root=$('miya');
  root.classList.add('sahna','koinot');root.dataset.body='';root.dataset.scene='miya';
  const B=Object.fromEntries(BODIES.map(b=>[b.id,b])),hb=C.sizes()[1],heartH=(hb.max.y-hb.min.y)/2,heartC=(hb.max.y+hb.min.y)/2;
  BODIES.forEach(b=>{b.pos=new T.Vector3();b.r=1;b.dim=b.id==='miya'||b.id==='yurak'?1:REST});

  // ---- namuna shakllar: chizmadagidek oddiy chiziqlar
  const VS='varying vec3 vN,vV;void main(){vec4 m=modelViewMatrix*vec4(position,1.);vN=normalMatrix*normal;vV=-m.xyz;gl_Position=projectionMatrix*m;}',SG=PHONE?72:140;
  const LINE='uniform float uD;uniform vec3 uK;varying vec3 vN,vV;void main(){gl_FragColor=vec4(uK*(.4+.6*clamp(dot(normalize(vN),normalize(vV)),0.,1.))*uD,1.);}',GLASS='uniform float uD;uniform vec3 uK;varying vec3 vN,vV;void main(){float f=clamp(dot(normalize(vN),normalize(vV)),0.,1.);gl_FragColor=vec4(uK*(pow(1.-f,2.2)*.9+.07)*uD,1.);}';
  const add=(b,g,frag=LINE,o={})=>{const m=new T.Mesh(g,mat({vertexShader:VS,fragmentShader:frag,...o},b.own));m.frustumCulled=false;m.renderOrder=3;b.grp.add(m);return m},ring=(b,R,w=.014)=>add(b,new T.TorusGeometry(R,w,8,SG));
  for(const b of BODIES){if(b.id==='miya'||b.id==='yurak')continue;b.own={uD:{value:0},uK:{value:cols[b.c]}};b.grp=new T.Group();scene.add(b.grp)}
  B.halqalar.rings=[1,.945,.89].map(k=>ring(B.halqalar,k,.0085));
  {const g=B.galaktika;for(const[R,w]of[[1,.014],[.64,.014],[.2,.014]])ring(g,R,w).rotation.x=Math.PI/2;const c=add(g,new T.SphereGeometry(.17,24,14),GLASS);c.scale.y=.45;g.grp.rotation.x=.52}
  {const d=B.dnk,W=.24;for(const p of[0,Math.PI]){class H extends T.Curve{getPoint(t,o=new T.Vector3()){const a=p+t*Math.PI*3;return o.set(Math.cos(a)*W,1-2*t,Math.sin(a)*W)}}add(d,new T.TubeGeometry(new H(),PHONE?60:110,.026,7))}
    for(let i=1;i<12;i++){const t=i/12,a=t*Math.PI*3,m=add(d,new T.CylinderGeometry(.009,.009,W*2,5));m.position.y=1-2*t;m.rotation.set(0,-a,Math.PI/2,'YXZ')}}
  {const q=B.shar;add(q,new T.SphereGeometry(1,40,26),GLASS);for(const a of[0,Math.PI/3,-Math.PI/3])ring(q,1,.016).rotation.y=a;for(const y of[0,.5,-.5]){const m=ring(q,Math.sqrt(1-y*y),.016);m.rotation.x=Math.PI/2;m.position.y=y}q.grp.rotation.x=.22}
  {const t=B.tuynuk;const k=add(t,new T.SphereGeometry(.36,32,20),'void main(){gl_FragColor=vec4(0.,0.,0.,1.);}',{blending:T.NormalBlending,depthWrite:true});k.renderOrder=2;add(t,new T.SphereGeometry(.365,32,20),GLASS.replace('pow(1.-f,2.2)*.9+.07','pow(1.-f,4.)*.9'));for(const R of[1,.8,.6])ring(t,R,.017).rotation.x=Math.PI/2;t.grp.rotation.x=.24}
  // ---- tolalar: har biridan miyaga
  const fibers=[];
  for(const id of['galaktika','dnk','shar','tuynuk']){const g=new T.BufferGeometry(),own={uD:{value:0},uK:{value:cols[1]}},m=new T.LineSegments(g,mat({vertexShader:'attribute float t;varying float vT;void main(){vT=t;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'uniform float uD;uniform vec3 uK;varying float vT;void main(){gl_FragColor=vec4(uK*uD*(.35+.4*vT),1.);}'},own));m.frustumCulled=false;m.renderOrder=2;scene.add(m);fibers.push({b:B[id],g,own,seed:Array.from({length:PHONE?4:7},()=>[rnd()-.5,rnd()-.5,rnd()-.5])})}
  const ROOT={galaktika:[0,.98,-.1],dnk:[.42,-1.7,.05],shar:[1.25,.15,0],tuynuk:[.95,-.75,0]}; // miyadagi ulanish joyi
  const TIP={galaktika:.12,dnk:.98,shar:1,tuynuk:.72}; // jismning chetigacha
  function wires(){for(const f of fibers){const b=f.b,a=new T.Vector3(...ROOT[b.id]),dir=a.clone().sub(b.pos).normalize(),e=b.pos.clone().addScaledVector(dir,b.r*TIP[b.id]),L=e.distanceTo(a),pos=[],t=[],S=26;
      for(const s of f.seed){const o=new T.Vector3(...s),p1=a.clone().lerp(e,.35).addScaledVector(o,.16*L).add(new T.Vector3(0,-.06*L,0)),p2=a.clone().lerp(e,.72).addScaledVector(o,.1*L).add(new T.Vector3(0,-.04*L,0)),c=new T.CubicBezierCurve3(a.clone().addScaledVector(o,.05),p1,p2,e.clone().addScaledVector(o,.08));
        for(let i=0;i<S;i++)for(const k of[i,i+1]){pos.push(...c.getPoint(k/S).toArray());t.push(k/S)}}
      f.g.setAttribute('position',new T.Float32BufferAttribute(pos,3));f.g.setAttribute('t',new T.Float32BufferAttribute(t,1))}}

  // ---- interfeys
  const mk=(tag,id,cls='ui')=>{const e=document.createElement(tag);e.id=id;e.className=cls;root.append(e);return e};
  const tabs=mk('nav','tabs'),halt=mk('button','halt'),tagBox=mk('div','stags',''),fps=mk('div','fps',''),backB=mk('button','orqaga');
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
  let cur='',fly=null,D0=8,miyaNote='',sum=0,cnt=0,t0=0;const v=new T.Vector3(),w=new T.Vector3();
  const tan=()=>Math.tan(cam.fov*Math.PI/360),ph=()=>C.phoneView;
  /** Shu jism ekranni to'ldiradigan masofa */
  const reach=b=>b.r/tan()/Math.min(1,cam.aspect)*(ph()?1.12:b.id==='miya'?1.45:1.38);
  function goal(id){if(!id)return{t:new T.Vector3(ph()?0:.2,ph()?-.86:-.42,0),d:D0,pitch:.05};const b=B[id],t=b.pos.clone();if(id==='miya'&&!ph())t.y-=.15;return{t,d:reach(b),pitch:id==='galaktika'?.3:.05}}
  function place(){const p=ph();
    D0=p?Math.max(9.4/2/tan(),5.75/2/tan()/cam.aspect):Math.max(7.35/2/tan(),8.1/2/tan()/cam.aspect);
    BODIES.forEach(b=>{b.pos.set(...(p&&b.ph||b.at));b.r=b.pct*BR*(D0-b.pos.z)/D0;if(b.grp){b.grp.position.copy(b.pos);b.grp.scale.setScalar(b.r)}});
    const s=B.yurak.r/heartH;C.heart.grp.scale.setScalar(s);C.heart.grp.position.copy(B.yurak.pos).y-=heartC*s;wires()}
  function open(id){if(id===cur&&!fly||id&&!B[id])return;if(C.busy)C.touch();C.closeCard();if(!miyaNote)miyaNote=note.textContent;
    if($('split').getAttribute('aria-pressed')==='true')$('split').click();
    cur=id;const g=goal(id);C.D=g.d;base.copy(g.t);C.still();fly={t:0,y:view.yaw,p:view.pitch,d:view.d,a:view.t.clone(),g};
    root.dataset.body=id;backB.hidden=!id;for(const k in tab)tab[k].setAttribute('aria-selected',k===id);if(tab[id])tab[id].scrollIntoView({inline:'center',block:'nearest'});
    note.textContent=id==='miya'?miyaNote:id?'Joylashuv namunasi. Haqiqiy shakl va yozuvlar tasdiqdan keyin.':''}
  const project=(p,out)=>{out.copy(p).project(cam);out.x=(out.x+1)/2*innerWidth;out.y=(1-out.y)/2*innerHeight;return out};
  const pxR=b=>b.r*U.uPx.value/U.uDpr.value/Math.max(.1,cam.position.distanceTo(b.pos));
  /** Bosilgan jism: eng yaqin turgani */
  function hit(x,y){let best=null,bd=1e9;for(const b of BODIES){if(b.id==='halqalar'||b.id==='miya')continue;project(b.pos,v);if(v.z>1)continue;const d=Math.hypot(v.x-x,v.y-y),r=Math.max(24,pxR(b)*1.05);if(d<r&&d/r<bd){bd=d/r;best=b}
      const q=b.box;if(q&&x>q[0]-6&&x<q[2]+6&&y>q[1]-6&&y<q[3]+6)return b}
    if(best)return best;if(C.pickBrain(x,y))return B.miya;project(B.halqalar.pos,v);const d=Math.hypot(v.x-x,v.y-y)/pxR(B.halqalar);return d>.7&&d<1.1?B.halqalar:null}
  // telefonda tez surish: keyingi yoki oldingi jism
  let sw=null;const cv=$('c');cv.addEventListener('pointerdown',e=>sw=e.isPrimary?[e.clientX,e.clientY,performance.now()]:null);
  cv.addEventListener('pointerup',e=>{if(!sw||e.pointerType==='mouse')return;const dx=e.clientX-sw[0],dy=e.clientY-sw[1],ms=performance.now()-sw[2];sw=null;if(ms<280&&Math.abs(dx)>70&&Math.abs(dx)>2*Math.abs(dy)){const i=TABS.indexOf(cur),n=(i+(dx<0?1:-1)+TABS.length)%TABS.length;open(i<0?(dx<0?'galaktika':'halqalar'):TABS[n])}});

  const api=window.AresScenes={
    get on(){return cur!=='miya'},
    tap:()=>false,
    open:id=>open(id==='miya'?'':id),
    fit(){place();const g=goal(cur);C.D=g.d;base.copy(g.t);if(!fly){want.d=g.d;want.t.copy(g.t)}},
    before(dt){
      if(fly){fly.t=Math.min(1,fly.t+dt/(CALM?.01:FLY));const k=ease(fly.t),g=fly.g;view.t.copy(fly.a).lerp(g.t,k);view.d=Math.exp(lerp(Math.log(fly.d),Math.log(g.d),k))*(1+.12*Math.sin(Math.PI*k));view.yaw=lerp(fly.y,0,k);view.pitch=lerp(fly.p,g.pitch,k);
        Object.assign(want,{yaw:view.yaw,pitch:view.pitch,d:view.d});want.t.copy(view.t);if(fly.t>=1)fly=null}
      const seen=C.film?0:1,s=1-Math.exp(-dt/.28);
      for(const b of BODIES){const main=b.id==='miya'||b.id==='yurak',to=cur?(b.id===cur?1:b.id==='miya'?.22:FAR):main?1:REST;b.dim+=((to)*(main?1:seen)-b.dim)*s;if(b.own)b.own.uD.value=b.dim}
      U.uDimB.value=B.miya.dim;U.uDimH.value=B.yurak.dim;C.fib.forEach(f=>f.visible=B.yurak.dim>.5&&B.miya.dim>.5);
      for(const f of fibers)f.own.uD.value=f.b.dim*(cur&&cur!==f.b.id?.5:1);
      const t=U.uTime.value,R=B.halqalar.rings;for(let i=0;i<3;i++){const a=t*(.16-.03*i)+i*2.1;R[i].rotation.set(Math.cos(a)*(.24+.05*i),Math.sin(a)*(.24+.05*i),0)}B.dnk.grp.rotation.y=t*.25;B.shar.grp.rotation.y=t*.12},
    after(dt){C.devsOff(cur!==''&&cur!=='miya'||ph());
      const used=[];for(const b of BODIES){const g=b.tag,home=!cur;if(!g._w){g._w=g.offsetWidth;g._h=g.offsetHeight}project(b.pos,v);const r=pxR(b);let x=v.x,y=v.y+r+4;
        if(b.id==='miya')y=v.y-r*.8-g._h;else if(b.id==='galaktika')y=v.y-r*.42-g._h-2;else if(b.id==='halqalar'){x=v.x-r*.86-g._w/2;y=v.y-r*.98}else if(b.id==='tuynuk')y=v.y+r*.42+4;else if(b.id==='dnk'&&!ph()){x=v.x+r*.3+g._w/2+8;y=v.y-g._h/2}
        x=clamp(x,g._w/2+8,innerWidth-g._w/2-8);const top=ph()?72:14,bot=innerHeight-(ph()?134:72),q=[x-g._w/2,y,x+g._w/2,y+g._h],ok=home&&!fly&&!C.busy&&v.z<1&&y>top&&q[3]<bot&&!used.some(u=>q[0]<u[2]+4&&q[2]>u[0]-4&&q[1]<u[3]+2&&q[3]>u[1]-2);
        if(ok)used.push(q);b.box=ok?q:null;g.style.transform=`translate(${q[0].toFixed(1)}px,${y.toFixed(1)}px)`;g.style.opacity=ok?1:0}
      cnt++;t0||=performance.now();const t=performance.now()-t0;if(t>1000){fps.textContent=Math.round(cnt*1000/t)+' FPS';t0+=t;cnt=0}},
    pick(x,y){if(fly)return;const b=hit(x,y);if(b&&b.id!==cur)open(b.id);else if(!b)C.hideCard()},
    lighter(){},changed(){},
    _get:()=>({cur,fly:!!fly,D0,d:view.d,bodies:BODIES.map(b=>{project(b.pos,v);return{id:b.id,x:v.x,y:v.y,r:pxR(b),dim:b.dim}})})};
  return api}
