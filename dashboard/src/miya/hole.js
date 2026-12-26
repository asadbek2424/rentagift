/**
 * QORA TUYNUK — eskirgan va takror xotiralar. O'lchov birligi R: qora shar radiusi; disk 1,9R–8,5R. Guruh b.r = 8,5R qilib kattalashtiriladi.
 * Diskning orqa qismi og'irlik ta'sirida shar tepasidan yoy bo'lib ko'rinadi (LENS, view fazosida). Old qismi egilmaydi.
 * Har katta nuqta — bitta haqiqiy xotira: 30 kuni bori chetda, 1 kuni qolgani ichki chegarada. Mayda nuqtalar — diskning o'zi.
 */
export const OUT=8.5;const IN=1.9,DAYS=30,W=1.9; // W — aylanish tezligi: burchak tezlik = W·r^(-1.5)
const LENS=`uniform float uR;
 vec3 lens(vec3 p,vec3 c){vec3 d=p-c;float D=max(-d.z,0.),b=max(length(d.xy),.001*uR),b2=.5*(b+sqrt(b*b+8.*uR*D));d.xy*=b2/b;return c+d;}`;
const HEAD=`uniform float uTime,uPx,uD,uF;uniform vec3 uCol[7];varying vec3 vC;${LENS}
 vec3 tone(float r){float t=clamp((r-1.9)/6.6,0.,1.);return mix(mix(vec3(.95,.98,1.),mix(uCol[1],vec3(1.),.2),smoothstep(.03,.3,t)),uCol[2]*1.15,smoothstep(.26,.72,t));}
 float side(float a){return 1.-.34*cos(a);}`; // bir tomoni (chap) yorqinroq

