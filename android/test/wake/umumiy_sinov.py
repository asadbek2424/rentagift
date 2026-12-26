# Umumiy model (moslashsiz, hamma uchun): chegara va ketma-ket kadrlar soni
import re
exec(open(__file__.replace('umumiy_sinov','moslash')).read().split("CF={")[0])
def grp(t):
    t=t.lower().strip()
    if t in('арес','ares','арест','arest','аресту'):return 'ares'
    if t in('салом','salom','привет','privet'):return 'yolgiz'
    if re.match(r'^(салом|salom)',t):return 'salomX'
    if re.match(r'^(эй|хей|ey|hey|привет|privet)',t):return 'heyX'
    return 'boshqa'
xt=[grp(x[2]) for x in te['xato']]*2
def run(s,th,n): # n kadr ketma-ket chegaradan yuqori
    a=(s>th).astype(int);return np.convolve(a,np.ones(n,int),'valid')>=n if len(a)>=n else np.zeros(1,bool)
for k in('salom','hey','privet'):
    h=H(k);w=np.fromfile(AS+f'{k}_w.bin',np.float32).astype(np.float64);b=w[64];w=w[:64]
    G={c:[sg(z(h,win(E))[:,1:]@w+b) for E,_ in TE[k,c]] for c in('toza','10dB','5dB')};X=[sg(z(h,win(E))[:,1:]@w+b) for c in('toza','10dB') for E,_ in TE['xato',c]];F=sg(z(h,win(E2))[:,1:]@w+b);who=[x[1] for x in te[k]]
    print('---',k)
    for n in(1,2,3,4):
        for th in(.2,.35,.5,.7,.85,.93):
            hit={c:np.array([run(s,th,n).any() for s in G[c]]) for c in G};fx=np.array([run(s,th,n).any() for s in X]);fa=fires(run(F,th,n).astype(float),.5)/h0
            uz=np.mean([v for v,q in zip(np.concatenate([hit['toza'],hit['10dB']]),who*2) if 'uz-mms' in q])
            print(f"n{n} {th}: "+' '.join(f"{c} {v.mean()*100:.0f}%" for c,v in hit.items())+f" (ozbek {uz*100:.0f}%) | nutq {fa:.2f}/soat | "+' '.join(f"{g} {np.mean([a for a,q in zip(fx,xt) if q==g])*100:.0f}%" for g in('ares','yolgiz','salomX','heyX','boshqa')),flush=True)
