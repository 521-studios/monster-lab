# Count abilities' own DCs and damage in the level formula, then price each ability by removing it.
# Usage: python3 ability_worth.py [snapshot.db]   (take one: sqlite3 -readonly ~/.pfsrd2/enrichment.db ".backup copy.db")
import glob,json,os,re,sqlite3,sys,numpy as np
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from lvl import load,imp,avg,table,LV
from abilities import W
AD=table("AREA DAMAGE"); mean=lambda s:int(re.search(r"\((\d+)\)",s)[1])
ACOL=[np.array([mean(AD[int(L)][c]) for L in LV],float) for c in(0,1)]   # unlimited, limited use
def area_level(v,limited):
    y=ACOL[limited]+LV*1e-6
    if v<=y[0]: return -1+(v-y[0])/max(y[1]-y[0],1)
    if v>=y[-1]: return min(24+(v-y[-1])/(y[-1]-y[-2]),26)  # past the table, stop rather than extrapolate
    return float(np.interp(v,y,LV))
def find(o,key,out):
    if isinstance(o,dict):
        for a,b in o.items():
            if a==key: out.append(b)
            if a!="universal_monster_ability": find(b,key,out)
    elif isinstance(o,list):
        for x in o: find(x,key,out)
    return out
LIMIT=re.compile(r"(can.t|cannot) (use|do) .{0,80}again (for|until)|\bper (day|hour|minute|\d+ minutes|week|year)|(once )?every \d|recharge|\d rounds|\bdies\b|(reduced|drops?) to 0|destroyed",re.I)
def read(e):  # one ability -> (dc or None, best damage level or None)
    j=json.loads(e); dc=[x for x in find(j,"dc",[]) if isinstance(x,int) and 5<x<60]
    f=[avg(d["formula"]) for l in find(j,"damage",[]) for d in(l if isinstance(l,list) else [l])
       if isinstance(d,dict) and isinstance(d.get("formula"),str) and not d.get("persistent") and "d" in d["formula"]]
    # limited use: a recharge, a daily/hourly cap, or a death burst; "once per round" is still every turn
    lim=bool(LIMIT.search(" ".join(str(j.get(k,"")) for k in("frequency","text","effect","trigger"))))
    return (max(dc) if dc else None, area_level(max(f),lim) if f else None)
def job(p):
    r=load(p)
    if "err" in r: return None
    r["gid"]=json.load(open(p))["game-id"]; return r
def score(r,ab,mode="dc+dm half"):   # ab: list of (dc,damage level)
    x={k:imp(k,r[k]) for k in W if r[k] is not None}
    if "dc" in mode:
        d=[a[0] for a in ab if a[0]]+([r["dc"]] if r["dc"] else [])
        if d: x["dc"]=imp("dc",max(d))
    if "dm" in mode:
        d=[a[1] for a in ab if a[1] is not None]+([x["dm"]] if "dm" in x else [])
        if d:
            best=max(d); x["dm"]=best if "max" in mode or "dm" not in x else x["dm"]+max(0,best-x["dm"])*.5
    return sum(W[k]*x[k] for k in x)/sum(W[k] for k in x)
if __name__=="__main__":
    assert abs(area_level(ACOL[0][11],0)-10)<.01 and read('{"saving_throw":[{"dc":20}]}')==(20,None)
    for t,l in(("once every 1d4 rounds",1),("When it dies, it bursts",1),("DC 20",0)): assert bool(LIMIT.search(t))==bool(l),t
    db=sys.argv[1] if len(sys.argv)>1 else os.path.expanduser("~/.pfsrd2/enrichment.db")
    c=sqlite3.connect(f"file:{db}?mode=ro",uri=True); AB=defaultdict(dict)
    for g,s,n,e in c.execute("select creature_game_id,slot,name,enriched_json from ability_usage_enrichment where stale=0"):
        AB[g][s]=(n,read(e) if e else (None,None))
    with ProcessPoolExecutor(4) as ex: R=[r for r in ex.map(job,glob.glob(os.path.expanduser("~/521Studios/pfsrd2-data/monsters/*/*.json")),chunksize=100) if r]
    U=[r for r in {(r["name"],r["L"],r["ac"],r["hp"]):r for r in R}.values() if r["gid"] in AB]
    y=np.array([r["L"] for r in U],float); rng=np.random.default_rng(1); ix=rng.permutation(len(U)); tr,te=np.split(ix,[len(U)*7//10])
    has=np.array([any(a[1]!=(None,None) for a in AB[r["gid"]].values()) for r in U]); P={}
    print("creatures",len(U),"with a priced ability",has.sum())
    for m in("none","dc","dm max","dm half","dc+dm half"):
        s=np.array([score(r,[a[1] for a in AB[r["gid"]].values()],m) for r in U]); k=np.mean(y[tr]-s[tr]); p=s+k; P[m]=p
        for lab,i in(("held out",te),("  of those, with a priced ability",te[has[te]])):
            e=np.round(p[i])-y[i]; print(f"{m:10s} {lab}: const {k:+.2f} exact {np.mean(e==0):.1%} within1 {np.mean(abs(e)<=1):.1%} rms {np.sqrt(np.mean((p[i]-y[i])**2)):.3f}")
    # price of each ability: score with it minus score without it, on the creature that has it
    w=defaultdict(list)
    for r in U:
        A=AB[r["gid"]]; full=score(r,[a[1] for a in A.values()])
        for s,(n,v) in A.items():
            if v!=(None,None): w[re.sub(r"\s*\(.*|\s+\d+.*","",n).strip().lower()].append((full-score(r,[a[1] for t,a in A.items() if t!=s]),r["L"]))
    z=np.array([v[0] for x in w.values() for v in x]); print("priced uses",len(z),"names",len(w),"zero",f"{np.mean(abs(z)<.005):.0%}","above .25",f"{np.mean(z>.25):.0%}","above .5",f"{np.mean(z>.5):.0%}","max",z.max().round(2),"negative",f"{np.mean(z<-.005):.0%}")
    for n in sorted(w,key=lambda n:-len(w[n]))[:22]:
        a=np.array(w[n]); print(f"  {n:24s} n={len(a):4d} levels {np.percentile(a[:,1],25):.0f}-{np.percentile(a[:,1],75):.0f} worth median {np.median(a[:,0]):+.2f} 90th {np.percentile(a[:,0],90):+.2f}")
    for n in("Gelatinous Cube","Desert Giant","Soulbound Doll","Ancient Red Dragon"):
        for r in[i for i,r in enumerate(U) if r["name"]==n]: print(n,U[r]["ed"],"book",y[r],{m:P[m][r].round(2) for m in P})