export function makeHole(C){
  const{T,mat,cam,U,rnd,PHONE,CALM,clamp,lerp,el,day,b,DOT_F}=C;
  const grp=new T.Group();grp.rotation.order='ZXY';
  const own={uR:{value:1},uD:{value:0},uF:{value:0}},gs=()=>(rnd()+rnd()+rnd()+rnd()-2)*.87;
  const put=(m,o)=>{m.frustumCulled=false;m.renderOrder=o;grp.add(m);return m};
  const geo=o=>{const g=new T.BufferGeometry();for(const k in o)g.setAttribute(k,new T.Float32BufferAttribute(o[k][0],o[k][1]));return g};
  // zichlik ichkariga ko'payadi; radiuslar ingichka yo'laklarga yig'iladi
  const radius=()=>{const u=rnd()**1.45,r=IN*Math.pow(OUT/IN,u),k=Math.round(r*11)/11;return clamp(lerp(r,k,rnd()<.7?.86:0)+gs()*.012,IN,OUT)};

  // 1. qora shar
  const ball=put(new T.Mesh(new T.SphereGeometry(1,PHONE?40:64,PHONE?26:40),mat({vertexShader:'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'void main(){gl_FragColor=vec4(0.,0.,0.,1.);}',blending:T.NoBlending,depthWrite:true},own)),2);

  // shar bilan disk orasidan fon ko'rinmasin: ichi to'liq qora
  put(new T.Mesh(new T.PlaneGeometry(4.6,4.6),mat({vertexShader:'uniform float uR;varying vec2 vP;void main(){vP=position.xy;vec4 c=modelViewMatrix*vec4(0.,0.,0.,1.);c.xy+=position.xy*uR;gl_Position=projectionMatrix*c;}',fragmentShader:'uniform float uD;varying vec2 vP;void main(){gl_FragColor=vec4(0.,0.,0.,(1.-smoothstep(1.85,2.25,length(vP)))*min(1.,uD*2.));}',blending:T.NormalBlending},own)),2);

  // 2. disk ostidagi yumshoq nur
  {const nr=PHONE?26:44,na=PHONE?110:200,pos=[],ix=[];for(let i=0;i<=nr;i++){const r=lerp(IN-.12,OUT+.1,(i/nr)**1.5);for(let j=0;j<=na;j++){const a=j/na*Math.PI*2;pos.push(Math.cos(a)*r,0,Math.sin(a)*r)}}
    for(let i=0;i<nr;i++)for(let j=0;j<na;j++){const k=i*(na+1)+j;ix.push(k,k+1,k+na+1,k+1,k+na+2,k+na+1)}
    const g=geo({position:[pos,3]});g.setIndex(ix);
    put(new T.Mesh(g,mat({side:T.DoubleSide,vertexShader:`${HEAD}varying vec2 vQ;void main(){vQ=position.xz;vec3 c=(modelViewMatrix*vec4(0.,0.,0.,1.)).xyz,p=lens((modelViewMatrix*vec4(position,1.)).xyz,c);vC=vec3(0.);gl_Position=projectionMatrix*vec4(p,1.);}`,
      fragmentShader:`uniform float uTime,uD;uniform vec3 uCol[7];varying vec2 vQ;
       float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
       void main(){float r=length(vQ),t=(r-1.9)/6.6,a=atan(vQ.y,vQ.x);
        float thr=.62+.38*ns(vec2(r*17.,3.))*1.6-.2*ns(vec2(r*43.,9.));
        vec3 k=mix(vec3(.9,.96,1.),mix(uCol[1],uCol[2],smoothstep(.2,.8,t)),smoothstep(0.,.35,t));
        float I=(.36*exp(-t*7.5)+.12*exp(-t*2.2))*smoothstep(1.8,1.98,r)*smoothstep(8.6,6.6,r);
        gl_FragColor=vec4(k*I*thr*(1.-.36*cos(a))*uD,1.);}`},own)),3)}

  // 3. nuqtalar va yoysimon izlar
  const NP=PHONE?6000:23000,NS=PHONE?230:800,SEG=PHONE?8:12;
  const P={r:[],a:[],y:[],k:[]};for(let i=0;i<NP;i++){const r=radius(),t=(r-IN)/(OUT-IN),big=rnd()<.02;P.r.push(r);P.a.push(rnd()*6.2832);P.y.push(gs()*.022*r);P.k.push((big?1.25:lerp(.36,.62,t)*(.45+1.2*rnd()**2)),(big?2.1:1)*(.034+.026*rnd())*(PHONE?1.5:1))}
  const dust=put(new T.Points(geo({position:[new Float32Array(NP*3),3],aR:[P.r,1],aA:[P.a,1],aY:[P.y,1],aK:[P.k,2]}),mat({vertexShader:`attribute float aR,aA,aY;attribute vec2 aK;${HEAD}
    void main(){float a=aA-uTime*${W}*pow(aR,-1.5);vec3 c=(modelViewMatrix*vec4(0.,0.,0.,1.)).xyz,p=lens((modelViewMatrix*vec4(cos(a)*aR,aY,sin(a)*aR,1.)).xyz,c);
     float s=aK.y*uR*uPx/max(-p.z,.05),m=1.25;gl_PointSize=clamp(max(s,m),1.,uPx*.02);vC=tone(aR)*aK.x*side(a)*1.5*min(1.,.35+.65*s/m)*uD;gl_Position=projectionMatrix*vec4(p,1.);}`,fragmentShader:DOT_F},own)),4);
  const S={r:[],a:[],k:[]};for(let i=0;i<NS;i++){const r=radius(),t=(r-IN)/(OUT-IN),a=rnd()*6.2832,L=lerp(1.5,.5,t)*(.35+rnd()),q=lerp(.24,.36,t)*(.4+rnd());for(let j=0;j<SEG;j++)for(const h of[j,j+1]){S.r.push(r);S.a.push(a+L*h/SEG);S.k.push(q*(1-h/SEG)**1.3)}}
  const arcs=put(new T.LineSegments(geo({position:[new Float32Array(S.r.length*3),3],aR:[S.r,1],aA:[S.a,1],aK:[S.k,1]}),mat({vertexShader:`attribute float aR,aA,aK;${HEAD}
    void main(){float a=aA-uTime*${W}*pow(aR,-1.5);vec3 c=(modelViewMatrix*vec4(0.,0.,0.,1.)).xyz,p=lens((modelViewMatrix*vec4(cos(a)*aR,0.,sin(a)*aR,1.)).xyz,c);vC=tone(aR)*aK*side(a)*uD;gl_Position=projectionMatrix*vec4(p,1.);}`,fragmentShader:'varying vec3 vC;void main(){gl_FragColor=vec4(vC,1.);}'},own)),4);

  // 4. xotiralar
  const CAP=320,rg=new T.BufferGeometry(),A={};for(const[k,s]of[['position',3],['look',3]]){A[k]=new T.BufferAttribute(new Float32Array(CAP*s),s);A[k].setUsage(T.DynamicDrawUsage);rg.setAttribute(k,A[k])}rg.setDrawRange(0,0);
  put(new T.Points(rg,mat({vertexShader:`attribute vec3 look;varying float vS;${HEAD}
    void main(){vec3 c=(modelViewMatrix*vec4(0.,0.,0.,1.)).xyz,p=(modelViewMatrix*vec4(position,1.)).xyz;if(look.z<1.5)p=lens(p,c);
     vS=look.x;gl_PointSize=min(look.y*mix(.75,1.,uF)*uR*uPx/max(-p.z,.05),uPx*.09);vC=(fract(look.z)>.25?vec3(1.,.7,.3):vec3(.8,.92,1.))*look.x*max(uD,.45*step(.01,uD));gl_Position=projectionMatrix*vec4(p,1.);}`,
    fragmentShader:'varying vec3 vC;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;gl_FragColor=vec4(vC*(exp(-d*d*60.)*2.4+exp(-d*d*9.)*.55+exp(-abs(d-.62)*38.)*.35)*(1.-d*d),1.);}'},own)),5);

  let items=[],total=0,sel=null,spin=0,speed=1,moves=[],boxes=[],loaded=false,sig='';
  const at=it=>{const a=it.a-spin*W*Math.pow(it.r,-1.5);return[Math.cos(a)*it.r,0,Math.sin(a)*it.r]};
  /** 30 kun — chetda, 1 kun — ichki chegarada, muddati tugagani — chegaraning o'zida */
  const orbit=left=>left<=0?IN+.02:lerp(IN+.18,OUT-.35,(left-1)/(DAYS-1));
  function place(){const seen=new Map(items.map(i=>[i.id,i]));items=C.data.items.map(x=>{const o=seen.get(x.id);return{...x,r:orbit(x.left)+((x.id*.618)%1-.5)*.3*(x.left>1&&x.left<DAYS),a:o?.a??(x.id*2.39996)%6.2832}})}
  const v=new T.Vector3(),c=new T.Vector3(),mv=new T.Matrix4();
  /** Nuqtaning ekrandagi joyi — shaderdagi egilish bilan bir xil hisob */
  function screen(l){mv.multiplyMatrices(cam.matrixWorldInverse,grp.matrixWorld);c.set(0,0,0).applyMatrix4(mv);v.set(...l).applyMatrix4(mv).sub(c);const D=Math.max(-v.z,0),q=Math.max(Math.hypot(v.x,v.y),.001),k=.5*(q+Math.sqrt(q*q+8*own.uR.value*D))/q;v.x*=k;v.y*=k;v.add(c).applyMatrix4(cam.projectionMatrix);return[(v.x+1)/2*innerWidth,(1-v.y)/2*innerHeight,v.z]}
  const left=it=>it.left<=0?'Muddati tugagan, javobingizni kutyapti':`Butunlay o‘chirish so‘ralishiga ${it.left} kun qoldi`;

  function show(it,sure,err){sel=it.id;const box=C.card(it.title||'Xotira');el('p',it.text,box).style.whiteSpace='pre-line';el('small',it.why,box);const l=el('small',left(it),box);if(it.left<=3)l.className='late';
    if(sure)el('p','Butunlay o‘chsinmi? Avval baza nusxasi olinadi, keyin ro‘yxatga qaytmaydi.',box).className='msg';if(err)el('p',err,box).className='msg';
    const r=el('div',null,box);r.className='row';const btn=(t,f,bad)=>{const x=el('button',t,r);x.type='button';if(bad)x.className='bad';x.onclick=f;return x};
    const act=(path,body,kind)=>async()=>{r.querySelectorAll('button').forEach(x=>x.disabled=true);if(kind==='fall')el('small','Baza nusxasi olinyapti…',box);try{await C.post(path,body);leave(it,kind)}catch(e){show(it,false,e.message)}};
    if(sure){btn('Ha, o‘chirilsin',act('/api/scenes/tuynuk/delete',{id:it.id,tasdiq:true},'fall'),true);btn('Yo‘q',()=>show(it))}
    else{btn('Qaytarish',act('/api/scenes/tuynuk/restore',{id:it.id},'home'));btn('Muhim, saqla',act('/api/scenes/tuynuk/restore',{id:it.id,muhim:true},'home'));btn('O‘chirish',()=>show(it,true),true)}}
  function leave(it,kind){const from=at(it);items=items.filter(x=>x!==it);C.data.items=C.data.items.filter(x=>x.id!==it.id);total=Math.max(0,total-1);sel=null;C.closeCard();moves.push({it,kind,t:0,from});C.refresh();
    if(kind==='home')C.goHome()} // miyaga qanday qaytganini ko'rsatadi
  function list(msg){const box=C.card('Qora tuynukdagilar'),l=C.data?.checked;el('small',typeof msg==='string'?msg:l?`Oxirgi tekshiruv: ${new Date(l.at).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}. ${l.text}`:'Har kecha o‘zi tekshiradi.',box);
    {const r=el('div',null,box);r.className='row';const b=el('button','Hozir tekshirish',r);b.type='button';b.onclick=async()=>{b.disabled=true;b.textContent='Tekshiryapman…';try{const d=await C.post('/api/scenes/tuynuk/clean',{});await C.reload();if(C.cardOpen())list(d.text)}catch(e){if(C.cardOpen())list(e.message)}}}
    if(!items.length)return el('p','Hali bo‘sh',box);const u=el('ul',null,box);items.forEach(it=>{const x=el('button',it.title||it.text.slice(0,60),el('li',null,u));x.type='button';el('small',it.left<=0?'muddati tugagan':`${it.left} kun qoldi`,x);x.onclick=()=>show(it)});if(total>items.length)el('small',`Yana ${total-items.length} ta bor.`,box)}

  return{grp,url:'/api/scenes/tuynuk',tilt:{home:.13,focus:.236,roll:.1},
    set(d){const s=JSON.stringify(d);if(s===sig)return false;const first=!loaded,had=new Set(items.map(i=>i.id));sig=s;loaded=true;C.data=d;const more=d.total>total;total=d.total;place();
      // yangi tushgani miyadan tola bo'ylab uchib keladi
      if(!first)items.filter(i=>!had.has(i.id)).slice(0,12).forEach((it,i)=>{it.away=true;moves.push({it,kind:'in',t:-i*.12})});return!first&&more},
    count:()=>total,empty:['Hali bo‘sh','Eskirgan yoki takror xotira yo‘q. Har kecha o‘zi tekshiradi.'],sub:()=>total?`${total} xotira`:'hali bo‘sh',note:'Katta nuqta — bitta eskirgan xotira. Muddati yaqini markazga yaqin.',listName:()=>total?`Ro‘yxat (${total})`:'Tekshirish',list,
    detail(f,light){const k=(f>.02?1:.3)*(light?.6:1);dust.geometry.setDrawRange(0,NP*k|0);arcs.geometry.setDrawRange(0,(NS*k|0)*SEG*2)},
    points:()=>dust.geometry.drawRange.count+arcs.geometry.drawRange.count/2,
    frame(dt,dim,f){own.uR.value=b.r/OUT;own.uD.value=Math.pow(dim,.45);own.uF.value=f;speed+=((C.cardOpen()?0:1)-speed)*Math.min(1,dt*3);if(!CALM)spin+=dt*speed*.4;if(!C.cardOpen())sel=null;
      let n=0;const w=(p,x,y,z)=>{if(n>=CAP)return;A.position.setXYZ(n,...p);A.look.setXYZ(n++,x,y,z)};
      for(const it of items)if(!it.away)w(at(it),it.id===sel?1.5:it.left<=3?1.1:lerp(1,.75,it.left/DAYS),it.id===sel?1.15:.78,it.left<=3?.5:0);
      moves=moves.filter(m=>{m.t+=dt/(m.kind==='home'?2.3:m.kind==='in'?2.6:1.7);if(m.t>=1){if(m.kind==='home')C.landed();if(m.kind==='in')m.it.away=false;return false}if(m.t<0)return true;
        if(m.kind==='in'){grp.updateMatrixWorld();const q=m.t/.62,to=at(m.it);let p;if(q<1)p=grp.worldToLocal(C.fibre(q*q*(3-2*q))).toArray();else{const s=grp.worldToLocal(C.fibre(1)).toArray(),k=(m.t-.62)/.38,e=k*k*(3-2*k);p=s.map((x,i)=>lerp(x,to[i],e))}w(p,1.9,lerp(2.4,.78,clamp((q-1)/.6,0,1)),2);return true}
        if(m.kind==='home'){grp.updateMatrixWorld();const k=m.t*m.t*(3-2*m.t),to=C.brainPos().clone();to.y+=.15;to.z+=1.2;const q=grp.localToWorld(new T.Vector3(...m.from)).lerp(to,k);q.y+=Math.sin(Math.PI*k)*.25;q.z+=Math.sin(Math.PI*k)*.6;w(grp.worldToLocal(q).toArray(),2.2,2.6,2)}
        else{const r=m.it.r*Math.pow(1-m.t,.75),a=m.it.a-spin*W*Math.pow(m.it.r,-1.5)-9*m.t*m.t;w([Math.cos(a)*r,0,Math.sin(a)*r],1.5*clamp((r-.7)/.8,0,1),.95*(1-.5*m.t),.5)}return true});
      rg.setDrawRange(0,n);A.position.needsUpdate=A.look.needsUpdate=true},
    pick(x,y){const h=boxes.find(q=>x>=q[0]-4&&x<=q[2]+4&&y>=q[1]-4&&y<=q[3]+4);if(h)return show(h[4]),true;let best=null,bd=PHONE?30:24;for(const it of items){if(it.away)continue;const[a,q,z]=screen(at(it)),d=Math.hypot(a-x,q-y);if(z<1&&d<bd){bd=d;best=it}}if(best)show(best);return!!best},
    /** Muddati eng yaqinlarining nomi */
    tags(box,area){grp.updateMatrixWorld();boxes=C.labels(box,items.slice(0,PHONE?14:20).map(it=>{const[x,y,z]=screen(at(it));return{key:it.id,it,x,y,z,t:it.title||'Xotira',s:it.left<=0?'muddati tugagan':`${it.left} kun qoldi`}}),PHONE?4:8,area,(()=>{const[x,y]=screen([0,0,0]),e=Math.abs(screen([1,0,0])[0]-screen([-1,0,0])[0])/2||9;return[x-3*e,y-3*e,x+3*e,y+1.2*e]})())},
    _get:()=>({n:items.length,total,sel,moves:moves.length,items:items.map(it=>{const[x,y]=screen(at(it));return{id:it.id,r:it.r,left:it.left,x,y}})})}}
