# Yolg'iz «Ares» modeli (ikki mustaqil nusxa) va ovoz egasini qisqa/uzun gapda tanish o'lchovi.
# «Ares» gap ICHIDA kelsa yonmasin: oldida jimlik bo'lishi kerak; ortidan buyruq darhol kelishi mumkin.
import os,glob,io,random,tarfile,time,numpy as np,onnxruntime as ort,soundfile as sf
from scipy.signal import resample_poly
from multiprocessing import Pool
from piper import PiperVoice,SynthesisConfig
SR=16000;t0=time.time();AS='android/app/src/main/assets/wake/'
def one():
    o=ort.SessionOptions();o.intra_op_num_threads=1;o.inter_op_num_threads=1;return o
_IS=ort.InferenceSession
def log(*a):print(f'[{int(time.time()-t0)} s]',*a,flush=True)
def to16(a,sr):
    a=np.asarray(a,np.float32)
    if sr!=SR:g=np.gcd(int(sr),SR);a=resample_poly(a,SR//g,int(sr)//g)
    return (a/(np.abs(a).max()+1e-9)*.5*32767).astype(np.int16)
def trim(a,th=350):
    i=np.where(np.abs(a)>th)[0];return a[max(0,i[0]-300):i[-1]+500] if len(i) else a
IP=["ˈɑːɾɛs","ˈɑːɾɛs","ɑːɾˈɛs","ˈæɾɛs","ˈɑːɹɛs","ɑːɹˈɛs","ˈʌɾɛs","ˈɑːɾɪs"]
IN=["ˈɑːdɾɛs","ɑːɾˈɛst","ɑːzˈiːz","ɑːɾslˈɔːn","ɑːɾzˈoʊn","ˈɑːɾɑː","ˈɔːɾɑːsɪdɑː","ɪntɛɾˈɛs","ɑːlɪʃˈɛɾ","ˈɑːkɑː","ˈɛɾtɑː","ˈɑːɾɪzɑː","sɑlˈɔːm","sɑlˈɔːm ɑːzˈiːz","hˈeɪ","ɑːnvˈɑːɾ","pɹoʊɡɹˈɛs","ˈɑːɾɑːlɑːʃ","ˈɔːɹɪs","bˈɑːɾɪs","mˈɑːɾs","jˈɑːɾɪm","kˈɑːɾɛ","ˈɑːɾɛ","ɾˈɛs","ˈɑːlɛks","hˈɑːɾɑːkɑːt","ˈɑːjtɪs","tɛlɛfˈoʊn","ˈɑːɾvɑː"]
PT={'ru':['арес','арэс'],'kk':['арес','әрес'],'tr':['ares','ares!']}
NT=['адрес','арест','азиз','арслон','арзон','ора','орасида','интерес','алишер','ака','эрта','ариза','салом','салом азиз','анвар','прогресс','аралаш','борис','марс','ярим','ҳаракат','телефон','арра','орзу','парез','орасиз','қарасин','айтаман','маъқул','рахмат']
NL=['adres','arest','aziz','arslon','arzon','ora','orasida','interes','alişer','aka','erta','ariza','salom','salom aziz','anvar','progres','aralaş','boris','mars','yarim','harakat','telefon','arra','orzu','parez','orasiz','qarasin','aytaman','rahmat']
TRAIN={'ru_RU-denis-medium#0','ru_RU-ruslan-medium#0','kk_KZ-issai-high#0','kk_KZ-issai-high#1','kk_KZ-issai-high#2'} # qolganlari faqat sinovda
LT=glob.glob('voices/en_US-libritts*.onnx')[0]
def sess(v):ort.SessionOptions,x=ort.SessionOptions,0;return PiperVoice.load(v)
_v={}
def V(f):
    if f not in _v:_v[f]=PiperVoice.load(f)
    return _v[f]
def ipa(sid,s,R):
    v=V(LT);ph=[c for c in s if c in v.config.phoneme_id_map];a=v.phoneme_ids_to_audio(v.phonemes_to_ids(ph),SynthesisConfig(speaker_id=sid,length_scale=R.uniform(.75,1.35),noise_scale=R.uniform(.4,.9),noise_w_scale=R.uniform(.5,1.)))
    return trim(to16(np.asarray(a[0] if isinstance(a,tuple) else a).squeeze(),v.config.sample_rate))
CM=["tɛlɛfˈoʊnnɪ kʊlflˈɑː","ɛkɾˈɑːn kʊlfɪnɪ ˈɔːtʃ","mʊzɪkɑː kˈoʊj","tɛlɛɡɾˈɑːmnɪ ˈɔːtʃ","ˈɔːvɔːznɪ kʊtˈɑːɾ","tɛlɛfˈoʊnnɪ oʊtʃɪɾˈɪb kˈoʊj"]
def j1(sid):
    R=random.Random(sid*17+3);p=[ipa(sid,R.choice(IP),R) for _ in range(8)];n=[ipa(sid,R.choice(IN),R) for _ in range(9)];c=[ipa(sid,R.choice(CM),R) for _ in range(12)] if sid%8==0 else []
    more=[ipa(sid,R.choice(IP),R) for _ in range(24)] if sid%8==0 else []
    return sid,p,n,c,more
def j2(f):
    b=os.path.basename(f)[:-5];vv=V(f);lg=b[:2];n=max(1,vv.config.num_speakers);R=random.Random(b);o=[]
    for sid in range(n):
        who=f'{b}#{sid}';m=who in TRAIN
        for lab,L,k in((1,PT[lg],60 if m else 25),(0,NL if lg=='tr' else NT,8 if m else 3)):
            for tx in L:
                for _ in range(k):
                    a=np.concatenate([c.audio_int16_array for c in vv.synthesize(tx,SynthesisConfig(speaker_id=sid if n>1 else None,length_scale=R.uniform(.8,1.3),noise_scale=R.uniform(.45,.85),noise_w_scale=R.uniform(.6,1.)))])
                    a=to16(a,vv.config.sample_rate)
                    if m and R.random()<.7:a=to16(a,int(16000*R.uniform(.85,1.18)))
                    o.append((lab,trim(a),who,tx))
    return o
MT=[('kaz',0),('kir',0),('tat',0),('bak',0),('kaa',0),('kaa',1),('uig-script_cyrillic',0),('tuk-script_latin',1),('azj-script_latin',1),('crh',1),('tur',1),('chv',0),('uzb-script_cyrillic',0)]
def j3(q):
    import torch;from transformers import VitsModel,AutoTokenizer
    torch.set_num_threads(1);n,l=q;R=random.Random(n+str(l));o=[];who=('uz-mms' if n.startswith('uzb') else 'mms-'+n);test=n.startswith('uzb')
    try:K=AutoTokenizer.from_pretrained('facebook/mms-tts-'+n);m=VitsModel.from_pretrained('facebook/mms-tts-'+n)
    except Exception as e:return n,o,repr(e)[:80]
    for lab,L,k in((1,['ares','ares'] if l else ['арес','арес'],45),(0,NL if l else NT,6)):
        for tx in L:
            for j in range(k):
                torch.manual_seed(R.randrange(1<<30));m.speaking_rate=R.uniform(.75,1.3);m.noise_scale=R.uniform(.45,.85);m.noise_scale_duration=R.uniform(.6,1.)
                try:
                    with torch.no_grad():w=m(**K(tx,return_tensors='pt')).waveform[0].numpy()
                except Exception:continue
                if len(w)<2500:continue
                a=trim(to16(w,int(16000*R.uniform(.82,1.2))))
                if .2*SR<len(a)<2*SR:o.append((lab,a,who,tx))
    return n,o,'ok'
def fleurs(split,maxh):
    X=[];n=0;R=np.random.default_rng(3)
    with tarfile.open(f'{split}.tar.gz') as t:
        for m in t:
            if not m.name.endswith('.wav'):continue
            a,_=sf.read(io.BytesIO(t.extractfile(m).read()),dtype='int16');X.append((a.astype(np.float32)/max(1,np.abs(a).max())*R.uniform(.2,.7)*32767).astype(np.int16));n+=len(a)
            if n/SR/3600>maxh:break
    return np.concatenate(X)
def init(sp):
    global R,ms,es,SP
    R=np.random.default_rng(os.getpid());SP=sp;ms=_IS('melspectrogram.onnx',one());es=_IS('embedding_model.onnx',one())
def emb(x):
    M=ms.run(None,{ms.get_inputs()[0].name:x.astype(np.float32)[None]})[0].squeeze()/10+2;n=(len(M)-76)//8+1;W=np.lib.stride_tricks.sliding_window_view(M,76,axis=0)[::8][:n].transpose(0,2,1)[...,None]
    return np.concatenate([es.run(None,{es.get_inputs()[0].name:W[i:i+512].astype(np.float32)})[0].reshape(-1,96) for i in range(0,n,512)]).astype(np.float32)
def noise(n):
    k=R.integers(3);w=R.standard_normal(n)
    if k==0:return w
    if k==1:f=np.fft.rfft(w);f/=np.maximum(1,np.arange(len(f)))**.5;return np.fft.irfft(f,n)
    i,j=R.integers(0,len(SP)-n,2);return SP[i:i+n].astype(np.float32)+SP[j:j+n]
def mix(a,snr):
    a=a.astype(np.float32);b=noise(len(a));v=a[np.abs(a)>300];p=np.sqrt(np.mean(v**2)+1) if len(v) else 300.;return a+b/np.sqrt(np.mean(b**2)+1e-9)*p/10**(snr/20)
def room(a):
    n=int(SR*R.uniform(.1,.45));h=R.standard_normal(n)*np.exp(-6.9*np.arange(n)/n)*R.uniform(.05,.35);h[0]=1;return np.fft.irfft(np.fft.rfft(a,len(a)+n)*np.fft.rfft(h,len(a)+n))[:len(a)]
def talk(n):i=R.integers(0,len(SP)-n);x=SP[i:i+n].astype(np.float32);return x/(np.abs(x).max()+1)*R.uniform(.25,.5)*32767
def clip(q): # turi 1: jimlik + so'z (+ buyruq); turi 2: gap ichida kelgan so'z (yonmasin); turi 0: o'xshash so'z
    kind,a=q;x=np.zeros(40000,np.float32);e=40000-int(R.uniform(.02,.42)*SR);a=a[-min(len(a),e):];s=e-len(a);x[s:e]=a
    if R.random()<.55:g=int(R.uniform(0,.3)*SR);n=40000-e-g;0<n and x.__setitem__(slice(e+g,None),talk(n))
    if kind==2:g=int(R.uniform(0,.12)*SR);k=s-g;k>0 and x.__setitem__(slice(0,k),talk(k))
    x=x[-32000:]
    if R.random()<.5:x=room(x)
    if R.random()<.65:x=mix(x,R.uniform(7 if kind==1 else 2,30))
    x=x+R.standard_normal(len(x))*np.exp(R.uniform(np.log(4),np.log(260)))
    m=np.abs(x).max();return emb(np.clip(x*(R.uniform(.05,.8)*32767/max(m,1)),-32767,32767).astype(np.int16))[-16:]
def wrap(q): # oqim: jimlik, so'z, jimlik (yoki gap)
    a,snr,tail,pre=q;x=np.concatenate([np.zeros(int(1.7*SR)) if not pre else talk(int(1.7*SR)),a,np.zeros(int(.1*SR)),talk(int(.9*SR)) if tail else np.zeros(int(.9*SR))]).astype(np.float32);x=x+R.standard_normal(len(x))*20
    if snr is not None:x=mix(x,snr)
    return emb((x/np.abs(x).max()*.4*32767).astype(np.int16))
def js(q):i,x=q;return emb(x)
if __name__=='__main__':
    import torch,torch.nn as nn
    os.makedirs('out',exist_ok=True)
    pos=[];neg=[];tp=[];tn=[];EG={}
    if os.path.exists('d1/a.npy'):pos,neg,tp,tn,EG=np.load('d1/a.npy',allow_pickle=True)
    else:
        with Pool(4) as p:
            for sid,a,n,c,more in p.imap_unordered(j1,range(904),chunksize=4):
                pos+=a;neg+=n
                if c:EG[sid]=(more,c)
            log('libritts',len(pos),len(neg))
            for o in p.imap_unordered(j2,[f for f in sorted(glob.glob('voices/*.onnx')) if not os.path.basename(f).startswith('en')]):
                for l,a,w,tx in o:((pos if l else neg)if w in TRAIN else(tp if l else tn)).append(a if w in TRAIN else(a,w,tx))
            log('piper',len(pos),len(neg),len(tp),len(tn))
        with Pool(3) as p:
            for n,o,s in p.imap_unordered(j3,MT):
                log(n,len(o),s)
                for l,a,w,tx in o:
                    if w=='uz-mms':(tp if l else tn).append((a,w,tx))
                    else:(pos if l else neg).append(a)
        os.makedirs('d1',exist_ok=True);z=np.empty(5,object);z[:]=[pos,neg,tp,tn,EG];np.save('d1/a.npy',z,allow_pickle=True)
    SPT=fleurs('train',8);STE=fleurs('test',5);h=len(STE)/SR/3600;log('nutq',len(SPT)/SR/3600,h)
    R=np.random.default_rng(1)
    def chunks(x):return[(i,x[max(0,i-SR*2):i+SR*120]) for i in range(0,len(x),SR*120)]
    with Pool(4,initializer=init,initargs=(SPT,)) as p:
        w8=[a for a in pos[7232:]]*3 # turkiy va rus ovozlari ko'proq
        F1=np.stack(p.map(clip,[(1,a) for a in pos+pos+w8],chunksize=64));log('ijobiy',F1.shape)
        F2=np.stack(p.map(clip,[(2,a) for a in pos+w8],chunksize=64));F0=np.stack(p.map(clip,[(0,a) for a in neg+neg],chunksize=64));log('salbiy',F2.shape,F0.shape)
        sn=p.map(wrap,[(a,None if i%5==0 else 4+i%20,i%2==0,False) for i,a in enumerate(neg)],chunksize=32)
        E1=np.concatenate(p.map(js,chunks(SPT)));E2=np.concatenate(p.map(js,chunks(STE)));log('oqim',E1.shape,E2.shape)
    with Pool(4,initializer=init,initargs=(STE,)) as p:
        CON={'toza':(None,False,False),'10dB':(10,False,False),'5dB':(5,False,False),'buyruq bilan':(15,True,False),'gap ichida':(None,False,True)}
        TS={c:p.map(wrap,[(a[0],)+v for a in tp],chunksize=32) for c,v in CON.items()};TN=p.map(wrap,[(a[0],None if i%2 else 10,False,False) for i,a in enumerate(tn)],chunksize=32)
    log('sinov tayyor',len(tp),len(tn))
    class Head(nn.Module):
        def __init__(s,d):
            super().__init__();s.a=nn.Sequential(nn.Flatten(),nn.LayerNorm(1536),nn.Linear(1536,d),nn.LayerNorm(d),nn.ReLU(),nn.Dropout(.25),nn.Linear(d,64),nn.LayerNorm(64),nn.ReLU());s.b=nn.Linear(64,1)
        def forward(s,x):return s.b(s.a(x))
        def both(s,x):z=s.a(x);return torch.cat([s.b(z),z],1)
    class Exp(nn.Module):
        def __init__(s,h):super().__init__();s.h=h
        def forward(s,x):return s.h.both(x)
    ix=torch.arange(16);A=torch.tensor(E1);P=torch.tensor(F1);N2=torch.tensor(F2);N0=torch.tensor(F0);B=torch.tensor(np.concatenate(sn));bi=[];o=0
    for l in sn:bi.append(np.arange(o,o+len(l)-15));o+=len(l)
    bi=torch.tensor(np.concatenate(bi))
    def train(seed,d):
        torch.manual_seed(seed);m=Head(d);opt=torch.optim.AdamW(m.parameters(),1e-3,weight_decay=2e-2);T=20000;sch=torch.optim.lr_scheduler.OneCycleLR(opt,2e-3,total_steps=T);hard=None
        for s in range(T):
            if s in(2500,6000,10000,14500):
                m.eval()
                with torch.no_grad():
                    hard=torch.cat([m(A[torch.arange(i,min(i+4096,len(A)-16))[:,None]+ix])[:,0] for i in range(0,len(A)-16,4096)]).topk(6000).indices
                    bh=bi[torch.cat([m(B[bi[i:i+8192][:,None]+ix])[:,0] for i in range(0,len(bi),8192)]).topk(min(12000,len(bi)//4)).indices]
                m.train()
            L=[P[torch.randint(len(P),(256,))]+torch.randn(256,16,96)*.5,A[torch.randint(len(A)-16,(512,))[:,None]+ix],N2[torch.randint(len(N2),(256,))],N0[torch.randint(len(N0),(256,))],B[bi[torch.randint(len(bi),(256,))][:,None]+ix]]
            if hard is not None:L+=[A[hard[torch.randint(len(hard),(256,))][:,None]+ix],B[bh[torch.randint(len(bh),(256,))][:,None]+ix]]
            x=torch.cat(L);y=torch.zeros(len(x));y[:256]=.98;w=torch.ones(len(x));w[:256]=2.5;w[768:1024]=.3
            l=(nn.functional.binary_cross_entropy_with_logits(m(x)[:,0],y,reduction='none')*w).mean();opt.zero_grad();l.backward();opt.step();sch.step()
        return m.eval(),hard,bh
    def feat(m,E):
        E=torch.tensor(E)
        with torch.no_grad():return torch.cat([m(E[torch.arange(i,min(i+8192,len(E)-15))[:,None]+ix])[:,0] for i in range(0,len(E)-15,8192)]).numpy()
    MM=[]
    for j,(seed,d) in enumerate(((1,128),(2,128))):
        m,hard,bh=train(seed,d);MM.append(m);x='' if j==0 else '2';torch.onnx.export(Exp(m),torch.zeros(1,16,96),f'out/ares_ares{x}.onnx',input_names=['x'],output_names=['y'],opset_version=13,dynamo=False)
        w=m.b.weight.detach().numpy()[0];np.concatenate([w,[float(m.b.bias)]]).astype(np.float32).tofile(f'out/ares_w{x}.bin')
        if j==0:
            with torch.no_grad():
                n1=m.both(A[hard[:1500][:,None]+ix]).numpy();q=m.both(B[bh[:1500][:,None]+ix]).numpy();r=m.both(A[torch.randint(len(A)-16,(400,))[:,None]+ix]).numpy();n2=m.both(N2[torch.randperm(len(N2))[:600]]).numpy()
            np.concatenate([n1,q,r,n2])[:,1:].astype(np.float32).tofile('out/ares_neg.bin')
        log('model',j)
    sg=lambda z:1/(1+np.exp(-z));J=lambda E:sg((feat(MM[0],E)+feat(MM[1],E))/2)
    def fires(s,th,gap=25):
        n=0;last=-99
        for i in np.where(s>th)[0]:
            if i-last>gap:n+=1
            last=i
        return n
    G={c:np.array([J(e).max() for e in l]) for c,l in TS.items()};X=np.array([J(e).max() for e in TN]);S2=J(E2);who=np.array([x[1] for x in tp]);tx=np.array([x[2] for x in tn])
    for th in(.01,.02,.05,.1,.2,.3,.5,.7,.85,.93):print(f'ares {th}: '+' '.join(f'{c} {np.mean(v>th)*100:.0f}%' for c,v in G.items())+f' | yolgon {fires(S2,th)/h:.2f}/soat | oxshash {np.mean(X>th)*100:.1f}%',flush=True)
    print({w:f"{np.mean(G['10dB'][who==w]>.5)*100:.0f}%" for w in sorted(set(who))});print('oxshash 0.5:',{t:f'{np.mean(X[tx==t]>.5)*100:.0f}%' for t in dict.fromkeys(tx) if np.mean(X[tx==t]>.5)>.05})
    # ---- egasining talaffuziga moslash (ilovadagi Personal.adapt): 10 ta «Ares» namunasi, qolganida o'lchov
    def both(m,E):
        E=torch.tensor(E)
        with torch.no_grad():return torch.cat([m.both(E[torch.arange(i,min(i+8192,len(E)-15))[:,None]+ix]) for i in range(0,len(E)-15,8192)]).numpy()[:,1:].astype(np.float64)
    m0=MM[0];w0=np.fromfile('out/ares_w.bin',np.float32).astype(np.float64);b0=w0[64];w0=w0[:64];NG=np.fromfile('out/ares_neg.bin',np.float32).reshape(-1,64).astype(np.float64)
    B0={c:[both(m0,e) for e in TS[c]] for c in('toza','10dB','5dB','buyruq bilan','gap ichida')};XB=[both(m0,e) for e in TN];SB=both(m0,E2);res={};fa={};xr={}
    for v in sorted(set(who)):
        ii=[i for i,q in enumerate(who) if q==v];top=lambda f,n:f[np.argsort(-(f@w0+b0))[:n]];P0=np.concatenate([top(B0['toza'][i],3) for i in ii[:10]]+[top(B0['10dB'][i],2) for i in ii[:10]]);w,b=w0.copy(),b0
        for _ in range(400):p=sg(P0@w+b)-1;n=sg(NG@w+b);gw=P0.T@p/len(P0)*.5+NG.T@n/len(NG)*3+.02*(w-w0);gb=p.mean()*.5+n.mean()*3+.02*(b-b0);w-=.05*gw;b-=.05*gb
        for th in(.02,.05,.1,.2,.3,.5,.7,.85):
            for c in B0:res.setdefault((th,c),[]).extend(sg(B0[c][i]@w+b).max()>th for i in ii[10:])
            fa.setdefault(th,[]).append(fires(sg(SB@w+b),th)/h);xr.setdefault(th,[]).extend(sg(XB[i]@w+b).max()>th for i,x in enumerate(tn) if x[1]==v)
        print(v,'moslashdan keyin 10dB 0.3:',f"{np.mean([sg(B0['10dB'][i]@w+b).max()>.3 for i in ii[10:]])*100:.0f}%")
    for th in(.02,.05,.1,.2,.3,.5,.7,.85):print(f'moslash {th}: '+' '.join(f'{c} {np.mean(res[th,c])*100:.0f}%' for c in B0)+f' | yolgon {np.mean(fa[th]):.2f}/soat (eng komi {max(fa[th]):.2f}) | oxshash {np.mean(xr[th])*100:.1f}%',flush=True)
    # ---- ovoz egasi: faqat «Ares» va «Ares + buyruq». Ilovadagi model, LDA va begonalar ro'yxati bilan
    hz=lambda f:1127*np.log(1+f/700);lo,hi=hz(20.),hz(8000.);dd=(hi-lo)/81;mm=hz(np.arange(256)*16000/512);BK=np.stack([np.clip(np.minimum((mm-(lo+b*dd))/dd,(lo+(b+2)*dd-mm)/dd),0,None) for b in range(80)]);W=.54-.46*np.cos(2*np.pi*np.arange(400)/399)
    N=_IS(AS+'speaker.onnx',one());LD=np.fromfile(AS+'speaker_lda.bin',np.float32);dim=N.run(None,{N.get_inputs()[0].name:np.zeros((1,100,80),np.float32)})[0].size;LD=LD.reshape(-1,dim);mu,L=LD[0],LD[1:];CO=np.fromfile(AS+'speaker_cohort.bin',np.float32).reshape(-1,len(L))
    rg=np.random.default_rng(9);nz=lambda x:x/np.linalg.norm(x,axis=-1,keepdims=True)
    def sv(a,snr):
        a=np.pad(a.astype(np.float32),1200);b=rg.standard_normal(len(a));f=np.fft.rfft(b);f/=np.maximum(1,np.arange(len(f)))**.35;b=np.fft.irfft(f,len(a));pw=np.sqrt(np.mean(a[np.abs(a)>300]**2)+1);x=a+b/np.sqrt(np.mean(b**2))*pw/10**(snr/20);x=x/np.abs(x).max()*rg.uniform(.08,.7)*32767
        f=np.lib.stride_tricks.sliding_window_view(x.astype(np.float64),400)[::160].copy();f-=f.mean(1,keepdims=True);f[:,1:]-=.97*f[:,:-1].copy();f[:,0]*=.03;f*=W;pp=np.abs(np.fft.rfft(f,512)[:,:256])**2;e=np.log(np.maximum(pp@BK.T,1.1920929e-7));e=(e-e.mean(0)).astype(np.float32)
        return nz(L@(nz(N.run(None,{N.get_inputs()[0].name:e[None]})[0].reshape(-1))-mu))
    gapz=np.zeros(3200,np.int16);SH={};LG={}
    for s,(a,c) in EG.items():SH[s]=np.stack([sv(x,rg.uniform(8,25)) for x in a]);LG[s]=np.stack([sv(np.concatenate([a[i],gapz,c[i]]),rg.uniform(8,25)) for i in range(12)])
    def rank(c,Z):
        q=np.sort(CO@c)[-60:];b=np.sort(Z@CO.T,axis=1)[:,-60:];r=Z@c;return((r-q.mean())/q.std()+(r-b.mean(1))/b.std(1))/2
    for nm,en,ts in(('faqat Ares',lambda s:SH[s][:12],lambda s:SH[s][12:]),('Ares + buyruq',lambda s:LG[s][:6],lambda s:LG[s][6:]),('buyruq, Ares va buyruqqa orgatilgan',lambda s:np.concatenate([SH[s][:12],LG[s][:6]]),lambda s:LG[s][6:])):
        own=[];oth=[]
        for s in EG:
            c=nz(en(s).mean(0));own+=list(rank(c,ts(s)))
            for r in EG:
                if r!=s:oth+=list(rank(c,ts(r)[:3]))
        own=np.array(own);oth=np.array(oth);print(f'EGA {nm}: '+' | '.join(f'begona {p}% -> chegara {np.quantile(oth,1-p/100):.2f}, egasi {np.mean(own>np.quantile(oth,1-p/100))*100:.0f}%' for p in(.05,.1,.3,.5,1,2,5)),flush=True)
