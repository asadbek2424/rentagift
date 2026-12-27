// Emulyator sinovi: src/phone/hub.ts bilan bir xil protokolda gapiradigan kichik server va ssenariy.
import https from 'node:https';import {createHash} from 'node:crypto';import fs from 'node:fs';import {execFileSync as ex} from 'node:child_process';import {WebSocketServer} from 'ws';
const T=new URL('./tmp/',import.meta.url).pathname,OUT='smoke/';fs.mkdirSync(OUT,{recursive:true});
const zz=ms=>new Promise(r=>setTimeout(r,ms));const adb=(...a)=>{try{return ex('adb',a,{encoding:'utf8',maxBuffer:5e7,timeout:60000})}catch(e){return String(e.stdout||'')+String(e.stderr||'')}};
const shot=n=>{try{fs.writeFileSync(OUT+n+'.png',ex('adb',['exec-out','screencap','-p'],{maxBuffer:5e7}))}catch{}};
let bad=0;const ck=(n,ok,x)=>{if(!ok)bad++;console.log((ok?'✅ ':'❌ ')+n+(ok&&!process.env.V?'':' :: '+String(typeof x==='string'?x:JSON.stringify(x)??'').slice(0,700)))};
const until=async(f,ms=20000)=>{const e=Date.now()+ms;while(Date.now()<e){const v=await f();if(v)return v;await zz(300)}return null};
const APK=fs.readFileSync('android/app/build/outputs/apk/debug/app-debug.apk'),SHA=createHash('sha256').update(APK).digest('hex');let gets=[],fresh=false;
const TOKEN='t'.repeat(40);let approved=false,pairs=[],ws=null,auths=0,notifs=[],waits=new Map(),n=0,files=[],asks=[],answers=[],wst=[],reports=[];
const srv=https.createServer({key:fs.readFileSync(T+'s.key'),cert:fs.readFileSync(T+'s.crt')},(q,r)=>{let b='';q.on('data',d=>b+=d);q.on('end',()=>{
  if(q.url==='/phone/pair'){const j=JSON.parse(b);pairs.push(j);const ok=j.code==='ARES-SINOV234';r.writeHead(ok?200:401,{'content-type':'application/json'});return r.end(JSON.stringify(ok?{token:TOKEN,id:1}:{error:'Kalit eskirgan'}))}
  if(q.url==='/phone/app/version.json'){r.writeHead(200,{'content-type':'application/json'});return r.end(JSON.stringify({versionCode:fresh?999999:0,versionName:'9.9',url:'https://github.com/asadbek2424/rentagift/releases/download/phone-app/yoq.apk',sha256:SHA,size:APK.length}))}
  if(q.url===`/phone/app/${SHA}.apk`){const from=+(/bytes=(\d+)-/.exec(q.headers.range??'')?.[1]??0);gets.push(from);const part=APK.subarray(from);r.writeHead(from?206:200,{'content-length':part.length,...(from?{'content-range':`bytes ${from}-${APK.length-1}/${APK.length}`}:{})});
    if(gets.length<3){r.write(part.subarray(0,APK.length*.3|0));return void setTimeout(()=>q.socket.destroy(),2500)}return r.end(part)} // ikki marta yarmida uzamiz
  if(q.url.startsWith('/phone/file/')){files.push(q.headers.authorization);r.writeHead(200,{'content-type':'application/octet-stream','content-length':13});return r.end('salom telefon')}
  r.writeHead(404);r.end()})});
