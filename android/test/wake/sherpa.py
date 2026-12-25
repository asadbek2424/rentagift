from umumiy import *
print('\n=== sherpa-onnx KWS ===')
import sherpa_onnx
from sherpa_onnx import text2token
D=glob.glob('sherpa-onnx-kws-zipformer-gigaspeech*')[0];g=lambda p:[f for f in sorted(glob.glob(f'{D}/{p}*.onnx')) if 'int8' not in f][0]
V={'salom':['SALOM ARES','SALAAM ARES','SALAM ARES','SALOME ARES','SOLOM ARIS','SALOM ARIS','SALOM MARES','SALOME ARIES'],'hey':['HEY ARES','HEY ARIS','HEY AREZ','HAY ARES'],'privet':['PRIVET ARES','PREVET ARES','PRIVYET ARIS','PRIVATE ARES']}
TS={(k,c):[wrap(x[0],s) for x in te[k][::3]] for k in te for c,s in conds.items()}
for k in V:
    tk=text2token(V[k],tokens=f'{D}/tokens.txt',tokens_type='bpe',bpe_model=f'{D}/bpe.model')
    open('kw.txt','w').write('\n'.join(' '.join(t) for t in tk)+'\n')
    for boost,th in((1.0,.25),(1.5,.15),(2.0,.1),(2.5,.05),(3.0,.03)):
        K=sherpa_onnx.KeywordSpotter(tokens=f'{D}/tokens.txt',encoder=g('encoder'),decoder=g('decoder'),joiner=g('joiner'),num_threads=4,keywords_file='kw.txt',keywords_score=boost,keywords_threshold=th)
        def cnt(x):
            s=K.create_stream();s.accept_waveform(SR,x.astype(np.float32)/32768);s.accept_waveform(SR,np.zeros(8000,np.float32));n=0
            while K.is_ready(s):
                K.decode_stream(s)
                if K.get_result(s):n+=1;K.reset_stream(s)
            return n
        hit={c:np.mean([cnt(x)>0 for x in TS[k,c]]) for c in conds};fx=np.mean([cnt(x)>0 for x in TS['xato','toza']])
        L=nte[:SR*3600*2];fa=sum(cnt(L[i:i+SR*60]) for i in range(0,len(L),SR*60))/(len(L)/SR/3600)
        print(f"{k:7} kuch {boost} chegara {th}: "+' '.join(f"{c} {hit[c]*100:.0f}%" for c in conds)+f" | yolgon {fa:.2f}/soat | oxshash gap {fx*100:.0f}%",flush=True)
