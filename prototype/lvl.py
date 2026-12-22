import json,glob,re,os,random,sys
import numpy as np
from concurrent.futures import ProcessPoolExecutor
MD=open(os.path.expanduser("~/pfsrd2-corpus-data/full/PZO12002/PZO12002.md")).read().split("\n")[5228:6158]
def table(title):
    i=next(k for k,l in enumerate(MD) if l.strip().upper()=="### "+title); out={}
    for l in MD[i+1:]:
        c=[x.strip().replace("–","-") for x in l.strip().strip("|").split("|")]
        if l.startswith("|") and re.fullmatch(r"-?\d+",c[0]):
            L=int(c[0])
            if L in out: break
            out[L]=c[1:]
            if L==24: break
    assert len(out)==26,(title,len(out)); return out
num=lambda s:np.mean([int(x) for x in re.findall(r"\d+",s)])
T={"ac":(table("ARMOR CLASS"),1,num),"hp":(table("HIT POINTS"),1,num),"sv":(table("SAVING THROWS"),2,num),"per":(table("PERCEPTION"),2,num),
"at":(table("STRIKE ATTACK BONUS"),1,num),"dm":(table("STRIKE DAMAGE"),1,lambda s:int(re.search(r"\((\d+)\)",s)[1])),"dc":(table("SPELL DC AND SPELL ATTACK MODIFIER"),2,num)}
LV=np.arange(-1,25); COL={k:np.array([f(t[int(L)][c]) for L in LV],float) for k,(t,c,f) in T.items()}
def imp(k,v):  # level at which v is the reference rating, extrapolated at the ends
    y=COL[k]+LV*1e-6
    if v<y[0]: return LV[0]+(v-y[0])/max(y[1]-y[0],1)
    if v>y[-1]: return LV[-1]+(v-y[-1])/(y[-1]-y[-2])
    return float(np.interp(v,y,LV))
def avg(f): 
    t=0
    for s,n,d in re.findall(r"([+-]?)\s*(\d+)(?:d(\d+))?",f.replace("–","-").replace("−","-")):
        t+=(-1 if s=="-" else 1)*(int(n)*(int(d)+1)/2 if d else int(n))
    return t
def load(p):
    try:
        d=json.load(open(p)); s=d["stat_block"]; D=s["defense"]
        r={"p":p,"name":d["name"],"L":s["creature_type"]["level"],"ed":d.get("edition"),"ac":D["ac"]["value"],"hp":sum(h["hp"] for h in D["hitpoints"][:1]),
           "sv":np.mean([D["saves"][k]["value"] for k in("fort","ref","will")]),"per":s["senses"]["perception"]["value"]}
        at=[];dm=[];dc=[]
        for a in s["offense"].get("offensive_actions",[]):
            if "attack" in a:
                x=a["attack"]; b=x.get("bonus",{}).get("bonuses")
                if b: at.append(b[0])
                m=sum(avg(q["formula"]) for q in x.get("damage",[]) if q.get("formula") and not q.get("persistent"))
                if m: dm.append(m)
            if "spells" in a:
                v=a["spells"].get("saving_throw",{}).get("dc")
                if v: dc.append(v)
        r["at"]=max(at) if at else None; r["dm"]=max(dm) if dm else None; r["dc"]=max(dc) if dc else None
        r["con"]=s["statistics"].get("con"); return r
    except Exception as e: return {"p":p,"err":type(e).__name__+str(e)[:40]}
if __name__=="__main__":
    fs=glob.glob("/home/devon/521Studios/pfsrd2-data/monsters/*/*.json")
    with ProcessPoolExecutor(4) as e: R=list(e.map(load,fs,chunksize=100))
    bad=[r for r in R if "err" in r]; ok=[r for r in R if "err" not in r]
    seen=set(); U=[]
    for r in ok:
        k=(r["name"],r["L"],r["ac"],r["hp"])
        if k not in seen: seen.add(k); U.append(r)
    print("files",len(fs),"unreadable",len(bad),"unique",len(U)); print([b["err"] for b in bad][:4])
    def X(r,el=0,hpx=0):
        g=lambda k,b:imp(k,r[k]+b) if r[k] is not None else None
        hb=(10 if r["L"]<=1 else 15 if r["L"]<=4 else 20 if r["L"]<=19 else 30) if el else 0
        return dict(ac=g("ac",2*el),hp=g("hp",hb),sv=g("sv",2*el),per=g("per",2*el),at=g("at",2*el),dm=g("dm",2*el),dc=g("dc",2*el))
    K=["ac","hp","sv","per","at","dm","dc"]
    def row(x): # missing offence falls back to the average of the present stats
        m=np.mean([x[k] for k in K if x[k] is not None]); return [x[k] if x[k] is not None else m for k in K]+[1]
    A=np.array([row(X(r)) for r in U]); y=np.array([r["L"] for r in U],float)
    random.seed(1); idx=list(range(len(U))); random.shuffle(idx); c=len(idx)*7//10; tr,te=idx[:c],idx[c:]
    w=np.linalg.lstsq(A[tr],y[tr],rcond=None)[0]
    def rep(n,pred,yy):
        e=np.round(pred)-yy; print(f"{n}: exact {np.mean(e==0):.0%}  within1 {np.mean(abs(e)<=1):.0%}  within2 {np.mean(abs(e)<=2):.0%}  worst {int(abs(e).max())}")
    rep("plain average of implied levels (held out)",A[te][:,:7].mean(1),y[te]); rep("weighted (held out)",A[te]@w,y[te])
    print("weights",dict(zip(K+["const"],w.round(2))))
    for k in range(7):
        v=np.array([X(r)[K[k]] if X(r)[K[k]] is not None else np.nan for r in U]); m=~np.isnan(v); print("  alone",K[k],f"n={m.sum()} within1 {np.mean(abs(np.round(v[m])-y[m])<=1):.0%}")
    p=A@w; E=np.array([row(X(r,1)) for r in U])@w; d=E-p; print("elite raises the calculated level by",d.mean().round(2),"sd",d.std().round(2),"; 5th/95th",np.percentile(d,[5,95]).round(2))
    for lo,hi in((-1,1),(2,7),(8,14),(15,25)):
        m=[i for i in te if lo<=y[i]<=hi]; rep(f"  levels {lo}..{hi} n={len(m)}",A[m]@w,y[m]); 
    o=np.argsort(-abs(p-y))[:12]; print("worst:",[(U[i]["name"],int(y[i]),round(p[i],1)) for i in o])
    q=[i for i,r in enumerate(U) if r["name"]=="Soulbound Doll"]; print("doll",[(U[i]["ed"],y[i],p[i].round(2),E[i].round(2)) for i in q])
    print("HP share of a level: +1 level of HP moves the result by",w[1].round(2)); mx=max((r["con"] or 0)*0+ r["L"]/max(np.interp(r["L"],LV[:-1],np.diff(COL["hp"])),1)*w[1] for r in U); print("max feedback of +1 Con through HP:",round(mx,3),"levels")
