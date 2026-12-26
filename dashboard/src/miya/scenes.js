/**
 * MIYA SAHNALARI — hammasi bitta nuqtalar to'plamidan. Har nuqtaning har sahnada o'z joyi bor, shader 1,5 s da ko'chiradi.
 * 0-sahna (miya) joylari mavjud modeldan olinadi: ketayotganda miya nuqtalari shu to'plamga almashadi, qaytganda — o'zi qoladi.
 * Yirik nuqta = bazadagi bitta yozuv (/api/scenes/:nom). Maydalari faqat shakl.
 * Yangi sahna qo'shish: LIST ga {id, name, make} — make nuqtalar joyini va yozuvlarini beradi (galaxy.js ga qarang).
 */
import {makeGalaxy} from './galaxy.js';

const $=i=>document.getElementById(i);
const LIST=[{id:'miya',name:'Miya'},{id:'galaktika',name:'Galaktika',make:makeGalaxy}];
const MOVE_S=1.5;

export function makeScenes(C){
  const{T,scene,cam,U,mat,DOT_F,cols,rnd,view,want,base,PHONE,CALM,ease,clamp,lerp,el}=C;
  const root=$('miya'),N=PHONE?8000:30000,src=C.dots.geometry.attributes;
  root.classList.add('sahna');root.dataset.scene='miya';

  // ---------------------------------------------------------------- nuqtalar
  const g=new T.BufferGeometry(),skip=Math.max(1,Math.floor(src.position.count/N)),A={};
  const attr=(k,s,f)=>{const a=new Float32Array(N*s);if(f)for(let i=0;i<N;i++){const v=f(i);s===1?a[i]=v:a.set(v,i*s)}g.setAttribute(k,A[k]=new T.BufferAttribute(a,s))};
  attr('position',3,i=>src.position.array.subarray(i*skip*3,i*skip*3+3));attr('nrm',3,i=>src.nrm.array.subarray(i*skip*3,i*skip*3+3));
  attr('part',1,i=>src.part.array[i*skip]);attr('rd',3,()=>[rnd(),rnd(),rnd()]);
  const own={uFrom:{value:0},uTo:{value:0},uMix:{value:1},uDim:{value:1},uM:{value:LIST.map(()=>new T.Matrix3())}},S={};
  LIST.forEach((d,k)=>{if(!d.make)return;attr('p'+k,3);attr('q'+k,3); // q: rang (0–6 mavzu rangi, 7 — oq), yorug'lik, o'lcham
    own['uGrow'+k]={value:9}});
  const VS=k=>`uniform mat3 uM[${LIST.length}];uniform int uFrom,uTo;uniform float uMix,uTime,uPx,uDim;uniform vec3 uCol[7];attribute vec3 nrm,rd;attribute float part;${LIST.map((d,i)=>d.make?`attribute vec3 p${i},q${i};uniform float uGrow${i};`:'').join('')}
   ${k?'attribute float tail;':''}varying vec3 vC;
   vec3 P(int s){${LIST.map((d,i)=>d.make?`if(s==${i})return uM[${i}]*p${i};`:'').join('')}return position;}
   vec3 Q(int s){${LIST.map((d,i)=>d.make?`if(s==${i})return q${i}*vec3(1.,step(length(p${i}.xz),uGrow${i}),1.);`:'').join('')}
     float f=dot(normalize(normalMatrix*nrm),normalize(-(modelViewMatrix*vec4(position,1.)).xyz));return vec3(part,1.25*smoothstep(-.05,.2,f),1.15);}
   vec3 col(float c,float z){if(z>5.)return pow(uCol[int(c+.5)],vec3(1.3,1.2,1.35))*.85; // gaz: to'q, oqarmagan
    return c>6.5?mix(uCol[0],vec3(1.),.45):mix(uCol[int(c+.5)],vec3(1.),uTo==0||uFrom==0&&uMix<.4?.22:.05);}
   void main(){float m=uMix${k?'-.075*tail*step(uMix,.999)':''};float e=clamp(m*1.6-rd.y*.6,0.,1.);e=e*e*(3.-2.*e);float fly=sin(3.14159*e);
    vec3 a=P(uFrom),b=P(uTo),p=mix(a,b,e);vec3 c=cameraPosition-p;float s=6.283*rd.x;vec3 qa0=Q(uFrom),qb0=Q(uTo);
    float gas=step(5.,max(qa0.z,qb0.z));p+=fly*(normalize(c)*(rd.z*rd.z*3.)+vec3(cos(s),sin(s)*.7,sin(s*1.7))*(.25+.75*rd.z*rd.z));
    vec3 qa=qa0,qb=qb0;float br=mix(qa.y,qb.y,e),sz=mix(qa.z,qb.z,e);vec4 v=modelViewMatrix*vec4(p,1.);float d=max(-v.z,.05);
    float tw=.72+.28*sin(uTime*(.8+rd.z*1.8)+rd.x*40.);
    vC=mix(col(qa.x,qa.z),col(qb.x,qb.z),e)*br*tw*(1.-fly*mix(.62,1.,gas))*uDim*smoothstep(.15,1.6,d)${k?'*fly*(2.4-2.2*tail)*(1.-gas)':''};
    gl_Position=projectionMatrix*v;${k?'':'gl_PointSize=clamp((.012+.014*rd.z*rd.z)*sz*uPx/d,1.,uPx*(sz>5.?.24:.02));'}}`;
  const pts=new T.Points(g,mat({vertexShader:VS(0),fragmentShader:DOT_F},own));pts.frustumCulled=false;pts.renderOrder=3;pts.visible=false;scene.add(pts);
  // uchish izi: nuqtalarning bir qismi ortidan chiziq (faqat almashayotganda ko'rinadi)
  const M=PHONE?1600:7000,lg=new T.BufferGeometry(),tl=new Float32Array(M*2);for(let i=0;i<M;i++)tl[i*2+1]=1;lg.setAttribute('tail',new T.BufferAttribute(tl,1));
  const twice=()=>{for(const k in A){const s=A[k].itemSize,a=new Float32Array(M*2*s),st=Math.floor(N/M);for(let i=0;i<M;i++)for(const j of[0,1])a.set(A[k].array.subarray(i*st*s,i*st*s+s),(i*2+j)*s);lg.setAttribute(k,new T.BufferAttribute(a,s))}};
  const lines=new T.LineSegments(lg,mat({vertexShader:VS(1),fragmentShader:'varying vec3 vC;void main(){gl_FragColor=vec4(vC,1.);}'},own));lines.frustumCulled=false;lines.renderOrder=3;lines.visible=false;scene.add(lines);

  // ---------------------------------------------------------------- yozuvlar (yirik nuqtalar)
  const CAP=700,rg=new T.BufferGeometry(),R={};for(const[k,s]of[['position',3],['look',3],['born',1]]){R[k]=new T.BufferAttribute(new Float32Array(CAP*s),s);R[k].setUsage(T.DynamicDrawUsage);rg.setAttribute(k,R[k])}
  const rown={uM1:{value:new T.Matrix3()},uShow:{value:0},uSel:{value:-1}};
  const recs=new T.Points(rg,mat({depthTest:false,vertexShader:`attribute vec3 look;attribute float born;uniform mat3 uM1;uniform float uTime,uPx,uShow,uSel;uniform vec3 uCol[7];varying vec3 vC;varying float vB;
    void main(){float a=clamp((uTime-born)*1.4,0.,1.);a=a*a*(3.-2.*a);float t=max(uTime-born,0.),pop=exp(-t*2.2)*step(born,uTime);
     vec4 v=modelViewMatrix*vec4(uM1*position,1.);float d=max(-v.z,.05),sel=abs(float(gl_VertexID)-uSel)<.5?1.:0.;
     vB=look.y;vC=(look.x>7.5?vec3(1.,.36,.32):look.x>6.5?vec3(.9,.96,1.):mix(uCol[int(look.x+.5)],vec3(1.),.45))*look.y*a*uShow*(1.+pop*1.6+sel*.8);
     gl_PointSize=clamp(look.z*(.4+.6*a)*(1.+pop*.6+sel*.35+.05*sin(uTime*1.7+look.z*90.))*uPx/d,2.,uPx*.09);gl_Position=projectionMatrix*v;}`,
   fragmentShader:'varying vec3 vC;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;float c=smoothstep(.34,.2,d),h=exp(-d*d*5.)-.007;gl_FragColor=vec4(vC*(c*1.1+h*.75),1.);}'},rown));
  recs.frustumCulled=false;recs.renderOrder=5;recs.visible=false;rg.setDrawRange(0,0);scene.add(recs);

  // ---------------------------------------------------------------- interfeys
  const mk=(tag,id,parent=root,cls='ui')=>{const e=document.createElement(tag);e.id=id;e.className=cls;parent.append(e);return e};
  const tabs=mk('nav','tabs'),halt=mk('button','halt'),tagBox=mk('div','stags',root,''),fps=mk('div','fps',root,''),empty=mk('div','bosh',root,''),sregs=document.createElement('div');fps.hidden=new URLSearchParams(location.search).get('test')!=='1';
  sregs.id='sregs';sregs.hidden=true;$('regs').after(sregs);empty.hidden=true;tagBox.setAttribute('aria-hidden','true');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Sahnalar');
  halt.type='button';halt.textContent='STOP';halt.hidden=true;halt.setAttribute('aria-label','Ishni to‘xtatish');
  LIST.forEach(d=>{const b=el('button',d.name,tabs);b.type='button';b.setAttribute('role','tab');b.setAttribute('aria-selected',d.id==='miya');b.onclick=()=>open(d.id);d.tab=b});
  $('film').textContent='O‘sishi';$('film').onclick=()=>{C.closeCard();if(cur===0){if(!C.grow())return}else S[cur].grow()};
  $('q').placeholder='Aresdan so‘rang';
  const note=$('note'),noteMiya=()=>note.textContent;let miyaNote='';
  const post=async(u,b)=>{const r=await fetch(u,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(b)}),d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error??'Bajarilmadi');return d};
  const get=async u=>{const r=await fetch(u,{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw new Error(String(r.status));return r.json()};
  // STOP: ish ketayotganda har sahnada
  const stat=$('stat'),work=()=>{halt.hidden=!/^(thinking|approval)$/.test(stat.dataset.s);if(halt.hidden){halt.disabled=false;halt.textContent='STOP'}};new MutationObserver(work).observe(stat,{attributes:true,attributeFilter:['data-s']});work();
  halt.onclick=async()=>{halt.disabled=true;halt.textContent='To‘xtayapti';try{await post('/api/miya/control',{action:'cancel'})}catch{halt.disabled=false;halt.textContent='Qayta bosing'}};
  const splitBrain=$('split').onclick,homeBrain=$('home').onclick;
  $('split').onclick=e=>{if(cur===0)return splitBrain(e);const on=S[cur].split();$('split').setAttribute('aria-pressed',on)};
  $('home').onclick=e=>{if(cur===0)return homeBrain(e);aim(1)};

  // ---------------------------------------------------------------- sahna almashish
  let cur=0,from=0,mix=1,moving=false,miyaD=C.D,yaw0=0,sum=0,cnt=0;const v=new T.Vector3(),miyaBase=new T.Vector3();
  const aim=k=>{C.still();Object.assign(want,{yaw:0,pitch:S[cur]?.pitch??.05,d:C.D*k});want.t.copy(base)};
  LIST.forEach((d,k)=>{if(!d.make)return;const at=(n)=>A[n+k];
    S[k]=d.make({...C,N,rnd,U,p:at('p'),q:at('q'),M:own.uM.value[k],grow:own['uGrow'+k],recs:{R,CAP,range:n=>rg.setDrawRange(0,n),sel:rown.uSel,touch(){for(const x in R)R[x].needsUpdate=true}},
      el,$,sregs,note,empty,tagBox,post,get,dirty:()=>{at('p').needsUpdate=at('q').needsUpdate=true},active:()=>cur===k,cardOpen,phone:()=>C.phoneView,now:()=>C.now})});
  twice();
  function cardOpen(){return !$('card').hidden}
  async function open(id){const k=LIST.findIndex(d=>d.id===id);if(k<0||k===cur||moving)return;if(C.busy)C.touch(); // kirish kinosi ketayotgan bo'lsa — tugatamiz
    if(cur===0){miyaNote=noteMiya();if($('split').getAttribute('aria-pressed')==='true')splitBrain()}else S[cur].leave();
    C.closeCard();from=cur;cur=k;mix=0;moving=true;yaw0=view.yaw;
    LIST.forEach((d,i)=>d.tab.setAttribute('aria-selected',i===k));LIST[k].tab.scrollIntoView({inline:'nearest',block:'nearest'});root.dataset.scene=id;$('split').setAttribute('aria-pressed',false);
    $('regs').hidden=k!==0;sregs.hidden=k===0;empty.hidden=true;tagBox.replaceChildren();
    if(k===0){note.textContent=miyaNote}else{S[k].enter();S[k].load().catch(()=>{if(cur===k)note.textContent='Ma’lumot yuklanmadi. Qayta urinib ko‘ring.'})}
    own.uFrom.value=from;own.uTo.value=cur;own.uMix.value=0;dispatchEvent(new Event('resize'))}

  const api={
    get on(){return cur!==0||moving},
    open,ready:()=>LIST.map(d=>d.id),
    /** Ekran o'lchami o'zgardi: shu sahna sig'adigan masofa */
    fit(){if(cur===0){miyaD=C.D;return}const s=S[cur].box(C.phoneView),tan=Math.tan(cam.fov*Math.PI/360);C.D=Math.max(s.h/2/tan,s.w/2/tan/cam.aspect)+.6;base.set(0,s.y??0,0);if(!moving){want.d=C.D;want.t.copy(base)}},
    before(dt){
      if(moving){mix=Math.min(1,mix+dt/(CALM?.01:MOVE_S));own.uMix.value=mix}
      const brainOn=cur===0&&!moving,leave=from===0&&moving?Math.max(0,1-mix/.16):0,back=cur===0&&moving?ease((mix-.8)/.2):0,k=brainOn?1:Math.max(leave,back);
      C.brain.own.uSolid.value*=k;C.heart.own.uSolid.value*=k;C.brain.grp.visible=C.heart.grp.visible=k>.001;C.dots.visible=brainOn;
      // yurak nuqtalari ham qobiq bilan birga
      if(!brainOn){C.heart.grp.children.forEach(m=>{if(m.isPoints)m.material.uniforms.uForm.value=Math.min(m.material.uniforms.uForm.value,k)});C.brain.grp.children.forEach(m=>{if(m.isPoints&&m!==C.dots)m.visible=k>.5})}
      else C.brain.grp.children.forEach(m=>{if(m.isPoints)m.visible=true});
      C.fib.forEach(f=>f.visible=k>.3);C.flowPts.visible=brainOn;
      pts.visible=!brainOn;lines.visible=moving&&!CALM;
      const s=S[cur]??S[from];if(s&&!brainOn){s.frame(dt);rown.uM1.value.copy(s.M);rown.uShow.value=cur===0?1-ease(mix/.35):ease((mix-.55)/.45);recs.visible=rown.uShow.value>0}else recs.visible=false;
      C.bloom.strength+=((brainOn?.5:.36)-C.bloom.strength)*Math.min(1,dt*4);
      if(moving&&!CALM){ // kino: kamera ichkariga kirib, qaytib chiqadi
        const D0=from===0?miyaD:C.D,z=Math.sin(Math.PI*ease(mix)),y1=S[cur]?.yaw??0;view.d=lerp(D0,C.D,ease(mix))*(1-.46*z);view.yaw=lerp(yaw0,y1,ease(mix))+.5*z;view.pitch=lerp(view.pitch,S[cur]?.pitch??.05,Math.min(1,dt*4));view.t.lerp(base,Math.min(1,dt*5));Object.assign(want,{yaw:view.yaw,pitch:view.pitch,d:view.d});want.t.copy(view.t)}
      if(moving&&mix>=1){moving=false;own.uFrom.value=cur;aim(1)}
    },
    after(dt){if(cur&&!moving)S[cur].tags(tagBox);
      C.devsOff(cur!==0);sum+=dt;cnt++;if(!api._t)api._t=performance.now();const t=performance.now()-api._t;if(t>1000){fps.textContent=Math.round(cnt*1000/t)+' FPS';api._t+=t;cnt=0}},
    pick(x,y){if(!moving&&cur)S[cur].pick(x,y)},
    lighter(){if(g.drawRange.count===Infinity&&!PHONE)g.setDrawRange(0,N*.65|0)},
    changed(){if(cur)S[cur].load(true).catch(()=>{})},
    _get:()=>({cur:LIST[cur].id,mix,moving,visible:pts.visible,data:S[cur]?._get?.()})};
  window.AresScenes=api;
  return api}
