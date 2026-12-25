# 2-qadam: sherpa-onnx (KWS) va openWakeWord (Google embedding + kichik klassifikator) bir xil sinovda.
import os,glob,json,random,wave,time,tarfile,io,numpy as np,onnxruntime as ort,soundfile as sf,sys
MODE=os.path.basename(sys.argv[0])[:-3]
SR=16000;R=np.random.default_rng(3)
tr=np.load('d/train.npy',allow_pickle=True).item();te=np.load('d/test.npy',allow_pickle=True).item();mo=np.load('d/more.npy',allow_pickle=True).item()
def fleurs(split,maxh):
    X=[];n=0
    with tarfile.open(f'{split}.tar.gz') as t:
        for m in t:
            if not m.name.endswith('.wav'):continue
            a,sr=sf.read(io.BytesIO(t.extractfile(m).read()),dtype='int16');assert sr==SR
            a=(a.astype(np.float32)/max(1,np.abs(a).max())*R.uniform(.2,.7)*32767).astype(np.int16);X.append(a);n+=len(a)
            if n/SR/3600>maxh:break
    return np.concatenate(X)
if MODE=='orgat':
    ntr=fleurs('train',8)
else:ntr=fleurs('train',.5)
nte=fleurs('test',5);h=len(nte)/SR/3600;print('ozbek nutqi: orgatish %.1f soat, sinov %.1f soat'%(len(ntr)/SR/3600,h),flush=True)
def noise(n):
    k=R.integers(3);w=R.standard_normal(n)
    if k==0:return w
    if k==1:
        f=np.fft.rfft(w);f/=np.maximum(1,np.arange(len(f)))**.5;return np.fft.irfft(f,n)
    i=R.integers(0,len(ntr)-n);j=R.integers(0,len(ntr)-n);return ntr[i:i+n].astype(np.float32)+ntr[j:j+n]
def mix(a,snr):
    a=a.astype(np.float32);b=noise(len(a));v=a[np.abs(a)>300];p=np.sqrt(np.mean(v**2)+1) if len(v) else 300.;return a+b/np.sqrt(np.mean(b**2)+1e-9)*p/10**(snr/20)
def room(a):
    n=int(SR*R.uniform(.1,.45));h=R.standard_normal(n)*np.exp(-6.9*np.arange(n)/n)*R.uniform(.05,.35);h[0]=1
    return np.fft.irfft(np.fft.rfft(a,len(a)+n)*np.fft.rfft(h,len(a)+n))[:len(a)]
def fix(a):
    m=np.abs(a).max();a=a*(R.uniform(.05,.8)*32767/max(m,1));return np.clip(a,-32767,32767).astype(np.int16)
so=ort.SessionOptions();so.intra_op_num_threads=4
ms=ort.InferenceSession('melspectrogram.onnx',so);es=ort.InferenceSession('embedding_model.onnx',so)
mi=ms.get_inputs()[0].name;ei=es.get_inputs()[0].name
def mel(x):return ms.run(None,{mi:x.astype(np.float32)[None]})[0].squeeze()/10+2
def emb(x):
    M=mel(x);n=(len(M)-76)//8+1;W=np.lib.stride_tricks.sliding_window_view(M,76,axis=0)[::8][:n].transpose(0,2,1)[...,None]
    return np.concatenate([es.run(None,{ei:W[i:i+512].astype(np.float32)})[0].reshape(-1,96) for i in range(0,n,512)])
def clip(a,aug=True): # 2 s oyna, ibora oxirida
    n=32000;x=np.zeros(n+8000,np.float32);e=n+8000-int(R.uniform(0,.35)*SR);a=a[-min(len(a),e):];x[e-len(a):e]=a;x=x[-n:]
    if aug:
        if R.random()<.5:x=room(x)
        if R.random()<.85:x=mix(x,R.uniform(0,25))
        x=fix(x)
    return x
def bank(X,times):
    return np.stack([emb(clip(a)) for a in X for _ in range(times)]).astype(np.float32)
def wrap(a,snr=None):
    x=np.concatenate([np.zeros(int(1.6*SR)),a,np.zeros(int(.7*SR))]).astype(np.float32);x=x+R.standard_normal(len(x))*20
    if snr is not None:x=mix(x,snr)
    m=np.abs(x).max();return (x/m*.4*32767).astype(np.int16)
conds={'toza':None,'10dB':10,'5dB':5}
def stream(x):
    out=[]
    for i in range(0,len(x),SR*120):out.append(emb(x[max(0,i-SR*2):i+SR*120]))
    return np.concatenate(out)
def fires(s,th,gap=25):
    n=0;last=-99
    for i in np.where(s>th)[0]:
        if i-last>gap:n+=1
        last=i
    return n
