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
  if(m.type==='pre'){pre[m.rid]=m.audio;pren++}if(m.type==='ask'){m.at=Date.now();if(m.pre)m.audio=pre[m.rid];asks.push(m);if(m.audio)w.send(JSON.stringify({type:'heard',rid:m.rid,text:'ikki qo\'shuv ikki'}));if(m.failed){fails.push(m);return void w.send(JSON.stringify({type:'reply',rid:m.rid,ok:true,text:'AI bajardi',voice:false,say_local:'x'}))}if(tr)return void w.send(JSON.stringify({type:'try',rid:m.rid,text:tr}));if(slow)return;setTimeout(()=>{w.send(JSON.stringify({type:'reply',rid:m.rid,ok:true,text:'To\'rt bo\'ladi, Yusufbek.',voice:long,say_local:'Tort boladi'}));if(long){const p=fs.readFileSync(T+'orgat.pcm').subarray(0,32000*25),h=Buffer.alloc(44);h.write('RIFF',0);h.writeUInt32LE(36+p.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(16000,24);h.writeUInt32LE(32000,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(p.length,40);w.send(JSON.stringify({type:'speech',rid:m.rid,data:Buffer.concat([h,p]).toString('base64')}))}},1500)}
  if(m.type==='approve_answer')answers.push(m);if(m.type==='wake_state')wst.push(m.wake);if(m.type==='test_report')reports.push(m.text)}));
