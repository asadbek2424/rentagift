import numpy as np,onnxruntime as ort,glob,os,sys,random
from multiprocessing import Pool
from scipy.signal import resample_poly
A='android/app/src/main/assets/wake/';SR=16000;S=1280
o=ort.SessionOptions();o.intra_op_num_threads=1;o.inter_op_num_threads=1
I=lambda n:ort.InferenceSession(A+n+'.onnx',o)
ms=I('melspectrogram');es=I('embedding_model');H={p:(I(p+'_ares'),I(p+'_ares2')) for p in('ares','salom')};N=I('speaker');VD=I('silero_vad')
fb=lambda n:np.fromfile(A+n,np.float32)
W0={p:(fb(p+'_w.bin'),fb(p+'_w2.bin')) for p in H};NG={p:fb(p+'_neg.bin').reshape(-1,64).astype(np.float64) for p in H}
run=lambda s,x:s.run(None,{s.get_inputs()[0].name:x})[0]
sg=lambda z:1/(1+np.exp(-z))
LD=fb('speaker_lda.bin');dim=run(N,np.zeros((1,100,80),np.float32)).size;LD=LD.reshape(-1,dim);mu,L=LD[0],LD[1:];CO=fb('speaker_cohort.bin').reshape(-1,len(L))
nz=lambda x:x/np.linalg.norm(x,axis=-1,keepdims=True)
hz=lambda f:1127*np.log(1+f/700);lo,hi=hz(20.),hz(8000.);dd=(hi-lo)/81;mm=hz(np.arange(256)*16000/512);BK=np.stack([np.clip(np.minimum((mm-(lo+b*dd))/dd,(lo+(b+2)*dd-mm)/dd),0,None) for b in range(80)]);WN=.54-.46*np.cos(2*np.pi*np.arange(400)/399)
def spk(x):
    f=np.lib.stride_tricks.sliding_window_view(x.astype(np.float64),400)[::160].copy()
    if len(f)<20:return None
    f-=f.mean(1,keepdims=True);f[:,1:]-=.97*f[:,:-1].copy();f[:,0]*=.03;f*=WN;pp=np.abs(np.fft.rfft(f,512)[:,:256])**2;e=np.log(np.maximum(pp@BK.T,1.1920929e-7));e=(e-e.mean(0)).astype(np.float32)
    return nz(L@(nz(run(N,e[None]).reshape(-1))-mu))
def rank(c,e):
    q=np.sort(CO@c)[-60:];b=np.sort(CO@e)[-60:];r=c@e;return((r-q.mean())/q.std()+(r-b.mean())/b.std())/2
def feats(x): # butun yozuv: har 80 ms ga 16x96 belgi (ilovadagi oqim bilan bir xil)
    n=len(x)//S;x=x[:n*S];M=run(ms,np.concatenate([np.zeros(480),x]).astype(np.float32)[None]).squeeze()/10+2
    M=np.concatenate([np.zeros((76,32),np.float32),M]);W=np.stack([M[i:i+76] for i in range(8,len(M)-75,8)])[...,None].astype(np.float32)
    E=np.concatenate([run(es,W[i:i+128]).reshape(-1,96) for i in range(0,len(W),128)]);E=np.concatenate([np.zeros((15,96),np.float32),E]);return np.stack([E[i:i+16] for i in range(len(E)-15)])
def both(p,x):
    F=feats(x);a=np.concatenate([run(H[p][0],F[i:i+1]) for i in range(len(F))]);b=np.concatenate([run(H[p][1],F[i:i+1]) for i in range(len(F))]);return a[:,1:],b[:,1:]
def adapt(p,P0,Y=None):
    w0=W0[p][0].astype(np.float64);w=w0.copy();one=lambda X:np.c_[X,np.ones(len(X))];P=one(P0);Q=one(NG[p])
    for _ in range(400):w-=.05*(P.T@(sg(P@w)-1)/len(P)*.5+Q.T@sg(Q@w)/len(Q)*3+.02*(w-w0))
    return w
def score(p,x,w=None):
    a,b=both(p,x);g=(a@W0[p][0][:64]+W0[p][0][64]+b@W0[p][1][:64]+W0[p][1][64])/2
    if w is not None:g=np.maximum(g,a@w[:64]+w[64])
    return sg(g)
def vad(x):
    st=np.zeros((2,1,128),np.float32);c=np.zeros(64,np.float32);r=[]
    for i in range(0,len(x)-511,512):
        y=np.concatenate([c,x[i:i+512]/32768]).astype(np.float32);c=y[-64:];q,st=VD.run(None,{'input':y[None],'state':st,'sr':np.array(16000)});r.append(q.item())
    return np.array(r)
VO=[('irina','ru'),('dmitri','ru'),('denis','ru'),('fettah','tr'),('dfki','tr')]+[(f'kk{i}','kk') for i in range(6)]
TX={'ares':{'ru':['арес','арэс'],'tr':['ares'],'kk':['арес','әрес']},'salom':{'ru':['салом арес'],'tr':['salom ares'],'kk':['салом арес']}}
def synth(v):
    from piper import PiperVoice,SynthesisConfig
    n,l=v;f=glob.glob(f'vits-piper-*{"issai" if l=="kk" else n}*/*.onnx')[0];q=PiperVoice.load(f);sid=int(n[2:]) if l=='kk' else None;R=random.Random(n);out={}
    for p in TX:
        out[p]=[]
        for i in range(34 if p=='ares' else 26):
            a=np.concatenate([c.audio_int16_array for c in q.synthesize(R.choice(TX[p][l]),SynthesisConfig(speaker_id=sid,length_scale=R.uniform(.85,1.2),noise_scale=.6,noise_w_scale=.8))]).astype(np.float32)
            if q.config.sample_rate!=SR:g=np.gcd(q.config.sample_rate,SR);a=resample_poly(a,SR//g,q.config.sample_rate//g)
            a/=np.abs(a).max();k=np.where(np.abs(a)>.02)[0];out[p].append(a[max(0,k[0]-200):k[-1]+300])
    return n,out
def room(a,rt,wet,R):
    n=int(SR*rt);h=R.standard_normal(n)*np.exp(-6.9*np.arange(n)/n);h[:int(.004*SR)]=0;h*=wet/np.sqrt((h**2).sum());h[0]=1
    y=np.convolve(a,h) if len(a)<100 else np.fft.irfft(np.fft.rfft(a,len(a)+n)*np.fft.rfft(h,len(a)+n));return y/np.abs(y).max()
def pink(n,R):f=np.fft.rfft(R.standard_normal(n));f/=np.maximum(20,np.arange(len(f)))**.5;b=np.fft.irfft(f,n);return b/b.std()
# masofa: eng baland nuqta, aks-sado (rt, ulush), xona shovqini (rms)
DIST={'0.3m':(9000,.25,.3,12),'1m':(3000,.35,.7,14),'2m':(1500,.4,1.0,14),'3m':(1000,.45,1.3,14),'5m':(600,.5,1.7,14),'5m sekin':(300,.5,1.7,12),'3m shovqin':(1000,.45,1.3,60)}
def place(a,d,R,lead=1.6,tail=1.2):
    pk,rt,wet,nr=DIST[d];y=room(a,rt,wet,R)*pk;x=np.concatenate([np.zeros(int(lead*SR)),y,np.zeros(int(tail*SR))]);return np.clip(np.round(x+pink(len(x),R)*nr),-32768,32767).astype(np.float32)
