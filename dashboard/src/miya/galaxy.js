/**
 * GALAKTIKA — loyihalar. Logarifmik spiral: ikki asosiy va bitta xira yeng, qalin yorug' markaz, 25° qiyalik.
 * Faol loyiha markazga yaqin va yorqin, tashlab qo'yilgani chetda va xira (server: heat). Atrofidagi kichik nuqtalar — vazifa va fayllari.
 */
const RA=.36,RB=.31,RMAX=2.55; // r = RA·e^(RB·θ)
const STATUS={active:'faol',paused:'to‘xtatilgan',done:'tugagan',idea:'g‘oya'};
const armAt=(r,arm)=>{const th=Math.log(r/RA)/RB+arm*Math.PI*(arm===2?.5:1);return[Math.cos(th)*r,Math.sin(th)*r]};

export function makeGalaxy(C){
  const{T,N,rnd,p,q,M,PHONE,CALM,cam,clamp,lerp,ease,el,$,day,recs}=C,{R}=recs;
  const gs=()=>(rnd()+rnd()+rnd()+rnd()-2)*.87; // taxminan normal taqsimot
  const NC=Math.floor(N*.09); // oxirgi 9% — loyiha to'dalari uchun
  const put=(i,x,y,z,c,b,s)=>{p.setXYZ(i,x,y,z);q.setXYZ(i,c,b,s)};
  const K=PHONE?1.6:1; // telefonda nuqta kam: biroz yirikroq
  function dust(i){const u=rnd();
    if(u<.06){ // gaz: yirik, juda xira ko'k bulut — yenglar atrofida
      const c=rnd()<.3,arm=rnd()<.55?0:1,r=c?Math.abs(gs())*.7:.45+Math.sqrt(rnd())*1.95,[x,z]=c?[Math.cos(i)*r,Math.sin(i)*r]:armAt(r,arm),w=c?.1:.22+.13*r;
      return put(i,x+gs()*w,gs()*.05,z+gs()*w,rnd()<.7?2:c?1:3,(c?.06:.085*lerp(1.1,.55,r/RMAX))*(PHONE?1.05:1),lerp(20,34,rnd())*(c?.8:1)*(PHONE?1.75:1))}
    if(u<.25){const r=Math.abs(gs())**1.25*.62,a=rnd()*6.283,h=gs()*.15*Math.exp(-r*1.8);return put(i,Math.cos(a)*r,h,Math.sin(a)*r,r<.2?7:r<.42?0:1,lerp(.5,.42,Math.min(1,r*2)),1.05*K)}
    if(u<.89){const arm=u<.54?0:u<.83?1:2,t=rnd()**.9,r=RA*.75+(RMAX-RA*.75)*t,spine=rnd()<.42,w=(spine?.014+.026*r:.04+.085*r)*(arm===2?1.6:1),far=!spine&&rnd()<.2?2.6:1,[x,z]=armAt(r,arm),n=Math.min(1,r/RMAX);
      return put(i,x+gs()*w*far,gs()*.04*far,z+gs()*w*far,spine?(n<.55?7:0):n<.3?0:rnd()<.5?1:2,(arm===2?.36:1)*(spine?lerp(1,.8,n):lerp(.95,.72,n))/far,lerp(1.05,1,n)*(rnd()<.03?2.3:1)*K)}
    const r=Math.sqrt(rnd())*RMAX*1.08,a=rnd()*6.283;put(i,Math.cos(a)*r,gs()*.07,Math.sin(a)*r,rnd()<.6?2:1,.4,.9*K)}
  for(let i=0;i<N;i++)dust(i);

  const tilt=new T.Matrix4(),spinM=new T.Matrix4(),all=new T.Matrix4(),v=new T.Vector3();
  let spin=.35,speed=1,items=[],nodes=[],hints=[],split=0,goal=0,sel=null,sig='',loaded=false,boxes=[];

  /** Loyihalar joyi: radius — «issiqlik», yeng va siljish — bir-biriga tegmaydigani */
  function spots(){const done=[];[...items].sort((a,b)=>b.heat-a.heat).forEach((it,i)=>{let best=null,bs=-1;const r0=lerp(2.2,.72,Math.sqrt(it.heat));
      for(const dr of[0,.12,-.1,.26,.4,-.2])for(const arm of[(i+it.id)%2,(i+it.id+1)%2,2]){const r=clamp(r0+dr,.66,2.35),[x,z]=armAt(r,arm),d=Math.min(9,...done.map(o=>Math.hypot(o[0]-x,o[1]-z)))-Math.abs(dr)*.35-(arm===2?.12:0);if(d>bs+.001){bs=d;best=[x,z]}if(bs>.75&&!dr)break}
      done.push(best);it.a=[best[0],.05,best[1]];
      const n=items.length,an=i*2.39996+.4,rr=n===1?.9:lerp(.75,2.2,Math.sqrt((i+.5)/n));it.b=[Math.cos(an)*rr,.05,Math.sin(an)*rr]})}
  const child=(j,n)=>{const y=1-2*(j+.5)/n,r=Math.sqrt(1-y*y),a=j*2.39996;const k=.15+.05*Math.min(1,n/14)+.05*(j%2);return[Math.cos(a)*r*k,y*k*.75,Math.sin(a)*r*k]};
  function build(fresh){spots();nodes=[];const t=C.U.uTime.value;
    for(const it of items){const l=.34+.66*Math.sqrt(it.heat);nodes.push({it,kind:'p',o:[0,0,0],c:7,b:1.15*l,s:.115+.035*Math.min(1,(it.tasks.length+it.files.length)/12)});
      const kids=[...it.tasks.map(x=>({kind:'t',x})),...it.files.map(x=>({kind:'f',x}))];kids.forEach((k,j)=>nodes.push({it,...k,o:child(j,kids.length),c:k.kind==='f'?4:k.x.open&&k.x.due&&new Date(k.x.due)<Date.now()?8:k.kind==='t'&&!k.x.open?3:1,b:(k.kind==='t'&&!k.x.open?.45:.95)*l,s:k.kind==='t'&&!k.x.open?.036:.048}))}
    nodes=nodes.slice(0,recs.CAP);
    nodes.forEach((n,i)=>{const key=n.kind+(n.x?.id??n.it.id);n.key=key;R.look.setXYZ(i,n.c,n.b,n.s);const old=born.get(key);const b=old??(fresh?t+.1*Math.random():t+.9+i*.02);born.set(key,b);R.born.setX(i,b)});
    recs.range(nodes.length);cluster();place(true)}
  const born=new Map(),own=[];
  function cluster(){own.length=0;const n=items.length;for(let i=N-NC;i<N;i++){if(!n){dust(i);continue}const it=items[i%n],l=.3+.7*Math.sqrt(it.heat);const o=[gs()*.13,gs()*.075,gs()*.13];own.push([i,it,o]);q.setXYZ(i,rnd()<.55?7:1,.85*l,1)}C.dirty()}
  const pos=(it,k)=>k<=0?it.a:k>=1?it.b:it.a.map((a,i)=>lerp(a,it.b[i],k));
  function place(force){const k=ease(split);if(!force&&k===place.k)return;place.k=k;
    nodes.forEach((n,i)=>{const c=pos(n.it,k),z=1+.5*k;R.position.setXYZ(i,c[0]+n.o[0]*z,c[1]+n.o[1]*z,c[2]+n.o[2]*z)});recs.touch();
    for(const[i,it,o]of own){const c=pos(it,k);p.setXYZ(i,c[0]+o[0],c[1]+o[1],c[2]+o[2])}if(own.length)C.dirty()}

  // ---- interfeys
  function counts(){const n=s=>items.filter(i=>i.status===s).length,sum=k=>items.reduce((a,i)=>a+i[k].length,0),rows=[['Loyihalar',items.length,'#eaf4ff',()=>list('Loyihalar',items)],['Faol',n('active'),'#8fd0ff',()=>list('Faol loyihalar',items.filter(i=>i.status==='active'))],
      ['Boshqalari',items.length-n('active'),'#4a78c8',()=>list('To‘xtatilgan, tugagan va g‘oyalar',items.filter(i=>i.status!=='active'))],['Vazifalar',sum('tasks'),'#a6dcff',()=>kids('Vazifalar','tasks')],['Fayllar',sum('files'),'#62adff',()=>kids('Fayllar','files')]];
    if(hints.length)rows.push(['Tasdiqlang',hints.length,'#ffc23a',askHints]);
    C.sregs.replaceChildren();for(const[t,c,k,f]of rows){const b=el('button',null,C.sregs);b.type='button';el('i',null,b).style.setProperty('--k',k);el('span',t,b);el('b',String(c),b);b.onclick=f}
    C.note.textContent=items.length?'Yirik nuqta — loyiha, atrofida vazifa va fayllari. Bosib oching.':'Loyihalar shu yerda ko‘rinadi.';
    C.empty.hidden=items.length>0||!C.active();if(!items.length){C.empty.replaceChildren();el('b','Hali bo‘sh',C.empty);el('span','Aresga «Rentagift loyihasini qo‘sh» deb yozing.',C.empty)}}
  function card(title){const b=$('cardb');$('card').dataset.id='';b.replaceChildren();el('h2',title,b);$('card').hidden=false;$('card').scrollTop=0;return b}
  const row=(u,text,sub,f,done)=>{const x=el('button',text,el('li',null,u));x.type='button';if(done)x.dataset.done='';if(sub)el('small',sub,x);x.onclick=f;return x};
  function list(t,l){pickOff();const b=card(t);if(!l.length)return el('p','Hali bo‘sh',b);const u=el('ul',null,b);[...l].sort((a,b)=>b.heat-a.heat).forEach(it=>row(u,it.name,`${STATUS[it.status]??it.status}, oxirgi ish ${day(it.last.at)}`,()=>show(it)))}
  function kids(t,k){pickOff();const b=card(t),l=items.flatMap(it=>it[k].map(x=>({it,x})));if(!l.length)return el('p','Hali bo‘sh',b);const u=el('ul',null,b);l.slice(0,80).forEach(({it,x})=>row(u,x.text??x.name,it.name,()=>child1(it,x,k==='tasks'),k==='tasks'&&!x.open))}
  const due=x=>x.due?`muddat ${day(x.due)}${x.open&&new Date(x.due)<Date.now()?', kechikkan':''}`:x.open?'muddatsiz':'';
  function show(it){pickOn(nodes.findIndex(n=>n.it===it&&n.kind==='p'));const b=card(it.name);if(it.description)el('p',it.description,b);el('small',[STATUS[it.status]??it.status,it.tech].filter(Boolean).join(', '),b);
    el('h3','Oxirgi ishi',b);el('p',it.last.text,b).style.margin='0';el('small',day(it.last.at),b);
    el('h3',`Vazifalari (${it.tasks.length})`,b);if(it.tasks.length){const u=el('ul',null,b);it.tasks.forEach(x=>{const r=row(u,x.text,x.open?due(x):'bajarilgan',()=>child1(it,x,true),!x.open);if(/kechikkan/.test(due(x)))r.lastChild.className='late'})}else el('p','Hali bo‘sh',b);
    el('h3',`Fayllari (${it.files.length})`,b);if(it.files.length){const u=el('ul',null,b);it.files.forEach(x=>row(u,x.name,day(x.at),()=>child1(it,x,false)))}else el('p','Hali bo‘sh',b);
    if(it.more)el('small',`Yana ${it.more} ta eski yozuv bor.`,b)}
  function child1(it,x,task){pickOn(nodes.findIndex(n=>n.x===x));const b=card(task?'Vazifa':'Fayl');el('p',x.text??x.name,b).style.whiteSpace='pre-line';el('small',task?[x.open?'ochiq':'bajarilgan',due(x),`qo‘shilgan ${day(x.at)}`].filter(Boolean).join(', '):day(x.at),b);
    const r=el('div',null,b);r.className='row';const k=el('button','Loyiha: '+it.name,r);k.type='button';k.onclick=()=>show(it)}
  function askHints(){pickOff();const b=card('Shular to‘g‘rimi?');el('p','Eski yozuvlarda loyiha nomi uchradi. Tasdiqlasangiz, loyihasiga qo‘shiladi.',b);
    hints.slice(0,30).forEach(h=>{const d=el('div',null,b);d.className='hint';el('p',h.title,d);el('small','Loyiha: '+h.project,d);const r=el('div',null,d);r.className='row';
      for(const[t,ok]of[['To‘g‘ri',true],['Yo‘q',false]]){const x=el('button',t,r);x.type='button';x.onclick=async()=>{r.querySelectorAll('button').forEach(z=>z.disabled=true);try{await C.post('/api/scenes/galaktika/hint',{id:h.id,ok});d.remove();hints=hints.filter(z=>z!==h);await load(true);if(!hints.length)C.closeCard()}catch(e){r.querySelectorAll('button').forEach(z=>z.disabled=false);el('small',e.message,d)}}}})}
  const pickOn=i=>{sel=i;recs.sel.value=i},pickOff=()=>pickOn(-1);

  async function load(quiet){const d=await C.get('/api/scenes/galaktika'),s=JSON.stringify(d);if(s===sig&&loaded){if(!quiet)counts();return}const first=!loaded;sig=s;loaded=true;items=d.items;hints=d.hints;build(!first&&quiet);counts()}
  const at=(n,i)=>v.set(R.position.getX(i),R.position.getY(i),R.position.getZ(i)).applyMatrix3(M).project(cam);
  const scr=()=>[(v.x+1)/2*innerWidth,(1-v.y)/2*innerHeight];
  return{
    M,pitch:.06,yaw:0,load,
    box:ph=>ph?{w:4.95,h:4.6,y:.12}:{w:5.6,h:3.5,y:0},
    enter(){goal=split=0;place(true);counts();pickOff();recs.range(nodes.length)},
    leave(){goal=0;C.empty.hidden=true},
    split(){goal=goal?0:1;return !!goal},
    grow(){const t=C.U.uTime.value,l=[...items].sort((a,b)=>new Date(a.created)-new Date(b.created)),when=new Map(l.map((it,i)=>[it,t+1+5*i/Math.max(1,l.length)]));
      nodes.forEach((n,i)=>{const b=when.get(n.it)+(n.x?.5+Math.random()*.6:0);born.set(n.key,b);R.born.setX(i,b)});recs.touch();C.grow.value=0},
    frame(dt){const stop=C.cardOpen()||goal;speed+=((stop?0:1)-speed)*Math.min(1,dt*3);if(!CALM)spin-=dt*.045*speed;
      if(split!==goal){split=clamp(split+(goal>split?dt:-dt)/.9,0,1);place()}
      if(C.grow.value<9)C.grow.value=C.grow.value>RMAX*1.3?9:C.grow.value+dt*.55;
      if(!C.cardOpen()&&sel>=0)pickOff();
      const tl=C.phone()?.72:.436; // 25°, tik telefonda biroz yuqoriroqdan
      tilt.makeRotationZ(-.09).multiply(spinM.makeRotationX(tl));all.copy(tilt).multiply(spinM.makeRotationY(spin));M.setFromMatrix4(all)},
    pick(x,y){const hit=boxes.find(b=>x>=b[0]-4&&x<=b[0]+b[2]+4&&y>=b[1]-4&&y<=b[1]+b[3]+4);if(hit)return show(hit[4]);
      let b=-1,bd=PHONE?30:24;nodes.forEach((n,i)=>{at(n,i);if(v.z>1)return;const[a,c]=scr(),d=Math.hypot(a-x,c-y)-(n.kind==='p'?8:0);if(d<bd){bd=d;b=i}});
      if(b<0)return pickOff(),$('card').hidden=true;const n=nodes[b];n.kind==='p'?show(n.it):child1(n.it,n.x,n.kind==='t')},
    /** Loyiha nomlari: bir-birini va tugmalarni yopmaydi */
    tags(box){const max=PHONE?5:9,W=innerWidth,H=innerHeight;boxes=[];const top=C.phone()?150:70,left=C.phone()?8:250,bottom=H-(C.phone()?190:120);
      const pr=nodes.map((n,i)=>[n,i]).filter(([n])=>n.kind==='p').sort((a,b)=>b[0].it.heat-a[0].it.heat);while(box.children.length<Math.min(max,pr.length)){const d=el('div',null,box);d.append(document.createTextNode(''));el('small',null,d);d.style.opacity=0}
      [...box.children].forEach((d,j)=>{const e=pr[j];if(!e){d.style.opacity=0;return}const[n,i]=e,it=n.it;at(n,i);const[x,y]=scr();
        if(d.dataset.k!==it.id+it.name+it.status+it.tasks.length){d.dataset.k=it.id+it.name+it.status+it.tasks.length;d.firstChild.data=it.name.length>24?it.name.slice(0,23)+'…':it.name;const o=it.tasks.filter(t=>t.open).length;d.lastChild.textContent=(STATUS[it.status]??it.status)+(o?`, ${o} vazifa`:'');d._w=d.offsetWidth;d._h=d.offsetHeight}
        const l=x>W-d._w-40;d.className=l?'l':'';const bx=l?x-d._w-26:x+26,by=y-12,ok=v.z<1&&C.U.uTime.value>R.born.getX(i)+.4&&by>top&&by+d._h<bottom&&bx>left&&bx+d._w<W-(C.phone()?4:64)&&!boxes.some(b=>bx<b[0]+b[2]+8&&bx+d._w+8>b[0]&&by<b[1]+b[3]+4&&by+d._h+4>b[1]);
        d.style.transform=`translate(${bx.toFixed(1)}px,${by.toFixed(1)}px)`;d.style.opacity=ok?1:0;if(ok)boxes.push([bx,by,d._w,d._h,it])})},
    _get:()=>({items:items.length,nodes:nodes.length,hints:hints.length,split,spin,speed,sel,screen:nodes.map((n,i)=>{at(n,i);const[x,y]=scr();return{k:n.kind,n:n.it.name,x,y}})})}}
