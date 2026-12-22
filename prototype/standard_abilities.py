# What is each standardized monster ability worth, and does it fade with level? Usage: python3 standard_abilities.py
# Two readings. "level": printed level, given the numbers. "numbers": how much lower the numbers sit at the same printed level.
# Noise in the numbers pushes the first up for abilities that get commoner with level; the second avoids that. Both share any bias from
# how designers pair abilities with good numbers, so agreement between them is not proof of cause.
import glob,json,os,re,numpy as np
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from ability_count import job as base
SAME={"attack of opportunity":"reactive strike","negative healing":"void healing"}   # renamed in the remaster
MORE={"grab","knockdown","push","improved grab","improved knockdown","improved push","greater darkvision","all-around vision","pack attack","swarm mind"}
def umas(o,out,maybe):   # out: linked to a standard ability. maybe: names to keep only if they turn out to be a standard ability somewhere
    if isinstance(o,dict):
        u=o.get("universal_monster_ability")
        if isinstance(u,dict) and u.get("name"): out.add(u["name"].lower().strip())
        if o.get("type")=="stat_block_section":
            for t in(o.get("name"),o.get("effect") if o.get("subtype")=="attack_damage" else None):   # Grab and Knockdown sit in a Strike's damage, as "Knockdown or Grab"
                if isinstance(t,str) and len(t)<80: maybe.update(re.sub(r"\s*\(.*?\)|\s+\d.*","",x).strip().lower() for x in re.split(r",| or | and | plus |;",t))
        for k,v in o.items():
            if k not in("universal_monster_ability","links","link"): umas(v,out,maybe)
    elif isinstance(o,list):
        for x in o: umas(x,out,maybe)
def job(p):
    r=base(p)
    if r is None: return None
    s=json.load(open(p))["stat_block"]; r["u"]=set(); r["m"]=set(); umas({k:v for k,v in s.items() if k not in("creature_type","name")},r["u"],r["m"])
    t=s["creature_type"]; r["t"]={str(x.get("name") if isinstance(x,dict) else x).lower() for x in t.get("traits",[])+t.get("creature_types",[])}; r["ed"]=json.load(open(p)).get("edition")=="remastered"; return r
