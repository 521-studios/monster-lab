import glob,numpy as np
from concurrent.futures import ProcessPoolExecutor
from lvl import load,imp,LV,COL
K=["ac","hp","sv","per","at","dm","dc"]
if __name__=="__main__":
    with ProcessPoolExecutor(4) as e: R=list(e.map(load,glob.glob("/home/devon/521Studios/pfsrd2-data/monsters/*/*.json"),chunksize=100))
    U=list({(r["name"],r["L"],r["ac"],r["hp"]):r for r in R}.values()); y=np.array([r["L"] for r in U],float)
    hb=lambda L:10 if L<=1 else 15 if L<=4 else 20 if L<=19 else 30
    def est(r,W,ch={}):
        n=d=0
        for k in K:
            if r[k] is None: continue
            v=imp(k,r[k]*ch.get("x"+k,1)+ch.get(k,0)); n+=W[k]*v; d+=W[k]
        return n/d
    Ws={"equal":dict.fromkeys(K,1),"hand":dict(ac=15,hp=15,sv=20,per=5,at=20,dm=12,dc=13),"hand-lowdmg":dict(ac=15,hp=13,sv=25,per=5,at=22,dm=7,dc=13)}
    for n,W in Ws.items():
        p=np.array([est(r,W) for r in U]); b=np.mean(y-p); e=np.round(p+b)-y
        f=lambda ch:np.array([est(r,W,ch(r)) for r in U])-p
        el=f(lambda r:{**{k:2 for k in K},"hp":hb(r["L"])}); we=f(lambda r:{**{k:-2 for k in K},"hp":-(10 if r["L"]<=2 else 15 if r["L"]<=5 else 20 if r["L"]<=20 else 30)})
        print(f"{n}: offset {b:.2f} exact {np.mean(e==0):.0%} within1 {np.mean(abs(e)<=1):.0%} | elite +{el.mean():.2f}, rounds to +1 for {np.mean(np.round(el)==1):.0%} | weak {we.mean():.2f}")
        m=(y>=2)&(y<=15)
        for lab,ch in [("+2 AC",lambda r:{"ac":2}),("double HP",lambda r:{"xhp":2}),("+2 attack",lambda r:{"at":2}),("double damage",lambda r:{"xdm":2}),("+1 Con via HP",lambda r:{"hp":r["L"]})]:
            print(f"     {lab}: {np.median(f(ch)[m]):+.2f}")
        for r in U:
            if r["name"]=="Soulbound Doll" and r["ed"]=="remastered": print("     doll",round(est(r,W)+b,2),"elite",round(est(r,W,{**{k:2 for k in K},"hp":15})+b,2))
