# Miya: FreeSurfer fsaverage5 yuzasi. Miyacha, miya ustuni va yurak: shu skriptda SDF orqali yaratilgan.
import gzip,base64,zlib,json,sys,numpy as np, xml.etree.ElementTree as ET
from skimage.measure import marching_cubes
from scipy.sparse import coo_matrix,diags
from scipy.ndimage import gaussian_filter1d
D=sys.argv[1]; out=sys.argv[2]
def gii(p):
    r=ET.fromstring(gzip.open(p).read()); a=[]
    for d in r.iter('DataArray'):
        t={'NIFTI_TYPE_FLOAT32':'f4','NIFTI_TYPE_INT32':'i4'}[d.get('DataType')]
        e='<' if 'Little' in d.get('Endian') else '>'
        b=base64.b64decode(d.find('Data').text)
        if 'GZip' in d.get('Encoding'): b=zlib.decompress(b)
        s=[int(d.get('Dim%d'%i)) for i in range(int(d.get('Dimensionality')))]
        a.append(np.frombuffer(b,e+t).reshape(s).astype(t))
    return a
def adj(n,F):
    i=np.r_[F[:,0],F[:,1],F[:,2]];j=np.r_[F[:,1],F[:,2],F[:,0]]
    A=coo_matrix((np.ones(2*len(i)),(np.r_[i,j],np.r_[j,i])),(n,n)).tocsr();A.data[:]=1
    return diags(1/np.maximum(A.sum(1).A1 if hasattr(A.sum(1),'A1') else np.asarray(A.sum(1)).ravel(),1))@A
def taubin(V,F,k):
    A=adj(len(V),F)
    for _ in range(k):
        V=V+.5*(A@V-V);V=V-.52*(A@V-V)
    return V
def normals(V,F):
    f=np.cross(V[F[:,1]]-V[F[:,0]],V[F[:,2]]-V[F[:,0]]);n=np.zeros_like(V)
    for k in range(3):np.add.at(n,F[:,k],f)
    return n/np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-9)
def orient(V,F):
    vol=np.einsum('ij,ij->i',V[F[:,0]],np.cross(V[F[:,1]],V[F[:,2]])).sum()
    return F if vol>0 else F[:,::-1]
def world(V): return np.c_[-(V[:,1]+18),V[:,2]-8,-V[:,0]]/60
P=[];N=[];S=[];R=[];I=[];n0=0
def push(V,Nn,s,r,F):
    global n0
    P.append(V);N.append(Nn);S.append(s);R.append(np.full(len(V),r));I.append(F+n0);n0+=len(V)
for h in('left','right'):
    V,F=gii(f'{D}/pial_{h}.gii.gz')[:2];s=gii(f'{D}/sulc_{h}.gii.gz')[0].ravel()
    V=taubin(V.astype(float),F,4);print(h,V.min(0),V.max(0),s.min(),s.max())
    x,y,z=np.abs(V[:,0]),V[:,1],V[:,2]
    r=np.full(len(V),1)
    r[y>-12-(z-20)*.38]=0
    r[(y<-63-(z*.1))]=3
    r[(z<-12+(17-y)*.5)&(y<19)&(y>-63)&(x>14)&(z<26)]=2
    # chegaralarni silliqlash
    A=adj(len(V),F);W=np.eye(4)[r]
    for _ in range(14):W=A@W
    r=W.argmax(1)
    fr=np.array([np.bincount(t,minlength=4).argmax() for t in r[F]])
    # kesik chetlarini tekislash
    es={}
    for t,q in zip(F,fr):
        for a,b in((t[0],t[1]),(t[1],t[2]),(t[2],t[0])):es.setdefault((min(a,b),max(a,b)),[]).append(q)
    nb={}
    for (a,b),q in es.items():
        if len(q)==2 and q[0]!=q[1]:nb.setdefault(a,[]).append(b);nb.setdefault(b,[]).append(a)
    for _ in range(4):
        new={k:V[k]*.4+.6*V[v].mean(0) for k,v in nb.items()}
        for k,v in new.items():V[k]=v
    W2=world(V);F=orient(W2,F);Nn=normals(W2,F);s=np.clip((s+1.2)/2.4,0,1)
    for q in range(4):
        f=F[fr==q];u,inv=np.unique(f,return_inverse=True)
        push(W2[u],Nn[u],s[u],q,inv.reshape(-1,3))
