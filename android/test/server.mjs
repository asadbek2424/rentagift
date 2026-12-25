// Emulyator sinovi: src/phone/hub.ts bilan bir xil protokolda gapiradigan kichik server va ssenariy.
import https from 'node:https';import {createHash} from 'node:crypto';import fs from 'node:fs';import {execFileSync as ex} from 'node:child_process';import {WebSocketServer} from 'ws';
const T=new URL('./tmp/',import.meta.url).pathname,OUT='smoke/';fs.mkdirSync(OUT,{recursive:true});
const zz=ms=>new Promise(r=>setTimeout(r,ms));const adb=(...a)=>{try{return ex('adb',a,{encoding:'utf8',maxBuffer:5e7,timeout:60000})}catch(e){return String(e.stdout||'')+String(e.stderr||'')}};
const shot=n=>{try{fs.writeFileSync(OUT+n+'.png',ex('adb',['exec-out','screencap','-p'],{maxBuffer:5e7}))}catch{}};
let bad=0;const ck=(n,ok,x)=>{if(!ok)bad++;console.log((ok?'✅ ':'❌ ')+n+(ok&&!process.env.V?'':' :: '+String(typeof x==='string'?x:JSON.stringify(x)??'').slice(0,700)))};
const until=async(f,ms=20000)=>{const e=Date.now()+ms;while(Date.now()<e){const v=await f();if(v)return v;await zz(300)}return null};
const APK=fs.readFileSync('android/app/build/outputs/apk/debug/app-debug.apk'),SHA=createHash('sha256').update(APK).digest('hex');let gets=[],fresh=false;
const TOKEN='t'.repeat(40);let approved=false,pairs=[],ws=null,auths=0,notifs=[],waits=new Map(),n=0,files=[];
const srv=https.createServer({key:fs.readFileSync(T+'s.key'),cert:fs.readFileSync(T+'s.crt')},(q,r)=>{let b='';q.on('data',d=>b+=d);q.on('end',()=>{
  if(q.url==='/phone/pair'){const j=JSON.parse(b);pairs.push(j);const ok=j.code==='ARES-SINOV234';r.writeHead(ok?200:401,{'content-type':'application/json'});return r.end(JSON.stringify(ok?{token:TOKEN,id:1}:{error:'Kalit eskirgan'}))}
  if(q.url==='/phone/app/version.json'){r.writeHead(200,{'content-type':'application/json'});return r.end(JSON.stringify({versionCode:fresh?999999:0,versionName:'9.9',url:'https://github.com/asadbek2424/rentagift/releases/download/phone-app/yoq.apk',sha256:SHA,size:APK.length}))}
  if(q.url===`/phone/app/${SHA}.apk`){const from=+(/bytes=(\d+)-/.exec(q.headers.range??'')?.[1]??0);gets.push(from);const part=APK.subarray(from);r.writeHead(from?206:200,{'content-length':part.length,...(from?{'content-range':`bytes ${from}-${APK.length-1}/${APK.length}`}:{})});
    if(gets.length<3){r.write(part.subarray(0,APK.length*.3|0));return void setTimeout(()=>q.socket.destroy(),2500)}return r.end(part)} // ikki marta yarmida uzamiz
  if(q.url.startsWith('/phone/file/')){files.push(q.headers.authorization);r.writeHead(200,{'content-type':'application/octet-stream','content-length':13});return r.end('salom telefon')}
  r.writeHead(404);r.end()})});
const wss=new WebSocketServer({server:srv,path:'/phone/ws'});
wss.on('connection',w=>w.on('message',raw=>{const m=JSON.parse(String(raw));
  if(m.type==='auth'){auths++;ws=w;w.info=m.info;w.tok=m.token;if(m.token!==TOKEN)return w.close(4003);w.send(JSON.stringify(approved?{type:'ready',name:'x',tts:false}:{type:'wait',text:'Botda yoki saytda «Ha, meniki» ni bosing'}));return}
  if(m.type==='result'){waits.get(m.id)?.(m);waits.delete(m.id)}
  if(m.type==='notif')notifs.push(...m.items)}));