def ols(A,y): return np.linalg.solve(A.T@A+1e-7*np.eye(A.shape[1]),A.T@y)
if __name__=="__main__":
    with ProcessPoolExecutor(4) as ex: R=[r for r in ex.map(job,sorted(glob.glob(os.path.expanduser("~/521Studios/pfsrd2-data/monsters/*/*.json"))),chunksize=100) if r]
    R.sort(key=lambda r:r["ed"])   # one entry per name; the remastered version wins
    known=set().union(*(r["u"] for r in R))|MORE
    for r in R: r["u"]={SAME.get(a,a) for a in r["u"]|(r["m"]&known)}
    U=list({r["name"]:r for r in R if abs(r["L"]-r["s"])<4}.values()); n=len(U); L=np.array([r["L"] for r in U],float); s=np.array([r["s"] for r in U]); X=np.array([r["f"] for r in U],float)
    def dummies(key,least):
        T=defaultdict(list)
        for i,r in enumerate(U):
            for a in r[key]: T[a].append(i)
        K=[a for a in T if least<=len(T[a])<=n-least]; Z=np.zeros((n,len(K)))
        for j,a in enumerate(K): Z[T[a],j]=1
        return K,Z
    KA,ZA=dummies("u",40); KT,ZT=dummies("t",25); D=np.c_[X[:,6:10],ZT]   # controls: spells, defences, traits
    lvd=np.array([L==a for a in np.unique(L)],float).T; one=np.ones((n,1)); cnt=X[:,:4].sum(1)
    print("creatures",n,"standard abilities on 40+ creatures",len(KA),"traits controlled",len(KT))
    fwd=lambda i,E:ols(np.c_[one,s,s**2,D,E][i],L[i])[3+D.shape[1]:]
    rev=lambda i,E:-ols(np.c_[lvd,D,E][i],s[i])[lvd.shape[1]+D.shape[1]:]
    q=np.random.default_rng(5); boots=[q.integers(0,n,n) for _ in range(300)]
    def both(E): 
        o=[]
        for f in(fwd,rev): B=np.array([f(i,E) for i in boots]); w=f(np.arange(n),E); o.append((w,2.6*B.std(0)))   # 99% interval: many abilities are tested at once
        return o
    F,V=both(ZA); word=lambda w,e:"+" if w-e>0 else "-" if w+e<0 else "."
    print(f"{'ability':26s}    n  levels   from level        from numbers     verdict")
    for j in np.argsort(-(F[0]+V[0])):
        l=L[ZA[:,j]>0]; a,b=word(F[0][j],F[1][j]),word(V[0][j],V[1][j]); v="raises" if a==b=="+" else "lowers" if a==b=="-" else "conflict" if {a,b}=={"+","-"} else "unclear"
        print(f"{KA[j]:26s} {len(l):4d} {np.percentile(l,25):3.0f}-{np.percentile(l,75):<3.0f} {F[0][j]:+.2f} ±{F[1][j]:.2f}     {V[0][j]:+.2f} ±{V[1][j]:.2f}      {v}")
    # does the worth fade? effect at level 1 and level 15, and whether the change is real
    print("\nfading with level: worth at level 1, at level 15, change per 10 levels"); 
    def fade(lab,x):
        rest=ZA if x is cnt else np.delete(ZA,KA.index(lab),1); o=[]
        for f,b in((fwd,s),(rev,L)):
            E=np.c_[rest,x,x*(b-1)/14]; g=lambda i:f(i,E)[-2:]; w=g(np.arange(n)); B=np.array([g(i) for i in boots[:100]]); d=w[1]/1.4; o.append(f"L1 {w[0]:+.3f} L15 {w[0]+w[1]:+.3f} change {d:+.3f} ±{2.6*B[:,1].std()/1.4:.3f}{' *' if abs(w[1])>2.6*B[:,1].std() else ''}")
        print(f"  {lab:24s} from level: {o[0]:58s} from numbers: {o[1]}")
    fade("number of abilities",cnt)
    for j in [KA.index(a) for a in("darkvision","scent","grab","reactive strike","frightful presence","sneak attack","regeneration")]: fade(KA[j],ZA[:,j])
    print("\none more ability, by level band (99%)")
    for lo,hi in((-1,4),(5,10),(11,25)):
        C=np.c_[ZT,X[:,6:10]]; o=[]
        for v,f in((s,lambda i:ols(np.c_[one,s,C,cnt][i],L[i])[-1]),(L,lambda i:-ols(np.c_[lvd,C,cnt][i],s[i])[-1])):
            m=np.where((v>=lo-.5)&(v<hi+.5))[0]; o.append("%+.3f [%+.3f,%+.3f]"%(f(m),*np.percentile([f(q.choice(m,len(m))) for _ in range(300)],[.5,99.5])))
        print(f"  levels {lo}..{hi}: from level {o[0]}   from numbers {o[1]}")
    print("\naccuracy, held out")
    g=np.random.default_rng(3); a=[]; A=np.c_[one,s,s**2,X[:,6:10]]
    for _ in range(20): i=g.permutation(n); tr,te=i[:n*7//10],i[n*7//10:]; a.append(np.mean(np.round(A[te]@ols(A[tr],L[tr]))==L[te])*100)
    print("  numbers, defences, no traits exact %.1f%%"%np.mean(a))
    for lab,E in(("numbers, defences, traits",np.zeros((n,0))),("+ standard abilities",ZA),("+ and fading",np.c_[ZA,ZA*(s[:,None]-1)/14]),("+ count and fading only",np.c_[cnt,cnt*s])):
        A=np.c_[one,s,s**2,D,E]; g=np.random.default_rng(3); a=[]
        for _ in range(20):
            i=g.permutation(n); tr,te=i[:n*7//10],i[n*7//10:]; p=A[te]@ols(A[tr],L[tr]); e=np.round(p)-L[te]; a.append((np.mean(e==0)*100,np.mean(abs(e)<=1)*100,np.sqrt(np.mean((p-L[te])**2))))
        print(f"  {lab:28s} exact %.1f%% within1 %.1f%% rms %.3f"%tuple(np.mean(a,0)))
