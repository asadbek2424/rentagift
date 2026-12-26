# Emulyator sinovi uchun mikrofon yozuvlari (16 kHz PCM)
import sys,random,numpy as np
from math import gcd
from scipy.signal import resample_poly
from piper import PiperVoice,SynthesisConfig
T=sys.argv[1];R=random.Random(4);H=np.random.default_rng(2);SR=16000
V={k:PiperVoice.load(f'{T}/v/{k}.onnx') for k in('irina','dmitri','dfki')}
def say(who,t,ls=None,vol=.35):
    a=np.concatenate([c.audio_int16_array for c in V[who].synthesize(t,SynthesisConfig(length_scale=ls or R.uniform(.9,1.2),noise_scale=R.uniform(.5,.75),noise_w_scale=R.uniform(.6,.9)))]).astype(np.float32)
    sr=V[who].config.sample_rate;g=gcd(sr,SR);a=resample_poly(a,SR//g,sr//g);i=np.where(np.abs(a)>300)[0];a=a[max(0,i[0]-400):i[-1]+800];return a/np.abs(a).max()*vol*32767
sil=lambda s:np.zeros(int(s*SR),np.float32)
def save(n,*p):x=np.concatenate(p);x=x+H.standard_normal(len(x))*22;np.clip(x,-32767,32767).astype('<i2').tofile(f'{T}/{n}.pcm');print(n,round(len(x)/SR,1),'s')
P=['салом арес']*12+['эй арес']*6+['привет арес']*6
save('orgat',sil(2.5),*sum(([say('irina',t,vol=.35 if i%12<5 else .18),sil(2.6)] for i,t in enumerate(P+['салом арес']*0)),[]))
C='сколько будет два плюс два'
save('salom',sil(1.5),say('irina','салом арес'),sil(2.2),say('irina',C),sil(8))
save('hey',sil(1.5),say('irina','эй арес'),sil(2.2),say('irina',C),sil(8))
save('privet',sil(1.5),say('irina','привет арес'),sil(2.2),say('irina',C),sil(8))
save('birga',sil(1.5),say('irina','салом арес'),sil(.35),say('irina',C),sil(8))
save('begona',sil(1.5),*sum(([say(w,t),sil(1.6)] for w,t in(('dmitri','салом арес'),('dfki','salom ares'),('dmitri','эй арес'),('dfki','hey ares'),('dmitri','привет арес'),('dmitri','салом, арес'))),[]),sil(2))
save('oxshash',sil(1.5),*sum(([say('irina',t),sil(1.6)] for t in('арес','салом','салом азиз','арес','скажи адрес','привет андрей','это интересно','как дела сегодня','салом ака')),[]),sil(2))
save('jim',sil(1.5),say('irina','салом арес'),sil(12))
save('b1',sil(1.5),say('dmitri','салом арес'),sil(2.2),say('dmitri',C),sil(8))
save('b2',sil(1.5),say('dfki','hey ares'),sil(2.2),say('dmitri',C),sil(8))
