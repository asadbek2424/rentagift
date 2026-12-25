# Ilovadagi moslash usullarini solishtirish: tayyor modellar + sinov ovozlari (o'rgatishda yo'q)
from umumiy import *
from multiprocessing import Pool
AS='android/app/src/main/assets/wake/'
sg=lambda z:1/(1+np.exp(-np.clip(z,-60,60)))
def _e(q):
    import umumiy as u
    if getattr(u,'_pid',0)!=os.getpid():
        u._pid=os.getpid();o=ort.SessionOptions();o.intra_op_num_threads=1;u.ms=ort.InferenceSession('melspectrogram.onnx',o);u.es=ort.InferenceSession('embedding_model.onnx',o);u.R=np.random.default_rng(q[2])
    a,s,_=q;x=u.wrap(a,s);pe=int(1.6*SR)+len(a);return u.emb(x).astype(np.float32),pe
def H(k):return ort.InferenceSession(AS+f'{k}_ares.onnx',so)
def win(E):return np.lib.stride_tricks.sliding_window_view(E,16,axis=0).transpose(0,2,1)
def z(h,W):return np.concatenate([h.run(None,{'x':np.ascontiguousarray(W[i:i+1],dtype=np.float32)})[0] for i in range(len(W))])
# oyna i ning oxiri (namuna): mel 76+8*(i+15) kadr
end=lambda i:(76+8*(i+15))*160+240
with Pool(4) as p:
    TE={(k,c):p.map(_e,[(x[0],s,n) for n,x in enumerate(te[k])],chunksize=16) for k in te for c,s in(('toza',None),('10dB',10),('5dB',5)) if not(k=='xato' and c=='5dB')}
    print('sinov',{k:len(v) for k,v in TE.items()},flush=True)
h0=len(nte)/SR/3600
E2=stream(nte);print('nutq',E2.shape,flush=True)
def adapt(w,b,P,N,it,lr,lam,nw):
    w0,b0=w.copy(),b;w=w.copy()
    for _ in range(it):
        p=sg(P@w+b)-1;n=sg(N@w+b);w-=lr*(P.T@p/len(P)*.5+N.T@n/len(N)*nw+lam*(w-w0));b-=lr*(p.mean()*.5+n.mean()*nw+lam*(b-b0))
    return w,b
CF={'hozirgi':dict(it=400,lr=.05,lam=.02,nw=3),'A':dict(it=800,lr=.1,lam=.005,nw=3),'B':dict(it=1500,lr=.1,lam=.001,nw=3),'C':dict(it=1500,lr=.1,lam=.002,nw=6),'D':dict(it=3000,lr=.15,lam=.0003,nw=4),'E':dict(it=3000,lr=.15,lam=.0005,nw=10)}
for k in('salom','hey','privet'):
    h=H(k);w=np.fromfile(AS+f'{k}_w.bin',np.float32).astype(np.float64);b=w[64];w=w[:64];N=np.fromfile(AS+f'{k}_neg.bin',np.float32).reshape(-1,64).astype(np.float64)
    G={c:[(z(h,win(E))[:,1:].astype(np.float64),pe) for E,pe in TE[k,c]] for c in('toza','10dB','5dB')};X=[z(h,win(E))[:,1:] for c in('toza','10dB') for E,pe in TE['xato',c]];xw=[x[1] for x in te['xato']]*2
    FS=z(h,win(E2))[:,1:].astype(np.float64);who=[x[1] for x in te[k]];ne=12 if k=='salom' else 6;V=sorted(set(who));print(f'\n--- {k}')
    def pos(c,i,n):
        f,pe=G[c][i];s=sg(f@w+b);j=[q for q in range(len(f)) if 0<=end(q)-pe<=4*1280]
        return f[np.argsort(-s)[:n]] if s.max()>.3 or not j else f[j[:n]]
    for nm,cf in CF.items():
        res={};fa={};xr={};pv={}
        for v in V:
            ii=[i for i,q in enumerate(who) if q==v];P=np.concatenate([pos('toza',i,3) for i in ii[:ne]]+[pos('10dB',i,2) for i in ii[:ne]]);w2,b2=adapt(w,b,P,N,**cf)
            fs=sg(FS@w2+b2)
            for th in(.3,.45,.7,.9):
                for c in G:
                    r=[sg(G[c][i][0]@w2+b2).max()>th for i in ii[ne:]];res.setdefault((th,c),[]).extend(r)
                    if c!='toza':pv.setdefault((th,v),[]).extend(r)
                fa.setdefault(th,[]).append(fires(fs,th)/h0);xr.setdefault(th,[]).extend(sg(X[i]@w2+b2).max()>th for i,q in enumerate(xw) if q==v)
        for th in(.3,.45,.7,.9):print(f"{nm:8} {th}: "+' '.join(f"{c} {np.mean(res[th,c])*100:.0f}%" for c in G)+f" | yolgon {np.mean(fa[th]):.2f} (eng komi {max(fa[th]):.2f})/soat | oxshash {np.mean(xr[th])*100:.1f}% | "+' '.join(f"{v.split('-')[0][:2]}{v.split('-')[1][:3]}{v[-1]}:{np.mean(pv[th,v])*100:.0f}" for v in V),flush=True)
