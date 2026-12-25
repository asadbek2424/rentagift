from umumiy import *
import torch,torch.nn as nn
from multiprocessing import Pool
t0=time.time()
tk=np.load('turkiy.npy',allow_pickle=True).item()
for k in tk:mo[k]=mo[k]+tk[k]
def bank1(a):return emb(clip(a[0]))
def bank(X,times):
    with Pool(4) as p:return np.stack(p.map(_b,[(a,i) for i in range(times) for a in X],chunksize=64)).astype(np.float32)
def _b(q):
    global R,ms,es
    import umumiy as u
    if getattr(u,'_pid',0)!=os.getpid():
        u._pid=os.getpid();o=ort.SessionOptions();o.intra_op_num_threads=1;u.ms=ort.InferenceSession('melspectrogram.onnx',o);u.es=ort.InferenceSession('embedding_model.onnx',o);u.R=np.random.default_rng(os.getpid())
    return u.emb(u.clip(q[0]))
F={};NA={}
for k in('salom','hey','privet','xato'):
    _a=bank(tr[k][0],2 if k!='xato' else 1);F[k]=np.concatenate([_a,bank([x[0] for x in mo[k]],4 if k!='xato' else 3)]);NA[k]=len(_a);print(k,F[k].shape,int(time.time()-t0),flush=True)
# Yonmasligi kerak bo'lgan iboralar OQIM sifatida: model gapning yarmini eshitib qaror qilmasin («salom a…»)
def _s(a):
    import umumiy as u
    _b((np.zeros(4000,np.int16),0)) if getattr(u,'_pid',0)!=os.getpid() else None
    x=u.wrap(a,None if u.R.random()<.2 else u.R.uniform(3,25));return u.emb(x).astype(np.float32)
def streams(X):
    with Pool(4) as p:L=p.map(_s,X,chunksize=64)
    E=np.concatenate(L);i=[];o=0
    for l in L:i.append(np.arange(o,o+len(l)-15));o+=len(l)
    return torch.tensor(E),torch.tensor(np.concatenate(i))
def cutx(a): # iboraning oxirgi so'zi aytib bo'linmagan holati
    n=int(SR*np.random.uniform(.36,.6));return a[:max(4000,len(a)-n)]
NX={k:streams([x for x in tr[k][0]]+[x[0] for x in mo[k]]) for k in('xato','salom','hey','privet')}
CX={k:streams([cutx(x) for x in tr[k][0][::2]]+[cutx(x[0]) for x in mo[k]]) for k in('salom','hey','privet')}
print('oqimlar',{k:len(v[1]) for k,v in NX.items()},int(time.time()-t0),flush=True)
E1=stream(ntr);E1b=stream(fix(mix(ntr[:SR*3600*2],8)));E2=stream(nte);print('nutq',E1.shape,E2.shape,int(time.time()-t0),flush=True)
class Head(nn.Module):
    def __init__(s):
        super().__init__();s.a=nn.Sequential(nn.Flatten(),nn.LayerNorm(1536),nn.Linear(1536,96),nn.LayerNorm(96),nn.ReLU(),nn.Dropout(.25),nn.Linear(96,64),nn.LayerNorm(64),nn.ReLU());s.b=nn.Linear(64,1)
    def forward(s,x):z=s.a(x);return s.b(z)
    def both(s,x):z=s.a(x);return torch.cat([s.b(z),z],1)
class Exp(nn.Module):
    def __init__(s,h):super().__init__();s.h=h
    def forward(s,x):return s.h.both(x)
A=torch.tensor(np.concatenate([E1,E1b]));ix=torch.arange(16)
def train(k):
    P=torch.tensor(F[k]);O=torch.tensor(np.concatenate([F[q] for q in F if q!=k]+[F['xato']]*2))
    neg=[NX['xato'],NX['xato'],CX[k]]+[NX[q] for q in('salom','hey','privet') if q!=k]+[CX[q] for q in('salom','hey','privet') if q!=k]
    B=torch.cat([e for e,_ in neg]);bi=[];of=0
    for e,i in neg:bi.append(i+of);of+=len(e)
    bi=torch.cat(bi);bh=None
    m=Head();o=torch.optim.AdamW(m.parameters(),1e-3,weight_decay=2e-2);T=14000;sch=torch.optim.lr_scheduler.OneCycleLR(o,2e-3,total_steps=T);hard=None
    for s in range(T):
        if s in(2500,5500,8500,11500):
            m.eval()
            with torch.no_grad():sc=torch.cat([m(A[torch.arange(i,min(i+4096,len(A)-16))[:,None]+ix])[:,0] for i in range(0,len(A)-16,4096)])
            hard=sc.topk(6000).indices
            with torch.no_grad():sb=torch.cat([m(B[bi[i:i+8192][:,None]+ix])[:,0] for i in range(0,len(bi),8192)])
            bh=bi[sb.topk(20000).indices];m.train()
        p=P[torch.cat([torch.randint(NA[k],(110,)),torch.randint(NA[k],len(P),(146,))])]+torch.randn(256,16,96)*.6
        L=[p,A[torch.randint(len(A)-16,(512,))[:,None]+ix],O[torch.randint(len(O),(256,))],B[bi[torch.randint(len(bi),(512,))][:,None]+ix]]
        if hard is not None:L+=[A[hard[torch.randint(len(hard),(192,))][:,None]+ix],B[bh[torch.randint(len(bh),(384,))][:,None]+ix]]
        x=torch.cat(L);y=torch.zeros(len(x));y[:256]=.98;w=torch.ones(len(x));w[:256]=2.5
        l=(nn.functional.binary_cross_entropy_with_logits(m(x)[:,0],y,reduction='none')*w).mean();o.zero_grad();l.backward();o.step();sch.step()
    return m.eval(),hard,B,bh