def grid(lo,hi,h):
    ax=[np.arange(l,u,h) for l,u in zip(lo,hi)];return np.stack(np.meshgrid(*ax,indexing='ij'),-1)
def smin(a,b,k): 
    h=np.clip(.5+.5*(b-a)/k,0,1);return b*(1-h)+a*h-k*h*(1-h)
def ell(p,c,r):
    q=(p-np.array(c))/np.array(r);k=np.linalg.norm(q,axis=-1);return (k-1)*min(r)
def tube(p,pts,rad):
    pts=np.array(pts,float);rad=np.broadcast_to(rad,len(pts)).astype(float)
    t=np.linspace(0,len(pts)-1,len(pts)*7);c=np.stack([np.interp(t,range(len(pts)),pts[:,i]) for i in range(3)],1)
    c=gaussian_filter1d(c,2.6,axis=0,mode='nearest');rr=np.interp(t,range(len(pts)),rad);d=np.full(p.shape[:-1],9e9)
    for a,b,ra,rb in zip(c[:-1],c[1:],rr[:-1],rr[1:]):
        ab=b-a;h=np.clip(((p-a)@ab)/max(ab@ab,1e-9),0,1);d=np.minimum(d,np.linalg.norm(p-a-h[...,None]*ab,axis=-1)-(ra+(rb-ra)*h))
    return d
def mc(d,lo,h):
    V,F,_,_=marching_cubes(d,0,spacing=(h,)*3);return V+np.array(lo),F
# miyacha: ingichka burmalar
lo=(-62,-104,-76);h=2.0;p=grid(lo,(62,-20,-8),h)
d=smin(ell(p,(-25,-62,-41),(29,28,21)),ell(p,(25,-62,-41),(29,28,21)),6);d=smin(d,ell(p,(0,-62,-38),(12,24,18)),6)
V,F=mc(d,lo,h);V=taubin(V,F,6);W=world(V);F=orient(W,F);Nn=normals(W,F)
ph=(V[:,2]+.35*np.sqrt((np.abs(V[:,0])-20)**2+(V[:,1]+45)**2))*1.15;g=np.cos(ph)
push(W,Nn,.5-.5*g,4,F)
lo=(-24,-72,-128);p=grid(lo,(24,4,4),2.4)
d=smin(tube(p,[(0,-18,-4),(0,-24,-30),(0,-36,-58),(0,-46,-90),(0,-50,-122)],[13,13,9,6.5,6]),ell(p,(0,-20,-32),(17,14,15)),6)
V,F=mc(d,lo,2.4);V=taubin(V,F,5);W=world(V);F=orient(W,F);push(W,normals(W,F),np.full(len(W),.3),5,F)
def pack(P,N,S,R,I):
    P=np.concatenate(P);N=np.concatenate(N);S=np.concatenate(S);R=np.concatenate(R);I=np.concatenate(I)
    m=float(np.abs(P).max());b=lambda a:base64.b64encode(a.tobytes()).decode();assert len(P)<65536
    print(len(P),len(I),P.min(0),P.max(0))
    return dict(scale=m,pos=b(np.round(P/m*32767).astype('<i2')),nor=b(np.round(N*127).astype('i1')),shade=b(np.round(np.clip(S,0,1)*255).astype('u1')),part=b(R.astype('u1')),idx=b(I.astype('<u2')))
