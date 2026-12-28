# Emulyator sinovi uchun mikrofon yozuvlari (16 kHz PCM)
import sys,random,numpy as np
from math import gcd
from scipy.signal import resample_poly
from piper import PiperVoice,SynthesisConfig
T=sys.argv[1];R=random.Random(4);H=np.random.default_rng(2);SR=16000
V={k:PiperVoice.load(f'{T}/v/{k}.onnx') for k in('irina','dmitri','dfki')}
def say(who,t,ls=None,vol=.35):
    a=np.concatenate([c.audio_int16_array for c in V[who].synthesize(t,SynthesisConfig(length_scale=ls or R.uniform(.9,1.2),noise_scale=R.uniform(.5,.75),noise_w_scale=R.uniform(.6,.9)))]).astype(np.float32)
    sr=V[who].config.sample_rate;g=gcd(sr,SR);a=resample_poly(a,SR//g,sr//g);i=np.where(np.abs(a)>300)[0];a=a[max(0,i[0]-400):i[-1]+800];return a/np.abs(a).max()*vol*32767
# Ilova oqimini sinash uchun ibora modelga aniq eshitiladigan bo'lsin (qanchalik tanishi alohida o'lchanadi: wake/umumiy_sinov.py)
import onnxruntime as ort,os
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/wake/');MD={n:ort.InferenceSession(W+n+'.onnx') for n in('melspectrogram','embedding_model','salom_ares','ares_ares','salom_ares2','ares_ares2')}
def prob(a,k):
    x=np.concatenate([np.zeros(32000),a,np.zeros(6400)])+H.standard_normal(38400+len(a))*22;x=x.astype(np.float32)[None];m=MD['melspectrogram'];M=m.run(None,{m.get_inputs()[0].name:x})[0].squeeze()/10+2
    e=MD['embedding_model'];E=np.stack([e.run(None,{e.get_inputs()[0].name:M[i:i+76][None,...,None].astype(np.float32)})[0].ravel() for i in range(0,len(M)-75,8)]);w=np.fromfile(W+k+'_w.bin',np.float32);h=MD[k+'_ares'];w2=np.fromfile(W+k+'_w2.bin',np.float32);h2=MD[k+'_ares2'];f=lambda h,w,x:h.run(None,{'x':x})[0][0,1:]@w[:64]+w[64]
    return max(1/(1+np.exp(-(f(h,w,E[i:i+16][None].astype(np.float32))+f(h2,w2,E[i:i+16][None].astype(np.float32)))/2)) for i in range(len(E)-15))
def sure(who,t,k):
    best=(0,None)
    for n in range(40):
        a=say(who,t);p=prob(a,k)
        if p>best[0]:best=(p,a)
        if p>.96:break
    print(who,t,'p=%.2f'%best[0],n+1,'urinish');return best[1]
sil=lambda s:np.zeros(int(s*SR),np.float32)
def save(n,*p):x=np.concatenate(p);x=x+H.standard_normal(len(x))*22;np.clip(x,-32767,32767).astype('<i2').tofile(f'{T}/{n}.pcm');print(n,round(len(x)/SR,1),'s')
CM=['арес, телефонни кулфла','арес, музика куйиб бер','арес, бугун кандай режаларим бор','арес, телеграмни очиб бер','арес, овозни бироз пасайтир','арес, экран кулфини оч']
P=['арес']*10+['салом арес']*6+['адрес','салом','салом азиз','ака, келинг']+CM
save('orgat',sil(2.5),*sum(([say('irina',t,vol=.35 if i%10<5 else .2),sil(2.7)] for i,t in enumerate(P+CM[:3])),[]))
C='сколько будет два плюс два'
save('bosh',sil(1))
# chaqirmasdan aytiladigan qisqa buyruqlar: telefon ichidagi tanigich eshita oladigan talaffuz tanlanadi (aniqlik alohida o'lchangan: wake/tanish.py)
import vosk,json,glob
vosk.SetLogLevel(-1);VM=vosk.Model(glob.glob(f'{T}/vosk-model-small-uz*')[0])
def eshit(a):k=vosk.KaldiRecognizer(VM,16000);k.AcceptWaveform(np.clip(np.concatenate([sil(.3),a,sil(.6)])*1.8,-32767,32767).astype('<i2').tobytes());return json.loads(k.FinalResult())['text']
def aniq(who,ts,want):
    import difflib
    best=(0,None,'')
    for n in range(90):
        t=ts[n%len(ts)];a=say(who,t);h=eshit(a).replace("'",'').replace(' ','');s=difflib.SequenceMatcher(None,h,want).ratio()
        if s>best[0]:best=(s,a,h)
        if s>.95:break
    print(who,want,'=>',best[2],round(best[0],2),n+1,'urinish');return best[1]
for n,w,ts,want in(('keyin','irina',['кейингиси','кейингисини'],'keyingisi'),('toxtat','irina',['тухта','тухтат'],'toxta'),('keyin_b','dmitri',['кейингиси'],'keyingisi')):save(n,sil(1.2),aniq(w,ts,want),sil(6))
for n,t in(('ares','арес'),('salom','салом арес')):save(n,sil(1.5),sure('irina',t,n),sil(2.2),say('irina',C),sil(8))
def bir():
    a=aniq('irina',['кейингиси','кейингисини'],'keyingisi');save('darhol',sil(1.5),sure('irina','арес','ares'),sil(.12),a,sil(9))
bir()
# juda past mikrofon (eng baland nuqta 150/32767): uzoqdan yoki sekin gapirilgandagidek
for n in('ares','salom'):
    x=np.fromfile(f'{T}/{n}.pcm','<i2').astype(np.float32);x=x/np.abs(x).max()*150+H.standard_normal(len(x))*3;x.round().astype('<i2').tofile(f'{T}/{n}_past.pcm')
save('birga',sil(1.5),sure('irina','арес','ares'),sil(.35),say('irina',C),sil(8))
save('almashdi',sil(1.5),sure('irina','арес','ares'),sil(2.2),say('dmitri',C),sil(8)) # egasi uyg'otdi, buyruqni boshqa odam aytdi
save('almashdi2',sil(1.5),sure('irina','салом арес','salom'),sil(.35),say('dfki','telefonu kapat hemen simdi'),sil(8))
save('begona',sil(1.5),*sum(([sure(w,t,k),sil(1.6)] for w,t,k in(('dmitri','арес','ares'),('dfki','ares','ares'),('dmitri','салом арес','salom'),('dfki','salom ares','salom'),('dmitri','арес','ares'),('dfki','ares','ares'))),[]),sil(3))
save('oxshash',sil(1.5),*sum(([say('irina',t),sil(1.6)] for t in('адрес','салом','салом азиз','арест','скажи адрес','привет андрей','это интересно','как дела сегодня','вчера арес приходил к нам домой')),[]),sil(3))
save('jim',sil(1.5),sure('irina','арес','ares'),sil(12))
save('gap',sil(.6),say('irina',C),sil(10))
k=np.zeros(20*SR,np.float32) # taqillash, chertish, ohang
for t in np.arange(1.5,9,.55):n=int(.09*SR);i=int(t*SR);k[i:i+n]+=H.standard_normal(n)*np.exp(-np.arange(n)/300)*14000
for j,t in enumerate(np.arange(9.5,18.5,.4)):n=int(.38*SR);i=int(t*SR);q=np.arange(n)/SR;fr=220*2**([0,4,7,12,9,5][j%6]/12);k[i:i+n]+=sum(np.sin(2*np.pi*fr*h*q)/h for h in(1,2,3,4))*np.exp(-q*4)*5000
save('taq',k)
