# Ovoz egasini aniqlash: qaysi model «Salom Ares» kabi 1 soniyalik iborada eng yaxshi ajratadi
import os
exec(open(os.path.join(os.path.dirname(__file__),'data.py')).read().split("fonema yoq")[0].rsplit("def say(",1)[0]) # ovoz yasash yordamchilari va iboralar
import time
def say(voice,ipa,sid,ls,ns,nw):
    ph=[c for c in ipa if c in voice.config.phoneme_id_map];a=voice.phoneme_ids_to_audio(voice.phonemes_to_ids(ph),SynthesisConfig(speaker_id=sid,length_scale=ls,noise_scale=ns,noise_w_scale=nw))
    return np.asarray(a[0] if isinstance(a,tuple) else a).squeeze()
def j1(sid):
    R=random.Random(sid);o=[]
    for i in range(36):o.append(trim(to16(say(v,R.choice(P[('salom','salom','hey','privet')[i%4]]),sid,R.uniform(.8,1.3),R.uniform(.5,.9),R.uniform(.5,1.)),v.config.sample_rate)))
    return sid,o
def j2(f):
    vv=PiperVoice.load(f);tr=os.path.basename(f)[:2]=='tr';o=[];R=random.Random(1)
    for i in range(46):
        a=np.concatenate([c.audio_int16_array for c in vv.synthesize((['salom ares','hey ares','privet ares'] if tr else ['салом арес','эй арес','привет арес'])[i%3],SynthesisConfig(length_scale=R.uniform(.8,1.3),noise_scale=R.uniform(.5,.85),noise_w_scale=R.uniform(.6,1.)))]);o.append(trim(to16(a,vv.config.sample_rate)))
    return os.path.basename(f)[:-5],o
with Pool(4) as p:by=dict(p.map(j1,range(0,904,2)));by.update(dict(p.map(j2,[f for f in sorted(glob.glob('voices/*.onnx')) if os.path.basename(f)[:2] in('ru','tr')])))
rg=np.random.default_rng(5)
def fix(a):return np.clip(a/max(1,np.abs(a).max())*rg.uniform(.08,.7)*32767,-32767,32767).astype(np.int16)
def mix(a,snr):
    b=np.random.default_rng(int(rg.integers(1<<30))).standard_normal(len(a));f=np.fft.rfft(b);f/=np.maximum(1,np.arange(len(f)))**.35;b=np.fft.irfft(f,len(a));p=np.sqrt(np.mean(a[np.abs(a)>300].astype(np.float32)**2)+1);return a+b/np.sqrt(np.mean(b**2))*p/10**(snr/20)
R=rg
print('\n=== ovoz egasi: ilovadagi hisobning ozi (hamming fbank + ONNX) ===')
def hz(h):return 1127*np.log(1+h/700)
_lo,_hi=hz(20.),hz(8000.);_d=(_hi-_lo)/81;_m=hz(np.arange(256)*16000/512)
BK=np.stack([np.clip(np.minimum((_m-(_lo+b*_d))/_d,(_lo+(b+2)*_d-_m)/_d),0,None) for b in range(80)])
W=.54-.46*np.cos(2*np.pi*np.arange(400)/399)
def fbank(x):
    f=np.lib.stride_tricks.sliding_window_view(x.astype(np.float64),400)[::160].copy();f-=f.mean(1,keepdims=True);f[:,1:]-=.97*f[:,:-1].copy();f[:,0]*=.03;f*=W
    p=np.abs(np.fft.rfft(f,512)[:,:256])**2;e=np.log(np.maximum(p@BK.T,1.1920929e-7));return (e-e.mean(0)).astype(np.float32)
from onnxruntime.quantization import quantize_dynamic,QuantType
f0='sv/wespeaker_en_voxceleb_CAM++.onnx';g='speaker.onnx';quantize_dynamic(f0,g,weight_type=QuantType.QUInt8)
def ini():
    global N,i0
    N=ort.InferenceSession(g,ort.SessionOptions());i0=N.get_inputs()[0].name
