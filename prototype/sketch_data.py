# Fill the data block of docs/sketch.html: by-level tables, a few published creatures, an ability catalog. Usage: python3 sketch_data.py charts.json
import glob,html,json,os,re,sys
from lvl import table,num,COL,LV,avg
B=os.path.expanduser("~/521Studios/pfsrd2-data/monsters/"); ch=json.load(open(sys.argv[1]))
low=lambda s:min(int(x) for x in re.findall(r"\d+",s)); mean=lambda s:int(re.search(r"\((\d+)\)",s)[1])
def cols(t,ix,f): T=table(t); return [[f(T[int(L)][i]) for i in ix] for L in LV]
R={"ac":cols("ARMOR CLASS",range(4),num),"hp":cols("HIT POINTS",range(3),low),"sv":cols("SAVING THROWS",range(5),num),"per":cols("PERCEPTION",range(5),num),
 "sk":cols("SKILLS",range(4),low),"at":cols("STRIKE ATTACK BONUS",range(4),num),"dm":cols("STRIKE DAMAGE",range(4),mean),"dc":cols("SPELL DC AND SPELL ATTACK MODIFIER",(0,2,4),num),
 "ab":[[round(x) for x in r] for r in ch["dc"]],"n":[[round(x) for x in r] for r in ch["count all"]]}
ACT={"One Action":"1","Two Actions":"2","Three Actions":"3","Reaction":"r","Free Action":"f","One to Three Actions":"1–3","One or Two Actions":"1–2","Two or Three Actions":"2–3"}
def clean(s): s=re.sub(r"\[([^\]]*)\]\([^)]*\)",r"\1",html.unescape(re.sub(r"<[^>]+>"," ",s or ""))); return re.sub(r"\s+([.,;)])",r"\1",re.sub(r"\s+"," ",s.replace("*",""))).strip()
def ability(a,k):
    dc=next((x["dc"] for x in a.get("saving_throw",[]) if isinstance(x,dict) and isinstance(x.get("dc"),int)),None) if isinstance(a.get("saving_throw"),list) else None
    t=" ".join(f"{l} {clean(a[f])}"+("" if clean(a[f]).endswith(".") else ".") for f,l in(("frequency","Frequency"),("requirement","Requirements"),("trigger","Trigger")) if isinstance(a.get(f),str))
    b=clean(a.get("text") or a.get("effect") or ""); t=(t+(" Effect " if t and b else "")+b).strip()
    if dc and f"DC {dc}" in t: t=t.replace(f"DC {dc}","{DC}")
    elif dc: t=("{DC} "+t).strip()
    return {"n":a["name"],"k":k,"a":ACT.get((a.get("action_type") or {}).get("name"),""),"t":t,**({"dc":dc} if dc else {})}
def abilities(s):
    D,O=s["defense"],s["offense"]; out=[ability(a,"int") for a in s.get("interaction_abilities",[])]
    out+=[ability(a,"auto") for a in D.get("automatic_abilities",[])+[a for p in D["hitpoints"] for a in p.get("automatic_abilities",[])]]+[ability(a,"react") for a in D.get("reactive_abilities",[])]
    out+=[ability(a["ability"],"off") for a in O.get("offensive_actions",[]) if a.get("offensive_action_type")=="ability"]
    return [a for a in out if a["t"] or not any(b["t"] and b["n"].lower()==a["n"].lower() for b in out)]   # an HP pool can list just the name of an ability described elsewhere