srv.listen(8443,'0.0.0.0');
const cmd=(action,args={},ms=40000)=>{const id='c'+(++n);const t0=Date.now();return new Promise(r=>{waits.set(id,m=>r({...m,ms:Date.now()-t0}));ws.send(JSON.stringify({type:'cmd',id,action,args}));setTimeout(()=>{if(waits.delete(id))r({ok:false,error:'JAVOB YO\'Q',ms:Date.now()-t0})},ms)})};
const pre={};let pren=0;const tri=[],dones=[],fails=[];let tr='';let pins=[],pinAns='',wokes=[];let slow=false,long=false,uiErr='';const ui=()=>{for(let i=0;i<5;i++){adb('shell','unlink','/sdcard/ui.xml');uiErr=adb('shell','uiautomator','dump','/sdcard/ui.xml');const x=adb('shell','cat','/sdcard/ui.xml');if(/<hierarchy/.test(x))return x}return ''};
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
// reklamani yopish: faqat tanlangan ilovada, ilovaning o'zi ishlayveradi
const slr=()=>adb('logcat','-d','-s','SINOV:I','ARES:I'),tarmoq=async v=>{const q=()=>[...slr().matchAll(new RegExp('tarmoq '+v+' (.*)','g'))].map(x=>x[1].trim()),k=q().length;adb('shell','am','force-stop','uz.sinov.'+v);await zz(500);adb('shell','am','start','-W','-n',`uz.sinov.${v}/.Main`);await until(()=>q().length>k,40000);return q().slice(k).at(-1)??''},yopiq=x=>/doubleclick\.net=(0\.0\.0\.0|::|xato)/.test(x),sog=x=>/example\.com=(?!xato|0\.0|::)\S+ sayt=200/.test(x);
{for(const v of['reklama','oddiy'])adb('install','-r',T+`uz.sinov.${v}.apk`);const r0=await tarmoq('reklama');ck('filtrsiz: reklama serveri ochiq (taqqoslash uchun)',!yopiq(r0)&&sog(r0),r0);
adb('shell','appops','set','uz.ares.phone','ACTIVATE_VPN','allow');const [W,H]=(adb('shell','wm','size').match(/(\d+)x(\d+)\s*$/)||[0,320,640]).slice(1).map(Number),sw=(a,b,t)=>adb('shell','input','swipe',String(W/2|0),String(H*a|0),String(W/2|0),String(H*b|0),t);
const bos=async(...t)=>{adb('shell','input','keyevent','3');await zz(600);adb('shell','am','start','-W','-n','uz.ares.phone/.MainActivity');await zz(1500);tapText('Sozlamalar');await zz(1200);for(let i=0;i<8;i++)sw(.3,.8,'120');await zz(500);for(let i=0;i<22;i++){for(const x of t)if(tapText(x))return true;sw(.65,.4,'250');await zz(500)}return false};
const b1=await bos('Ilovalarni tanlash');await zz(1500);const b2=tapText('Aa sinov reklama');await zz(500);const b3=tapText('Saqlash');const y=await until(()=>/reklama: yoqildi, 1 ilova/.test(slr()),15000);await zz(2500);shot('o-reklama');ck('ilova tanlandi, filtr yoqildi',b1&&b2&&b3&&y,{b1,b2,b3,u:ui().match(/text="[^"]+"/g)?.join(' ').slice(0,500)});
const r1=await tarmoq('reklama');ck('tanlangan ilova: reklama yopildi, sayti ishlayapti',yopiq(r1)&&sog(r1),r1);const r2=await tarmoq('oddiy');ck('boshqa ilovaga tegilmadi',!yopiq(r2)&&sog(r2),r2);r=await cmd('info');ck('ARES aloqasi uzilmadi',r.ok,r);
adb('shell','settings','put','global','private_dns_specifier','dns.google');adb('shell','settings','put','global','private_dns_mode','hostname');await zz(6000);const r3=await tarmoq('reklama');ck('«Shaxsiy DNS» yoqilsa: filtr chekindi, internet uzilmadi',sog(r3),r3);
const k=slr().split('reklama: yoqildi').length;adb('shell','settings','put','global','private_dns_mode','opportunistic');ck('keyin filtr o\'zi qaytdi',await until(()=>slr().split('reklama: yoqildi').length>k,75000)&&yopiq(await tarmoq('reklama')))}
const APK2='android/app/build/outputs/apk/debug/app-debug.apk';adb('install','-r','-g',APK2);await zz(12000);
{await zz(6000);const x=await tarmoq('reklama');ck('yangilanishdan keyin ham reklama yopiq',yopiq(x)&&sog(x),x);
adb('shell','input','keyevent','3');adb('shell','am','start','-W','-n','uz.ares.phone/.MainActivity');await zz(1500);tapText('Sozlamalar');await zz(1200);const [W,H]=(adb('shell','wm','size').match(/(\d+)x(\d+)\s*$/)||[0,320,640]).slice(1).map(Number);let o=false;for(let i=0;i<22&&!o;i++){const m=/text="Reklamani yopish"[^>]*?bounds="\[\d+,(\d+)\]\[\d+,(\d+)\]"/.exec(ui());if(m&&+m[2]<H*.85){adb('shell','input','tap',String(W*.86|0),String((+m[1]+ +m[2])/2+6|0));o=true}if(!o){adb('shell','input','swipe',String(W/2|0),String(H*.65|0),String(W/2|0),String(H*.4|0),'250');await zz(500)}}await zz(2500);const z=await tarmoq('reklama');ck('o\'chirilsa hammasi avvalgidek',o&&!yopiq(z)&&sog(z),{o,z});for(const v of['reklama','oddiy'])adb('uninstall','uz.sinov.'+v)}
try{ex('python3',['-c',`from PIL import Image;im=Image.open('smoke/o-reklama.png').convert('RGB');im.resize((330,im.height*330//im.width)).save('smoke/o.jpg',quality=60)`]);console.log('RASMO '+fs.readFileSync('smoke/o.jpg').toString('base64'))}catch(e){console.log(String(e).slice(0,200))}
console.log(slr().split('\n').filter(x=>/reklama|tarmoq/.test(x)).slice(-30).join('\n'));console.log(adb('logcat','-d','-s','AndroidRuntime:E').slice(-2500));console.log(bad?'XATO '+bad:'TEZ OTDI');process.exit(0)