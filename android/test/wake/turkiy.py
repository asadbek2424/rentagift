# Qo'shimcha o'rgatish ovozlari: o'zbekchaga yaqin turkiy tillar (Meta MMS, har biri boshqa odam). O'zbek ovozi BU YERDA YO'Q: u faqat sinovda.
import numpy as np,random,time,torch,sys
from multiprocessing import Pool
from scipy.signal import resample_poly
SR=16000
C={'salom':['салом арес','салом, арес','салам арес'],'hey':['хей арес','эй арес','хэй арес'],'privet':['привет арес','провет арес'],
 'xato':['салом азиз','салом ака','салом алейкум','салом арслон','салом алишер','салом анвар','адрес','привет андрей','салом яхшимисиз','арес','салом','эй азиз','привет','салом олим','арест','салом достум','эй ака','салом акмал','тамом болди','бу интерес','салом хаммага']}
L={'salom':['salom ares','salom, ares','salam ares'],'hey':['hey ares','ey ares','hey, ares'],'privet':['privet ares','provet ares'],
 'xato':['salom aziz','salom aka','salom aleykum','salom arslon','salom alisher','salom anvar','adres','privet andrey','salom yahshimisiz','ares','salom','ey aziz','privet','salom olim','arest','salom dostum','ey aka','salom akmal','tamom boldi','bu interes','salom hammaga']}
M=[('kaz',C),('kir',C),('tat',C),('bak',C),('chv',C),('kaa',C),('kaa',L),('uig-script_cyrillic',C),('tuk-script_latin',L),('azj-script_latin',L),('azb',L),('crh',L),('crh',C),('tur',L),('kjh',C),('alt',C),('rus',C),('tgk',C),('mon',C)]
def trim(a,th=350):
    i=np.where(np.abs(a)>th)[0];return a[max(0,i[0]-300):i[-1]+500] if len(i) else None
def job(q):
    from transformers import VitsModel,AutoTokenizer
    torch.set_num_threads(1);n,T=q;R=random.Random(n+T['hey'][0]);o=[];who=f'mms-{n}'
    try:K=AutoTokenizer.from_pretrained('facebook/mms-tts-'+n);m=VitsModel.from_pretrained('facebook/mms-tts-'+n)
    except Exception as e:return n,o,'yoq '+repr(e)[:80]
    if getattr(K,'is_uroman',False):return n,o,'uroman'
    vc=set(K.get_vocab());need=set('salomresvthy' if T is L else 'салмоерхйпвт')
    if len(need-vc)>1:return n,o,'harf yoq '+''.join(sorted(need-vc))
    for k in T:
        for tx in T[k]:
            for j in range(26 if k!='xato' else 5):
                torch.manual_seed(R.randrange(1<<30));m.speaking_rate=R.uniform(.75,1.3);m.noise_scale=R.uniform(.45,.85);m.noise_scale_duration=R.uniform(.6,1.)
                
                try:
                    with torch.no_grad():w=m(**K(tx,return_tensors='pt')).waveform[0].numpy()
                except Exception:continue
                if len(w)<3000:continue
                f=int(16000*R.uniform(.82,1.2)) if R.random()<.75 else 16000;g=np.gcd(f,SR);w=resample_poly(w,SR//g,f//g)
                a=trim((w/(np.abs(w).max()+1e-9)*.5*32767).astype(np.int16))
                if a is not None and .3*SR<len(a)<2.6*SR:o.append((k,a,who,tx))
    return n,o,'ok'
if __name__=='__main__':
    t=time.time();Q={}
    with Pool(4) as p:
        for n,o,s in p.imap_unordered(job,M):
            print(n,len(o),s,int(time.time()-t),'s',flush=True)
            for k,a,w,tx in o:Q.setdefault(k,[]).append((a,w,tx))
    print('turkiy',{k:len(v) for k,v in Q.items()},len({x[1] for v in Q.values() for x in v}),'ovoz');np.save('turkiy.npy',Q,allow_pickle=True)
