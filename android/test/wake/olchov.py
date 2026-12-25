# Uyg'otish iboralarini haqiqiy Vosk modeli va sun'iy ovozlarda o'lchash (CI ichida).
import json,subprocess,wave,sys,os,glob,random,array
from vosk import Model,KaldiRecognizer,SetLogLevel
SetLogLevel(-1)
m=Model('model')
cand="эй хэй хей гей hey ey салом салам шалом салон солом слом салима саламу ассалом ассалам ассаламу ассаляму алейкум алайкум привет превет провет приве ок окей окэй о'кей хай хой ё йо эй ой алло ало слушай ну хайрли тонг эрталаб хорманг яхши арес арест орес орест арис арэс арас орас эрес эрас ares аресс арез арец ареса аресу эрис ирис адрес интерес орёл уйгон турк брат джарвис мерхаба селам".split()
print('BOR:',[w for w in cand if m.vosk_model_find_word(w)>=0]);print('YOQ:',[w for w in cand if m.vosk_model_find_word(w)<0])
NAME="арес арест орес орест арис арэс арас орас эрес эрас ирис эрис".split()
G="эй хэй хей салом салам шалом слом салон солом ассалом ассалам привет ок окей алло алейкум".split()
has=lambda w:m.vosk_model_find_word(w)>=0
GR=[g+' '+n for g in G if has(g) for n in NAME if has(n)]+[n for n in NAME if has(n)]+[g for g in G if has(g)]+['[unk]']
pos=[("эй арес","hey ares"),("хей арес","hey ares"),("салом арес","salom ares"),("привет арес","privet ares"),("провет арес","provet ares"),("ассалому алейкум арес","assalomu alaykum ares"),("окей арес","okey ares"),("арес","ares")]
neg=[("привет как дела сегодня","selam nasılsın bugün"),("салом яхшимисан ака","salom yaxşimisan aka"),("скажи адрес пожалуйста","adres ver lütfen"),("мне это интересно","bu bana ilginç geldi"),("его вчера арестовали","polis dün onu arest etti"),("я слушаю музыку каждый день","her gün müzik dinliyorum"),("привет андрей","privet andrey"),("салом азиз","salom aziz"),("а раз два три","bir iki üç dört")]
voices=[(v,os.path.basename(v)[:2]) for v in sorted(glob.glob('voices/*.onnx'))]
def syn(v,t,o):
    subprocess.run(['piper','-m',v,'-f','o.wav'],input=t.encode(),check=True,capture_output=True)
    subprocess.run(['ffmpeg','-y','-loglevel','error','-i','o.wav','-af','adelay=300|300,apad=pad_dur=0.8','-ar','16000','-ac','1',o],check=True)
def pcm(f):
    w=wave.open(f);return w.readframes(w.getnframes())
def noise(b,snr):
    a=array.array('h',b);r=random.Random(1);p=(sum(x*x for x in a)/len(a))**.5*2.2;k=p/10**(snr/20);y=0
    for i in range(len(a)):
        y=.85*y+r.gauss(0,k*.53);a[i]=max(-32767,min(32767,int(a[i]+y)))
    return a.tobytes()
def rec(b,g=None):
    r=KaldiRecognizer(m,16000,json.dumps(g,ensure_ascii=False)) if g else KaldiRecognizer(m,16000)
    r.SetWords(True);out=[]
    for i in range(0,len(b),3200):
        if r.AcceptWaveform(b[i:i+3200]):out+=json.loads(r.Result()).get('result',[])
    return out+json.loads(r.FinalResult()).get('result',[])
f=lambda o:' '.join(f"{x['word']}:{x['conf']:.2f}" for x in o)
os.makedirs('wav',exist_ok=True)
for kind,L in(('+',pos),('-',neg)):
  for i,(ru,tr) in enumerate(L):
    for v,lg in voices:
      t=tr if lg in('tr','en') else ru;o=f"wav/{'p' if kind=='+' else 'n'}{i}_{os.path.basename(v)[:-5]}.wav"
      try:syn(v,t,o)
      except subprocess.CalledProcessError as e:print('SYN',v,e.stderr[-200:]);continue
      b=pcm(o);print(kind,f"{t:24}",f"{os.path.basename(v)[:-5]:20}",'|',f(rec(b,GR)),'| 10dB',f(rec(noise(b,10),GR)),'| erkin',' '.join(x['word'] for x in rec(b)))
