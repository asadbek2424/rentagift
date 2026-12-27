from uzoq_asos import *
import pickle,time
DIST.update({'past mik 1m':(300,.35,.7,6),'juda past':(150,.35,.7,4),'eng past':(80,.35,.7,3)})
def E1(m):return run(es,m[None,...,None].astype(np.float32)).reshape(96)
class Sp:
    def __init__(s,p,w,quiet=None):s.p=p;s.w=w;s.q=quiet;s.reset()
    def reset(s):
        if s.q is None:s.raw=np.zeros(480,np.float32);s.M=np.zeros((76,32),np.float32);s.F=np.zeros((16,96),np.float32);s.n=0
        else:s.raw,s.M,s.F,s.n=[np.copy(v) if hasattr(v,'shape') else v for v in s.q]
    def push(s,b,head=True):
        x=np.concatenate([s.raw,b]).astype(np.float32);s.raw=x[-480:];m=run(ms,x[None]).reshape(-1,32)/10+2;s.M=np.concatenate([s.M,m])[-76:];s.n+=1
        if s.n<10:return 0
        s.F=np.concatenate([s.F[1:],E1(s.M)[None]])
        if s.n<26 or not head:return 0
        f=s.F[None];a=run(H[s.p][0],f)[0,1:];b2=run(H[s.p][1],f)[0,1:];g=(a@W0[s.p][0][:64]+W0[s.p][0][64]+b2@W0[s.p][1][:64]+W0[s.p][1][64])/2;return sg(max(g,a@s.w[:64]+s.w[64]))
def quiet(seed=1):
    s=Sp('ares',W0['ares'][0]);R=np.random.default_rng(seed)
    for _ in range(34):s.push((R.standard_normal(S)*9).round().astype(np.float32),False)
    return s.raw,s.M,s.F,s.n
def old(p,w,x,lose=0): # hozirgi: tovush boshlanganda butun halqa qayta hisoblanadi; lose — shuncha qadam ovoz yo'qoladi
    B=x[:len(x)//S*S].reshape(-1,S);s=Sp(p,w);noise=np.abs(B[:10]).mean();hang=0;top=0;ring=[(np.random.default_rng(5).standard_normal(S)*9).round().astype(np.float32)]*34;skip=0
    for b in B:
        if skip:skip-=1;continue
        ring=(ring+[b])[-38:];l=np.abs(b).mean();loud=l>max(40,noise*1.4);was=hang>0;hang=20 if loud else max(0,hang-1)
        if not hang:continue
        if not was:
            s.reset()
            for r in ring:v=s.push(r)
            skip=lose
        else:v=s.push(b)
        top=max(top,v)
    return top
def new(p,w,Q,x):
    B=x[:len(x)//S*S].reshape(-1,S);s=Sp(p,w,Q);noise=np.abs(B[:10]).mean();hang=0;top=0;seg=[];pre=[];cost=0
    for b in B:
        l=np.abs(b).mean();loud=l>max(6,noise*1.3);was=hang>0;hang=20 if loud else max(0,hang-1)
        if not hang:pre=(pre+[b])[-4:];seg=[];continue
        if not was:s.reset();seg=list(pre);gain=0
        seg=(seg+[b])[-30:];pk=max(np.abs(np.concatenate(seg)).max(),1);want=min(max(9000/pk,1),40)
        if gain==0 or want<gain/1.5:
            gain=want;s.reset()
            for r in seg:v=s.push(np.clip(np.round(r*gain),-32768,32767));cost+=1
        else:v=s.push(np.clip(np.round(b*gain),-32768,32767));cost+=1
        top=max(top,v)
    return top
def one(n):
    D=pickle.load(open('v.pkl','rb'));o=D[n];R=np.random.default_rng(len(n)*7+ord(n[-1]));res=[];Q=quiet()
    for p in o:
        P=[]
        for a in o[p][:(10 if p=='ares' else 6)]:a,b=both(p,place(a,'0.3m',R));P.append(a[np.argsort(-(a@W0[p][0][:64]))[:3]])
        w=adapt(p,np.concatenate(P))
        for d in ('1m','3m','5m sekin','3m shovqin','past mik 1m','juda past','eng past'):
            for a in o[p][10:18]:x=place(a,d,R);res.append((d,p,old(p,w,x),old(p,w,x,4) if d=='1m' else 0,new(p,w,Q,x),(vad(x)>.5).sum()))
    return res
if __name__=='__main__':
    s=Sp('ares',W0['ares'][0]);t=time.time()
    for _ in range(60):s.push(np.random.randn(S)*50)
    print('qadam',(time.time()-t)/60*1000,'ms',flush=True)
    with Pool(2) as p:r=[y for z in p.imap_unordered(one,['irina','dmitri','fettah','kk1']) for y in z]
    for d in dict.fromkeys(y[0] for y in r):
        for p in('ares','salom'):
            q=np.array([y[2:] for y in r if y[:2]==(d,p)]);print(f"{d:12s} {p:5s} hozirgi>.4 {(q[:,0]>.4).mean()*100:3.0f} | 0,32 s yo'qolsa {(q[:,1]>.4).mean()*100:3.0f} | yangi>.4 {(q[:,2]>.4).mean()*100:3.0f} >.2 {(q[:,2]>.2).mean()*100:3.0f} | VAD {(q[:,3]>=5).mean()*100:3.0f}",flush=True)
