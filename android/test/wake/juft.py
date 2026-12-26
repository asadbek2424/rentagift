# Ikki mustaqil o'rgatilgan model birga: ikkalasi ham rozi bo'lsagina yonadi. Bitta model bilan solishtirish, ko'p tildagi begona nutqda.
import re
exec(open(__file__.replace('juft','moslash')).read().split("CF={")[0])
BS='android/test/wake/b/'
def grp(t):
    t=t.lower().strip()
    if t in('арес','ares','арест','arest','аресту'):return 'ares'
    if t in('салом','salom','привет','privet'):return 'yolgiz'
    if re.match(r'^(салом|salom)',t):return 'salomX'
    if re.match(r'^(эй|хей|ey|hey|привет|privet)',t):return 'heyX'
    return 'boshqa'
EX={}
for l in('ru_ru','en_us','tr_tr','kk_kz','tg_tj'):
    try:
        x=fleurs(l,2);EX[l]=(len(x)/SR/3600,stream(x))
        y=np.clip(x.astype(np.float32)*.08+R.standard_normal(len(x))*15,-32767,32767).astype(np.int16)[:SR*3600];EX[l+'-past']=(len(y)/SR/3600,stream(y))
    except Exception as e:print('YOQ',l,e)
EX['uz']=(h0,E2);tot=sum(v[0] for v in EX.values());print('begona nutq',{k:round(v[0],1) for k,v in EX.items()},'jami %.1f soat'%tot,flush=True)
xt=[grp(x[2]) for x in te['xato']]*2;xs=[x[2] for x in te['xato']]*2
def sc(d,k):
    h=ort.InferenceSession(d+f'{k}_ares.onnx',so);w=np.fromfile(d+f'{k}_w.bin',np.float32).astype(np.float64)
    return lambda E:z(h,win(E))[:,1:]@w[:64]+w[64]
for k in('salom','hey','privet'):
    S={};
    for m,d in(('A',AS),('B',BS)):
        f=sc(d,k);S[m]=({c:[f(E) for E,_ in TE[k,c]] for c in('toza','10dB','5dB')},[f(E) for c in('toza','10dB') for E,_ in TE['xato',c]],{l:f(v[1]) for l,v in EX.items()})
    def J(fn):
        a,b=S['A'],S['B'];return ({c:[fn(x,y) for x,y in zip(a[0][c],b[0][c])] for c in a[0]},[fn(x,y) for x,y in zip(a[1],b[1])],{l:fn(a[2][l],b[2][l]) for l in a[2]})
    dil=lambda x:np.max(np.stack([np.concatenate([np.full(i,-99.),x[:len(x)-i]]) for i in range(3)]),0) # 160 ms ichida
    S['ort']=J(lambda x,y:(x+y)/2);S['min']=J(np.minimum);S['min3']=J(lambda x,y:np.minimum(dil(x),dil(y)))
    print('---',k,flush=True)
    for m in S:
        G,X,F=S[m]
        for th in(.1,.2,.35,.5,.7,.85,.93,.97):
            hit={c:np.mean([sg(s).max()>th for s in G[c]])*100 for c in G};fx=np.array([sg(s).max()>th for s in X]);fa={l:fires(sg(v),th) for l,v in F.items()}
            print(f"{m:4} {th}: "+' '.join(f"{c} {v:.0f}" for c,v in hit.items())+f" | begona {sum(fa.values())} marta/{tot:.0f} soat {({l:v for l,v in fa.items() if v})} | "+' '.join(f"{g} {np.mean([a for a,q in zip(fx,xt) if q==g])*100:.0f}" for g in('ares','yolgiz','salomX','heyX','boshqa')),flush=True)