def creature(p):
    j=json.load(open(p)); s=j["stat_block"]; D,O,st,ct=s["defense"],s["offense"],s["statistics"],s["creature_type"]; h=D["hitpoints"][0]
    pr=lambda k,h=h:[[x["name"],x.get("value")] for x in h.get(k,[])]
    # what the book prints in brackets after a value, by the key the sketch uses for that value
    N={}; mods=lambda k,o:N.update({k:", ".join(m["name"].strip("()") for m in o["modifiers"])}) if o.get("modifiers") else None
    mods("per",s["senses"]["perception"]); mods("ac",D["ac"]); mods("saves",D["saves"]); mods("spds",O["speed"]); mods("langs",st.get("languages") or {})
    for x in("fort","ref","will"): mods(x,D["saves"][x])
    for g,l in(("sk",st.get("skills",[])),("sen",s["senses"].get("special_senses",[])),("spd",O["speed"]["movement"]),("lang",(st.get("languages") or {}).get("languages",[])),("imm",h.get("immunities",[])),("res",h.get("resistances",[])),("weak",h.get("weaknesses",[]))):
        for x in l:
            mods(f"{g}:{x['name']}",x)
            if g=="sen" and x.get("range"): N["sen:"+x["name"]]=", ".join(filter(None,[N.get("sen:"+x["name"]),x["range"].get("text","").strip("() ")]))
    if h.get("name"): N["hp"]=h["name"]
    more={"notes":N,"hard":h.get("hardness"),"gear":[g["name"]+(" ("+", ".join(m["name"].strip("()") for m in g["modifiers"])+")" if g.get("modifiers") else "") for g in s.get("gear",[])],
     "pool":[{"n":p.get("name") or f"part {i+2}","hp":p["hp"],"imm":pr("immunities",p),"res":pr("resistances",p),"weak":pr("weaknesses",p)} for i,p in enumerate(D["hitpoints"][1:])]}
    c={"n":j["name"],"L":ct["level"],"src":(j["sources"][0].get("name") or "Monster Core"),"tr":[[t["name"],"size" if "size" in t.get("classes",[]) else "rar" if t["name"] in("Uncommon","Rare","Unique") else ""] for t in ct.get("traits",[])],
     "at":{k:st[k] for k in("str","dex","con","int","wis","cha")},"per":s["senses"]["perception"]["value"],"sen":[x["name"] for x in s["senses"].get("special_senses",[])],
     "lang":[l["name"] for l in (st.get("languages") or {}).get("languages",[])],"sk":[[x["name"],x["value"]] for x in st.get("skills",[]) if "value" in x],"ac":D["ac"]["value"],
     "fort":D["saves"]["fort"]["value"],"ref":D["saves"]["ref"]["value"],"will":D["saves"]["will"]["value"],"hp":h["hp"],"imm":pr("immunities"),"res":pr("resistances"),"weak":pr("weaknesses"),"spd":[m["name"] for m in O["speed"]["movement"]],"st":[],"sp":[],"ab":abilities(s),**{k:v for k,v in more.items() if v}}
    for a in O.get("offensive_actions",[]):
        if "attack" in a and a["attack"].get("bonus"):
            x=a["attack"]; ds=[d for d in x.get("damage",[]) if d.get("formula")]; m=re.fullmatch(r"(\d+d\d+)(?:([+-])(\d+))?",ds[0]["formula"].replace("–","-").replace("−","-")) if ds else None
            if not m: continue
            tr=[(t["name"]+" "+str(t["value"])) if t.get("value") else t["name"] for t in x.get("traits",[])]
            c["st"].append({"n":x.get("weapon") or "strike","r":x.get("attack_type")=="ranged" or x["name"]=="Ranged","b":x["bonus"]["bonuses"][0],"tr":tr,"d":m[1],"m":int((m[2] or "+")+(m[3] or "0")),"ty":ds[0].get("damage_type",""),
             "ex":[(d.get("formula","")+" "+("persistent " if d.get("persistent") else "")+d.get("damage_type","")+d.get("effect","")).strip() for d in x.get("damage",[]) if d is not ds[0]],"xa":sum(avg(d["formula"]) for d in ds[1:] if not d.get("persistent"))})
        if "spells" in a:
            x=a["spells"]; c["sp"].append({"n":x["name"],"dc":x.get("saving_throw",{}).get("dc"),"atk":x.get("spell_attack"),"l":[[("Cantrips " if l.get("cantrips") else "")+l.get("level_text",""),q["name"]+(f" (×{q['count']})" if q.get("count",1)>1 else "")] for l in x.get("spell_list",[]) for q in l["spells"]]})
    return c
C=[creature(B+f"monster_core/{n}.json") for n in("soulbound_doll","dire_wolf","ogre_warrior","forest_troll","vordine","manticore","chimera","young_horned_dragon","hydra")]+[creature(B+"../npcs/npc_core/globetrotting_scholar.json")]
# catalog: spread over levels, one entry per name, real text; well-known names first
FIRST=["Reactive Strike","Frightful Presence","Regeneration","Breath Weapon","Constrict","Swallow Whole","Trample","Sneak Attack","Pack Attack","Ferocity","Stench","Shield Block","Change Shape","Paralysis"]
seen,K={},[]
for p in sorted(glob.glob(B+"monster_core/*.json")):
    j=json.load(open(p)); L=j["stat_block"]["creature_type"]["level"]
    if not -1<=L<=16: continue
    s=j["stat_block"]; raw=[a for a in s["defense"].get("automatic_abilities",[])+s["defense"].get("reactive_abilities",[])]+[a["ability"] for a in s["offense"].get("offensive_actions",[]) if "ability" in a]; um={a["name"]:clean((a.get("universal_monster_ability") or {}).get("text") or (a.get("universal_monster_ability") or {}).get("effect") or "") for a in raw}
    for a in abilities(s):
        if a["k"]=="int" or a["n"] in seen: continue
        if len(a["t"])<40 and um.get(a["n"]): a["t"]=(a["t"]+" "+um[a["n"]]).strip()
        if len(a["t"])>420 and a["n"] in FIRST: a["t"]=a["t"][:400].rsplit(". ",1)[0]+"."
        a["t"]=re.sub(r"\b(the|an?) "+re.escape(j["name"].lower())+r"\b",lambda m:m[1]+" creature",a["t"],flags=re.I)
        if 45<=len(a["t"])<=420 and j["name"].split()[0].lower() not in a["t"].lower(): seen[a["n"]]=dict(a,s=j["name"],L=L)
for n in FIRST:
    if n in seen: K.append(seen.pop(n))
for L in range(-1,17):
    x=[a for a in seen.values() if a["L"]==L]; d=[a for a in x if a.get("dc")]; K+=d[::max(1,len(d)//3)][:3]+[a for a in x if not a.get("dc")][:1]
data=json.dumps({"col":{k:[float(x) for x in v] for k,v in COL.items()},"r":R,"c":C,"k":K},separators=(",",":"),ensure_ascii=False).replace("</","<\\/").replace(".0,",",").replace(".0]","]")
if __name__=="__main__":
    p=os.path.join(os.path.dirname(os.path.abspath(__file__)),"../docs/sketch.html"); s=open(p).read(); s,n=re.subn(r"/\*DATA\*/.*?/\*END\*/",lambda m:"/*DATA*/"+data+"/*END*/",s,flags=re.S); assert n==1; open(p,"w").write(s)
    print(len(data),"bytes;",len(C),"creatures;",len(K),"catalog abilities")
