# Build "how many abilities" and "how strong" charts by level, in the style of the GM Core tables, from published creatures.
# Usage: python3 ability_charts.py snapshot.db [out.json]
import glob,json,os,re,sqlite3,sys,numpy as np
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from lvl import LV,avg
from ability_count import job
from ability_worth import find,LIMIT
COLS=["Extreme","High","Moderate","Low"]; TOP=[95,80,50,15]   # percentiles of published creatures: extreme = top 5%, high = top 20%, moderate = half, low = bottom 15%
def rising(y):  # smallest change that never falls as level rises (pool adjacent violators)
    o=[]
    for v in y:
        o.append([v,1])
        while len(o)>1 and o[-2][0]>o[-1][0]: b,a=o.pop(),o.pop(); o.append([(a[0]*a[1]+b[0]*b[1])/(a[1]+b[1]),a[1]+b[1]])
    return np.array([v for v,k in o for _ in range(k)])
def chart(L,v,win=2):  # nearby levels are pooled, because single levels are thin
    L,v=np.array(L),np.array(v,float); out=[]
    for a in LV:
        w=win
        while (abs(L-a)<=w).sum()<40: w+=1
        out.append(np.percentile(v[abs(L-a)<=w]-0,TOP))
    return np.array([rising(c) for c in np.array(out).T]).T
