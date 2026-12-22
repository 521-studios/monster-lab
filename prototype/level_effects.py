# What each kind of addition does to the calculated level, fitted on published creatures. Usage: python3 level_effects.py snapshot.db
import glob,json,os,sqlite3,sys,numpy as np
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from lvl import imp
from ability_count import job as base
from ability_worth import read
def job(p):
    r=base(p)
    if r is None: return None
    h=json.load(open(p))["stat_block"]["defense"]["hitpoints"][0]
    r["d"]=[f"{t}: {str(x.get('name')).lower()}" for k,t in(("weaknesses","weakness"),("resistances","resistance"),("immunities","immunity")) for x in h.get(k,[])]; return r
if __name__=="__main__":
    c=sqlite3.connect(f"file:{sys.argv[1]}?mode=ro",uri=True); AB=defaultdict(list)
    for g,e in c.execute("select creature_game_id,coalesce(enriched_json,raw_json) from ability_usage_enrichment where stale=0"):
        v=read(e)[0]
        if v and '"saving_throw"' in e: AB[g].append(v)
    with ProcessPoolExecutor(4) as ex: R=[r for r in ex.map(job,glob.glob(os.path.expanduser("~/521Studios/pfsrd2-data/monsters/*/*.json")),chunksize=100) if r]
    U=list({r["name"]:r for r in R if abs(r["L"]-r["s"])<4}.values()); n=len(U); L=np.array([r["L"] for r in U],float); s=np.array([r["s"] for r in U]); one=np.ones(n)   # one entry per name
    # an ability's DC is compared with the creature's own numbers, never with its printed level
    gap=[[imp("dc",v)-r["s"] for v in AB[r["gid"]]] for r in U]; S=np.array([[sum(t>1.5 for t in g),sum(-3<=t<=1.5 for t in g),sum(t<-3 for t in g)] for g in gap],float)
    X=np.array([r["f"] for r in U],float); D=X[:,7:10]; sp=X[:,6:7]; cnt=X[:,:4].sum(1)
    def cv(A):
        q=np.random.default_rng(3); a=[]
        for _ in range(20):
            i=q.permutation(n); tr,te=i[:n*7//10],i[n*7//10:]; p=A[te]@np.linalg.lstsq(A[tr],L[tr],rcond=None)[0]; e=np.round(p)-L[te]; a.append((np.mean(e==0)*100,np.mean(abs(e)<=1)*100,np.sqrt(np.mean((p-L[te])**2))))
        return "exact %.1f%% within1 %.1f%% rms %.3f"%tuple(np.mean(a,0))
    def show(A,lab,skip,all=True):
        q=np.random.default_rng(4); f=lambda i:np.linalg.lstsq(A[i],L[i],rcond=None)[0]; w=f(np.arange(n)); lo,hi=np.percentile([f(q.integers(0,n,n)) for _ in range(300)],[2.5,97.5],axis=0)
        for j in sorted(range(len(lab)),key=lambda j:-w[j+skip]) if not all else range(len(lab)):
            k=j+skip
            if all or lo[k]*hi[k]>0: print(f"  {lab[j]:30s} n={int((A[:,k]!=0).sum()):4d} {w[k]:+.2f} [{lo[k]:+.2f},{hi[k]:+.2f}]")
    B=np.c_[one,s]; print("creatures",n); print("numbers only       ",cv(B)); print("+ defences         ",cv(np.c_[B,D])); print("+ defences, spells ",cv(np.c_[B,D,sp])); F=np.c_[B,D,sp,S]; print("+ ability DCs      ",cv(F)); print("+ ability count    ",cv(np.c_[F,cnt]))
    w=np.linalg.lstsq(F,L,rcond=None)[0]; print("formula: const %.3f scale %.4f immunity %.3f resistance %.3f weakness %.3f spells %.3f strong DC %.3f in line %.3f weak DC %.3f"%tuple(w))
    show(np.c_[F,cnt],["each immunity","each resistance","each weakness","has spells","ability DC 1.5+ levels above","ability DC in line","ability DC 3+ levels below","one more ability"],2)
    print("single defences on 60+ creatures with a clear effect"); T=defaultdict(set)
    for i,r in enumerate(U):
        for a in r["d"]: T[a].add(i)
    K=[a for a in T if len(T[a])>=60]; Z=np.zeros((n,len(K)))
    for j,a in enumerate(K): Z[list(T[a]),j]=1
    show(np.c_[B,sp,S,Z],K,6,False)
