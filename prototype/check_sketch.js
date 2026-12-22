// Checks the change stack in docs/sketch.html. Usage: node check_sketch.js
const fs=require('fs'),path=require('path'),assert=require('assert');
const html=fs.readFileSync(path.join(__dirname,'../docs/sketch.html'),'utf8'),mod={};
new Function('module',html.match(/<script>([\s\S]*)<\/script>/)[1])(mod);
const {D,TP,at,steps,diff}=mod.exports,close=(a,b)=>assert(Math.abs(a-b)<1e-9,a+' != '+b);
const iDC=D.k.findIndex(k=>k.dc),dcName=D.k[iDC].n;
const mk=ch=>({n:'Test',b:0,ch}),val=(ch,k)=>at(mk(ch),ch).N[k].v;
const con={t:'attr',k:'con',d:1},elite={t:'adj',v:1},ac={t:'num',k:'ac',d:2};

// steps add up to the final level, with or without some switched off
for(const ch of[[con,elite,ac],[{...con,off:1},elite,ac],[con,{...elite,off:1},{t:'add',k:iDC}]]){const m=mk(ch);
 close(at(m,[]).lv+steps(m).filter(s=>!s.x.off).reduce((a,s)=>a+s.dv,0),at(m,ch).lv)}
// a step that is off is the same as one that was never made
for(let i=0;i<3;i++){const ch=[con,elite,ac];const off=ch.map((x,j)=>j==i?{...x,off:1}:x);assert.equal(diff(at(mk(off),off),at(mk(off),ch.filter((_,j)=>j!=i))).size,0)}
// later steps recalculate: elite's own HP depends on Con, so turning Con off changes what elite gives
const hp=ch=>{const m=mk(ch),d=steps(m)[1].d.get('hp');return d[2]-d[1]};
assert.equal(hp([con,elite]),hp([{...con,off:1},elite])+1);
// two steps on one number add together, and each can go alone
assert.equal(val([ac,con,{...ac,d:1}],'ac')-val([],'ac'),3);assert.equal(val([{...ac,off:1},con,{...ac,d:1}],'ac')-val([],'ac'),1);
// a step that needs one that is off says so, and works again when it is back on
const dep=[{t:'add',k:iDC},{t:'num',k:'ab:'+dcName,d:2}];let s=steps(mk(dep));assert(!s[1].idle);
s=steps(mk([{...dep[0],off:1},dep[1]]));assert(s[1].idle);assert.equal(s[1].need,'Added '+dcName);
// switching off a removal while the same thing is added again does not double it
const imm=at(mk([]),[]).imm[0][0],c=[{t:'cut',g:'imm',k:imm,off:1},{t:'put',g:'imm',k:imm}];assert.equal(at(mk(c),c).imm.filter(d=>d[0]==imm).length,1);
// from scratch: a starting level step refills the block and can be switched off
const sc=ch=>at({n:'x',b:-1,ch},ch);assert.equal(sc([{t:'lvl',d:3}]).lev,4);assert.equal(sc([{t:'lvl',d:3,off:1}]).lev,1);
// only renamed or elite: the printed level stands
assert.equal(at(mk([{t:'name',v:'A'}]),[{t:'name',v:'A'}]).book,2);assert.equal(at(mk([ac]),[ac]).book,null);
// an added Strike has numbers that later steps can move, and switching the addition off silences them
const claw=[{t:'put',g:'st',k:'claw'},{t:'num',k:'at:claw',d:2}];assert.equal(val(claw,'at:claw')-val([claw[0]],'at:claw'),2);assert(steps(mk([{...claw[0],off:1},claw[1]]))[1].idle);
// amounts on a weakness move, and an extra HP pool has its own defences
const wk=[{t:'put',g:'weak',k:'fire',v:5},{t:'num',k:'weak:fire',d:2},{t:'put',g:'pool',k:'head',v:15},{t:'put',g:'imm@head',k:'area damage'}],W=at(mk(wk),wk);assert.equal(W.weak.at(-1)[1],7);assert.equal(W.pool[0].imm.length,1);
D.c.forEach((x,b)=>{const m=ch=>({n:'x',b,ch}),z=at(m([]),[]);
 // the parts of every number add up to the published number
 for(const k of['per','ac','fort','ref','will','hp'])assert.equal(z.N[k].v,x[k],x.n+' '+k);
 for(const d of[-1,1,3]){
  // keeping the numbers: the level moves, nothing else does, even after an attribute change
  const pre=[con,{t:'num',k:'ac',d:1}],a=at(m(pre),pre),kp=[...pre,{t:'keep',d}],q=at(m(kp),kp);assert.equal(q.lev,Math.max(-1,a.lev+d));for(const k in a.N)assert.equal(q.N[k].v,a.N[k].v,x.n+' '+k);
  assert(!Object.values(q.N).some(n=>Math.abs(n.parts.reduce((s,p)=>s+p[0],0)-n.v)>1e-9));
  // moving them: up and back down again is where it started
  const g=[{t:'grow',d},{t:'grow',d:-d}],h=at(m(g),g);for(const k in z.N)assert.equal(h.N[k].v,z.N[k].v);if(d>0)assert(at(m([g[0]]),[g[0]]).lv>z.lv)}
 // a template moves each number by what the data API's engine says it does
 TP.t.forEach((t,k)=>{const o=t.by[b];if(!o)return;const r=at(m([{t:'tpl',k}]),[{t:'tpl',k}]);assert(isFinite(r.lv));for(const n in z.N)if(r.N[n])assert.equal(r.N[n].v-z.N[n].v,(o.n||{})[n]||0,[x.n,t.n,n].join(' '))})});
// training in skills follows the level, and a rank you set stays put
const dw=1,sk='sk:'+D.c[dw].sk[0][0],lv=ch=>at({n:'x',b:dw,ch},ch).N[sk];assert.equal(lv([]).rk,1);assert.equal(lv([{t:'keep',d:2}]).rk,2);assert.equal(lv([{t:'rank',k:sk,v:3},{t:'keep',d:2}]).rk,3);assert.equal(lv([{t:'rank',k:sk,v:3}]).v,lv([]).v);
// templates change the level by what their rules say, and switching one off takes that back
const gh=TP.t.findIndex(t=>t.n=='Ghost'&&t.s=='Monster Core'),lev=ch=>at(mk(ch),ch).lev;assert.equal(lev([{t:'tpl',k:gh}]),4);assert.equal(lev([{t:'tpl',k:gh},elite]),5);assert.equal(lev([{t:'tpl',k:gh,off:1},elite]),3);assert.equal(lev([{t:'tpl',k:gh},{t:'keep',d:1},elite]),6);
assert.equal(sc([{t:'adj',v:-1}]).lev,-1);assert.equal(sc([{t:'lvl',d:-1},{t:'adj',v:1}]).lev,2);assert.equal(sc([{t:'lvl',d:1},{t:'adj',v:-1}]).lev,1);
D.c.forEach((x,b)=>TP.t.forEach((t,k)=>{const ch=[{t:'tpl',k}],c=at({n:'x',b,ch},ch);assert.equal(c.lev,x.L+((t.by[b]||{}).L||0));assert.equal(c.lp.reduce((s,p)=>s+p[0],0),c.lev)}));
console.log('ok');