srv.listen(8443,'0.0.0.0');
const cmd=(action,args={},ms=40000)=>{const id='c'+(++n);const t0=Date.now();return new Promise(r=>{waits.set(id,m=>r({...m,ms:Date.now()-t0}));ws.send(JSON.stringify({type:'cmd',id,action,args}));setTimeout(()=>{if(waits.delete(id))r({ok:false,error:'JAVOB YO\'Q',ms:Date.now()-t0})},ms)})};
const ui=()=>{adb('shell','uiautomator','dump','/sdcard/ui.xml');return adb('shell','cat','/sdcard/ui.xml')};
const tapText=t=>{const s=ui();const m=new RegExp('text="'+t+'"[^>]*?bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"','i').exec(s);if(m)adb('shell','input','tap',String((+m[1]+ +m[3])/2|0),String((+m[2]+ +m[4])/2|0));return !!m};
const link=k=>adb('shell',`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'ares://ulash?kod=${k}'`);
const acc=()=>{adb('shell','settings','put','secure','enabled_accessibility_services','uz.ares.phone/uz.ares.phone.AresAccessibility');adb('shell','settings','put','secure','accessibility_enabled','1')};

for(const p of ['hamyonbank','kodli','yubor'])ck('sinov ilovasi '+p,/Success/.test(adb('install','-r',T+`uz.sinov.${p}.apk`)));
adb('shell','pm','clear','uz.ares.phone');for(const p of ['POST_NOTIFICATIONS','RECORD_AUDIO'])adb('shell','pm','grant','uz.ares.phone','android.permission.'+p);
adb('shell','appops','set','uz.ares.phone','MANAGE_EXTERNAL_STORAGE','allow');adb('logcat','-c');
// 1) ulash
link('ARES-YOLGON22%4010.0.2.2:8443');await zz(5000);let s=ui();shot('a-havola');
ck('havola avval so\'raydi, o\'zi ulanmaydi',/ulansinmi/.test(s)&&/10\.0\.2\.2:8443/.test(s)&&!pairs.length,s.slice(0,500));
ck('«Ulash» bosildi',tapText('ulash'));await until(()=>pairs.length);await zz(1500);s=ui();ck('noto\'g\'ri kod: sababi ko\'rinadi',/Kalit eskirgan/.test(s));tapText("yo'q");await zz(800);
link('ARES-SINOV234%4010.0.2.2:8443');await zz(3000);tapText('ulash');
ck('to\'g\'ri kod: kalit olindi va ulandi',await until(()=>ws?.tok===TOKEN,25000),{pairs,auths});ck('qurilma nomi yuborildi',/\S+ \S+/.test(pairs.at(-1)?.name??''),pairs.at(-1));
await zz(2500);adb('shell','am','start','-n','uz.ares.phone/.MainActivity');await zz(2500);s=ui();shot('b-tasdiq');
ck('tasdiqsiz: «Ha, meniki» yozuvi ko\'rinadi',/Ha, meniki/.test(s)||/Ha, meniki/.test(adb('shell','dumpsys','notification','--noredact')),s.slice(0,600));
approved=true;ws.send(JSON.stringify({type:'ready',name:'x',tts:false}));await zz(1500);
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
// 4) tasdiq va to'xtatish
await cmd('open_app',{query:'uz.sinov.yubor'});
let p=cmd('tap',{text:'Yuborish'},70000);await zz(2500);shot('c-ruxsat');const t0=Date.now();ws.send(JSON.stringify({type:'cancel'}));r=await p;
ck('to\'xtatish: ochiq savol darhol yopildi, bosilmadi',!r.ok&&/To'xtatildi/.test(r.error)&&Date.now()-t0<2500,{r,t:Date.now()-t0});await zz(1200);shot('d-toxtadi');
p=cmd('tap',{text:'Yuborish'},75000);r=await p;ck('javobsiz savol: bosilmaydi',!r.ok&&/rad etdi/.test(r.error)&&r.ms>50000,r);
r=await cmd('nav',{key:'home'});ck('to\'xtatishdan keyin yangi buyruq ishlaydi',r.ok,r);
// 5) fayl
adb('shell',"mkdir -p /sdcard/Download && echo -n hisobot-2026 > /sdcard/Download/hisobot.txt");
r=await cmd('files',{dir:'downloads'});const f=r.data?.items?.find(i=>i.name==='hisobot.txt');ck('fayl topildi',!!f,r);
r=await cmd('file_get',{path:f?.path??''});ck('fayl mazmuni to\'liq keldi',r.ok&&Buffer.from(r.data.data,'base64').toString()==='hisobot-2026',r);
ws.send(JSON.stringify({type:'file',id:'a'.repeat(20),name:'rasm.txt'}));
ck('fayl telefonga saqlandi',await until(()=>/salom telefon/.test(adb('shell','cat','/sdcard/Download/ARES/rasm.txt')),25000),{files,ls:adb('shell','ls','-la','/sdcard/Download/ARES')});
// 6) yangilanish: aloqa ikki marta uziladi, shu joydan davom etib o'rnatiladi
fresh=true;adb('shell','appops','set','uz.ares.phone','REQUEST_INSTALL_PACKAGES','allow');
const upd=()=>(/lastUpdateTime=(.*)/.exec(adb('shell','dumpsys','package','uz.ares.phone'))||[])[1];const u0=upd();
adb('shell','am','start','-n','uz.ares.phone/.MainActivity');await zz(2500);tapText('Ruxsatlar');await zz(1500);
const [W,H]=(adb('shell','wm','size').match(/(\d+)x(\d+)\s*$/)||[0,320,640]).slice(1).map(Number);let hit=false;for(let i=0;i<12&&!hit;i++){hit=tapText('Yangilanishni tekshirish');if(!hit)adb('shell','input','swipe',String(W/2|0),String(H*.7|0),String(W/2|0),String(H*.25|0),'250')}
if(!hit){shot('e-yangilash');console.log('   ekran:',(ui().match(/text="[^"]{3,}"/g)||[]).join(' ').slice(0,900))}ck('yangilash tugmasi bosildi',hit);const st=await until(()=>/yuklanmoqda: \d+%|davom ettirilmoqda: \d+%/.exec(ui())?.[0],20000);ck('foizi ko\'rinadi',st);console.log('   ',st);
const done=await until(()=>{if(upd()!==u0)return true;tapText('Update');return false},90000);
ck('uzilgan joyidan davom etdi',gets.length>=3&&gets[1]>0&&gets[2]>gets[1],gets);ck('yangi versiya o\'rnatildi',done,{gets,ui:(ui().match(/text="[^"]{5,}"/g)||[]).join(' ').slice(0,500)});
// 7) aloqa
adb('shell','am','start','-n','uz.ares.phone/.MainActivity');await zz(8000);
let a0=auths;ws.terminate();ck('aloqa uzilsa o\'zi qayta ulanadi',await until(()=>auths>a0,20000),{a0,auths});
a0=auths;ws.close(4003,'revoked');await zz(9000);ck('uzilgan telefon qayta urinmaydi va aytadi',auths===a0&&/uzilgan/.test(adb('shell','dumpsys','notification','--noredact')),{a0,auths});
const log=adb('logcat','-d');fs.writeFileSync(OUT+'logcat-boshqaruv.txt',log);ck('ilova qulamadi',!/FATAL EXCEPTION/.test(log),(log.match(/FATAL EXCEPTION[\s\S]{0,1500}/)||[''])[0]);
console.log(bad?`XATO ${bad}`:'HAMMASI OTDI');process.exit(bad?1:0);
