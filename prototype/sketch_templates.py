# Fill the template block of docs/sketch.html: what each creature template does to each sketch creature. Usage: python3 sketch_templates.py OUT_DIR... (see bake_templates/main.go)
import glob,json,os,re,sys,tempfile
sys.argv,DIRS=[sys.argv[0],os.path.expanduser("~/.cache/monster-lab/charts.json")],sys.argv[1:]
from sketch_data import C,creature,B
H=os.path.expanduser("~/521Studios/pfsrd2-data/")
FILES=["soulbound_doll","dire_wolf","ogre_warrior","forest_troll","vordine","manticore","chimera","young_horned_dragon","hydra","globetrotting_scholar"]
# the data API session listed these as only partly encoded (2026-12-22)
PART={"mutant_cryptids","primeval_cryptid","rumored_cryptid","mythic_ambusher","mythic_brute","mythic_caster","mythic_striker","zombie","ghost","phantom","herexen","twinned","ghoul","mummy","shadow","skeleton","undead","vampire","wight"}
pool=[]
def ids(st): return [f"{s['n']} {i+1}" if [q["n"] for q in st].index(s["n"])<i else s["n"] for i,s in enumerate(st)]
def ops(a,b):
    o={"n":{},"p":[],"c":[]}
    A={k:b["at"][k]-a["at"][k] for k in a["at"] if a["at"][k]!=b["at"][k]}
    if A: o["a"]=A
    nt={k:v for k,v in b.get("notes",{}).items() if a.get("notes",{}).get(k)!=v}
    if nt: o["nt"]=nt
    def d(k,x,y):
        if x!=y: o["n"][k]=y-x
    for k in("per","ac","fort","ref","will","hp"): d(k,a[k],b[k])
    for g in("tr","imm","res","weak","sk"):
        x,y=dict(map(tuple,a[g])),dict(map(tuple,b[g])); o["c"]+=[[g,k] for k in x if k not in y]
        for k,v in y.items():
            if g=="sk" and k in x: d("sk:"+k,x[k],v)
            elif k not in x or x[k]!=v: o["p"].append([g,k,v])
    for g in("sen","lang","spd","gear"): x,y=a.get(g,[]),b.get(g,[]); o["c"]+=[[g,k] for k in x if k not in y]; o["p"]+=[[g,k] for k in y if k not in x]
    x,y=dict(zip(ids(a["st"]),a["st"])),dict(zip(ids(b["st"]),b["st"])); o["c"]+=[["st",k] for k in x if k not in y]
    for k,v in y.items():
        if k not in x: o.setdefault("st",[]).append(dict(v,id=k)); continue
        u=x[k]; d("at:"+k,u["b"],v["b"]); d("dm:"+k,u["m"],v["m"]); o["c"]+=[["tg:"+k,t] for t in u["tr"] if t not in v["tr"]]; o["p"]+=[["tg:"+k,t] for t in v["tr"] if t not in u["tr"]]
        q={f:v[f] for f in("d","ty","ex","xa") if u[f]!=v[f]}
        if q: o.setdefault("sx",{})[k]=q
    x,y={q["n"]:q for q in a["ab"]},{q["n"]:q for q in b["ab"]}; o["ax"]=[k for k in x if k not in y]
    for k,v in y.items():
        if k in x:
            if x[k].get("dc") and v.get("dc"): d("ab:"+k,x[k]["dc"],v["dc"])
            continue
        if v not in pool: pool.append(v)
        o.setdefault("ab",[]).append(pool.index(v))
    for i,s in enumerate(b["sp"]):
        if i<len(a["sp"]):
            u=a["sp"][i]
            if u["dc"] and s["dc"]: d("sd:"+u["n"],u["dc"],s["dc"])
            o["c"]+=[["spl",l[1]] for l in u["l"] if l not in s["l"]]; o["p"]+=[["spl",l[1],l[0]] for l in s["l"] if l not in u["l"]]
        else: o.setdefault("sp",[]).append(s)
    if b["L"]!=a["L"]: o["L"]=b["L"]-a["L"]
    return {k:v for k,v in o.items() if v}
NEWER={os.path.basename(f).split("__")[1] for D in DIRS for f in glob.glob(D+"/*.json") if not os.path.basename(f).startswith(("bestiary","shadows","pathfinder_172","pathfinder_189"))}-{"elite","weak"}
OLD=("bestiary","shadows","pathfinder_172","pathfinder_189")
NEWER={os.path.basename(f).split("__")[1] for D in DIRS for f in glob.glob(D+"/*.json") if not os.path.basename(f).startswith(OLD)}-{"elite","weak"}
T={}
for D in DIRS:
    for f in sorted(glob.glob(D+"/*.json")):
        src,t,c=os.path.basename(f)[:-5].split("__")
        if t in("elite","weak"): continue
        if (src.startswith(("bestiary","shadows","pathfinder_172","pathfinder_189")) and (t in NEWER)): continue   # a later printing is in the list
        if src.startswith(OLD) and t in NEWER: continue   # a later printing is in the list
        j=json.load(open(f))
        with tempfile.NamedTemporaryFile("w",suffix=".json") as h: json.dump(j["creature"],h); h.flush(); y=creature(h.name)
        i=FILES.index(c); q=[re.sub(r"^\W+","",s["selection"].get("description","")).split("\n")[0][:140] for s in j["selections"] or []]
        o=ops(C[i],y)
        if q: o["q"]=q
        e=T.setdefault((src,t),{"n":t.replace("_"," ").title(),"s":src.replace("_"," ").title().replace(" Of "," of ").replace(" The "," the "),"by":[None]*len(C),**({"w":1} if t in PART else {})}); e["by"][i]=o
T=[t for t in T.values() if any(set(o or {})-{"q"} for o in t["by"])]
data=json.dumps({"t":T,"ab":pool},separators=(",",":"),ensure_ascii=False).replace("</","<\\/")
p=os.path.join(os.path.dirname(os.path.abspath(__file__)),"../docs/sketch.html"); s=open(p).read(); s,n=re.subn(r"/\*TPL\*/.*?/\*TPLEND\*/",lambda m:"/*TPL*/"+data+"/*TPLEND*/",s,flags=re.S); assert n==1; open(p,"w").write(s)
print(len(data),"bytes;",len(T),"templates;",len(pool),"abilities;",sorted(t["n"] for t in T))
