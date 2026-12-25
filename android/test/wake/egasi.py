# Ovoz egasini aniqlash: qaysi model «Salom Ares» kabi 1 soniyalik iborada eng yaxshi ajratadi
import os
exec(open(os.path.join(os.path.dirname(__file__),'data.py')).read().split("fonema yoq")[0].rsplit("def say(",1)[0]) # ovoz yasash yordamchilari va iboralar
import time
def say(voice,ipa,sid,ls,ns,nw):
    ph=[c for c in ipa if c in voice.config.phoneme_id_map];a=voice.phoneme_ids_to_audio(voice.phonemes_to_ids(ph),SynthesisConfig(speaker_id=sid,length_scale=ls,noise_scale=ns,noise_w_scale=nw))
    return np.asarray(a[0] if isinstance(a,tuple) else a).squeeze()
def j1(sid):
    R=random.Random(sid);o=[]
    for i in range(46):o.append(trim(to16(say(v,R.choice(P[('salom','salom','hey','privet')[i%4]]),sid,R.uniform(.8,1.3),R.uniform(.5,.9),R.uniform(.5,1.)),v.config.sample_rate)))
    return sid,o
def j2(f):
    vv=PiperVoice.load(f);tr=os.path.basename(f)[:2]=='tr';o=[];R=random.Random(1)
    for i in range(46):
        a=np.concatenate([c.audio_int16_array for c in vv.synthesize((['salom ares','hey ares','privet ares'] if tr else ['салом арес','эй арес','привет арес'])[i%3],SynthesisConfig(length_scale=R.uniform(.8,1.3),noise_scale=R.uniform(.5,.85),noise_w_scale=R.uniform(.6,1.)))]);o.append(trim(to16(a,vv.config.sample_rate)))
    return os.path.basename(f)[:-5],o
with Pool(4) as p:by=dict(p.map(j1,range(0,904,11)));by.update(dict(p.map(j2,[f for f in sorted(glob.glob('voices/*.onnx')) if os.path.basename(f)[:2] in('ru','tr')])))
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
sp=sorted(by,key=str);print('odam',len(sp))
def trim2(a):return a
clipv={s:[fix(mix(np.pad(a,1200),R.uniform(10,25))) for a in by[s][:46]] for s in sp}
for f in sorted(glob.glob('sv/*.onnx')):
    for q in(0,1):
        g=f
        if q:
            g=f[:-5]+'.int8';
            try:quantize_dynamic(f,g,weight_type=QuantType.QUInt8)
            except Exception as e:print('kvant',repr(e)[:100]);continue
        try:
            o=ort.SessionOptions();o.intra_op_num_threads=1;N=ort.InferenceSession(g,o);i0=N.get_inputs()[0]
            def sv(x):e=N.run(None,{i0.name:fbank(x)[None]})[0].reshape(-1);return e/np.linalg.norm(e)
            t=time.time();E={s:np.stack([sv(x) for x in clipv[s]]) for s in sp};dt=(time.time()-t)/sum(map(len,E.values()))
        except Exception as e:print(os.path.basename(g),'ishlamadi',repr(e)[:160]);continue
        own=[];oth=[];slf={};C={s:(lambda c:c/np.linalg.norm(c))(E[s][:24].mean(0)) for s in sp}
        for s in sp:
            own+=list(E[s][24:]@C[s])
            for r in sp:
                if r!=s and str(r).split('#')[0].replace('uz-mms','')!=str(s).split('#')[0].replace('uz-mms','') or (r!=s and 'uzbek' not in str(r)):oth+=list(E[r][24:34]@C[s])
        own=np.array(own);oth=np.array(oth);ths=np.linspace(-.2,1,600);i=np.argmin([abs((own<t).mean()-(oth>=t).mean()) for t in ths])
        print(f"{os.path.basename(g):52} EER {((own<ths[i]).mean()+(oth>=ths[i]).mean())*50:.1f}% @ {ths[i]:.2f} | begona 1%: chegara {np.quantile(oth,.99):.2f}, oziniki {np.mean(own>np.quantile(oth,.99))*100:.0f}% | begona 0.1%: {np.quantile(oth,.999):.2f}, {np.mean(own>np.quantile(oth,.999))*100:.0f}% | oziniki 10-pr {np.quantile(own,.1):.2f} | {dt*1000:.0f} ms {os.path.getsize(g)//1024} KB",flush=True)