const wss=new WebSocketServer({server:srv,path:'/phone/ws'});
wss.on('connection',w=>w.on('message',raw=>{const m=JSON.parse(String(raw));
  if(m.type==='auth'){auths++;ws=w;w.info=m.info;w.tok=m.token;if(m.token!==TOKEN)return w.close(4003);w.send(JSON.stringify(approved?{type:'ready',name:'x',tts:false,pre:true}:{type:'wait',text:'Botda yoki saytda «Ha, meniki» ni bosing'}));return}
  if(m.type==='result'){waits.get(m.id)?.(m);waits.delete(m.id)}
  if(m.type==='pin'){pins.push(m);w.send(JSON.stringify({type:'pin',rid:m.rid,pin:pinAns}))}if(m.type==='woke')wokes.push(m);
  if(m.type==='tried'){tri.push(m);if(!m.take)w.send(JSON.stringify({type:'reply',rid:m.rid,ok:true,text:'Bilmadim',voice:false,say_local:'x'}))}if(m.type==='done')dones.push(m);
  if(m.type==='notif')notifs.push(...m.items);
  if(m.type==='pre'){pre[m.rid]=m.audio;pren++}if(m.type==='ask'){m.at=Date.now();if(m.pre)m.audio=pre[m.rid];asks.push(m);if(m.audio)w.send(JSON.stringify({type:'heard',rid:m.rid,text:'ikki qo\'shuv ikki'}));if(tr)return void w.send(JSON.stringify({type:'try',rid:m.rid,text:tr}));if(slow)return;setTimeout(()=>{w.send(JSON.stringify({type:'reply',rid:m.rid,ok:true,text:'To\'rt bo\'ladi, Yusufbek.',voice:long,say_local:'Tort boladi'}));if(long){const p=fs.readFileSync(T+'orgat.pcm').subarray(0,32000*25),h=Buffer.alloc(44);h.write('RIFF',0);h.writeUInt32LE(36+p.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(16000,24);h.writeUInt32LE(32000,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(p.length,40);w.send(JSON.stringify({type:'speech',rid:m.rid,data:Buffer.concat([h,p]).toString('base64')}))}},1500)}
  if(m.type==='approve_answer')answers.push(m);if(m.type==='wake_state')wst.push(m.wake);if(m.type==='test_report')reports.push(m.text)}));
srv.listen(8443,'0.0.0.0');
const cmd=(action,args={},ms=40000)=>{const id='c'+(++n);const t0=Date.now();return new Promise(r=>{waits.set(id,m=>r({...m,ms:Date.now()-t0}));ws.send(JSON.stringify({type:'cmd',id,action,args}));setTimeout(()=>{if(waits.delete(id))r({ok:false,error:'JAVOB YO\'Q',ms:Date.now()-t0})},ms)})};
const pre={};let pren=0;const tri=[],dones=[];let tr='';let pins=[],pinAns='',wokes=[];let slow=false,long=false,uiErr='';const ui=()=>{for(let i=0;i<5;i++){adb('shell','unlink','/sdcard/ui.xml');uiErr=adb('shell','uiautomator','dump','/sdcard/ui.xml');const x=adb('shell','cat','/sdcard/ui.xml');if(/<hierarchy/.test(x))return x}return ''};
const tapText=t=>{const s=ui();const m=new RegExp('text="'+t+'"[^>]*?bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"','i').exec(s);if(m&&process.env.XY)console.log('    bosildi',t,m.slice(1).join());if(m)adb('shell','input','tap',String((+m[1]+ +m[3])/2|0),String((+m[2]+ +m[4])/2|0));return !!m};
const link=k=>adb('shell',`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'ares://ulash?kod=${k}'`);
const acc=()=>{adb('shell','settings','put','secure','enabled_accessibility_services','uz.ares.phone/uz.ares.phone.AresAccessibility');adb('shell','settings','put','secure','accessibility_enabled','1')};

for(const p of ['hamyonbank','kodli','yubor','tolov','tube'])ck('sinov ilovasi '+p,/Success/.test(adb('install','-r',T+`uz.sinov.${p}.apk`)));
adb('shell','pm','clear','uz.ares.phone');adb('shell','run-as','uz.ares.phone','mkdir','-p','files');adb('shell','run-as','uz.ares.phone','touch','files/mic.on');for(const p of ['POST_NOTIFICATIONS','RECORD_AUDIO'])adb('shell','pm','grant','uz.ares.phone','android.permission.'+p);
adb('shell','appops','set','uz.ares.phone','MANAGE_EXTERNAL_STORAGE','allow');adb('logcat','-c');
// 1) ulash
adb('shell','input','keyevent','224');adb('shell','wm','dismiss-keyguard');await until(()=>/<node/.test(ui()),60000);link('ARES-YOLGON22%4010.0.2.2:8443');await zz(5000);let s=ui();shot('a-havola');
ck('havola avval so\'raydi, o\'zi ulanmaydi',/ulansinmi/.test(s)&&/10\.0\.2\.2:8443/.test(s)&&!pairs.length,s.slice(0,500));
ck('«Ulash» bosildi',tapText('ulash'));await until(()=>pairs.length);await zz(1500);s=ui();ck('noto\'g\'ri kod: sababi ko\'rinadi',/Kalit eskirgan/.test(s));tapText("yo'q");await zz(800);
link('ARES-SINOV234%4010.0.2.2:8443');await zz(3000);tapText('ulash');
ck('to\'g\'ri kod: kalit olindi va ulandi',await until(()=>ws?.tok===TOKEN,25000),{pairs,auths});ck('qurilma nomi yuborildi',/\S+ \S+/.test(pairs.at(-1)?.name??''),pairs.at(-1));
await zz(2500);adb('shell','am','start','-n','uz.ares.phone/.MainActivity');await zz(2500);s=ui();shot('b-tasdiq');
ck('tasdiqsiz: «Ha, meniki» yozuvi ko\'rinadi',/Ha, meniki/.test(s)||/Ha, meniki/.test(adb('shell','dumpsys','notification','--noredact')),s.slice(0,600));
approved=true;ws.send(JSON.stringify({type:'ready',name:'x',tts:false,pre:true}));await zz(1500);
ck('tasdiqdan keyin «Ulangan»',/Ulangan/.test(adb('shell','dumpsys','notification','--noredact')));
// 2) boshqarish
acc();adb('shell','cmd','notification','allow_listener','uz.ares.phone/uz.ares.phone.AresNotificationListener');await zz(4000);
let r=await cmd('info');ck('info: maxsus imkoniyat va bildirishnoma yoqilgan',r.ok&&r.data.accessibility&&r.data.notifications,r);
r=await cmd('open_app',{query:'Settings'});ck('ilova ochildi va ekran o\'qildi',r.ok&&/settings/i.test(r.data.pkg)&&/Network|Battery|Search/i.test(r.data.screen?.text??''),r);
r=await cmd('tap',{text:'Search settings'});ck('bosish ishladi',r.ok,r);
r=await cmd('type',{text:'battery'});ck('yozish ishladi',r.ok&&/battery/i.test(r.data.text),r);
r=await cmd('nav',{key:'home'});ck('uy tugmasi',r.ok,r);
r=await cmd('screenshot');ck('skrinshot',r.ok&&r.data.data.length>5000,r.error);
// 3) maxfiy
adb('shell',"cmd notification post -t 'Dostim' oddiy 'Ertaga soat 10:00 da uchrashamiz'");adb('shell',"cmd notification post -t 'Xizmat' kodli 'Tasdiqlash kodi 482913 hech kimga bermang'");
await until(()=>notifs.length>=2,12000);const all=JSON.stringify(notifs);
ck('oddiy xabar keldi',/uchrashamiz/.test(all),all);ck('SMS kod telefondan chiqmadi',!/482913/.test(all)&&/maxfiy/.test(all),all);
r=await cmd('nav',{key:'notifications'});ck('bildirishnomalar pardasida ham kod yashirin',r.ok&&!/482913/.test(JSON.stringify(r)),r);console.log('   parda:',JSON.stringify(r.data?.text??r).slice(0,300));await cmd('nav',{key:'home'});
adb('shell','am','start','-W','-n','uz.sinov.kodli/android.app.Activity');await zz(1500);r=await cmd('screen');ck('ekrandagi kod yashirildi',r.ok&&/maxfiy/.test(r.data.text??'')&&!/482913/.test(JSON.stringify(r)),r);
r=await cmd('screenshot');ck('kod ko\'rinib tursa skrinshot yo\'q',!r.ok&&/kod/.test(r.error),r.error??'olindi');
r=await cmd('open_app',{query:'uz.sinov.hamyonbank'});ck('bank ilovasi ochilmaydi',!r.ok&&/o\'zingiz oching/.test(r.error),r);
adb('shell','am','start','-W','-n','uz.sinov.hamyonbank/android.app.Activity');await zz(1500);
for(const [a,x] of [['screen',{}],['tap',{text:'Hisobingiz'}],['type',{text:'1'}],['scroll',{}],['screenshot',{}]]){r=await cmd(a,x);ck(`bank ochiq turganda «${a}» rad`,!r.ok&&/bank yoki parol/.test(r.error)&&!/1250000/.test(JSON.stringify(r)),r)}
// 4) xavfli amal: qulfsiz telefonda bajarilmaydi; PIN/barmoq izi bilan; to'xtatish
const top=()=>adb('shell','dumpsys','activity','activities').split('\n').filter(l=>/topResumedActivity|mResumedActivity|ResumedActivity:/.test(l)).join(' ');
adb('shell','am','start','-W','-n','uz.sinov.yubor/android.app.Activity');await zz(1500);
r=await cmd('tap',{text:'Yuborish'},20000);ck('qulfsiz telefonda xavfli amal yo\'q',!r.ok&&/barmoq izi yoki qulf/.test(r.error),r);
adb('shell','locksettings','set-pin','1234');
let p=cmd('tap',{text:'Yuborish'},70000);await zz(3500);shot('c-ruxsat');const fin=/FingerActivity/.test(adb('shell','dumpsys','activity','activities'));ck('barmoq izi/PIN oynasi chiqdi',fin,top());
const t0=Date.now();ws.send(JSON.stringify({type:'cancel'}));r=await p;ck('to\'xtatish: ochiq savol yopildi, bosilmadi',!r.ok&&/To'xtatildi/.test(r.error)&&Date.now()-t0<2500,{r,t:Date.now()-t0});await zz(1500);
p=cmd('tap',{text:'Yuborish'},70000);await zz(3500);adb('shell','input','text','1234');adb('shell','input','keyevent','66');r=await p;ck('PIN kiritildi: bajarildi',r.ok,r);if(!r.ok)console.log('    log:',adb('logcat','-d').split('\n').filter(l=>/barmoq izi|Biometric|FingerActivity|AuthSession/.test(l)).slice(-40).map(l=>l.slice(6,230)).join('\n    '));
adb('shell','am','start','-W','-n','uz.sinov.yubor/android.app.Activity');await zz(1200);p=cmd('tap',{text:'Yuborish'},75000);r=await p;ck('javobsiz savol: bosilmaydi',!r.ok&&/rad etdi/.test(r.error)&&r.ms>50000,r);
ws.send(JSON.stringify({type:'approve',id:'aaaa1111',title:'Faylni o\'chirish',detail:'hisobot.docx'}));await zz(3500);shot('c2-server');adb('shell','input','text','1234');adb('shell','input','keyevent','66');
ck('serverdagi amal telefonda PIN bilan tasdiqlandi',(await until(()=>answers.length,8000))&&answers[0].ok===true&&answers[0].id==='aaaa1111',answers);
ws.send(JSON.stringify({type:'approve',id:'bbbb2222',title:'Xabar yuborish',detail:'Ali'}));await zz(3000);ws.send(JSON.stringify({type:'approve_done',id:'bbbb2222'}));await zz(2500);ck('botda javob berilsa telefondagi savol yopiladi',!/FingerActivity/.test(top())&&answers.length===1,{top:top(),answers});
r=await cmd('nav',{key:'home'});ck('to\'xtatishdan keyin yangi buyruq ishlaydi',r.ok,r);
// 4b) egasi buyurgan yuborish so'ralmaydi; to'lov baribir so'raladi
adb('shell','am','start','-W','-n','uz.sinov.yubor/android.app.Activity');await zz(1500);r=await cmd('tap',{text:'Yuborish',free:['send']},20000);ck('buyurilgan yuborish: barmoq izisiz bosildi',r.ok&&r.ms<6000,r);
adb('shell','am','start','-W','-n','uz.sinov.yubor/android.app.Activity');await zz(1200);p=cmd('tap',{text:'Yuborish',free:['delete']},70000);await zz(3000);ck('buyurilmagan yuborish: so\'raladi',/FingerActivity/.test(top()),top());ws.send(JSON.stringify({type:'cancel'}));r=await p;await zz(1500);
adb('shell','am','start','-W','-n','uz.sinov.tolov/android.app.Activity');await zz(1200);p=cmd('tap',{text:"To'lash",free:['send','delete','install']},70000);await zz(3000);ck('to\'lov tugmasi: baribir so\'raladi',/FingerActivity/.test(top()),top());ws.send(JSON.stringify({type:'cancel'}));r=await p;await zz(1500);
// 4c) musiqa: qo'yiladi, almashadi, to'xtaydi
const media=(a,x={})=>cmd('media',{action:a,...x}),tube=r=>r.data?.sessions?.find(x=>x.pkg==='uz.sinov.tube');
r=await cmd('play',{query:'sinov',video:'abcdefghijk',title:'Sinov'},45000);ck('musiqa qo\'yildi va chalinyapti',r.ok&&r.data.playing===true&&/uz\.sinov\.tube/.test(top()),{r,top:top()});console.log('    ',r.ms,'ms');
r=await media('next');ck('«keyingi»: qo\'shiq almashdi',r.ok&&r.data.changed&&tube(r)?.title==='abcdefghijk 2'&&tube(r)?.playing,r);console.log('    ',r.ms,'ms');
r=await media('prev');ck('«oldingi»',r.ok&&tube(r)?.title==='abcdefghijk 1',r);
r=await media('pause');ck('«to\'xtat»',r.ok&&tube(r)?.playing===false,r);r=await media('play');ck('«davom ettir»',r.ok&&tube(r)?.playing===true,r);
r=await cmd('open_app',{query:'Settings',fast:true});ck('ilova tez ochildi',r.ok&&r.ms<1500,r);r=await cmd('open_app',{query:'ettin',fast:true});ck('noaniq nom: boshqa ilova ochilmaydi',!r.ok&&/topilmadi/.test(r.error),r);
r=await cmd('play',{query:'Yulduz Usmonova'},45000);console.log('    YouTube qidiruvi (haqiqiy sayt):',JSON.stringify(r).slice(0,300));await cmd('nav',{key:'home'});await media('pause');
// 5) fayl
adb('shell',"mkdir -p /sdcard/Download && echo -n hisobot-2026 > /sdcard/Download/hisobot.txt");
r=await cmd('files',{dir:'downloads'});const f=r.data?.items?.find(i=>i.name==='hisobot.txt');ck('fayl topildi',!!f,r);
r=await cmd('file_get',{path:f?.path??''});ck('fayl mazmuni to\'liq keldi',r.ok&&Buffer.from(r.data.data,'base64').toString()==='hisobot-2026',r);
ws.send(JSON.stringify({type:'file',id:'a'.repeat(20),name:'rasm.txt'}));
ck('fayl telefonga saqlandi',await until(()=>/salom telefon/.test(adb('shell','cat','/sdcard/Download/ARES/rasm.txt')),25000),{files,ls:adb('shell','ls','-la','/sdcard/Download/ARES')});
// 5b) «Salom Ares»: o'rgatish, egasi, begona, qulf, yordamchi
const mic=n=>{adb('push',T+n+'.pcm','/data/local/tmp/m.pcm');adb('shell','chmod','644','/data/local/tmp/m.pcm');adb('shell','run-as','uz.ares.phone','sh','-c',"'cp /data/local/tmp/m.pcm files/m.tmp && mv files/m.tmp files/mic.pcm'")};
const jr=()=>adb('shell','run-as','uz.ares.phone','cat','files/jurnal.txt');
const wl=()=>adb('logcat','-d','-s','ARES:I').split('\n').filter(l=>/wake «/.test(l)).map(l=>l.replace(/^.*wake /,''));const gl=()=>adb('logcat','-d','-s','ARES:I').split('\n').filter(l=>/wake «|gap: |tinglagich tayyor|tinglash boshlandi/.test(l)).slice(-9).map(l=>l.slice(6,18)+' '+l.replace(/^.*ARES *: /,'')).join(' | ');
adb('shell','run-as','uz.ares.phone','touch','files/mic.on');adb('shell','pm','grant','uz.ares.phone','android.permission.RECORD_AUDIO');
const lock=()=>/mShowingLockscreen=true|showing=true|mDreamingLockscreen=true/.test(adb('shell','dumpsys','window','policy'));
adb('shell','am','start','-W','-n','uz.ares.phone/.MainActivity');await zz(2500);
const svc=()=>adb('shell','dumpsys','activity','services','uz.ares.phone');await zz(1500);ck('ovoz o\'rgatilmagan: umuman tinglamaydi',!/WakeService/.test(svc()));
const wake=async(n,ms=22000)=>{const k=asks.length;mic(n);const a=await until(()=>asks[k],ms);await zz(a?13000:500);return a} // javobdan keyingi suhbat tinglashi ham tugasin;
const ok1=l=>{const m=/egasi=(-?[\d.]+) chegara=(-?[\d.]+)/.exec(l);return m&&+m[1]>=+m[2]};const wavs=a=>a?Buffer.from(a.audio,'base64').length/32000:0;
adb('shell','am','start','-W','-n','uz.ares.phone/.MainActivity');await zz(1500);for(let i=0;i<5&&!/ARES nima qila oladi/.test(ui());i++){tapText('Sozlamalar');await zz(1500)}{const[W,H]=(adb('shell','wm','size').match(/(\d+)x(\d+)\s*$/)||[0,320,640]).slice(1).map(Number);let q=false;for(let i=0;i<8&&!q;i++){q=tapText('Ovozimni o.rgatish .2 daqiqa.');if(!q)adb('shell','input','swipe',String(W/2|0),String(H*.65|0),String(W/2|0),String(H*.4|0),'300');await zz(900)}ck('ilovada «Ovozimni o\'rgatish» ochildi',q)}await zz(2500);shot('f-orgatish');for(let i=0;i<6&&!/Boshlash/.test(ui());i++){tapText('Ovozimni o.rgatish .2 daqiqa.');await zz(2500)}mic('orgat');const e0=Date.now();ck('boshlandi',tapText('Boshlash'));
const okE=await until(async()=>{const x=ui();if(/Tayyor!/.test(x))return x;if(/Qayta boshlash/.test(x))return ' ';await zz(4000);return null},240000);
shot('g-tayyor');ck('22 namuna o\'rganildi ('+Math.round((Date.now()-e0)/1000)+' s)',okE&&okE!==' '&&/\d+ ta namuna/.exec(okE)?.[0],(ui().match(/text="[^"]{4,}"/g)||[]).join(' ').slice(0,400));console.log('   ',okE&&/\d+ ta namuna[^"]*/.exec(okE)?.[0]);
mic('bosh');await zz(9000); // o'rgatish yozuvining ortib qolgan qismi keyingi sinovga aralashmasin
tapText('Yopish');await zz(2500);ck('o\'rgatilgach tinglaydi, bildirishnomada to\'xtatish tugmasi',/WakeService/.test(svc())&&/Tinglashni to.xtatish/.test(adb('shell','dumpsys','notification','--noredact')));
for(const[n,t]of[['ares','Ares'],['salom','Salom Ares']]){const a=await wake(n);ck(`«${t}»: yondi, buyruq keldi`,a&&wavs(a)>1&&wavs(a)<5,gl());console.log('    buyruq',wavs(a).toFixed(1),'s',wl().at(-1))}
let a=asks.at(-1);ck('buyruqda qaysi ibora yoqqani bor, server oldindan xabar oldi',a?.wake==='salom'&&wokes.some(w=>w.phrase==='ares'&&w.p>.5),{w:wokes.slice(-3),a:a?.wake});
await media('play');await zz(800);slow=true;const kM=asks.length;mic('salom');await until(()=>asks[kM],22000);r=await media('status');ck('buyruq paytida musiqa jim turadi, qaysi ilova ekani esda',tube(r)?.held===true&&!tube(r)?.playing,gl()+JSON.stringify(r));
r=await media('next');ck('naushnikda «keyingi» deganda almashadi va chalinadi',r.data?.changed&&tube(r)?.playing,r);ws.send(JSON.stringify({type:'reply',rid:asks.at(-1)?.rid,ok:true,text:'Almashtirdim.',voice:false,silent:true,say_local:'x'}));await zz(4000);r=await media('status');ck('javobdan keyin musiqa davom etadi',tube(r)?.playing,r);await media('pause');await zz(6000);
const kD=asks.length;mic('salom');await until(()=>asks[kD],22000);ws.send(JSON.stringify({type:'drop',rid:asks.at(-1)?.rid}));await zz(1500);ck('buyruq bo\'lmasa jim yopiladi',!/javob|o.chirildi/.test(adb('logcat','-d','-s','ARES:I').split('\n').slice(-3).join(' ')));slow=false;await zz(3000);
a=await wake('birga');ck('to\'xtamay aytilgan gap ham buyruq bo\'ldi',a&&wavs(a)>1&&wavs(a)<6,gl());
for(const n of['ares','salom']){const k=asks.length;mic(n+'_past');const q=await until(()=>asks[k],25000);ck('juda past ovoz («'+n+'», 0,5% balandlik): yondi va buyruq keldi',q,wl().slice(-3));await zz(9000)}
let k0=asks.length,l0=wl().length;mic('begona');await zz(24000);ck('begona ovoz (6 marta «Ares»): bir marta ham yonmadi',asks.length===k0&&!wl().slice(l0).some(ok1),wl().slice(l0));console.log('    begona:',wl().slice(l0).join(' | '));
for(const n of ['almashdi','almashdi2']){k0=asks.length;const p1=pren;mic(n);await zz(16000);ck('men yoqdim, buyruqni BOSHQA ODAM aytdi: bajarilmadi, serverga ovoz ketmadi ('+n+')',asks.length===k0&&pren===p1,adb('logcat','-d','-s','ARES:I').split('\n').filter(l=>/egasi=/.test(l)).slice(-3))}
console.log('    egasi:',adb('logcat','-d','-s','ARES:I').split('\n').filter(l=>/buyruq egasi=/.test(l)).map(l=>l.replace(/^.*buyruq /,'')).join(' | '));ck('buyruq oldindan yuborildi (tezlik)',asks.some(a=>a.pre),asks.length);
r=await cmd('lock');await zz(1500);ck('«telefonni qulfla»: qulflandi',r.ok&&/mWakefulness=(Asleep|Dozing)/.test(adb('shell','dumpsys','power')),r);adb('shell','input','keyevent','224');await zz(700);adb('shell','wm','dismiss-keyguard');await zz(700);adb('shell','input','text','1234');adb('shell','input','keyevent','66');await zz(1500);
const tuneOn=()=>!/name="can_tune" value="false"/.test(adb('shell','run-as','uz.ares.phone','cat','shared_prefs/ares.xml'));const kalit=async want=>{for(let k=0;k<4;k++){if(tuneOn()===want)return true;await kalitBos();await zz(900)}return tuneOn()===want};const kalitBos=async()=>{adb('shell','am','start','-W','-n','uz.ares.phone/.MainActivity');await zz(1500);for(let i=0;i<5&&!/ARES nima qila oladi/.test(ui());i++){tapText('Sozlamalar');await zz(1200)}{const[W,H]=(adb('shell','wm','size').match(/(\d+)x(\d+)\s*$/)||[0,320,640]).slice(1).map(Number);let q=false;for(let i=0;i<9&&!q;i++){q=tapText("Telefon sozlamalarini o'zgartirish")||tapText('Telefon sozlamalarini o&apos;zgartirish');if(!q)adb('shell','input','swipe',String(W/2|0),String(H*.65|0),String(W/2|0),String(H*.4|0),'300');await zz(900)}return q}};
adb('shell','appops','set','uz.ares.phone','WRITE_SETTINGS','allow');await kalit(false);adb('shell','input','keyevent','3');await zz(800);r=await cmd('toggle',{what:'airplane',on:true});ck('sozlamalar kaliti o\'chiq: o\'zgartirmaydi',!r.ok&&/yoqilmagan/.test(r.error),r);
adb('shell','appops','set','uz.ares.phone','WRITE_SETTINGS','allow');await kalit(true).then(q=>ck('ilovada sozlamalar kaliti yoqildi',q));shot('n-kalit');
const gs=k=>adb('shell','settings','get','global',k).trim();
for(const[w,k]of[['bluetooth','bluetooth_on'],['location','']]){const g=()=>k?gs(k):(/true|enabled/i.test(adb('shell','cmd','location','is-location-enabled'))?'1':'0');const v=g(),on=v==='0';r=await cmd('toggle',{what:w,on},45000);await zz(1500);const v2=g();ck(`${w}: ${on?'yoqildi':'o\'chirildi'}`,r.ok&&(on?v2!=='0':v2==='0'),{r,v,v2});console.log('    ',w,r.ms,'ms');r=await cmd('toggle',{what:w,on:!on},45000);await zz(1000);ck(w+': qaytarildi',r.ok&&g()!==v2,{r,now:g()})}
{const a1=auths;void cmd('toggle',{what:'airplane',on:true},9000);const on=await until(()=>gs('airplane_mode_on')==='1',15000);ck('samolyot rejimi yoqildi',on,gs('airplane_mode_on'));await zz(9000);adb('shell','cmd','connectivity','airplane-mode','disable');await zz(3000);ck('internet qaytgach o\'zi ulandi',await until(()=>auths>a1||ws.readyState===1,60000)&&(await until(async()=>(await cmd('info',{},6000)).ok,60000)),auths)}
await zz(3000);await until(()=>ws&&ws.readyState===1,15000);r=await cmd('tune',{timeout:120,rotate:false});ck('ekran vaqti va aylanish o\'zgardi',r.ok&&adb('shell','settings','get','system','screen_off_timeout').trim()==='120000',r);
r=await cmd('files',{query:'hisobot'});ck('fayl butun xotiradan nomi bilan topildi',r.ok&&r.data.items.some(x=>/hisobot\.txt$/.test(x.path)),r);await cmd('nav',{key:'home'});
k0=asks.length;l0=wl().length;mic('oxshash');await zz(36000);ck('«adres», «salom Aziz», gap ichidagi «Ares»… (9 ta): ko\'pi bilan 1 marta yonadi',wl().slice(l0).filter(ok1).length<=1,wl().slice(l0));console.log('    oxshash:',wl().slice(l0).join(' | '));
k0=asks.length;l0=wl().length;mic('taq');await zz(21000);ck('taqillash va cholg\'uga yonmaydi',!wl().slice(l0).some(ok1)&&asks.length===k0,wl().slice(l0));k0=asks.length;mic('jim');await zz(12000);ck('buyruq aytilmasa: jim yopiladi, hech narsa yuborilmaydi',asks.length===k0,asks.length-k0);
// o'chirish: ish tugasa o'zi jim turadi; ekranga tegilsa hammasi o'chadi
const lg=()=>adb('logcat','-d','-s','ARES:I');const cnt=x=>lg().split(x).length-1,panel=()=>(adb('shell','dumpsys','window','windows').match(/Window\{\w+ u0 (uz\.ares\.phone|ARES|)\}/g)||[]).length,tap1=()=>{const[w,h]=(adb('shell','wm','size').match(/(\d+)x(\d+)\s*$/)||[0,320,640]).slice(1).map(Number);adb('shell','input','tap',String(w>>1),String(h*.3|0))};
adb('shell','input','keyevent','3');await zz(1500);const p0=panel(),f0=cnt('davomi: true'),s0=cnt('tinglash boshlandi');await wake('salom');await zz(3000);
ck('javobdan keyin o\'zi qayta tinglamaydi, panel yopiladi',cnt('davomi: true')===f0&&cnt('tinglash boshlandi')===s0+1&&panel()===p0,{f0,f:cnt('davomi: true'),s0,s:cnt('tinglash boshlandi'),p0,p:panel()});
long=true;mic('salom');const q0=asks.length;await until(()=>asks.length>q0,20000);await zz(6000);const pOn=panel();shot('l-gap');const d0=cnt("o'chirildi: teginish");tap1();await zz(1500);
ck('uzun ovozli javob: panel ekranda turibdi, tegilsa ovoz ham o\'chadi',pOn>p0&&cnt("o'chirildi: teginish")===d0+1&&/ovoz: true/.test(lg().split("o'chirildi: teginish").pop())&&panel()===p0,{p0,pOn,p:panel(),log:lg().split('\n').slice(-6)});
await zz(4000);ck('o\'chgandan keyin yana gapirmaydi, tinglagich tayyor turibdi',panel()===p0&&/tinglagich tayyor/.test(lg().split("o'chirildi: teginish").pop()),lg().split('\n').slice(-6));
long=false;slow=true;mic('salom');const q1=asks.length;await until(()=>asks.length>q1,20000);await zz(1200);tap1();await zz(1000);const pm=panel();ws.send(JSON.stringify({type:'status',rid:asks.at(-1)?.rid,text:'Qidiryapman'}));ws.send(JSON.stringify({type:'reply',rid:asks.at(-1)?.rid,ok:true,text:'Kechikkan javob',voice:false,say_local:'kech'}));ws.send(JSON.stringify({type:'status',rid:'',text:"To'xtatildi"}));await zz(2000);
ck('ish paytida tegilsa: kechikkan xabar va javob panelni qayta ochmaydi',pm===p0&&panel()===p0,{p0,pm,p:panel()});slow=false;await zz(3000);
mic('jim');await until(()=>cnt('tinglash boshlandi')>=s0+4,15000);await zz(800);tap1();await zz(1200);ck('tinglayotganda tegilsa: o\'chadi',panel()===p0&&/tinglash: true/.test(lg().split("o'chirildi: teginish").pop()),lg().split('\n').slice(-5));await zz(11000);
adb('shell','am','start','-W','-n','uz.ares.phone/.MainActivity');await zz(1500);
// qulf va o'chiq ekran
adb('shell','input','keyevent','223');await zz(2500);const dark=/mWakefulness=(Asleep|Dozing)/.test(adb('shell','dumpsys','power'));k0=asks.length;mic('salom');
const la=await until(()=>/ListenActivity/.test(top())&&/mWakefulness=Awake/.test(adb('shell','dumpsys','power')),15000);await zz(700);shot('h-qulf');a=await until(()=>asks[k0],15000);
ck('ekran o\'chiq va qulf: ekran yondi, buyruq keldi',dark&&la&&a&&a.locked===true,gl());await zz(2500);shot('i-javob');
await zz(9000);ck('keyin yopildi, qulf ochilmagan',!/ListenActivity/.test(top())&&lock(),{top:top()});
// qulfda buyruq: tizimning qulf oynasi chiqadi, PIN'dan keyin ish o'zi davom etadi
slow=true;adb('shell','input','keyevent','223');await zz(2000);k0=asks.length;mic('salom');await until(()=>asks[k0],20000);await zz(500);let up=cmd('open_app',{query:'uz.sinov.yubor'},70000);await zz(5000);shot('m-qulf');const still=lock();adb('shell','input','text','1234');adb('shell','input','keyevent','66');r=await up;
ck('qulfda buyruq: PIN so\'raldi, ochilgach o\'zi davom etdi',still&&r.ok&&!lock()&&/uz\.sinov\.yubor/.test(top()),{still,r,l:lock(),top:top()});ws.send(JSON.stringify({type:'reply',rid:asks.at(-1)?.rid,ok:true,text:'Ochdim.',voice:false,say_local:'ochdim'}));slow=false;await zz(7000);
// PIN'ni ovoz chiqarib aytish: buyruq bilan birga, keyin so'ralganda; noto'g'risi
const lockNow=async()=>{adb('shell','input','keyevent','223');await zz(2500);return lock()};const free=t=>ws.send(JSON.stringify({type:'reply',rid:asks.at(-1)?.rid,ok:true,text:t,voice:false,silent:true,say_local:'x'}));
slow=true;let lk1=await lockNow();k0=asks.length;mic('salom');await until(()=>asks[k0],22000);ws.send(JSON.stringify({type:'pin',pin:'1234'}));r=await cmd('unlock',{},70000);ck('«telefonni och, PIN …»: o\'zi terdi va ochildi',lk1&&r.ok&&!lock(),{lk1,r,l:lock(),ui:(ui().match(/(resource-id|content-desc)="[^"]{1,60}"/g)||[]).slice(0,60).join(' ')});console.log('    ',r.ms,'ms');free('Ochildi.');await zz(3000);
lk1=await lockNow();k0=asks.length;const pn=pins.length;mic('salom');await until(()=>asks[k0],22000);ws.send(JSON.stringify({type:'pin',pin:'9999'}));pinAns='1234';up=cmd('open_app',{query:'uz.sinov.yubor'},80000);await until(()=>/PIN tinglanyapti/.test(lg().split('tinglash boshlandi').pop()),25000);await zz(500);mic('gap');r=await up;ck('noto\'g\'ri PIN: qayta so\'radi, to\'g\'risidan keyin ish davom etdi',lk1&&r.ok&&!lock()&&pins.length===pn+1&&/uz\.sinov\.yubor/.test(top()),{lk1,r,pins:pins.length-pn,l:lock(),top:top()});free('Ochdim.');await zz(3000);
{const pl=lg().split('\n').map(l=>l.replace(/^.*?ARES *: /,'').replace(/balandlik \d+/g,'')).filter(l=>/1234|9999|bir ikki uch/.test(l));ck('PIN jurnalga yozilmagan',!pl.length,pl.map(l=>l.replace(/1234|9999/g,'PIN')).slice(0,4))}slow=false;await zz(3000);
adb('shell','input','keyevent','223');await zz(2500);const lk=lock();up=cmd('open_app',{query:'uz.sinov.kodli'},70000);r=await up;ck('hech kim ochmasa: ish bajarilmaydi, sababi aytiladi',lk&&!r.ok&&/qulfda, egasi ochmadi/.test(r.error)&&r.ms>40000&&lock(),{lk,r,l:lock()});
adb('shell','input','keyevent','224');await zz(800);adb('shell','wm','dismiss-keyguard');await zz(800);adb('shell','input','text','1234');adb('shell','input','keyevent','66');await zz(2000);
// botdan sozlash
ws.send(JSON.stringify({type:'wake_set',rev:Date.now(),phrases:['salom'],sens:2,glow:true}));const w1=await until(()=>wst.at(-1),6000);ck('botdan sozlama: telefon haqiqiy holatini qaytardi',w1&&w1.phrases.join()==='salom'&&w1.enrolled&&w1.running,w1);
k0=asks.length;mic('ares');await zz(14000);ck('o\'chirilgan iboraga yonmaydi',asks.length===k0,wl().slice(-2));a=await wake('salom');shot('j-panel');ck('qolganiga yonadi',a,gl());
// buyruqlar telefonning o'zida, savolsiz
for(const p of ['READ_CONTACTS','CALL_PHONE','ANSWER_PHONE_CALLS','READ_PHONE_STATE','READ_CALL_LOG','SEND_SMS','READ_SMS','ACCESS_FINE_LOCATION','READ_MEDIA_IMAGES'])adb('shell','pm','grant','uz.ares.phone','android.permission.'+p);
adb('shell','pm','grant','uz.sinov.tube','android.permission.POST_NOTIFICATIONS');adb('shell','cmd','notification','allow_dnd','uz.ares.phone');adb('shell','appops','set','uz.ares.phone','WRITE_SETTINGS','allow');adb('shell','cmd','notification','allow_listener','uz.ares.phone/uz.ares.phone.AresNotificationListener');
const kont=(nom,...t)=>{adb('shell',"content insert --uri content://com.android.contacts/raw_contacts --bind account_type:n: --bind account_name:n:");const id=/_id=(\d+)/.exec(adb('shell',"content query --uri content://com.android.contacts/raw_contacts --projection _id --sort '_id DESC'"))?.[1];adb('shell',`content insert --uri content://com.android.contacts/data --bind raw_contact_id:i:${id} --bind mimetype:s:vnd.android.cursor.item/name --bind data1:s:'${nom}'`);for(const x of t)adb('shell',`content insert --uri content://com.android.contacts/data --bind raw_contact_id:i:${id} --bind mimetype:s:vnd.android.cursor.item/phone_v2 --bind data1:s:${x}`)};
kont('Onajonim','+998901112233');kont('Ali ishdagi','+998902223344');kont('Ali qoshni','+998903334455');kont('Doniyor aka','+998904445566');
adb('shell','input','keyevent','3');await zz(1500);const ayt=(t,ms=60000)=>cmd('aytdi',{text:t},ms),sl=()=>adb('logcat','-d','-s','SINOV:I'),tel=()=>adb('shell','dumpsys','telephony.registry').match(/mCallState=(\d)/g)?.join()??'';const yes=(r,a)=>r.ok&&r.data?.done&&(!a||r.data.act===a);const vq=[];const tk=(nom,ok,r)=>{ck(nom,ok,r);vq.push(nom.slice(0,34)+' '+(r?.ms??0)+' ms')};
r=await ayt('Onamga qo\'ng\'iroq qil');await until(()=>/=2/.test(tel()),8000);await zz(1500);tk('«Onamga qo\'ng\'iroq qil»: savolsiz Onajonimga ketdi',yes(r,'call')&&/Onajonim/.test(r.data.text)&&/qo'ng'iroq ketyapti/.test(jr()),r);
await zz(3000);
r=await ayt('ukamga tel qil');ck('«ukamga tel qil»: tushundi (kontakt yo\'q)',r.data?.act==='call',r);
const gap3=async()=>{for(let k=0;k<3;k++){await zz(2500);adb('emu','gsm','call','998901112233');await until(()=>/=1/.test(tel()),10000);await zz(1500);await ayt('ol');await until(()=>/=2/.test(tel()),6000);await zz(2500);if(/=2/.test(tel()))return true;adb('emu','gsm','cancel','998901112233')}return false};
let on=await gap3();r=await ayt('telefonni o\'chir');await until(()=>!/=2/.test(tel()),8000);tk('qo\'ng\'iroqda «telefonni o\'chir»: go\'shakni qo\'ydi, telefon o\'chmadi',on&&yes(r,'hangup')&&!/=2/.test(tel()),{on,r});
on=await gap3();r=await ayt('qo\'ng\'iroqni o\'chir');await until(()=>!/=2/.test(tel()),8000);ck('«qo\'ng\'iroqni o\'chir»: tugadi',on&&yes(r,'hangup')&&!/=2/.test(tel()),{on,r});
on=await gap3();const pq=[...adb('logcat','-d','-s','ARES:I').matchAll(/qoyish tugmasi (\d+) (\d+)/g)].at(-1);if(pq)adb('shell','input','tap',pq[1],pq[2]);await until(()=>!/=2/.test(tel()),8000);await zz(800);ck('qo\'ng\'iroq paneli: «Qo\'yish» tugatdi',on&&!/=2/.test(tel())&&/tugatildi \(tugma\)/.test(jr()),{on,pq:pq?.[0],j:jr().split('\n').slice(-5)});
on=await gap3();{const o=[];for(let k=0;k<2;k++)o.push(adb('emu','event','send','EV_KEY:KEY_VOLUMEDOWN:1','EV_SYN:0:0','EV_KEY:KEY_VOLUMEDOWN:0','EV_SYN:0:0').trim());await zz(2500);
// emulyator haqiqiy tugma signalini ishonchli bermaydi: natija faqat ko'rsatiladi, «o'tdi» deb sanalmaydi
if(/=2/.test(tel())){adb('root');await zz(3000);adb('wait-for-device');const d=/add device \d+: (\S+)[\s\S]*?KEY_VOLUMEDOWN/.exec(adb('shell','getevent','-pl'))?.[1];o.push(d);if(d)adb('shell',`for i in 1 2; do sendevent ${d} 1 114 1; sendevent ${d} 0 0 0; sendevent ${d} 1 114 0; sendevent ${d} 0 0 0; done`);await zz(2500)}
console.log('    OVOZ TUGMASI:',/tugatildi \(ovoz tugmasi\)/.test(jr())?'tugatdi':'tekshirib bo\'lmadi',JSON.stringify(o),adb('logcat','-d','-s','ARES:I').split('\n').filter(l=>/tugma \d+$/.test(l)).slice(-4).join(' | '));if(/=2/.test(tel()))await ayt('o\'chir')}await zz(2500);
r=await ayt('Aliga telefon qil');const s1=r.data?.ask&&/ishdagi.*yoki.*qoshni|qoshni.*yoki.*ishdagi/.test(r.data.text);r=await ayt('ishdagi');const s2=/ishdagi/.test(r.data?.text??'')&&await until(()=>/=2/.test(tel()),8000);await ayt('o\'chir');await zz(2500);const q3=await ayt('Aliga telefon qil');await zz(2000);tk('ikki xil Ali: bir marta so\'radi, keyin eslab qoldi',s1&&s2&&q3.data?.ask===false&&/ishdagi/.test(q3.data.text),{s1,s2,r:r.data,q3:q3.data});await ayt('o\'chir');await zz(2500);
adb('emu','gsm','call','998901112233');await until(()=>/=1/.test(tel()),10000);await zz(1500);r=await ayt('ol');await zz(2000);tk('kelgan qo\'ng\'iroq «ol»: ko\'tardi',yes(r,'answer')&&/=2/.test(tel()),{r,t:tel()});r=await ayt('bo\'ldi, o\'chir');await zz(2500);tk('«bo\'ldi, o\'chir»: tugatdi',yes(r,'hangup')&&!/=[12]/.test(tel()),{r,t:tel()});
adb('emu','gsm','call','998904445566');await until(()=>/=1/.test(tel()),10000);await zz(1500);r=await ayt('olma');await zz(2000);tk('«olma»: rad etdi',yes(r,'reject')&&!/=[12]/.test(tel()),{r,t:tel()});adb('emu','gsm','cancel','998904445566');
const xabar=async(k,m)=>{adb('shell',`am start -n uz.sinov.tube/.Main --es kim '${k}' --es matn '${m}'`);await zz(2500)};
await xabar('Doniyor aka','Ertaga soat 9 da kel');r=await ayt('Xabarlarni o\'qi');tk('«Xabarlarni o\'qi»',yes(r,'read')&&/Doniyor aka: Ertaga soat 9 da kel/.test(r.data.text),r);
r=await ayt('Javob yoz: xo\'p, boraman');await zz(1200);tk('«Javob yoz: …»: ekran ochilmay yuborildi',yes(r,'reply')&&/javob Doniyor aka: Xo'p, boraman/.test(sl()),{r,s:sl().slice(-300)});
r=await ayt('Doniyor akaga sms yubor: keldim');await zz(1500);tk('«…ga sms yubor»: SMS ketdi',yes(r,'message')&&/SMS/.test(r.data.text),r);
await media('play');adb('shell',"am start -W -a android.intent.action.VIEW -d 'https://www.youtube.com/watch?v=AApL3GzB0PQ' uz.sinov.tube");await zz(2500);const mst=async()=>tube(await media('status'));
r=await ayt('to\'xtat');tk('musiqada «to\'xtat»: to\'xtadi',yes(r,'media')&&(await mst())?.playing===false,r);r=await ayt('davom et');tk('«davom et»',yes(r,'media')&&(await mst())?.playing===true,r);
{const b=(await mst())?.title;r=await ayt('boshqasini qo\'y');tk('«boshqasini qo\'y»: almashdi',yes(r,'media')&&(await mst())?.title!==b,r)}
r=await ayt('30 soniya oldinga');tk('«30 soniya oldinga»',yes(r,'media')&&/seek \d{5}/.test(sl()),r);r=await ayt('buni yoqtirdim');tk('«buni yoqtirdim»',yes(r,'media')&&/custom like/.test(sl()),r);r=await ayt('bu qaysi qo\'shiq');tk('«bu qaysi qo\'shiq»',yes(r,'media')&&/Sinov/.test(r.data.text),r);
// chaqirmasdan: egasi va begona
const nt=await until(()=>/internetsiz tanish tayyor/.test(jr()),120000);ck('internetsiz tanish paketi yuklandi',nt,adb('logcat','-d','-s','ARES:W').slice(-400));
{let b=(await mst())?.title;mic('keyin_b');await zz(9000);ck('begona ovoz chaqirmasdan «keyingisi»: bajarilmadi',(await mst())?.title===b,jr().split('\n').slice(-4));b=(await mst())?.title;const c1=jr().split('chaqirmasdan: media').length;mic('keyin');let x=b;await until(()=>jr().split('chaqirmasdan: media').length>c1,12000);await zz(1500);x=(await mst())?.title;ck('musiqa paytida chaqirmasdan «keyingisi»: almashdi',x!==b,jr().split('\n').slice(-5));console.log('    chaqirmasdan:',jr().split('\n').filter(l=>/chaqirmasdan/.test(l)).slice(-3).join(' | '));const c0=jr().split('chaqirmasdan: media').length;mic('toxtat');await until(()=>jr().split('chaqirmasdan: media').length>c0,12000);await zz(1200);ck('musiqa paytida chaqirmasdan «to\'xtat»: to\'xtadi',(await mst())?.playing===false,jr().split('\n').slice(-5))}
r=await ayt('ovozni 50 foiz qil');tk('«ovozni 50 foiz qil»',yes(r,'volume')&&/5\d%|4\d%/.test(r.data.text),r);r=await ayt('yorug\'likni pasaytir');tk('«yorug\'likni pasaytir»',yes(r,'bright'),r);
r=await ayt('ovozsiz qil');const z1=adb('shell','settings','get','global','zen_mode').trim();r=await ayt('ovozini yoq');tk('«ovozsiz qil» va qaytarish',z1!=='0'&&adb('shell','settings','get','global','zen_mode').trim()==='0',{z1,r});
r=await ayt('ertaga yetti yarimda uyg\'ot');tk('«ertaga yetti yarimda uyg\'ot»',yes(r,'alarm')&&/07:30/.test(r.data.text),r);await zz(1500);r=await ayt('10 daqiqa taymer');tk('«10 daqiqa taymer»',yes(r,'timer'),r);await zz(1500);adb('shell','input','keyevent','3');await zz(1000);
r=await ayt('skrinshot ol');await zz(4000);tk('«skrinshot ol»: galereyada',yes(r,'shot')&&/Screenshot/.test(adb('shell','ls','-R','/sdcard/Pictures')),r);
r=await ayt('sozlamalarni och');await zz(1500);tk('«sozlamalarni och»',yes(r,'open')&&/settings/.test(top()),r);r=await ayt('pastga');const p1=yes(r,'scroll');r=await ayt('ikkinchisini bos');await zz(1500);tk('«pastga», «ikkinchisini bos»',p1&&yes(r,'tap_nth'),r);r=await ayt('orqaga');r=await ayt('bosh ekran');tk('«orqaga», «bosh ekran»',yes(r,'nav'),r);
r=await ayt('hisobot faylni top');tk('«hisobot faylni top»',yes(r,'find_file')&&/hisobot\.txt/.test(r.data.text),r);r=await ayt('batareya qancha');tk('«batareya qancha»',yes(r,'battery')&&/foiz/.test(r.data.text),r);
r=await ayt('onam bu Doniyor aka');r=await ayt('onamga telefon qil');await zz(1500);tk('ovozda tuzatish: «onam bu …»',/Doniyor/.test(r.data?.text??''),r);await ayt('o\'chir');await ayt('onam bu Onajonim');await zz(1500);
console.log('TEZLIK',vq.join(' | '));
// serverda matnga aylangan oddiy buyruq telefonga qaytadi va o'sha yerda bajariladi
tr='batareya qancha?';{const d0=dones.length;mic('salom');const ok=await until(()=>dones.length>d0,30000);ck('server matni: telefonning o\'zi bajardi, Claude\'ga bormadi',ok&&tri.at(-1)?.take===true&&/foiz/.test(dones.at(-1)?.a??''),{t:tri.at(-1),d:dones.at(-1)})}await zz(11000);tr='nega osmon ko\'k';{const t1=tri.length;mic('salom');await until(()=>tri.length>t1,30000);ck('savol esa Claude\'ga ketadi',tri.at(-1)?.take===false,tri.at(-1))}tr='';await zz(9000);
// uxlab qolmasin: yordamchi rolisiz, faqat Maxsus imkoniyatlar bilan
adb('shell','input','keyevent','3');await zz(1500);
adb('shell','run-as','uz.ares.phone','touch','files/mic.deaf');const dz=await until(()=>/tiklash \d+: mikrofon jim/.test(jr()),20000);await zz(1500);adb('shell','run-as','uz.ares.phone','rm','files/mic.deaf');await until(()=>/mikrofon yana eshityapti/.test(jr()),15000);a=await wake('salom',25000);ck('mikrofon fonda jim qolsa: o\'zi sezdi, tikladi va eshitdi',dz&&a,jr().split('\n').slice(-12));
{const p1=adb('shell','pidof','uz.ares.phone').trim(),u1=auths;adb('shell','run-as','uz.ares.phone','kill','-9',p1);await until(()=>auths>u1,60000);await zz(12000);a=await wake('salom',25000);ck('telefon ilovani o\'ldirdi: ilovaga kirmasdan yana eshitadi',a&&p1!==adb('shell','pidof','uz.ares.phone').trim(),jr().split('\n').slice(-12))}
adb('shell','input','keyevent','223');await zz(2000);adb('shell','dumpsys','battery','unplug');const di=adb('shell','cmd','deviceidle','force-idle');await zz(45000);k0=asks.length;mic('salom');a=await until(()=>asks[k0],30000);ck('ekran o\'chiq va chuqur uyqu rejimi: eshitadi',a,{di,j:jr().split('\n').slice(-8)});adb('shell','cmd','deviceidle','unforce');adb('shell','dumpsys','battery','reset');adb('shell','input','keyevent','224');await zz(800);adb('shell','wm','dismiss-keyguard');await zz(800);adb('shell','input','text','1234');adb('shell','input','keyevent','66');await zz(13000);
// asosiy yordamchi: jarayon o'ldirilsa ham o'zi tiklanadi
adb('shell','cmd','role','add-role-holder','android.app.role.ASSISTANT','uz.ares.phone');await zz(4000);r=await cmd('info');ck('asosiy yordamchi bo\'ldi',/uz\.ares\.phone/.test(adb('shell','settings','get','secure','voice_interaction_service')),adb('shell','settings','get','secure','voice_interaction_service'));
adb('shell','input','keyevent','3');await zz(1000);const pid=adb('shell','pidof','uz.ares.phone').trim();let au=auths;adb('shell','run-as','uz.ares.phone','kill','-9',pid);await until(()=>auths>au,40000);await zz(3000);a=await wake('salom',25000);ck('ilova o\'ldirilsa ham o\'zi tiklanib, fonda tinglaydi',a&&pid!==adb('shell','pidof','uz.ares.phone').trim(),gl());
const tl=()=>adb('logcat','-d','-s','ARES:I').split('tinglash boshlandi (uyg\'onish: false, davomi: false)').length;const n0=tl();adb('root');await zz(4000);adb('wait-for-device');const vi=adb('shell','cmd','voiceinteraction','show');await zz(4000);shot('k-uy');ck('yordamchi tugmasi bosilsa tinglaydi',tl()>n0,{n0,n:tl(),vi:vi.slice(0,200)});await zz(8000);

const raw=adb('shell','run-as','uz.ares.phone','ls','-la','files');ck('ovoz yozuvi saqlanmagan',!/\.(wav|mp3|m4a|pcm|ogg)/.test(raw.replace(/aha\.mp3/g,'')),raw.replace(/\n/g,' ; '));
adb('shell','run-as','uz.ares.phone','unlink','files/mic.on');adb('shell','locksettings','clear','--old','1234');
// 6) yangilanish: aloqa ikki marta uziladi, shu joydan davom etib o'rnatiladi
adb('shell','am','force-stop','uz.ares.phone');await zz(1500);adb('shell','am','start','-W','-n','uz.ares.phone/.MainActivity');await until(()=>false,6000);fresh=true;adb('shell','appops','set','uz.ares.phone','REQUEST_INSTALL_PACKAGES','allow');
const upd=()=>(/lastUpdateTime=(.*)/.exec(adb('shell','dumpsys','package','uz.ares.phone'))||[])[1];const u0=upd();
adb('shell','am','start','-n','uz.ares.phone/.MainActivity');await zz(2500);process.env.XY='1';for(let i=0;i<10&&!/Har biri ARES/.test(ui());i++){if(!tapText('Ruxsatlar'))console.log('    kutish',uiErr.trim().slice(0,120));await zz(2500)}
const [W,H]=(adb('shell','wm','size').match(/(\d+)x(\d+)\s*$/)||[0,320,640]).slice(1).map(Number);let hit=false;for(let i=0;i<12&&!hit;i++){hit=tapText('Yangilanishni tekshirish');if(!hit)adb('shell','input','swipe',String(W/2|0),String(H*.7|0),String(W/2|0),String(H*.25|0),'250')}
if(!hit){shot('e-yangilash');console.log('    chizish:',adb('logcat','-d','-v','time','-s','ARES:I').split('\n').filter(l=>/chizildi|tayyor/.test(l)).slice(-14).map(l=>l.slice(6,18)+l.replace(/^.*\): /,' ')).join(' | '),uiErr);console.log('    oynalar:',(adb('shell','dumpsys','window','windows').match(/Window #\d+ Window\{[^}]*\}/g)||[]).slice(0,14).join(' | '),adb('shell','dumpsys','window').match(/mCurrentFocus=.*/)?.[0]);console.log('   ekran:',(ui().match(/text="[^"]{3,}"/g)||[]).join(' ').slice(0,900))}ck('yangilash tugmasi bosildi',hit);const st=await until(()=>/yuklanmoqda: \d+%|davom ettirilmoqda: \d+%/.exec(ui())?.[0],20000);ck('foizi ko\'rinadi',st);console.log('   ',st);
const done=await until(()=>{if(upd()!==u0)return true;tapText('Update');return false},90000);
ck('uzilgan joyidan davom etdi',gets.length>=3&&gets[1]>0&&gets[2]>gets[1],gets);ck('yangi versiya o\'rnatildi',done,{gets,ui:(ui().match(/text="[^"]{5,}"/g)||[]).join(' ').slice(0,500)});
// 7) aloqa
adb('shell','am','start','-n','uz.ares.phone/.MainActivity');await zz(8000);
let a0=auths;ws.terminate();ck('aloqa uzilsa o\'zi qayta ulanadi',await until(()=>auths>a0,20000),{a0,auths});
a0=auths;ws.close(4003,'revoked');await zz(9000);ck('uzilgan telefon qayta urinmaydi va aytadi',auths===a0&&/uzilgan/.test(adb('shell','dumpsys','notification','--noredact')),{a0,auths});
for(const n of ['f-orgatish','g-tayyor','c-ruxsat','h-qulf','i-javob','j-panel','k-uy','l-gap','m-qulf','n-kalit'])try{ex('python3',['-c',`from PIL import Image;im=Image.open('smoke/${n}.png').convert('RGB');im.resize((330,im.height*330//im.width)).save('smoke/${n}.jpg',quality=62)`]);console.log('RASM '+n+' '+fs.readFileSync(`smoke/${n}.jpg`).toString('base64'))}catch{}
const log=adb('logcat','-d');fs.writeFileSync(OUT+'logcat-boshqaruv.txt',log);ck('ilova qulamadi',!/FATAL EXCEPTION[^\n]*\n[^\n]*Process: uz\.ares/.test(log),(log.match(/FATAL EXCEPTION[^\n]*\n[^\n]*Process: uz\.ares[\s\S]{0,1500}/)||[''])[0]);
adb('shell','pm','clear','uz.sinov.tolov');
console.log(bad?`XATO ${bad}`:'HAMMASI OTDI');process.exit(bad?1:0);
