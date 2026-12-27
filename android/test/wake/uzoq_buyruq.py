from uzoq import *
import warnings;warnings.filterwarnings('ignore')
TH={'ares':.3,'salom':.25};CF={'ares':(.1,[(320,1.)]),'salom':(.25,[(320,1.),(960,.15)])}
def full(p,w,Q,x,mode): # mode: 0 — yozilgani; 1 — kuchaytirish pasayganda qayta hisoblamaslik chegarasi 3x; 2 — faqat boshidagi 0,6 s cho'qqisi
    B=x[:len(x)//S*S].reshape(-1,S);s=Sp(p,w,Q);noise=np.abs(B[:10]).mean();hang=0;seg=[];pre=[];mx=0;ok=False;wait=-1
    for b in B:
        l=np.abs(b).mean();loud=l>max(6,noise*1.3);was=hang>0;hang=20 if loud else max(0,hang-1)
        if not hang:pre=(pre+[b])[-4:];seg=[];wait=-1;continue
        if not was:seg=list(pre);gain=0
        seg=(seg+[b])[-30:];pk=max(np.abs(np.concatenate(seg)).max(),1);want=min(max(9000/pk,1),40);R=3. if mode==1 else 1.5
        if gain==0 or want<gain/R:
            gain=want;s.reset()
            for r in seg:v=s.push(np.clip(np.round(r*gain),-32768,32767));mx=max(mx,v)if r is seg[-1] else mx;wait=0 if (v>TH[p] and mode==2 and wait<0) else wait
        else:v=s.push(np.clip(np.round(b*gain),-32768,32767))
        mx=max(mx,v)
        if v>TH[p] and wait<0:wait=0
        if wait>=0:
            wait+=1
            if wait>=3 or v<=TH[p]:
                a=np.concatenate(seg[-20:]);m=1
                for sh,g in CF[p][1]:
                    y=np.clip(np.round(a[sh:]*gain*g),-32768,32767);t=Sp(p,w,Q);q=0;n=len(y)//S
                    for i in range(n):q=max(q,t.push(y[i*S:i*S+S],i>=n-7))
                    m=min(m,q)
                return mx,m,m>=CF[p][0]
    return mx,0,False
def one(n):
    D=pickle.load(open('v.pkl','rb'));o=D[n];R=np.random.default_rng(5);Q=quiet();r=[];oth=[a for a in o['salom'][:8]]
    for p in o:
        P=[]
        for a in o[p][:(10 if p=='ares' else 6)]:a,b=both(p,place(a,'0.3m',R));P.append(a[np.argsort(-(a@W0[p][0][:64]))[:3]])
        w=adapt(p,np.concatenate(P))
        for i,a in enumerate(o[p][10:20]):
            c=np.concatenate([oth[(i+k)%8][int(.0*SR):] for k in range(2)])
            for nm,y,d in(('yolgiz',a,'1m'),('juda past',a,'juda past'),('buyruq ortidan',np.concatenate([a,np.zeros(int(.35*SR)),c*1.0]),'1m'),('baland buyruq',np.concatenate([a*.45,np.zeros(int(.25*SR)),c]),'1m')):
                x=place(y,d,R);r.append((nm,p,old(p,w,x)>.4)+tuple(full(p,w,Q,x,m)[2] for m in(0,1,2))+(full(p,w,Q,x,0)[0]>TH[p],))
    return r
if __name__=='__main__':
    with Pool(2) as p:r=[y for z in p.imap_unordered(one,['irina','dmitri','fettah','kk1']) for y in z]
    for k in dict.fromkeys(y[:2] for y in r):
        q=np.array([y[2:] for y in r if y[:2]==k],float).mean(0)*100;print(k,'eski %.0f | yangi+tasdiq %.0f, chegara3x %.0f, 2-usul %.0f | tasdiqsiz %.0f'%tuple(q),flush=True)
