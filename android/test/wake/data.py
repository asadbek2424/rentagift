# 1-qadam: ovozlar. O'rgatish: 904 inglizcha so'zlovchi o'zbekcha fonemalar bilan. Sinov: ALOHIDA ovozlar (qozoq, rus, turk, o'zbek MMS).
import os,glob,random,wave,numpy as np,sys,json,time
from scipy.signal import resample_poly
import onnxruntime as ort
_SO=ort.SessionOptions
def one():
    o=_SO();o.intra_op_num_threads=1;o.inter_op_num_threads=1;return o
ort.SessionOptions=one # har jarayon bitta yadroda, jarayonlar parallel
from multiprocessing import Pool
from piper import PiperVoice,SynthesisConfig
R=random.Random(7);SR=16000
os.makedirs('d',exist_ok=True)
def to16(a,sr):
    a=np.asarray(a,dtype=np.float32)
    if sr!=SR:
        g=np.gcd(sr,SR);a=resample_poly(a,SR//g,sr//g)
    m=np.abs(a).max()+1e-9;return (a/m*0.5*32767).astype(np.int16)
def trim(a,th=350):
    i=np.where(np.abs(a)>th)[0];return a[max(0,i[0]-300):i[-1]+500] if len(i) else a
P={ # ibora: talaffuz variantlari (IPA)
 'salom':["sɑlˈɔːm ˈɑːɾɛs","sʌlˈɔːm ˈɑːɾɛs","sæˈlɔːm ˈɑːɾɛs","sɑːlˈoʊm ˈɑːɾɛs","sɑlˈɔːm ɑːɾˈɛs","sʌlˈɑːm ˈɑːɾɛs"],
 'hey':["hˈeɪ ˈɑːɾɛs","hˈeɪ ɑːɾˈɛs","ˈeɪ ˈɑːɾɛs","xˈeɪ ˈɑːɾɛs"],
 'privet':["pɹɪvjˈɛt ˈɑːɾɛs","pɹɪvˈɛt ˈɑːɾɛs","pɹoʊvˈɛt ˈɑːɾɛs","pɹɪvjˈɛt ɑːɾˈɛs"],
 'xato':["sɑlˈɔːm","ˈɑːɾɛs","sɑlˈɔːm ɑːzˈiːz","sɑlˈɔːm ˈɑːkɑː","sɑlˈɔːm ɑːlˈeɪkʊm","sɑlˈɔːm jˈɑːxʃɪmiːsɪz","hˈeɪ","hˈeɪ ˈɑːkɑː","hˈeɪ ˈɑːɾɛk","pɹɪvjˈɛt","pɹɪvjˈɛt ɑːndɹˈeɪ","pɹɪvjˈɛt kɑːk djɪlˈɑː","ˈɑːdɹɛs","intɛɹˈɛs","sɑlˈɔːm sˈɑːɾdɔːɾ","sɑlˈɔːm ˈɑːɾslɑːn","ˈɑːɾɑː","sɑlˈɔːmɑːt","sɑlˈɔːm bˈɛɹɪŋ","mˈɑːɾɛs","pˈɑːɾɪs","sɑlˈɔːmlɑːʃ"]}
v=PiperVoice.load(glob.glob('voices/en_US-libritts*.onnx')[0]);pm=v.config.phoneme_id_map
def say(voice,ipa,sid,ls,ns,nw):
    ph=[c for c in ipa if c in voice.config.phoneme_id_map];ids=voice.phonemes_to_ids(ph)
    a=voice.phoneme_ids_to_audio(ids,SynthesisConfig(speaker_id=sid,length_scale=ls,noise_scale=ns,noise_w_scale=nw))
    return np.asarray(a[0] if isinstance(a,tuple) else a).squeeze()
print('fonema yoq:',{c for l in P.values() for s in l for c in s if c not in pm})
N=v.config.num_speakers;print('sozlovchi',N);t=time.time();out={}
def job(sid):
    global R
    R=random.Random(sid*31+5);o=[]
    for k,l in P.items():
        for j in range(3 if k!='xato' else 5):
            a=say(v,R.choice(l),sid,R.uniform(.75,1.35),R.uniform(.4,.9),R.uniform(.5,1.0));o.append((k,trim(to16(a,v.config.sample_rate)),sid))
    return o
with Pool(4) as p:
    for i,o in enumerate(p.imap_unordered(job,range(N),chunksize=4)):
        for k,a,sid in o:out.setdefault(k,([],[]));out[k][0].append(a);out[k][1].append(sid)
        if i%150==0:print(i,int(time.time()-t),'s',flush=True)
np.save('d/train.npy',out,allow_pickle=True)
# ---- sinov: boshqa tillardagi ovozlar, o'zbekcha yozuv bilan
T={'salom':{'ru':['салом арес','салом, арес'],'kk':['салом арес','салом әрес'],'tr':['salom ares','salom, ares']},
 'hey':{'ru':['хей арес','эй арес'],'kk':['хей арес','эй арес'],'tr':['hey ares','ey ares']},
 'privet':{'ru':['привет арес','провет арес'],'kk':['привет арес','провет арес'],'tr':['privet ares','provet ares']},
 'xato':{'ru':['салом азиз','салом ака','салом алейкум','салом арслон','скажи адрес','привет андрей','салом яхшимисиз','это интересно','арес','салом'],'kk':['салом азиз','салом ака','салом алейкум','салом арслон','адрес айт','привет андрей','салом яхшимисиз','сәлем достым','арес','салом'],'tr':['salom aziz','salom aka','salom aleykum','salom arslon','adres nerede','privet andrey','salom yaxşimisiz','selam arkadaş','ares','salom']}}
Z={}
def add(k,a,who):Z.setdefault(k,[]).append((trim(a),who))
for f in sorted(glob.glob('voices/*.onnx')):
    b=os.path.basename(f)
    if b.startswith('en'):continue
    vv=PiperVoice.load(f);lg=b[:2];n=max(1,vv.config.num_speakers)
    for sid in range(n):
        for k in T:
            for tx in T[k][lg]:
                for j in range((8 if n==1 else 5) if k!='xato' else 2):
                    a=np.concatenate([c.audio_int16_array for c in vv.synthesize(tx,SynthesisConfig(speaker_id=sid if n>1 else None,length_scale=R.uniform(.85,1.25),noise_scale=R.uniform(.5,.8),noise_w_scale=R.uniform(.6,.9)))])
                    add(k,to16(a,vv.config.sample_rate),f'{b[:-5]}#{sid}')
try:
    import torch
    from transformers import VitsModel,AutoTokenizer
    mid='facebook/mms-tts-uzb-script_cyrillic';M=VitsModel.from_pretrained(mid);K=AutoTokenizer.from_pretrained(mid)
    for k in T:
        for tx in T[k]['kk']:
            for j in range(10 if k!='xato' else 3):
                torch.manual_seed(j*7+1);M.speaking_rate=R.uniform(.8,1.2)
                with torch.no_grad():w=M(**K(tx,return_tensors='pt')).waveform[0].numpy()
                sr=int(M.config.sampling_rate*[1,.88,1.14][j%3]) # balandligi boshqa: yana ikki «odam»
                add(k,to16(w,sr),f'mms-uzbek#{j%3}')
except Exception as e:print('MMS',repr(e)[:300])
for k in Z:print('sinov',k,len(Z[k]),len({w for _,w in Z[k]}),'ovoz')
np.save('d/test.npy',Z,allow_pickle=True)
