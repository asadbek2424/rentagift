from umumiy import *
print('\n=== sherpa-onnx KWS ===')
import sherpa_onnx
from sherpa_onnx import text2token
D=glob.glob('sherpa-onnx-kws-zipformer-gigaspeech*')[0];g=lambda p:[f for f in sorted(glob.glob(f'{D}/{p}*.onnx')) if 'int8' not in f][0]
V={'salom':['SALOM ARES','SALAAM ARES','SALAM ARES','SALOME ARES','SOLOM ARIS','SALOM ARIS','SALOM MARES','SALOME ARIES'],'hey':['HEY ARES','HEY ARIS','HEY AREZ','HAY ARES'],'privet':['PRIVET ARES','PREVET ARES','PRIVYET ARIS','PRIVATE ARES']}
TS={(k,c):[wrap(x[0],s) for x in te[k][::3]] for k in te for c,s in conds.items()}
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
print('\n=== ovoz egasi: ilovadagi hisobning ozi (hamming fbank + ONNX) ===')
def hz(h):return 1127*np.log(1+h/700)
_lo,_hi=hz(20.),hz(8000.);_d=(_hi-_lo)/81;_m=hz(np.arange(256)*SR/512)
BK=np.stack([np.clip(np.minimum((_m-(_lo+b*_d))/_d,(_lo+(b+2)*_d-_m)/_d),0,None) for b in range(80)])
W=.54-.46*np.cos(2*np.pi*np.arange(400)/399)
def fbank(x):
    f=np.lib.stride_tricks.sliding_window_view(x.astype(np.float64),400)[::160].copy();f-=f.mean(1,keepdims=True);f[:,1:]-=.97*f[:,:-1].copy();f[:,0]*=.03;f*=W
    p=np.abs(np.fft.rfft(f,512)[:,:256])**2;e=np.log(np.maximum(p@BK.T,1.1920929e-7));return (e-e.mean(0)).astype(np.float32)
from onnxruntime.quantization import quantize_dynamic,QuantType
X,S=[],[]
for k in('salom','hey','privet'):X+=tr[k][0];S+=tr[k][1]
by={}
for a,s in zip(X,S):by.setdefault(s,[]).append(a)
for k in('salom','hey','privet'):
    for a,w,_ in te[k]+mo.get(k,[]):by.setdefault(w,[]).append(a)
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
