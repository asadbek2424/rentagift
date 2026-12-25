# 2-qadam: sherpa-onnx (KWS) va openWakeWord (Google embedding + kichik klassifikator) bir xil sinovda.
import os,glob,json,random,wave,time,tarfile,io,numpy as np,onnxruntime as ort,soundfile as sf,sys
SR=16000;R=np.random.default_rng(3)
tr=np.load('d/train.npy',allow_pickle=True).item();te=np.load('d/test.npy',allow_pickle=True).item()
def fleurs(split,maxh):
    X=[];n=0
    with tarfile.open(f'{split}.tar.gz') as t:
        for m in t:
            if not m.name.endswith('.wav'):continue
            a,sr=sf.read(io.BytesIO(t.extractfile(m).read()),dtype='int16');assert sr==SR
            a=(a.astype(np.float32)/max(1,np.abs(a).max())*R.uniform(.2,.7)*32767).astype(np.int16);X.append(a);n+=len(a)
            if n/SR/3600>maxh:break
    return np.concatenate(X)
ntr=fleurs('train',8);nte=fleurs('test',5);print('ozbek nutqi: orgatish %.1f soat, sinov %.1f soat'%(len(ntr)/SR/3600,len(nte)/SR/3600),flush=True)
def noise(n):
    k=R.integers(3);w=R.standard_normal(n)
    if k==0:return w
    if k==1:
        f=np.fft.rfft(w);f/=np.maximum(1,np.arange(len(f)))**.5;return np.fft.irfft(f,n)
    i=R.integers(0,len(ntr)-n);j=R.integers(0,len(ntr)-n);return ntr[i:i+n].astype(np.float32)+ntr[j:j+n]
def mix(a,snr):
    a=a.astype(np.float32);b=noise(len(a));p=np.sqrt(np.mean(a[np.abs(a)>300]**2)+1);return a+b/np.sqrt(np.mean(b**2)+1e-9)*p/10**(snr/20)
def room(a):
    n=int(SR*R.uniform(.1,.45));h=R.standard_normal(n)*np.exp(-6.9*np.arange(n)/n)*R.uniform(.05,.35);h[0]=1
    return np.fft.irfft(np.fft.rfft(a,len(a)+n)*np.fft.rfft(h,len(a)+n))[:len(a)]
def fix(a):
    m=np.abs(a).max();a=a*(R.uniform(.05,.8)*32767/max(m,1));return np.clip(a,-32767,32767).astype(np.int16)
so=ort.SessionOptions();so.intra_op_num_threads=4
ms=ort.InferenceSession('melspectrogram.onnx',so);es=ort.InferenceSession('embedding_model.onnx',so)
mi=ms.get_inputs()[0].name;ei=es.get_inputs()[0].name
def mel(x):return ms.run(None,{mi:x.astype(np.float32)[None]})[0].squeeze()/10+2
def emb(x):
    M=mel(x);n=(len(M)-76)//8+1;W=np.lib.stride_tricks.sliding_window_view(M,76,axis=0)[::8][:n].transpose(0,2,1)[...,None]
    return np.concatenate([es.run(None,{ei:W[i:i+512].astype(np.float32)})[0].reshape(-1,96) for i in range(0,n,512)])
def clip(a,aug=True): # 2 s oyna, ibora oxirida
    n=32000;x=np.zeros(n+8000,np.float32);e=n+8000-int(R.uniform(0,.35)*SR);a=a[-min(len(a),e):];x[e-len(a):e]=a;x=x[-n:]
    if aug:
        if R.random()<.5:x=room(x)
        if R.random()<.85:x=mix(x,R.uniform(0,25))
        x=fix(x)
    return x
def bank(X,times):
    return np.stack([emb(clip(a)) for a in X for _ in range(times)]).astype(np.float32)
t0=time.time();F={}
for k in tr:
    X,S=tr[k];F[k]=bank(X,3 if k!='xato' else 2);print(k,F[k].shape,int(time.time()-t0),flush=True)
def stream(x):
    out=[]
    for i in range(0,len(x),SR*120):out.append(emb(x[max(0,i-SR*2):i+SR*120]))
    return np.concatenate(out)