brain=pack(P,N,S,R,I)
# yurak
lo=(-1.05,-1.1,-.85);h=.031;p=grid(lo,(1.1,1.5,.8),h)
lv=tube(p,[(.16,.08,-.04),(.24,-.3,0),(.36,-.76,.04)],[.45,.37,.15]);rv=tube(p,[(-.16,.06,.16),(-.02,-.25,.2),(.24,-.62,.14)],[.38,.33,.14])
d=smin(lv,rv,.05)
d=smin(d,ell(p,(-.5,.2,-.02),(.27,.36,.3)),.04);d=smin(d,ell(p,(.3,.42,-.3),(.36,.26,.26)),.07);d=smin(d,ell(p,(.47,.36,.1),(.17,.14,.2)),.05)
ao=[(-.04,.2,.02),(-.14,.62,.04),(-.1,.98,.02),(.1,1.13,-.08),(.32,1.03,-.2),(.4,.72,-.3),(.42,.2,-.42)]
d=smin(d,tube(p,ao,.135),.03)
for a,b in(((-.06,1.05,0),(-.17,1.46,.02)),((.1,1.12,-.08),(.1,1.46,-.08)),((.25,1.08,-.15),(.33,1.46,-.17))):d=smin(d,tube(p,[a,b],.052),.03)
d=smin(d,tube(p,[(-.02,.12,.36),(.06,.42,.34),(.18,.7,.22),(.42,.82,.06),(.85,.84,-.02)],[.15,.14,.13,.12,.09]),.03)
d=smin(d,tube(p,[(-.45,.3,-.05),(-.45,1.36,-.04)],.105),.03);d=smin(d,tube(p,[(-.45,.1,-.1),(-.4,-.72,-.14)],.09),.03)
for y in(.5,.3):d=smin(d,tube(p,[(.4,y,-.35),(.9,y+.06,-.4)],.055),.03);d=smin(d,tube(p,[(-.5,y+.02,-.2),(-.92,y+.08,-.25)],.055),.03)
V,F=mc(d,lo,h);V=taubin(V,F,5);F=orient(V,F);Nn=normals(V,F)
heart=pack([V],[Nn],[np.full(len(V),.35)],[np.full(len(V),6)],[F])
# toj tomirlar: yuzaga proyeksiya qilingan chiziqlar
from scipy.spatial import cKDTree
T=cKDTree(V);np.random.seed(4);L=[]
def ves(pts,z=1.0):
    pts=np.array(pts,float);t=np.linspace(0,len(pts)-1,40);c=np.stack([gaussian_filter1d(np.interp(t,range(len(pts)),pts[:,i]),2) for i in range(2)],1);r=[];pz=.55*z
    for q in c:
        m=np.where((np.hypot(V[:,0]-q[0],V[:,1]-q[1])<.045)&(Nn[:,2]*z>.05))[0]
        if len(m):k=m[np.argmax(V[m,2]*z)];pz=V[k,2]+.012*z
        r.append([q[0],q[1],pz])
    r=np.array(r);r[:,2]=gaussian_filter1d(r[:,2],1.5);L.append(np.round(r,3).ravel().tolist())
for z in(1,-1):
    ves([(.14,.2),(.17,-.1),(.26,-.4),(.36,-.78)],z);ves([(.17,-.05),(.36,-.2),(.48,-.42)],z);ves([(.22,-.3),(.36,-.42),(.42,-.6)],z)
    ves([(-.16,.3),(-.36,.02),(-.3,-.25),(-.08,-.5),(.15,-.7)],z);ves([(-.33,-.1),(-.12,-.2),(.02,-.38)],z);ves([(.18,.12),(.4,.1),(.56,-.1),(.55,-.3)],z);ves([(.18,-.16),(.02,-.25),(-.04,-.42)],z)
heart['vessels']=L
open(out,'w').write('// Yaratilgan fayl: src/build_models.py. Qo\u2018lda tahrirlamang.\nwindow.BRAIN_MODELS='+json.dumps(dict(brain=brain,heart=heart),separators=(',',':'))+';\n')
