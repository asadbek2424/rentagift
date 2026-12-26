/**
 * GALAKTIKA — loyihalar. 3 yengli logarifmik spiral: burchak = yeng·2.094 + 2.6·ln(r/r0) + tarqoqlik (chetga qarab ko'payadi). Radius 1 birlik.
 * Har yorqin to'da — bitta loyiha; kichik yulduzlari — vazifalari (bajarilgani oq, qolgani ko'k, kechikkani qizil). Oxirgi 3 kunda ishlangani markazga yaqin, 14 kun tegilmagani chetda va xira.
 */
const R0=.11,TURN=2.6,ARM=2.0944,CORE=.24;
const STATUS={active:'faol',paused:'to‘xtatilgan',done:'tugagan',idea:'g‘oya'};
const armAt=(r,arm,s=0)=>{const a=arm*ARM+TURN*Math.log(r/R0)+s;return[Math.cos(a)*r,Math.sin(a)*r]};

export function makeSpiral(C){
  const{T,mat,cam,U,rnd,PHONE,CALM,clamp,lerp,el,day,b,DOT_F}=C,grp=new T.Group();grp.rotation.order='ZXY';
  const own={uS:{value:1},uD:{value:0},uF:{value:0}},gs=()=>(rnd()+rnd()+rnd()+rnd()-2)*.87;
  const disk=new T.Group();grp.add(disk);const put=(m,o)=>{m.frustumCulled=false;m.renderOrder=o;disk.add(m);return m};

  // 1. yumshoq nur: yenglar bulutlari va yumaloq markaz
  {const g=new T.PlaneGeometry(2.5,2.5);g.rotateX(-Math.PI/2);put(new T.Mesh(g,mat({side:T.DoubleSide,vertexShader:'varying vec2 vQ;void main(){vQ=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`uniform float uD;uniform vec3 uCol[7];varying vec2 vQ;
     float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
     void main(){float r=length(vQ);if(r>1.24)discard;float a=atan(vQ.y,vQ.x),n=ns(vQ*7.+3.)*.6+ns(vQ*17.)*.4;
      float ph=a-${TURN}*log(max(r,.02)/${R0})+(n-.5)*.5,arm=pow(.5+.5*cos(3.*ph),mix(3.2,1.7,r));
      float fall=smoothstep(1.2,.55,r)*smoothstep(.02,.2,r);
      vec3 k=mix(mix(uCol[1],vec3(1.),.35),uCol[2],smoothstep(.12,.55,r));
      vec3 o=k*(arm*(.08+.42*n*n)+.016)*fall*mix(1.05,.6,r)+vec3(.95,.98,1.)*(exp(-r*r/.01)*.22+exp(-r*r/.05)*.07);
      gl_FragColor=vec4(o*uD,1.);}`},own)),3)}
  put(new T.Mesh(new T.PlaneGeometry(1.1,1.1),mat({vertexShader:'uniform float uS;varying vec2 vP;void main(){vP=position.xy/.55;vec4 c=modelViewMatrix*vec4(0.,0.,0.,1.);c.xy+=position.xy*uS*vec2(1.,.82);gl_Position=projectionMatrix*c;}',fragmentShader:'uniform float uD;varying vec2 vP;void main(){float d=dot(vP,vP);gl_FragColor=vec4(vec3(.93,.97,1.)*(exp(-d*34.)*.8+exp(-d*9.)*.13)*(1.-smoothstep(.6,1.,d))*uD,1.);}'},own)),3);

  // 2. yulduzlar
  const N=PHONE?7600:29000,pos=[],lk=[],K=PHONE?1.45:1;
  for(let i=0;i<N;i++){const u=rnd();let x,y,z,c,q,s;
    if(u<.23){const r=Math.abs(gs())*.105,a=rnd()*6.2832,h=gs()*.062*Math.exp(-r*4);x=Math.cos(a)*r;z=Math.sin(a)*r;y=h;c=r<.1?0:.35;q=.5*(PHONE?1:.55);s=.0085+.006*rnd()}
    else if(u<.86){const r=lerp(.1,1,rnd()**.82),ridge=rnd()<.42,sp=(.1+.36*r*r)*(ridge?.42:1);[x,z]=armAt(r,i%3,gs()*sp);y=gs()*.012*(1.4-r);c=ridge?lerp(.25,.75,r):rnd()<.12?0:lerp(.6,1,rnd());q=(ridge?.5:.42)*(PHONE?1:.62)*lerp(.8,.8,r)*(.35+1.3*rnd()**2);s=(rnd()<.025?.024:.0085+.008*rnd())}
    else{const r=Math.sqrt(rnd())*1.08,a=rnd()*6.2832;x=Math.cos(a)*r;z=Math.sin(a)*r;y=gs()*.02;c=rnd()<.3?0:1;q=.26+.3*rnd();s=.0075+.005*rnd()}
    pos.push(x,y,z);lk.push(c,q,s*K)}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('look',new T.Float32BufferAttribute(lk,3));
  const stars=put(new T.Points(g,mat({vertexShader:`attribute vec3 look;uniform float uTime,uPx,uD,uS;uniform vec3 uCol[7];varying vec3 vC;
    void main(){vec4 m=modelViewMatrix*vec4(position,1.);float s=look.z*uS*uPx/max(-m.z,.05),l=1.3;gl_PointSize=clamp(max(s,l),1.,uPx*.02);
     vec3 k=look.x<.5?mix(vec3(.96,.98,1.),mix(uCol[1],vec3(1.),.25),look.x*2.):mix(uCol[1],uCol[2],look.x*2.-1.);
     vC=k*look.y*1.75*min(1.,.4+.6*s/l)*(.82+.18*sin(uTime*1.3+position.x*90.+position.z*70.))*uD;gl_Position=projectionMatrix*m;}`,fragmentShader:DOT_F},own)),4);

  // 3. loyihalar va vazifalar
  const CAP=700,rg=new T.BufferGeometry(),A={};for(const[k,s]of[['position',3],['look',4]]){A[k]=new T.BufferAttribute(new Float32Array(CAP*s),s);rg.setAttribute(k,A[k])}rg.setDrawRange(0,0);
  const own2={...own,uSel:{value:-1}};
  put(new T.Points(rg,mat({depthTest:false,vertexShader:`attribute vec4 look;uniform float uPx,uD,uS,uF,uSel;uniform vec3 uCol[7];varying vec3 vC;varying float vK;
    void main(){vec4 m=modelViewMatrix*vec4(position,1.);vK=look.w;float on=step(abs(float(gl_VertexID)-uSel),.5);gl_PointSize=min(look.z*(1.+on*.5)*uS*uPx/max(-m.z,.05),uPx*.16);
     vC=(look.x<.5?vec3(.97,.99,1.):look.x<1.5?mix(uCol[2],uCol[1],.45):vec3(1.,.45,.4))*look.y*(1.+on*.6)*uD*(look.w>.5?1.:mix(.0,1.,uF));gl_Position=projectionMatrix*m;}`,
    fragmentShader:'varying vec3 vC;varying float vK;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;float a=vK>.5?exp(-d*d*130.)*1.9+exp(-d*d*20.)*.38+exp(-d*d*4.)*.09:exp(-d*d*16.)*1.7+exp(-d*d*4.)*.22;gl_FragColor=vec4(vC*a*(1.-d*d),1.);}'},own2)),5);

  let items=[],hints=[],nodes=[],sig='',loaded=false,sel=-1,spin=.6,speed=1,boxes=[];
  /** 1 — oxirgi 3 kunda ishlangan faol loyiha, 0 — 14 kun tegilmagan */
  const warm=it=>{const d=Math.max(0,Date.now()-new Date(it.last.at))/864e5;return(d<=3?1-.05*d:Math.max(0,.72*(1-(d-3)/11)))*(it.status==='active'?1:.45)};
  let working=null,beat=0,sparks=[],shift=null;const flash=new Map(),born=new Map(); // chaqnash va tug'ilish vaqtlari (uTime)
  const child=(j,n)=>{const y=1-2*(j+.5)/n,r=Math.sqrt(1-y*y),a=j*2.39996,k=.042+.03*Math.min(1,n/16)+.016*(j%3);return[Math.cos(a)*r*k,y*k*.6,Math.sin(a)*r*k]};
  function build(){const done=[],was=new Map(nodes.map(n=>[n.key,n.p]));nodes=[];[...items].sort((a,c)=>warm(c)-warm(a)||a.id-c.id).forEach((it,i)=>{it.h=warm(it);let best=null,bs=-9;const r0=lerp(.9,CORE+.08,it.h);
      for(const dr of[0,.05,-.05,.11,-.1,.18])for(let m=0;m<3;m++){const r=clamp(r0+dr,CORE+.03,.95),[x,z]=armAt(r,(i+m)%3),d=Math.min(1,...done.map(o=>Math.hypot(o[0]-x,o[1]-z)))-Math.abs(dr)*1.2;if(d>bs+.001){bs=d;best=[x,z]}}
      done.push(best);const l=lerp(.42,1,it.h);nodes.push({it,key:'p'+it.id,p:[best[0],.012,best[1]],k:[0,1.25*l,.21+.04*Math.min(1,it.tasks.length/12),1]});
      it.tasks.forEach((x,j)=>{const o=child(j,it.tasks.length);nodes.push({it,x,key:'t'+x.id,p:[best[0]+o[0],.012+o[1],best[1]+o[2]],k:[x.open?(x.due&&new Date(x.due)<Date.now()?2:1):0,(x.open?1.15:.95)*lerp(.55,1,it.h),.044,0]})})});
    nodes=nodes.slice(0,CAP-8);const now=U.uTime.value;nodes.forEach(n=>{const o=was.get(n.key);n.to=n.p;n.from=o??n.p;n.p=[...n.from]});shift=was.size?now:null;sel=-1;draw(now)}
  /** Joyi, chaqnashi, tug'ilishi va miyadan kelgan impulslar — har kadrda */
  function draw(now){const e=shift===null?1:clamp((now-shift)/1.4,0,1),k=e*e*(3-2*e);let i=0;if(e>=1)shift=null;
    for(const n of nodes){for(let j=0;j<3;j++)n.p[j]=lerp(n.from[j],n.to[j],k);let[c,b,s,w]=n.k;
      const f=flash.get(n.key);if(f!==undefined){const t=(now-f)/2.6;if(t>=1)flash.delete(n.key);else if(t<0)c=1;else{const q=Math.sin(Math.PI*Math.min(1,t*1.6+.12))*(1-t);c=0;b*=1+4*q;s*=1+3.2*q}}
      const g=born.get(n.key);if(g!==undefined){const t=(now-g)/2.4;if(t>=1)born.delete(n.key);else{const q=clamp(t*2.2,0,1);s*=t<0?0:q*(1+2.6*Math.sin(Math.PI*clamp(t*1.25,0,1)));b*=t<0?0:1+2*(1-t)}}
      if(!n.x&&n.it.id===working){const q=.5+.5*Math.sin(now*4);b*=1.25+.6*q;s*=1.15+.2*q}
      A.position.setXYZ(i,...n.p);A.look.setXYZW(i++,c,b,s,w)}
    for(const s of sparks){A.position.setXYZ(i,...s.p);A.look.setXYZW(i++,0,1.7*s.b,.13,1)}
    A.position.needsUpdate=A.look.needsUpdate=true;rg.setDrawRange(0,i)}
  const v=new T.Vector3(),screen=n=>{v.set(...n.p).applyMatrix4(disk.matrixWorld).project(cam);return[(v.x+1)/2*innerWidth,(1-v.y)/2*innerHeight,v.z]};

  const pct=it=>it.total?Math.round(it.done/it.total*100):null;
  const late=x=>x.open&&x.due&&new Date(x.due)<Date.now(),due=x=>x.open?x.due?`muddat ${day(x.due)}${late(x)?', kechikkan':''}`:'muddatsiz':'bajarilgan';
  const row=(u,t,s,f,done)=>{const x=el('button',t,el('li',null,u));x.type='button';if(done)x.dataset.done='';if(s)el('small',s,x);x.onclick=f;return x};
  /** «Aresga topshirish»: aniq vazifa bo'lsa darhol boshlaydi, bo'lmasa so'rov maydoni tayyorlanadi */
  const next=it=>it.tasks.filter(x=>x.open).sort((a,c)=>(a.due?+new Date(a.due):9e15)-(c.due?+new Date(c.due):9e15)||a.id-c.id)[0];
  const give=(it,x)=>{C.closeCard();x?C.ask(`«${it.name}» loyihasidagi shu vazifani bajar va tugagach bajarildi deb belgila (vazifa #${x.id}): ${x.text}`,true):C.ask(`«${it.name}» loyihasi bo‘yicha: `)};
  function show(it,err){sel=nodes.findIndex(n=>n.it===it&&!n.x);const box=C.card(it.name),p=pct(it),t=next(it);if(it.description)el('p',it.description,box);
    el('small',`Holati: ${[STATUS[it.status]??it.status,it.id===working?'ARES hozir ishlayapti':'',it.tech].filter(Boolean).join(', ')}`,box);
    if(p!==null){const g=el('div',null,box);g.className='foiz';el('b',p+'%',g);const m=el('i',null,g);m.style.setProperty('--p',p+'%');el('span',`${it.total} tadan ${it.done} tasi bajarildi`,g)}
    if(err)el('p',err,box).className='msg';
    const r=el('div',null,box);r.className='row';const btn=(q,f)=>{const x=el('button',q,r);x.type='button';x.onclick=f;return x};
    btn('Aresga topshirish',()=>give(it,t)).className='main';btn('Vazifa qo‘shish',()=>addTask(it));
    btn(it.status==='paused'?'Davom ettirish':'To‘xtatib turish',async()=>{r.querySelectorAll('button').forEach(x=>x.disabled=true);try{await C.post('/api/scenes/galaktika/status',{project:it.id,status:it.status==='paused'?'active':'paused'});await C.reload();again(it.id)}catch(e){show(it,e.message)}});
    if(t)el('small',`Topshirsangiz, shundan boshlaydi: ${t.text.slice(0,120)}`,box);
    el('h3','Oxirgi ishi',box);el('p',it.last.text,box).style.margin='0';el('small',day(it.last.at),box);
    el('h3',`Vazifalari (${it.tasks.length})`,box);if(it.tasks.length){const u=el('ul',null,box);it.tasks.forEach(x=>{const q=row(u,x.text,due(x),()=>one(it,x,true),!x.open);if(late(x))q.lastChild.className='late'})}else el('p','Hali bo‘sh',box);
    el('h3',`Fayllari (${it.files.length})`,box);if(it.files.length){const u=el('ul',null,box);it.files.forEach(x=>row(u,x.name,day(x.at),()=>one(it,x,false)))}else el('p','Hali bo‘sh',box);
    if(it.more)el('small',`Yana ${it.more} ta eski yozuv bor.`,box)}
  function one(it,x,task){sel=nodes.findIndex(n=>n.x===x);const box=C.card(task?'Vazifa':'Fayl');el('p',x.text??x.name,box).style.whiteSpace='pre-line';el('small',task?`${due(x)}, qo‘shilgan ${day(x.at)}`:day(x.at),box);
    const r=el('div',null,box);r.className='row';if(task&&x.open){const k=el('button','Aresga topshirish',r);k.type='button';k.onclick=()=>give(it,x)}const k=el('button','Loyiha: '+it.name,r);k.type='button';k.onclick=()=>show(it)}
  const again=(id,err)=>{const it=items.find(x=>x.id===id);if(it&&C.cardOpen())show(it,err)};
  function addTask(it,err,val=''){const box=C.card('Yangi vazifa');el('small','Loyiha: '+it.name,box);const f=el('form',null,box);f.style.marginTop='10px';const t=el('textarea',null,f);t.className='f';t.style.minHeight='76px';t.maxLength=1000;t.placeholder='Nima qilish kerak?';t.value=val;if(err)el('p',err,f).className='msg';
    const r=el('div',null,f);r.className='row';const ok=el('button','Qo‘shish',r);ok.type='submit';const no=el('button','Bekor',r);no.type='button';no.onclick=()=>show(it);t.focus();
    f.onsubmit=async e=>{e.preventDefault();const text=t.value.trim();if(text.length<2)return t.focus();ok.disabled=true;try{await C.post('/api/scenes/galaktika/task',{project:it.id,text});await C.reload();again(it.id)}catch(x){addTask(it,x.message,text)}}}
  function list(){sel=-1;const box=C.card('Loyihalar');if(items.length){const u=el('ul',null,box);[...items].sort((a,c)=>c.h-a.h).forEach(it=>row(u,it.name,`${STATUS[it.status]??it.status}, oxirgi ish ${day(it.last.at)}`,()=>show(it)))}else el('p','Hali bo‘sh',box);
    if(!hints.length)return;el('h3','Shular to‘g‘rimi? Tasdiqlasangiz, loyihasiga qo‘shiladi',box);
    hints.slice(0,30).forEach(h=>{const d=el('div',null,box);d.className='hint';el('p',h.title,d);el('small','Loyiha: '+h.project,d);const r=el('div',null,d);r.className='row';for(const[t,ok]of[['To‘g‘ri',true],['Yo‘q',false]]){const x=el('button',t,r);x.type='button';x.onclick=async()=>{r.querySelectorAll('button').forEach(z=>z.disabled=true);try{await C.post('/api/scenes/galaktika/hint',{id:h.id,ok});d.remove();hints=hints.filter(z=>z!==h);C.reload()}catch(e){r.querySelectorAll('button').forEach(z=>z.disabled=false);el('small',e.message,d)}}}})}

  return{grp,url:'/api/scenes/galaktika',tilt:{home:.64,focus:.48,roll:.09},
    set(d){const s=JSON.stringify(d);if(s===sig)return false;const first=!loaded,open=new Set(items.flatMap(it=>it.tasks.filter(x=>x.open).map(x=>x.id))),had=new Set(items.map(i=>i.id));sig=s;loaded=true;items=d.items;hints=d.hints;working=d.working??null;
      if(!first){const t=U.uTime.value+(C.flying()?1.3:.15);items.forEach(it=>{if(!had.has(it.id))born.set('p'+it.id,t+.9),C.send(1.2);it.tasks.forEach(x=>{if(!x.open&&open.has(x.id))flash.set('t'+x.id,t)})})}
      build();return!first},
    work(id){working=id;beat=9},
    count:()=>items.length,empty:['Hali bo‘sh','Aresga «Yangi loyiha och: nomi» deb yozing.'],sub:()=>items.length?`${items.length} loyiha`:'hali bo‘sh',note:'Katta yulduz — loyiha, kichiklari — vazifalari: oq bajarilgan, ko‘k qolgan, qizil kechikkan.',listName:()=>`Ro‘yxat (${items.length})${hints.length?`, tasdiqlang ${hints.length}`:''}`,list,
    detail(f,light){stars.geometry.setDrawRange(0,N*(f>.02?1:.24)*(light?.6:1)|0)},points:()=>stars.geometry.drawRange.count,
    frame(dt,dim,f){own.uS.value=b.r;own.uD.value=Math.pow(dim,.5);own.uF.value=f;speed+=((C.cardOpen()?0:1)-speed)*Math.min(1,dt*3);if(!CALM)spin+=dt*.05*speed;disk.rotation.y=spin;
      // ARES loyihada ishlayapti: miyadan o'sha yulduzga impuls
      if(working!==null){beat+=dt;if(beat>2.2){beat=0;const n=nodes.find(n=>!n.x&&n.it.id===working);if(n){sparks.push({n,t:0,p:[0,0,0],b:0});if(f<.5)C.send(1.2)}}}
      if(sparks.length){grp.updateMatrixWorld();sparks=sparks.filter(s=>{s.t+=dt/1.7;if(s.t>=1)return false;const q=Math.min(1,s.t/.62),w=disk.worldToLocal(C.fibre(q));const e=clamp((s.t-.62)/.38,0,1),k=e*e*(3-2*e);s.p=w.toArray().map((x,i)=>lerp(x,s.n.p[i],k));s.b=Math.min(1,s.t*6);return true})}
      draw(U.uTime.value);if(!C.cardOpen())sel=-1;own2.uSel.value=sel},
    pick(x,y){const h=boxes.find(q=>x>=q[0]-4&&x<=q[2]+4&&y>=q[1]-4&&y<=q[3]+4);if(h)return show(h[4]),true;let best=null,bd=PHONE?28:22;for(const n of nodes){const[a,q,z]=screen(n),d=Math.hypot(a-x,q-y)-(n.x?0:10);if(z<1&&d<bd){bd=d;best=n}}if(best)best.x?one(best.it,best.x,true):show(best.it);return!!best},
    tags(box,area){grp.updateMatrixWorld();boxes=C.labels(box,nodes.filter(n=>!n.x).map(n=>{const[x,y,z]=screen(n),o=n.it.tasks.filter(t=>t.open).length;return{key:n.it.id,it:n.it,x,y,z,t:n.it.name,s:(STATUS[n.it.status]??n.it.status)+(o?`, ${o} vazifa`:'')}}),PHONE?7:12,area)},
    _get:()=>({working,sparks:sparks.length,flash:flash.size,born:born.size,n:items.length,hints:hints.length,nodes:nodes.length,items:nodes.filter(n=>!n.x).map(n=>{const[x,y]=screen(n);return{name:n.it.name,r:Math.hypot(n.p[0],n.p[2]),h:n.it.h,x,y,b:n.k[1]}}),kids:nodes.filter(n=>n.x).map(n=>({open:n.x.open,c:n.k[0]}))})}}