E1=stream(ntr);E1b=stream(fix(mix(ntr[:SR*3600*2],8)));E2=stream(nte);print('nutq embedding',E1.shape,E2.shape,int(time.time()-t0),flush=True)
np.savez('d/feat.npz',E1=E1,E1b=E1b,E2=E2,**{'F_'+k:v for k,v in F.items()})
import torch,torch.nn as nn
torch.manual_seed(1)
def head():return nn.Sequential(nn.Flatten(),nn.LayerNorm(1536),nn.Linear(1536,96),nn.LayerNorm(96),nn.ReLU(),nn.Dropout(.2),nn.Linear(96,64),nn.LayerNorm(64),nn.ReLU(),nn.Linear(64,1))
def train(k):
    P=torch.tensor(F[k]);O=torch.tensor(np.concatenate([F[q] for q in F if q!=k]));A=torch.tensor(np.concatenate([E1,E1b]))
    m=head();o=torch.optim.AdamW(m.parameters(),1e-3,weight_decay=1e-2);T=6000;sch=torch.optim.lr_scheduler.OneCycleLR(o,2e-3,total_steps=T);hard=None;ix=torch.arange(16)
    for s in range(T):
        if s in(2000,4000):
            m.eval()
            with torch.no_grad():sc=torch.cat([m(A[torch.arange(i,min(i+4096,len(A)-16))[:,None]+ix])[:,0] for i in range(0,len(A)-16,4096)])
            hard=sc.topk(6000).indices;m.train()
        p=P[torch.randint(len(P),(256,))]+torch.randn(256,16,96)*.5
        n=A[torch.randint(len(A)-16,(768,))[:,None]+ix];q=O[torch.randint(len(O),(384,))]
        L=[p,n,q]
        if hard is not None:L.append(A[hard[torch.randint(len(hard),(256,))][:,None]+ix])
        x=torch.cat(L);y=torch.zeros(len(x));y[:256]=.98;w=torch.ones(len(x));w[256:]=1+3*s/T
        l=(nn.functional.binary_cross_entropy_with_logits(m(x)[:,0],y,reduction='none')*w).mean();o.zero_grad();l.backward();o.step();sch.step()
    return m.eval()
def score(m,E):
    E=torch.tensor(E);ix=torch.arange(16)
    with torch.no_grad():return torch.cat([torch.sigmoid(m(E[torch.arange(i,min(i+8192,len(E)-15))[:,None]+ix])[:,0]) for i in range(0,len(E)-15,8192)]).numpy()
def fires(s,th,gap=25):
    n=0;last=-99
    for i in np.where(s>th)[0]:
        if i-last>gap:n+=1
        last=i
    return n
def wrap(a,snr=None):
    x=np.concatenate([np.zeros(int(1.6*SR)),a,np.zeros(int(.7*SR))]).astype(np.float32)
    x=x+R.standard_normal(len(x))*20
    if snr is not None:x=mix(x,snr)
    m=np.abs(x).max();return (x/m*.4*32767).astype(np.int16)
conds={'toza':None,'10dB':10,'5dB':5}
TS={(k,c):[wrap(a,s) for a,_ in te[k]] for k in te for c,s in conds.items()};h=len(nte)/SR/3600
print('\n=== openWakeWord uslubi ===')
os.makedirs('out',exist_ok=True)
for k in('salom','hey','privet'):
    m=train(k);torch.onnx.export(m,torch.zeros(1,16,96),f'out/{k}_ares.onnx',input_names=['x'],output_names=['y'],opset_version=13,dynamo=False);torch.save(m.state_dict(),f'out/{k}.pt')
    sn=score(m,E2);sc={c:np.array([score(m,emb(x)).max() for x in TS[k,c]]) for c in conds};sx=np.array([score(m,emb(x)).max() for x in TS['xato','toza']])
    who=[w for _,w in te[k]]
    for th in(.3,.5,.7,.9,.97):
        print(f"{k:7} chegara {th}: "+' '.join(f"{c} {np.mean(sc[c]>th)*100:.0f}%" for c in conds)+f" | yolgon {fires(sn,th)/h:.2f}/soat | oxshash gap {np.mean(sx>th)*100:.0f}%",flush=True)
    print('   ovozlar:',{w.split('-',1)[1] if '-' in w else w:f"{np.mean([s>.5 for s,q in zip(sc['10dB'],who) if q==w])*100:.0f}%" for w in sorted(set(who))})
