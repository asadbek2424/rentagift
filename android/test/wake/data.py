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
 'salom':["sɑlˈɔːm ˈɑːɾɛs","sʌlˈɔːm ˈɑːɾɛs","sæˈlɔːm ˈɑːɾɛs","sɑːlˈoʊm ˈɑːɾɛs","sɑlˈɔːm ɑːɾˈɛs","sʌlˈɑːm ˈɑːɾɛs","sɑlˈɑːm ɑːɹˈɛs","sælˈɑːm ˈæɾɛs"],
 'hey':["hˈeɪ ˈɑːɾɛs","hˈeɪ ɑːɾˈɛs","ˈeɪ ˈɑːɾɛs","hˈɛɪ ˈɑːɹɛs","hˈeɪ ˈæɾɛs","jˈeɪ ˈɑːɾɛs"],
 'privet':["pɹɪvjˈɛt ˈɑːɾɛs","pɹɪvˈɛt ˈɑːɾɛs","pɹoʊvˈɛt ˈɑːɾɛs","pɹɪvjˈɛt ɑːɾˈɛs","pɹivˈɛt ˈæɾɛs"],
 'xato':["sɑlˈɔːm","ˈɑːɾɛs","sɑlˈɔːm ɑːzˈiːz","sʌlˈɔːm ɑːzˈiːz","sɑlˈɔːm ˈɑːkɑː","sɑlˈɔːm ɑːlˈeɪkʊm","sɑlˈɔːm jˈɑːxʃɪmiːsɪz","hˈeɪ","hˈeɪ ˈɑːkɑː","hˈeɪ ˈɑːɾɛk","pɹɪvjˈɛt","pɹɪvjˈɛt ɑːndɹˈeɪ","pɹɪvjˈɛt kɑːk djɪlˈɑː","ˈɑːdɹɛs","intɛɹˈɛs","sɑlˈɔːm sˈɑːɾdɔːɾ","sɑlˈɔːm ˈɑːɾslɑːn","sɑlˈɔːm ˈɑːlɪʃɛɹ","sɑlˈɔːm ˈɑːkmɑːl","sɑlˈɔːm ˈɑːnvɑːɹ","sɑlˈɔːm ˈɔːlɪm","sɑlˈɔːmɑːt","sɑlˈɔːm bˈɛɹɪŋ","mˈɑːɾɛs","pˈɑːɾɪs","sɑlˈɔːmlɑːʃ","hˈeɪ ɑːzˈiːz","pɹɪvjˈɛt ɑːzˈiːz","kɑlˈɔːm ˈɑːɾɛs","tɑmˈɔːm bˈoʊldiː","sɑlˈɔːm ɑːɾɑː","hˈɛmɑː nˈɑːɾsɑː","ɑːɾˈɛst","sɑlˈɔːm dˈoʊstɪm"]}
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
        for j in range((3 if k!='xato' else 8) if len(sys.argv)<2 else (16 if k!='xato' else 0)):
            a=say(v,R.choice(l),sid,R.uniform(.75,1.35),R.uniform(.4,.9),R.uniform(.5,1.0));o.append((k,trim(to16(a,v.config.sample_rate)),sid))
    return o
if len(sys.argv)>1:N=70 # tez: faqat ovoz egasi o'lchovi uchun
with Pool(4) as p:
    for i,o in enumerate(p.imap_unordered(job,range(N),chunksize=4)):
        for k,a,sid in o:out.setdefault(k,([],[]));out[k][0].append(a);out[k][1].append(sid)
        if i%150==0:print(i,int(time.time()-t),'s',flush=True)
