# Do creatures get more abilities as level rises, and do counts, weaknesses, resistances and immunities improve the level formula?
import glob,json,os,numpy as np
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from lvl import load,imp
from abilities import W
F=["offensive","automatic","reactive","interaction","senses","extra speeds","has spells","immunities","resistances","weaknesses","resist/HP","weak/HP"]
def job(p):
    r=load(p)
    if "err" in r: return None
    s=json.load(open(p))["stat_block"]; D,O=s["defense"],s["offense"]; h=D["hitpoints"][0]; oa=O.get("offensive_actions",[])
    val=lambda k:sum(v for x in h.get(k,[]) if isinstance(v:=x.get("value"),(int,float)))/max(r["hp"],1)
    r["f"]=[sum(a.get("offensive_action_type")=="ability" for a in oa),len(D.get("automatic_abilities",[]))+len(h.get("automatic_abilities",[])),len(D.get("reactive_abilities",[])),
        len(s.get("interaction_abilities",[])),len(s["senses"].get("special_senses",[])),sum(m.get("movement_type")!="walk" for m in O.get("speed",{}).get("movement",[])),
        int(any("spells" in a for a in oa)),len(h.get("immunities",[])),len(h.get("resistances",[])),len(h.get("weaknesses",[])),val("resistances"),val("weaknesses")]
    r["gid"]=json.load(open(p))["game-id"]; r["x"]={k:imp(k,r[k]) for k in W if r[k] is not None}; r["s"]=sum(W[k]*x for k,x in r["x"].items())/sum(W[k] for k in r["x"]); return r
if __name__=="__main__":
    with ProcessPoolExecutor(4) as e: R=[r for r in e.map(job,glob.glob(os.path.expanduser("~/521Studios/pfsrd2-data/monsters/*/*.json")),chunksize=100) if r]
    U=[r for r in {(r["name"],r["L"],r["ac"],r["hp"]):r for r in R}.values() if abs(r["L"]-r["s"])<4]
    L=np.array([r["L"] for r in U],float); s=np.array([r["s"] for r in U]); X=np.array([r["f"] for r in U],float); N=X[:,:4].sum(1)
    print("creatures",len(U)); print("mean per creature by level band"); print(f"{'':12s}"," ".join(f"{b:>7s}" for b in("-1-1","2-4","5-8","9-12","13-16","17-20","21-25")))
    bands=[(-1,1),(2,4),(5,8),(9,12),(13,16),(17,20),(21,25)]
    for n,v in [("abilities",N)]+[(f,X[:,j]) for j,f in enumerate(F)]: print(f"{n:12s}"," ".join(f"{v[(L>=a)&(L<=b)].mean():7.2f}" for a,b in bands))
    print("corr abilities~level",np.corrcoef(N,L)[0,1].round(2),"abilities per level",np.polyfit(L,N,1).round(3))
    # held-out, 20 random splits; coefficient = levels per ability at fixed numbers
    rng=np.random.default_rng(1); n=len(U); one=np.ones((n,1)); sets={"numbers only":one,"+ability count":np.c_[one,N],"+defences":np.c_[one,X[:,7:]],"+count+defences":np.c_[one,N,X[:,7:]],"+everything":np.c_[one,X]}
    acc={k:[] for k in sets}
    for _ in range(20):
        i=rng.permutation(n); tr,te=i[:n*7//10],i[n*7//10:]
        for k,A in sets.items():
            p=s[te]+A[te]@np.linalg.lstsq(A[tr],(L-s)[tr],rcond=None)[0]; e=np.round(p)-L[te]; acc[k].append((np.mean(e==0),np.mean(abs(e)<=1),np.sqrt(np.mean((p-L[te])**2))))
    for k,v in acc.items(): m=np.mean(v,0); print(f"{k:16s} exact {m[0]:.1%} within1 {m[1]:.1%} rms {m[2]:.3f}")
    def ci(A,y):
        f=lambda i:np.linalg.lstsq(A[i],y[i],rcond=None)[0]; B=np.array([f(rng.integers(0,n,n)) for _ in range(300)]); return f(np.arange(n)),*np.percentile(B,[2.5,97.5],axis=0)
    w,lo,hi=ci(sets["+everything"],L-s); print("levels each adds, numbers held fixed"); [print(f"  {f:12s} {w[j+1]:+.3f} [{lo[j+1]:+.3f},{hi[j+1]:+.3f}]") for j,f in enumerate(F)]
    w,lo,hi=ci(sets["+count+defences"],L-s); print("  any ability  %+.3f [%+.3f,%+.3f]"%(w[1],lo[1],hi[1]))
    # same printed level: do creatures with more X have lower numbers (a trade), component by component?
    lv=np.array([(L==a) for a in np.unique(L)],float).T
    print("change in each implied level per extra one, at the same printed level")
    G=np.c_[N,X[:,7:]]; print("            "," ".join(f"{k:>6s}" for k in W)); C=[]
    for k in W:
        m=np.array([k in r["x"] for r in U]); y=np.array([r["x"].get(k,0) for r in U]); C.append(np.linalg.lstsq(np.c_[G,lv][m],y[m],rcond=None)[0][:6])
    for j,f in enumerate(["abilities"]+F[7:]): print(f"  {f:12s}"," ".join(f"{c[j]:+6.2f}" for c in C))
    # the formula's scale is slightly off (slope .965, not 1), which fakes a negative worth for anything that grows with level: let it float
    print("scale left free, held out over 20 splits; b = levels per ability, fixed by hand or fitted")
    D3=X[:,7:10]
    def trial(A,b=0):
        q=np.random.default_rng(2); a=[]
        for _ in range(20):
            i=q.permutation(n); tr,te=i[:n*7//10],i[n*7//10:]; y=L-b*N
            p=A[te]@np.linalg.lstsq(A[tr],y[tr],rcond=None)[0]+b*N[te]; e=np.round(p)-L[te]; a.append((np.mean(e==0),np.mean(abs(e)<=1),np.sqrt(np.mean((p-L[te])**2))))
        return "exact %.1f%% within1 %.1f%% rms %.3f"%tuple(np.mean(a,0)*[100,100,1])
    S1=np.c_[one,s]; S2=np.c_[S1,D3]
    print("  scale only            ",trial(S1)); print("  + count fitted        ",trial(np.c_[S1,N])); print("  + defences            ",trial(S2)); print("  + defences, count fit ",trial(np.c_[S2,N]))
    for b in(.02,.05,.1,.15,.2): print(f"  + defences, b={b:.2f}    ",trial(S2,b), "refit",np.linalg.lstsq(S2,L-b*N,rcond=None)[0].round(3))
    w,lo,hi=ci(np.c_[S2,N],L)
    for f,a,b,c in zip(["const","scale","immunity","resistance","weakness","ability"],w,lo,hi): print(f"  {f:10s} {a:+.3f} [{b:+.3f},{c:+.3f}]")