print('\n=== sherpa-onnx KWS ===')
import sherpa_onnx
from sherpa_onnx import text2token
D=glob.glob('sherpa-onnx-kws-zipformer-gigaspeech*')[0];g=lambda p:[f for f in sorted(glob.glob(f'{D}/{p}*.onnx')) if 'int8' not in f][0]
V={'salom':['SALOM ARES','SALAAM ARES','SALAM ARES','SALOME ARES','SOLOM ARIS','SALOM ARIS','SALOM MARES','SALOME ARIES'],'hey':['HEY ARES','HEY ARIS','HEY AREZ','HAY ARES'],'privet':['PRIVET ARES','PREVET ARES','PRIVYET ARIS','PRIVATE ARES']}
for k in V:
    tk=text2token(V[k],tokens=f'{D}/tokens.txt',tokens_type='bpe',bpe_model=f'{D}/bpe.model')
    open('kw.txt','w').write('\n'.join(' '.join(t) for t in tk)+'\n')
    for boost,th in((1.0,.25),(1.5,.15),(2.0,.1),(2.5,.05),(3.0,.03)):
        K=sherpa_onnx.KeywordSpotter(tokens=f'{D}/tokens.txt',encoder=g('encoder'),decoder=g('decoder'),joiner=g('joiner'),num_threads=4,keywords_file='kw.txt',keywords_score=boost,keywords_threshold=th)
        def cnt(x):
            s=K.create_stream();s.accept_waveform(SR,x.astype(np.float32)/32768);s.accept_waveform(SR,np.zeros(8000,np.float32));n=0
            while K.is_ready(s):
                K.decode_stream(s)
                if K.get_result(s):n+=1;K.reset_stream(s)
            return n
        hit={c:np.mean([cnt(x)>0 for x in TS[k,c]]) for c in conds};fx=np.mean([cnt(x)>0 for x in TS['xato','toza']])
        L=nte[:SR*3600*2];fa=sum(cnt(L[i:i+SR*60]) for i in range(0,len(L),SR*60))/(len(L)/SR/3600)
        print(f"{k:7} kuch {boost} chegara {th}: "+' '.join(f"{c} {hit[c]*100:.0f}%" for c in conds)+f" | yolgon {fa:.2f}/soat | oxshash gap {fx*100:.0f}%",flush=True)
print('\n=== ovoz egasi (sherpa-onnx speaker embedding) ===')
X,S=tr['salom'];by={}
for a,s in zip(X,S):by.setdefault(s,[]).append(a)
Xh,Sh=tr['hey']
for a,s in zip(Xh,Sh):by[s].append(a)
sp=sorted(by)[::9][:100]
for f in sorted(glob.glob('sv/*.onnx')):
    ex=sherpa_onnx.SpeakerEmbeddingExtractor(sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=f,num_threads=4))
    def sv(x):
        s=ex.create_stream();s.accept_waveform(SR,x.astype(np.float32)/32768);s.input_finished();e=np.array(ex.compute(s));return e/np.linalg.norm(e)
    t=time.time();E={s:[sv(fix(mix(np.pad(a,1600),R.uniform(12,25)))) for a in by[s]] for s in sp};dt=(time.time()-t)/sum(map(len,E.values()))
    own=[];oth=[];C={s:(lambda c:c/np.linalg.norm(c))(np.mean(E[s][:6],0)) for s in sp}
    for s in sp:
        own+=[e@C[s] for e in E[s][6:]];oth+=[e@C[s] for q in sp if q!=s for e in E[q][6:]]
    own=np.array(own);oth=np.array(oth);ths=np.linspace(-.2,1,600);i=np.argmin([abs((own<t).mean()-(oth>=t).mean()) for t in ths])
    print(f"{os.path.basename(f):60} EER {((own<ths[i]).mean()+(oth>=ths[i]).mean())*50:.1f}% chegara {ths[i]:.2f} | begona 1% otsa oziniki {np.mean(own>np.quantile(oth,.99))*100:.0f}% | {dt*1000:.0f} ms {os.path.getsize(f)//1024} KB",flush=True)