np.save('d/train.npy',out,allow_pickle=True)
# ---- boshqa tillardagi ovozlar, o'zbekcha yozuv bilan. ORGAT: o'rgatishga, qolganlari FAQAT sinovga
T={'salom':{'ru':['салом арес','салом, арес'],'kk':['салом арес','салом әрес'],'tr':['salom ares','salom, ares']},
 'hey':{'ru':['хей арес','эй арес'],'kk':['хей арес','эй арес'],'tr':['hey ares','ey ares']},
 'privet':{'ru':['привет арес','провет арес'],'kk':['привет арес','провет арес'],'tr':['privet ares','provet ares']}}
XS=['салом азиз','салом ака','салом алейкум','салом арслон','салом алишер','салом анвар','адрес','привет андрей','салом яхшимисиз','это интересно','арес','салом','эй азиз','привет','салом олим','аресту','салом дустим','хей ака','салом акмал','тамом болди']
XT=['salom aziz','salom aka','salom aleykum','salom arslon','salom alişer','salom anvar','adres','privet andrey','salom yaxşimisiz','bu interesan','ares','salom','ey aziz','privet','salom olim','arest','salom do‘stim','hey aka','salom akmal','tamom boldi']
T['xato']={'ru':XS,'kk':XS,'tr':XT}
YANGI=['салом бобур','салом жасур','салом нодира','салом ота','салом хаммага'] # o'rgatishda umuman yo'q: faqat sinovda
YANGT=['salom bobur','salom jasur','salom nodira','salom ota','salom hammaga']
ORGAT={'ru_RU-denis-medium#0','ru_RU-ruslan-medium#0','kk_KZ-issai-high#0','kk_KZ-issai-high#1','kk_KZ-issai-high#2'}
Z={};Q={}
def add(k,a,who,tx):(Q if who in ORGAT else Z).setdefault(k,[]).append((trim(a),who,tx))
def jobt(f):
    b=os.path.basename(f);vv=PiperVoice.load(f);lg=b[:2];n=max(1,vv.config.num_speakers);o=[];R=random.Random(b)
    for sid in range(n):
        who=f'{b[:-5]}#{sid}';m=who in ORGAT
        for k in T:
            for tx in T[k][lg]+((YANGT if lg=='tr' else YANGI) if k=='xato' and not m else []):
                for j in range((40 if k!='xato' else 8) if m else (14 if k!='xato' else 3)):
                    a=np.concatenate([c.audio_int16_array for c in vv.synthesize(tx,SynthesisConfig(speaker_id=sid if n>1 else None,length_scale=R.uniform(.8,1.3),noise_scale=R.uniform(.45,.85),noise_w_scale=R.uniform(.6,1.)))])
                    a=to16(a,vv.config.sample_rate)
                    if m and R.random()<.7: # o'rgatishda ovoz balandligi ham har xil
                        a=to16(a,int(16000*R.uniform(.85,1.18)))
                    o.append((k,a,who,tx))
    return o
with Pool(4) as p:
    for o in p.imap_unordered(jobt,[f for f in sorted(glob.glob('voices/*.onnx')) if not os.path.basename(f).startswith('en')]):
        for x in o:add(*x)
import torch
from transformers import VitsModel,AutoTokenizer
mid='facebook/mms-tts-uzb-script_cyrillic';M=VitsModel.from_pretrained(mid);K=AutoTokenizer.from_pretrained(mid)
for k in T:
    for tx in T[k]['kk']+(YANGI if k=='xato' else []):
        for j in range(42 if k!='xato' else 6):
            torch.manual_seed(j*7+1);M.speaking_rate=R.uniform(.8,1.2)
            with torch.no_grad():w=M(**K(tx,return_tensors='pt')).waveform[0].numpy()
            add(k,to16(w,int(M.config.sampling_rate*[1,.88,1.14][j%3])),f'uz-mms-uzbek#{j%3}',tx) # faqat sinovga
for k in Z:print('sinov',k,len(Z[k]),len({x[1] for x in Z[k]}),'ovoz | orgatishga',len(Q.get(k,[])))
np.save('d/test.npy',Z,allow_pickle=True);np.save('d/more.npy',Q,allow_pickle=True)
