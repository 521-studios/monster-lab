# Which levels does an ability appear at, and how much level does it seem to be worth beyond the numbers?
import glob,json,re,numpy as np
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from lvl import load,imp
W=dict(ac=15,hp=15,sv=20,per=5,at=20,dm=12,dc=13)
def names(o,out):
    if isinstance(o,dict):
        if o.get("subtype") in("ability","special_sense") or o.get("ability_type"):
            n=re.sub(r"\s*\(.*|\s+\d+.*","",str(o.get("name",""))).strip().lower()
            if n and len(n)<40: out.add(n)
        for k,v in o.items():
            if k not in("universal_monster_ability","traits","license"): names(v,out)
    elif isinstance(o,list):
        for x in o: names(x,out)
def job(p):
    r=load(p)
    if "err" in r: return None
    s=json.load(open(p))["stat_block"]; a=set(); names(s,a)
    for m in s["offense"].get("speed",{}).get("movement",[]):
        t=m.get("movement_type")
        if t and t!="walk": a.add("speed: "+t)
    for h in s["defense"]["hitpoints"][:1]:
        for k in("resistances","weaknesses","immunities"):
            if h.get(k): a.add("has "+k)
    if any("spells" in q for q in s["offense"].get("offensive_actions",[])): a.add("has spells")
    x={k:imp(k,r[k]) for k in W if r[k] is not None}
    r["num"]=sum(W[k]*x[k] for k in x)/sum(W[k] for k in x)+.32; r["a"]=a; return r
if __name__=="__main__":
    with ProcessPoolExecutor(4) as e: R=[r for r in e.map(job,glob.glob("/home/devon/521Studios/pfsrd2-data/monsters/*/*.json"),chunksize=100) if r]
    U=[r for r in {(r["name"],r["L"],r["ac"],r["hp"]):r for r in R}.values() if abs(r["L"]-r["num"])<2.5]
    c=defaultdict(list)
    for i,r in enumerate(U):
        for a in r["a"]: c[a].append(i)
    F=[a for a in c if len(c[a])>=40]; L=np.array([r["L"] for r in U],float); d=L-np.array([r["num"] for r in U])
    lv=np.array([np.clip(L,-1,25)**k for k in(0,1,2)]).T; X=np.zeros((len(U),len(F)))
    for j,a in enumerate(F): X[c[a],j]=1
    def fit(ix,lam=10):
        A=np.hstack([lv[ix],X[ix]]); P=np.eye(A.shape[1])*lam; P[:3,:3]=0; return np.linalg.solve(A.T@A+P,A.T@d[ix])
    rng=np.random.default_rng(1); n=len(U); w=fit(np.arange(n))[3:]; B=np.array([fit(rng.integers(0,n,n))[3:] for _ in range(200)]); lo,hi=np.percentile(B,[2.5,97.5],axis=0)
    perm=rng.permutation(n); k=n*7//10; tr,te=perm[:k],perm[k:]; q=fit(tr)
    base=lv[tr]; b0=np.linalg.lstsq(base,d[tr],rcond=None)[0]
    e0=d[te]-lv[te]@b0; e1=d[te]-np.hstack([lv[te],X[te]])@q
    print("creatures",n,"abilities tested",len(F)); print("held-out variance of the gap explained by abilities: %.1f%%"%(100*(1-(e1**2).sum()/(e0**2).sum())), "rms",e0.std().round(3),"->",e1.std().round(3))
    print("credible (interval excludes 0):",sum((lo>0)|(hi<0)))
    o=np.argsort(-w)
    sh=lambda j:print(f"  {F[j]:28s} n={len(c[F[j]]):4d} mid-half levels {np.percentile(L[c[F[j]]],25):.0f}-{np.percentile(L[c[F[j]]],75):.0f} worth {w[j]:+.2f} [{lo[j]:+.2f},{hi[j]:+.2f}]")
    print("TOP");[sh(j) for j in o[:12]];print("BOTTOM");[sh(j) for j in o[-8:]];print("NAMED")
    for a in("darkvision","low-light vision","tremorsense","speed: fly","regeneration","fast healing","grab","has spells","reactive strike","attack of opportunity","frightful presence","swallow whole"):
        if a in F: sh(F.index(a))