def sv(x):e=N.run(None,{i0:fbank(x)[None]})[0].reshape(-1);return e/np.linalg.norm(e)
def j3(q):
    global rg
    rg=np.random.default_rng(abs(hash(str(q[0])))%2**32);globals()['rg']=rg
    return q[0],np.stack([sv(fix(mix(np.pad(a,1200),rg.uniform(6,25)))) for a in q[1]])
with Pool(4,initializer=ini) as p:E=dict(p.map(j3,list(by.items()),chunksize=4))
nums=[s for s in E if isinstance(s,int)];TR=[s for i,s in enumerate(nums) if i%4];TE=[s for i,s in enumerate(nums) if i%4==0]+[s for s in E if not isinstance(s,int)]
print('odam: orgatish',len(TR),'sinov',len(TE),flush=True)
mu=np.concatenate([E[s] for s in TR]).mean(0)
nz=lambda x:x/np.linalg.norm(x,axis=-1,keepdims=True)
def lda(dim,sh):
    C=np.stack([E[s].mean(0) for s in TR]);W=np.cov(np.concatenate([E[s]-E[s].mean(0) for s in TR]).T);B=np.cov((C-mu).T);d=len(mu)
    W=(1-sh)*W+sh*np.trace(W)/d*np.eye(d);l,U=np.linalg.eigh(W);Wh=U@np.diag(l**-.5)@U.T;l2,V=np.linalg.eigh(Wh@B@Wh);return (V[:,::-1][:,:dim].T@Wh)
def ev(name,T,snorm=False,ne=24):
    Z={s:nz(T(E[s])) for s in E};co=np.stack([nz(Z[s].mean(0)) for s in TR]);own=[];oth=[];im=[]
    for s in TE:
        c=nz(Z[s][:ne].mean(0));f=(lambda x:x@c)
        if snorm:
            a=np.sort(co@c)[-60:];
            def f(x,a=a,c=c):b=np.sort(x@co.T,axis=1)[:,-60:];r=x@c;return .5*((r-a.mean())/a.std()+(r-b.mean(1))/b.std(1))
        own+=list(f(Z[s][ne:]));o=[]
        for r in TE:
            if r!=s:o+=list(f(Z[r][:8]))
        oth+=o
    own=np.array(own);oth=np.array(oth);ths=np.linspace(min(oth.min(),own.min()),own.max(),1500);i=np.argmin([abs((own<t).mean()-(oth>=t).mean()) for t in ths])
    print(f"{name:28} EER {((own<ths[i]).mean()+(oth>=ths[i]).mean())*50:.2f}% @ {ths[i]:.2f} | "+' | '.join(f"begona {p}%: {np.quantile(oth,1-p/100):.2f} -> oziniki {np.mean(own>np.quantile(oth,1-p/100))*100:.0f}%" for p in(2,1,.5,.1))+f" | oziniki 5-pr {np.quantile(own,.05):.2f} 20-pr {np.quantile(own,.2):.2f}",flush=True)
ev('oddiy',lambda x:x);ev('markazlash',lambda x:x-mu);ev('snorm',lambda x:x-mu,True)
best=None
for dim in(60,100,160):
    for sh in(.05,.2):
        L=lda(dim,sh);ev(f'LDA {dim} {sh}',lambda x:(x-mu)@L.T);
L=lda(120,.1);ev('LDA 120 .1',lambda x:(x-mu)@L.T);ev('LDA 120 .1 + snorm',lambda x:(x-mu)@L.T,True)
os.makedirs('out',exist_ok=True);np.concatenate([mu.astype(np.float32),L.astype(np.float32).ravel()]).tofile('out/speaker_lda.bin');np.stack([nz(nz((E[s]-mu)@L.T).mean(0)) for s in TR]).astype(np.float32).tofile('out/speaker_cohort.bin');os.replace(g,'out/speaker.onnx');print('olcham',len(mu),L.shape)
