import glob,numpy as np
from concurrent.futures import ProcessPoolExecutor
from lvl import load,imp
K=["ac","hp","sv","per","at","dm","dc"];W=dict(ac=15,hp=15,sv=20,per=5,at=20,dm=12,dc=13)
if __name__=="__main__":
    with ProcessPoolExecutor(4) as e: R=list(e.map(load,glob.glob("/home/devon/521Studios/pfsrd2-data/monsters/*/*.json"),chunksize=100))
    U=list({(r["name"],r["L"],r["ac"],r["hp"]):r for r in R}.values()); out=[]
    for r in U:
        x={k:imp(k,r[k]) for k in K if r[k] is not None}; s=sum(W[k]*x[k] for k in x)/sum(W[k] for k in x)+.32; out.append((s-r["L"],s,r,x))
    out.sort(key=lambda t:t[0]); n=len(out); d=np.array([o[0] for o in out])
    print("n",n,"share off by >=1:",round(np.mean(abs(d)>=1)*100,1),"%, strong",sum(d>=1),"weak",sum(d<=-1),">=2:",sum(abs(d)>=2))
    for lab,L in(("STRONG",out[::-1]),("WEAK",out)):
        print(lab)
        for q,s,r,x in [o for o in L if o[2]["at"] and o[2]["dm"]][:14]: print(f'  {r["name"]} L{r["L"]} -> {s:.1f} [{r["p"].split("/")[-2]}]',{k:f'{r[k]:.0f}~L{v:.0f}' for k,v in x.items()})
    na=[o for o in out if not o[2]["at"]]; print("no attack parsed",len(na))