def rate(v,row): return "extreme" if v>=row[0] else "strong" if v>=row[1] else "weak" if v<=row[3] else "usual"
if __name__=="__main__":
    assert list(rising([1,3,2,4]))==[1,2.5,2.5,4]
    c=sqlite3.connect(f"file:{sys.argv[1]}?mode=ro",uri=True); out={"levels":LV.tolist(),"cols":COLS}
    with ProcessPoolExecutor(4) as e: R=[r for r in e.map(job,glob.glob(os.path.expanduser("~/521Studios/pfsrd2-data/monsters/*/*.json")),chunksize=100) if r]
    U=[r for r in {(r["name"],r["L"],r["ac"],r["hp"]):r for r in R}.values() if abs(r["L"]-r["s"])<4 and -1<=r["L"]<=24]; L=[r["L"] for r in U]
    kinds={"all":slice(0,4),"offensive":slice(0,1),"automatic":slice(1,2),"reactive":slice(2,3)}
    for k,sl in kinds.items(): out["count "+k]=chart(L,[sum(r["f"][sl]) for r in U]).round(1).tolist()
    print("creatures",len(U)); print("level  abilities E/H/M/L   n"); [print(f"{a:4d}  ",out["count all"][i],sum(x==a for x in L)) for i,a in enumerate(LV)]
    # strength: every ability with a DC or damage; one entry per name and creature
    D={}; ids={r["gid"]:r["name"] for r in U}; seen=set()
    for n,g,l,e in c.execute("select e.name,e.creature_game_id,u.level,coalesce(e.enriched_json,e.raw_json) from ability_usage_enrichment e join (select creature_game_id,max(level) level from ability_usage group by 1) u using(creature_game_id) where e.stale=0"):
        if g not in ids or n.lower().startswith("change shape"): continue   # reprints are out of U; Change Shape lists another form's Strikes
        j=json.loads(e); dc=[x for x in find(j,"dc",[]) if isinstance(x,int) and 5<x<60]
        f=[avg(d["formula"]) for q in find(j,"damage",[]) for d in(q if isinstance(q,list) else [q]) if isinstance(d,dict) and isinstance(d.get("formula"),str) and "d" in d["formula"] and not d.get("persistent")]
        lim=bool(LIMIT.search(" ".join(str(j.get(k,"")) for k in("frequency","text","effect","trigger")))); area=bool(j.get("area"))
        txt=" ".join(str(j.get(k,"")) for k in("text","effect"))
        if re.search(r"flat check",txt) and not j.get("saving_throw"): dc=[]   # a flat check's DC says nothing about strength
        if n.lower().startswith("steady spellcasting"): dc=[]
        add=False
        if f and not dc and not area:   # no save and no area: either extra damage on a Strike, or something the chart shouldn't hold (a vulnerability, a link, thorns)
            add=bool(re.search(r"\b(extra|additional|bonus)\b",txt)) or n.lower().startswith(("sneak attack","pack attack"))
            if re.search(r"vulnerab|aversion|link|dependen|susceptib",n,re.I) or (not add and not j.get("action_type")): f=[]
        key=(re.sub(r"\s*\(.*|\s+\d+.*","",n).strip().lower(),ids[g],l)   # legacy and remastered copies of a creature count once
        if (dc or f) and key not in seen: seen.add(key); D[(re.sub(r"\s*\(.*|\s+\d+.*","",n).strip().lower(),g)]=(l,max(dc) if dc else None,max(f) if f else None,"added" if add else "limited" if lim else "turn",area)
    print("rateable uses",len(D),"with DC",sum(v[1] is not None for v in D.values()),"with damage",sum(v[2] is not None for v in D.values()))
    P={"dc":lambda v:v[1],"damage, limited use":lambda v:v[2] if v[3]=="limited" else None,"damage, every turn":lambda v:v[2] if v[3]=="turn" else None,"damage added to a Strike":lambda v:v[2] if v[3]=="added" else None}
    ch={k:chart(*zip(*[(v[0],f(v)) for v in D.values() if f(v) is not None])) for k,f in P.items()}
    for k in ch: out[k]=ch[k].round(0).tolist(); print(k,"n",sum(P[k](v) is not None for v in D.values()),{int(a):ch[k][a+1].round(0).tolist() for a in(1,5,10,15,20)})
    # rate each use, then each recurring ability: how far it sits from the usual for its level, in chart steps
    by=defaultdict(list)
    for (n,g),v in D.items():
        for k,f in P.items():
            if f(v) is not None:
                row=ch[k][v[0]+1]; by[n,k].append((v[0],f(v),(f(v)-row[2])/max(row[1]-row[2] if f(v)>row[2] else row[2]-row[3],1),rate(f(v),row)))
    big={k:v for k,v in by.items() if len(v)>=10}; print("ability/number pairs on 10+ creatures",len(big),"abilities",len({k[0] for k in big}))
    z=[np.array([x[2] for x in v]) for v in big.values()]; allz=np.concatenate(z); wi=np.sqrt(np.average([q.var() for q in z],weights=[len(q) for q in z]))
    print("spread between abilities vs within one ability: total sd %.2f within %.2f"%(allz.std(),wi)); out["abilities"]=[]
    for (n,k),v in sorted(big.items(),key=lambda t:-np.median([x[2] for x in t[1]])):
        a=np.array([x[2] for x in v]); med=np.median(a); se=1.25*a.std(ddof=1)/np.sqrt(len(a)); tag="strong" if med-2*se>0.3 else "weak" if med+2*se<-0.3 else "usual"
        out["abilities"].append(dict(name=n,number=k,n=len(v),levels=[int(min(x[0] for x in v)),int(max(x[0] for x in v))],steps=round(float(med),2),se=round(float(se),2),rating=tag))
        # its own chart: the usual value for the level, shifted (DC) or scaled (damage) by how this ability runs
        lo,hi=out["abilities"][-1]["levels"]; m=ch[k][:,2]; q=np.percentile([x[1]-m[x[0]+1] if k=="dc" else x[1]/max(m[x[0]+1],1) for x in v],TOP)
        out["abilities"][-1]["chart"]={int(l):[int(round(t)) for t in ((m[l+1]+q) if k=="dc" else m[l+1]*q)] for l in range(lo,hi+1)}
        print(f"  {n:22s} {k:20s} n={len(v):4d} levels {min(x[0] for x in v):2d}..{max(x[0] for x in v):2d}  {med:+.2f} ±{2*se:.2f} {tag}")
    if len(sys.argv)>2: json.dump(out,open(sys.argv[2],"w"))
