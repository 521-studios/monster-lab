import sqlite3,json,sys,re,numpy as np
from collections import Counter,defaultdict
from lvl import table,num,avg,LV
c=sqlite3.connect("file:/home/devon/.pfsrd2/enrichment.db?mode=ro",uri=True,timeout=5); q=lambda s:c.execute(s).fetchall()
u=q("select i.identity_id,i.name,i.is_uma,u.creature_game_id,u.level from ability_usage u join ability_variant v using(variant_id) join ability_identity i using(identity_id)")
by=defaultdict(dict); nm={}
for i,n,m,g,l in u: by[i][g]=l; nm[i]=(n,m)
z=[len(x) for x in by.values()]; print("identities used",len(z),"once",sum(x==1 for x in z),"2-9",sum(1<x<10 for x in z),"10-39",sum(9<x<40 for x in z),"40+",sum(x>=40 for x in z),"creatures",len({x[3] for x in u}))
print("usages of identities seen 10+:",round(sum(x for x in z if x>9)/sum(z)*100),"%"); print([(nm[i][0],len(by[i])) for i in sorted(by,key=lambda i:-len(by[i]))[:10]])
rows=q("select e.creature_game_id,e.name,e.enriched_json,e.stale,l.level from ability_usage_enrichment e join (select creature_game_id,max(level) level from ability_usage group by 1) l using(creature_game_id)")
k=Counter(); AD=table("AREA DAMAGE"); DC=table("SPELL DC AND SPELL ATTACK MODIFIER"); un=np.array([int(re.search(r"\((\d+)\)",AD[int(L)][0])[1]) for L in LV]);li=np.array([int(re.search(r"\((\d+)\)",AD[int(L)][1])[1]) for L in LV]); mo=np.array([int(DC[int(L)][4]) for L in LV]); hi=np.array([int(DC[int(L)][2]) for L in LV])
def find(o,key,out):
    if isinstance(o,dict):
        for a,b in o.items():
            if a==key: out.append(b)
            find(b,key,out)
    elif isinstance(o,list): [find(x,key,out) for x in o]
    return out
eD=[];eDC=[]
for g,n,e,s,L in rows:
    if not e: k["not enriched"]+=1; continue
    k["enriched"]+=1; k["stale"]+=s; j=json.loads(e)
    for a in j: k["key:"+a]+=1
    d=[x for x in find(j,"dc",[]) if isinstance(x,int)]
    if d and L is not None and -1<=L<=24: k["has dc"]+=1; eDC.append((max(d)-mo[L+1],max(d)-hi[L+1]))
    f=[avg(x) for x in find(j,"formula",[]) if isinstance(x,str)]
    if f and L is not None and -1<=L<=24: k["has damage"]+=1; eD.append((max(f)/un[L+1],max(f)/li[L+1]))
print(k.most_common(40)); eDC=np.array(eDC);eD=np.array(eD)
print("DC minus book moderate: median",np.median(eDC[:,0]),"mid-half",np.percentile(eDC[:,0],[25,75]),"| between moderate-1 and high+1:",round(np.mean((eDC[:,0]>=-1)&(eDC[:,1]<=1))*100),"%")
print("damage / unlimited-use: median",np.median(eD[:,0]).round(2),np.percentile(eD[:,0],[25,75]).round(2),"/ limited-use median",np.median(eD[:,1]).round(2))
