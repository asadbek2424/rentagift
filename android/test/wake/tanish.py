# Internetsiz buyruqni tanish: Vosk kichik o'zbek modeli qanchalik to'g'ri ishlaydi
import json,time,numpy as np,torch,soundfile as sf,glob,tarfile,csv,os,re
from vosk import Model,KaldiRecognizer,SetLogLevel
from transformers import VitsModel,AutoTokenizer
SetLogLevel(-1);M=Model('vosk-model-small-uz-0.22')
L=[(a.strip(),b.strip()) for a,b in (l.split('|') for l in open('android/test/wake/buyruqlar.txt') if '|' in l)]
K=AutoTokenizer.from_pretrained('facebook/mms-tts-uzb-script_cyrillic');T=VitsModel.from_pretrained('facebook/mms-tts-uzb-script_cyrillic')
G=json.dumps([a for a,_ in L]+['[unk]'],ensure_ascii=False)
nz=lambda t:re.sub(r"[^a-z ]","",re.sub(r"[‘’ʻʼ`']","",t.lower()))
def rec(x,g=None):
    k=KaldiRecognizer(M,16000,g) if g else KaldiRecognizer(M,16000);k.SetWords(True);b=(np.clip(x,-1,1)*32000).astype('<i2').tobytes();t=time.time()
    k.AcceptWaveform(b);r=json.loads(k.FinalResult());return r.get('text',''),float(np.mean([w['conf'] for w in r.get('result',[])] or [0])),time.time()-t
ok=gk=n=0
for lat,kir in L:
    for s in range(3):
        torch.manual_seed(s);T.speaking_rate=[.9,1.0,1.15][s]
        with torch.no_grad():x=T(**K(kir,return_tensors='pt')).waveform[0].numpy()
        x=x/np.abs(x).max()*.4;x=np.concatenate([np.zeros(4000),x,np.zeros(6000)]);x=x+np.random.default_rng(s).normal(0,[.0007,.004,.012][s],len(x))
        a=rec(x);b=rec(x,G);n+=1;e=nz(a[0]).strip()==nz(lat).strip();f=nz(b[0]).strip()==nz(lat).strip();ok+=e;gk+=f
        print(f"T {'+' if e else '-'}{'+' if f else '-'} [{lat}] erkin=«{a[0]}» {a[1]:.2f} {a[2]:.2f}s | royxat=«{b[0]}» {b[1]:.2f}",flush=True)
print('BUYRUQ erkin',ok,'/',n,'royxat',gk,'/',n)
tarfile.open('test.tar.gz').extractall('fl');W=sorted(glob.glob('fl/**/*.wav',recursive=True))[:200];tr={r[1]:r[3] for r in csv.reader(open('test.tsv'),delimiter='\t',quoting=3)};E=N=fa=c0=0
def lev(a,b):
    d=list(range(len(b)+1))
    for i,x in enumerate(a,1):
        p,d[0]=d[0],i
        for j,y in enumerate(b,1):p,d[j]=d[j],min(d[j]+1,d[j-1]+1,p+(x!=y))
    return d[-1]
for i,w in enumerate(W):
    x,sr=sf.read(w);x=x/np.abs(x).max()*.5;h=rec(x)[0];r=nz(tr.get(os.path.basename(w),'')).split();E+=lev(r,nz(h).split());N+=len(r)
    if i<5:print('F',' '.join(r),'=>',h)
    for j in range(0,len(x)-32000,32000):
        t,c,_=rec(x[j:j+32000],G);c0+=1
        if t and '[unk]' not in t:fa+=1;print('  adashdi',t,round(c,2))
print("FLEURS so'z xatosi",round(E/max(N,1),3),'| royxatga adashish',fa,'/',c0)
