# Egasining O'Z ovozidagi «yonmasin» namunalari («Ares», «Salom», «Salom aka»…) qanchalik yordam beradi
import re
exec(open(__file__.replace('shaxsiy','moslash')).read().split("CF={")[0])
def adapt2(w,b,P,N,M,mw,it=400,lr=.05,lam=.02,nw=3):
    w0,b0=w.copy(),b;w=w.copy()
    for _ in range(it):
        p=sg(P@w+b)-1;n=sg(N@w+b);g=P.T@p/len(P)*.5+N.T@n/len(N)*nw+lam*(w-w0);gb=p.mean()*.5+n.mean()*nw+lam*(b-b0)
        if len(M):m=sg(M@w+b);g+=M.T@m/len(M)*mw;gb+=m.mean()*mw
        w-=lr*g;b-=lr*gb
    return w,b
def grp(t):
    t=t.lower().strip()
    if t in('арес','ares','арест','arest','аресту'):return 'ares'
    if t in('салом','salom','привет','privet'):return 'yolgiz salom/privet'
    if re.match(r'^(салом|salom)',t):return 'salom X'
    if re.match(r'^(эй|хей|ey|hey|привет|privet)',t):return 'hey/privet X'
    return 'boshqa'
GIVE={'арес','ares','салом','salom','салом ака','salom aka','привет','privet','эй азиз','ey aziz','это интересно','bu interesan'}
xt=[x[2].lower() for x in te['xato']];xw=[x[1] for x in te['xato']]
seen={};first=[]
for i,(t,v) in enumerate(zip(xt,xw)):
    n=seen.get((t,v),0);seen[t,v]=n+1;first.append(t in GIVE and n<2)
print('egasi aytadigan yonmasin namunalar/ovoz',sum(first)/len(set(xw)))
for k in('salom','hey','privet'):
    h=H(k);w=np.fromfile(AS+f'{k}_w.bin',np.float32).astype(np.float64);b=w[64];w=w[:64];N=np.fromfile(AS+f'{k}_neg.bin',np.float32).reshape(-1,64).astype(np.float64)
    G={c:[(z(h,win(E))[:,1:].astype(np.float64),pe) for E,pe in TE[k,c]] for c in('toza','10dB')};X={c:[z(h,win(E))[:,1:].astype(np.float64) for E,pe in TE['xato',c]] for c in('toza','10dB')}
    FS=z(h,win(E2))[:,1:].astype(np.float64);who=[x[1] for x in te[k]];ne=12 if k=='salom' else 6;V=sorted(set(who));print(f'\n--- {k}')
    def pos(c,i,n):
        f,pe=G[c][i];s=sg(f@w+b);j=[q for q in range(len(f)) if 0<=end(q)-pe<=4*1280]
        return f[np.argsort(-s)[:n]] if s.max()>.3 or not j else f[j[:n]]
    def negs(c,i,n):f=X[c][i];return f[np.argsort(-(f@w+b))[:n]]
    for nm,mw in(('ozsiz',0),('oz x1',1),('oz x2',2),('oz x4',4)):
        ST={};R1={};
        for v in V:
            ii=[i for i,q in enumerate(who) if q==v];P=np.concatenate([pos('toza',i,3) for i in ii[:ne]]+[pos('10dB',i,2) for i in ii[:ne]])
            nn=[i for i in range(len(xw)) if xw[i]==v and first[i]];M=np.concatenate([negs('toza',i,5) for i in nn]+[negs('10dB',i,3) for i in nn]) if mw else np.zeros((0,64))
            w2,b2=adapt2(w,b,P,N,M,mw)
            # shaxsiy chegara: o'z ibora namunalari 90% o'tadigan va o'z yonmasinlaridan baland
            ps=np.sort([sg(G[c][i][0]@w2+b2).max() for i in ii[:ne] for c in G]);ns=max([sg(X[c][i]@w2+b2).max() for i in nn for c in X])
            base={'salom':.35,'hey':.5,'privet':.88}[k];pt=float(np.clip(max(base,min(ps[int(len(ps)*.12)]*.85,ns+.05 if ns<.9 else .95)),base,.95))
            for nm2,th in(('t.35',.35),('t.7',.7),('t.9',.9),('shaxsiy',pt)):
                S=ST.setdefault(nm2,{'ibora':[],'fa':[]});S['ibora']+=[sg(G[c][i][0]@w2+b2).max()>th for i in ii[ne:] for c in G]
                S['fa'].append(fires(sg(FS@w2+b2),th)/h0)
                for i in range(len(xw)):
                    if xw[i]==v and not first[i]:S.setdefault(grp(xt[i])+('' if xt[i] in GIVE else ' (yangi)'),[]).extend(sg(X[c][i]@w2+b2).max()>th for c in X)
        for a,S in ST.items():print(f"{nm:6} {a:8} ibora {np.mean(S['ibora'])*100:.0f}% | nutq {np.mean(S['fa']):.2f}/soat | "+' | '.join(f"{g} {np.mean(q)*100:.0f}%" for g,q in S.items() if g not in('ibora','fa')),flush=True)