def feat(m,E):
    E=torch.tensor(E)
    with torch.no_grad():return torch.cat([m.both(E[torch.arange(i,min(i+8192,len(E)-15))[:,None]+ix]) for i in range(0,len(E)-15,8192)]).numpy()
sg=lambda z:1/(1+np.exp(-z))
def adapt(w,b,P,N,it=400,lr=.05,lam=.02):
    """Telefondagi moslash: oxirgi qatlam egasining namunalariga surtiladi (64 son), boshlangich holatga boglab turiladi."""
    w0,b0=w.copy(),b;w=w.copy()
    for _ in range(it):
        p=sg(P@w+b)-1;n=sg(N@w+b);gw=P.T@p/len(P)*.5+N.T@n/len(N)*3+lam*(w-w0);gb=p.mean()*.5+n.mean()*3+lam*(b-b0);w-=lr*gw;b-=lr*gb
    return w,b
os.makedirs('out',exist_ok=True)
TS={(k,c):[emb(wrap(x[0],s)) for x in te[k]] for k in te for c,s in conds.items()};print('sinov tayyor',int(time.time()-t0),flush=True)
for k in('salom','hey','privet'):
    m,hard,B,bh=train(k);torch.onnx.export(Exp(m),torch.zeros(1,16,96),f'out/{k}_ares.onnx',input_names=['x'],output_names=['y'],opset_version=13,dynamo=False)
    w=m.b.weight.detach().numpy()[0].astype(np.float64);b=float(m.b.bias)
    # telefonga beriladigan qiyin «yonmasin» namunalari (64 son)
    with torch.no_grad():
        n1=m.both(A[hard[:1500][:,None]+ix]).numpy();q=m.both(B[bh[torch.randperm(len(bh))[:9000]][:,None]+ix]).numpy();q=q[np.argsort(-q[:,0])[:1800]];r=m.both(A[torch.randint(len(A)-16,(700,))[:,None]+ix]).numpy()
    N=np.concatenate([n1,q,r])[:,1:].astype(np.float32);N.tofile(f'out/{k}_neg.bin')
    np.concatenate([w,[b]]).astype(np.float32).tofile(f'out/{k}_w.bin')
    fs=feat(m,E2);G={c:[feat(m,e) for e in TS[k,c]] for c in conds};X=[feat(m,e) for e in TS['xato','toza']];X2=[feat(m,e) for e in TS['xato','10dB']]
    mx=lambda f,w,b:sg(f[:,1:]@w+b).max()
    who=[x[1] for x in te[k]];xw=[x[1] for x in te['xato']];tx=[x[2] for x in te['xato']]
    print(f'\n--- {k} ({int(time.time()-t0)} s)')
    for th in(.15,.3,.5,.7,.85,.93,.97):
        s={c:np.array([mx(f,w,b) for f in G[c]]) for c in conds};xs=np.array([mx(f,w,b) for f in X])
        print(f"umumiy  {th}: "+' '.join(f"{c} {np.mean(s[c]>th)*100:.0f}%" for c in conds)+f" | yolgon {fires(sg(fs[:,1:]@w+b),th)/h:.2f}/soat | oxshash {np.mean(xs>th)*100:.0f}%")
    print('  qaysi oxshash gapga yonadi (0.85):',{t:f"{np.mean([x>.85 for x,q in zip(xs,tx) if q==t])*100:.0f}%" for t in dict.fromkeys(tx) if np.mean([x>.85 for x,q in zip(xs,tx) if q==t])>.1})
    # moslash: har sinov ovozi «egasi» bo'lib 12 (salom) yoki 6 ta namuna beradi, qolganida o'lchanadi
    ne=12 if k=='salom' else 6;res={};fa={};xr={}
    for v in sorted(set(who)):
        ii=[i for i,q in enumerate(who) if q==v];en=ii[:ne];ts=ii[ne:]
        P=np.concatenate([(lambda f:f[np.argsort(-f[:,0])[:3],1:])(G['toza'][i]) for i in en]+[(lambda f:f[np.argsort(-f[:,0])[:2],1:])(G['10dB'][i]) for i in en]).astype(np.float64)
        w2,b2=adapt(w,b,P,N.astype(np.float64))
        for th in(.15,.3,.5,.7,.85,.93,.97):
            for c in conds:res.setdefault((th,c),[]).extend(mx(G[c][i],w2,b2)>th for i in ts)
            fa.setdefault(th,[]).append(fires(sg(fs[:,1:]@w2+b2),th)/h);xr.setdefault(th,[]).extend(mx(X[i],w2,b2)>th for i,q in enumerate(xw) if q==v)
        print(f"   {v:26} {np.mean([mx(G['10dB'][i],w,b)>.85 for i in ts])*100:.0f}% -> {np.mean([mx(G['10dB'][i],w2,b2)>.85 for i in ts])*100:.0f}%")
    for th in(.15,.3,.5,.7,.85,.93,.97):print(f"moslash {th}: "+' '.join(f"{c} {np.mean(res[th,c])*100:.0f}%" for c in conds)+f" | yolgon {np.mean(fa[th]):.2f}/soat (eng komi {max(fa[th]):.2f}) | oxshash {np.mean(xr[th])*100:.0f}%",flush=True)
