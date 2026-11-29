#!/usr/bin/env node
/* Deckside record (*) tests. No installs needed: run  node tests/records.test.js  from the repo folder.
   Loads the real code straight out of index.html (the core script, plus mergeMeet from the app script)
   and checks every rule for where a * may go. Exits with code 1 if any test fails. */
'use strict';
const fs=require('fs'), path=require('path'), vm=require('vm');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');

// ---------- load the app's own code ----------
const coreStart=html.indexOf('<script id="core">')+'<script id="core">'.length;
const core=html.slice(coreStart,html.indexOf('</script>',coreStart));
const appStart=html.indexOf('<script>',coreStart)+'<script>'.length;
const app=html.slice(appStart,html.indexOf('</script>',appStart));
function grab(src,head){   // the source of one top-level function or const, by matching braces
  const i=src.indexOf(head); if(i<0) throw new Error('not found in index.html: '+head);
  if(head.startsWith('const ')&&!head.includes('function')){ const j=src.indexOf('\n',i); return src.slice(i,j); }
  let d=0, q=null;
  for(let k=src.indexOf('{',i);k<src.length;k++){ const c=src[k];
    if(q){ if(c==='\\'){ k++; continue; } if(c===q) q=null; continue; }
    if(c==='"'||c==="'"||c==='`'){ q=c; continue; }
    if(c==='{') d++; else if(c==='}'&&--d===0) return src.slice(i,k+1); }
  throw new Error('unbalanced: '+head);
}
const ctx={console,Math,Date,JSON,Set,Map,Number,String,Object,Array,isFinite,RegExp,Promise};
vm.createContext(ctx);
vm.runInContext(core,ctx,{filename:'index.html#core'});
vm.runInContext([grab(app,'const clone='),grab(app,'const MEET_STRUCT='),grab(app,'const SW_FIELDS='),grab(app,'function mergeMeet(a,b)'),grab(app,'function entryTime(sw)'),
  'this.T={hund,realTime,starIndex0,swimChecks0,alignKeys,newHeatKey,mergeMeet,parseEventTitle,parseSheet,parseTime,dqSet,dqClear,dqRestore,dqReasonsFor,entryTime};'].join('\n'),ctx,{filename:'index.html#app'});
const {hund,starIndex0,swimChecks0,newHeatKey,mergeMeet,parseEventTitle,parseSheet,parseTime,dqSet,dqClear,dqRestore,dqReasonsFor,entryTime}=ctx.T;

// ---------- a tiny test runner ----------
let pass=0, fail=0; const fails=[];
function test(name,fn){ try{ fn(); pass++; console.log('  ok   '+name); }catch(e){ fail++; fails.push(name); console.log('  FAIL '+name+'\n       '+e.message); } }
function eq(a,b,msg){ if(JSON.stringify(a)!==JSON.stringify(b)) throw new Error((msg?msg+': ':'')+'expected '+JSON.stringify(b)+', got '+JSON.stringify(a)); }
function ok(v,msg){ if(!v) throw new Error(msg||'expected true'); }

// ---------- building test data the way the app saves it ----------
const DAY=n=>'2026-11-'+String(n).padStart(2,'0');
const at=(n,h,mi)=>new Date(DAY(n)+'T'+String(h||9).padStart(2,'0')+':'+String(mi||0).padStart(2,'0')+':00').getTime();
function team(){ return [{id:'ava',first:'Ava',last:'Lee',gender:'F',group:'A',times:{}},{id:'ben',first:'Ben',last:'Ruiz',gender:'M',group:'A',times:{}},{id:'cal',first:'Cal',last:'Ng',gender:'M',group:'A',times:{}}]; }
function day(id,n,opt){ opt=opt||{}; return {id,practice:opt.meet?undefined:true,date:DAY(n),course:opt.course||'SCY',name:id,events:[],heats:[],entries:[],swims:{},timers:{},updatedAt:at(n)}; }
function evIdx(m,dist,stroke,course){ course=course||m.course; let ev=m.events.find(e=>e.dist===dist&&e.stroke===stroke&&(e.course||m.course)===course);
  if(!ev){ ev={idx:m.events.length,num:String(m.events.length+1),title:dist+' '+stroke,dist,stroke,relay:false,course}; m.events.push(ev); } return ev.idx; }
let seq=0;
/* one swim: sw(meet, swimmer, "50 FR", time, {at, official, dq, heat, seed, ...}) -> entry id */
function sw(m,sid,event,time,o){ o=o||{}; const [d,st,c]=event.split(' '); const ei=evIdx(m,+d,st,c);
  const hk=o.heat||('h'+(++seq)); if(!m.heats.some(h=>h.k===hk)) m.heats.push({k:hk,ev:ei,heat:1,grp:o.grp||''});
  const id=o.id||('e'+(++seq)+'-'+sid);
  m.entries.push({id,ev:ei,hk,lane:1,swimmers:[sid],relay:false,seed:o.seed??null,seedSuf:o.seedSuf,seedCourse:o.seedCourse});
  if(time!==undefined||o.dq||o.official!=null){ const s={tags:[],note:'',at:o.at||at(m.date.slice(-2)*1,10,seq%50)}; if(time!=null) s.time=typeof time==='string'?parseTime(time):time;
    if(o.official!=null) s.official=typeof o.official==='string'?parseTime(o.official):o.official; if(o.dq) s.dq=true; if(o.splits) s.splits=o.splits; if(o.rec) s.rec=o.rec; m.swims[id]=s; }
  return id; }
function rec(grp,g,ev,time,kind,extra){ return Object.assign({grp,g,ev,name:'Old Holder',time:typeof time==='string'?parseTime(time):time,date:'2026-01-01',kind:kind||'practice'},extra||{}); }
function D(meets,records,roster){ const o={}; for(const m of meets) o[m.id]=m; return {meets:o,roster:roster||team(),records:records||[]}; }
const star=(data,m,id)=>starIndex0(data).stars.has(m.id+'|'+id);

console.log('Deckside record (*) tests');

// ---------- times are whole hundredths, compared as numbers ----------
test('times become whole hundredths: 59.99 is 5999, "1:00.01" is 6001',()=>{ eq(hund(59.99),5999); eq(hund('59.99'),5999); eq(hund('1:00.01'),6001); eq(hund(60.01),6001); eq(hund(0.1+0.2),30); eq(hund(null),null); eq(hund(''),null); });
test('59.99 vs 1:00.01: 59.99 after 1:00.01 is a new best; 1:00.01 after 59.99 is not ("1:00.01" < "59.99" as text, never used)',()=>{
  ok('1:00.01'<'59.99','sanity: as text the comparison is wrong');
  const r=[rec('A','F','100 FR','1:00.50')];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ava','100 FR','1:00.01'); const a=sw(p2,'ava','100 FR',59.99);
  ok(star(D([p1,p2],r),p2,a),'59.99 should get the *');
  const q1=day('q1',2), q2=day('q2',3); sw(q1,'ava','100 FR',59.99); const b=sw(q2,'ava','100 FR','1:00.01');
  ok(!star(D([q1,q2],r),q2,b),'1:00.01 must not get a *'); });
test('float noise never makes a tie look faster (32.999999999 vs 33.00)',()=>{
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 FR',34); sw(p1,'ben','50 FR',33.00,{at:at(2,11)}); const a=sw(p2,'ben','50 FR',32.999999999);
  ok(!star(D([p1,p2],[rec('A','M','50 FR',33.5)]),p2,a)); });

// ---------- exact event: distance + stroke + course ----------
test('50 Free and 500 Free never mix',()=>{
  const r=[rec('A','M','50 FR',33),rec('A','M','500 FR','6:10.00')];
  const p1=day('p1',2), p2=day('p2',3);
  sw(p1,'ben','500 FR','6:00.00'); sw(p1,'ben','50 FR',34);
  const f50=sw(p2,'ben','50 FR',32.5), f500=sw(p2,'ben','500 FR','5:59.00');
  const d=D([p1,p2],r); ok(star(d,p2,f50),'50 Free *'); ok(star(d,p2,f500),'500 Free *');
  const t50=parseEventTitle('Event 3 Boys 11-12 50 Yard Freestyle'), t500=parseEventTitle('Event 9 Boys 11-12 500 Yard Freestyle');
  eq([t50.dist,t50.stroke],[50,'FR']); eq([t500.dist,t500.stroke],[500,'FR']); });
test('100 Fly and 100 Free never mix (a first 100 Free is not a best just because it beats their 100 Fly)',()=>{
  const r=[rec('A','M','100 FR','1:12.00'),rec('A','M','100 FL','1:25.00')];
  const p1=day('p1',2), p2=day('p2',3), p3=day('p3',4);
  sw(p1,'ben','100 FL','1:20.00'); const fr1=sw(p2,'ben','100 FR','1:10.00'); const fl2=sw(p2,'ben','100 FL','1:19.50'); const fr2=sw(p3,'ben','100 FR','1:09.00');
  const d=D([p1,p2,p3],r); ok(!star(d,p2,fr1),'first-ever 100 Free: no *'); ok(star(d,p2,fl2),'100 Fly *'); ok(star(d,p3,fr2),'second 100 Free *');
  eq(parseEventTitle('Boys 100 Butterfly').stroke,'FL'); eq(parseEventTitle('Boys 100 Freestyle').stroke,'FR'); eq(parseEventTitle('Boys 100 Fly').stroke,'FL'); });
test('100 Back and 100 Breast never mix',()=>{
  const r=[rec('A','F','100 BR','1:38.00'),rec('A','F','100 BK','1:35.00')];
  const p1=day('p1',2), p2=day('p2',3);
  sw(p1,'ava','100 BK','1:30.00'); sw(p1,'ava','100 BR','1:40.00');
  const br=sw(p2,'ava','100 BR','1:35.00'), bk=sw(p2,'ava','100 BK','1:31.00');
  const d=D([p1,p2],r); ok(star(d,p2,br),'100 Breast *, even though their 100 Back is faster'); ok(!star(d,p2,bk),'100 Back slower than their 100 Back: no *');
  eq(parseEventTitle('Girls 9-10 100 Yard Backstroke').stroke,'BK'); eq(parseEventTitle('Girls 9-10 100 Yard Breaststroke').stroke,'BR'); });
test('yards and meters are never compared',()=>{
  const r=[rec('A','M','50 FR',33)];
  const p1=day('p1',2,{course:'LCM'}), p2=day('p2',3); sw(p1,'ben','50 FR',36); const y=sw(p2,'ben','50 FR',32);
  ok(!star(D([p1,p2],r),p2,y),'first yards 50 Free: an LCM time is not an earlier time to beat');
  const p3=day('p3',4,{course:'LCM'}); const l=sw(p3,'ben','50 FR',35);
  ok(!star(D([p1,p2,p3],r),p3,l),'LCM swims never get the White Group (yards) record *'); });
test('event titles: the distance is the one next to the stroke, not an age group',()=>{
  const t=parseEventTitle('Event 5 Girls 10 & Under 50 Free'); eq([t.dist,t.stroke],[50,'FR']);
  const u=parseEventTitle('Girls 9-10 50 Freestyle'); eq([u.dist,u.stroke],[50,'FR']);
  const v=parseEventTitle('Boys 13-14 1650 Yard Freestyle'); eq([v.dist,v.stroke,v.course],[1650,'FR','SCY']);
  const w=parseEventTitle('Girls 11-12 100 LC Meter Butterfly'); eq([w.dist,w.stroke,w.course],[100,'FL','LCM']);
  const x=parseEventTitle('Mixed 8 & Under 100 Yard Medley Relay'); eq([x.dist,x.relay,x.stroke],[100,true,'MED-R']); });

// ---------- ties, first swims, DQs, splits ----------
test('a tie is not a new best (tying their best, or tying the record)',()=>{
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 FR',33); const a=sw(p2,'ben','50 FR',33.00);
  ok(!star(D([p1,p2],[rec('A','M','50 FR',34)]),p2,a),'tie with own best');
  const q1=day('q1',2), q2=day('q2',3); sw(q1,'ben','50 FR',34); const b=sw(q2,'ben','50 FR',32);
  ok(!star(D([q1,q2],[rec('A','M','50 FR',32)]),q2,b),'tie with the record'); });
test('a first-ever swim never gets a *, even when it beats the group record',()=>{
  const p=day('p1',3); const a=sw(p,'cal','50 BK',30.5);
  ok(!star(D([p],[rec('A','M','50 BK',40)]),p,a)); });
test('an open record (nothing on the list and no earlier swim to beat) gives no *, even for a best time',()=>{
  const m1=day('m1',2,{meet:true}), p2=day('p2',3), p3=day('p3',4); sw(m1,'cal','50 BK',null,{official:43});
  const a=sw(p2,'cal','50 BK',41), b=sw(p3,'cal','50 BK',40.5);
  const d=D([m1,p2,p3],[]); ok(starIndex0(d).best.has(p2.id+'|'+a),'41.00 is a best time (faster than the 43.00 meet swim)');
  ok(!star(d,p2,a),'but nothing stood as the practice record yet, so no *');
  ok(star(d,p3,b),'40.50 beats the 41.00 that became the record, so it gets the *'); });
test('DQs never count: a DQ gets no *, and a DQ\'d time is not an earlier time to beat',()=>{
  const r=[rec('A','M','50 FR',33.5)];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 FR',34); sw(p1,'ben','50 FR',30,{dq:true,at:at(2,11)});
  const good=sw(p2,'ben','50 FR',33), dq=sw(p2,'ben','50 FR',31,{dq:true,at:at(3,11)});
  const d=D([p1,p2],r); ok(star(d,p2,good),'33.00 still gets the * (the DQ\'d 30.00 does not count)'); ok(!star(d,p2,dq),'the DQ gets no *'); });
test('no-shows, blank and zero times never count',()=>{
  const r=[rec('A','M','50 FR',33.5)];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 FR',34); const ns=sw(p1,'ben','50 FR',undefined); const z=sw(p2,'ben','50 FR',0); const blank=sw(p2,'ben','50 FR',null,{at:at(3,12)});
  const d=D([p1,p2],r); ok(!star(d,p1,ns)&&!star(d,p2,z)&&!star(d,p2,blank)); });
test('splits never count: the 50 split of a 100 is not a 50 time',()=>{
  const r=[rec('A','M','50 FR',31.5)];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 FR',32); sw(p1,'ben','100 FR',62,{splits:[30,62],at:at(2,11)});
  const a=sw(p2,'ben','50 FR',31); ok(star(D([p1,p2],r),p2,a),'31.00 is a new 50 best; the 30.00 split never counted'); });
test('a 100 stopped at the 50 (too fast to be a real 100) never counts',()=>{
  const r=[rec('A','M','100 FR','1:20.00')];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','100 FR','1:10.00'); const cut=sw(p2,'ben','100 FR',30); const real=sw(p2,'ben','100 FR','1:09.00',{at:at(3,11)});
  const d=D([p1,p2],r); ok(!star(d,p2,cut),'30.00 "100 Free" is not real'); ok(star(d,p2,real),'and it does not block the real one'); });
test('times faster than world record pace are mistaps: no *, and they never block a real swim',()=>{
  const r=[rec('A','F','50 BK',45)];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ava','50 BK',44); const bad=sw(p1,'ava','50 BK',11,{at:at(2,11)}); const a=sw(p2,'ava','50 BK',43);
  const d=D([p1,p2],r); ok(!star(d,p1,bad)); ok(star(d,p2,a)); ok(swimChecks0(d).some(x=>x.eid===bad),'it shows in Check saved swims'); });

// ---------- two swimmers in one heat ----------
test('two swimmers in the same heat: the * goes only to the swimmer who earned it',()=>{
  const r=[rec('A','M','50 FR',31)];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 FR',32); sw(p1,'cal','50 FR',33);
  const t=at(3,10); const ben=sw(p2,'ben','50 FR',30.8,{heat:'H1',at:t}), cal=sw(p2,'cal','50 FR',31.5,{heat:'H1',at:t});
  const d=D([p1,p2],r); ok(star(d,p2,ben),'Ben broke the record'); ok(!star(d,p2,cal),'Cal (a best time, but not a record) gets no *'); });
test('two swimmers in the same heat both under the old record: only the faster one is the new record',()=>{
  const r=[rec('A','M','50 FR',31)];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 FR',32); sw(p1,'cal','50 FR',33);
  const t=at(3,10); const ben=sw(p2,'ben','50 FR',30.5,{heat:'H1',at:t}), cal=sw(p2,'cal','50 FR',30.2,{heat:'H1',at:t});
  const d=D([p1,p2],r); ok(star(d,p2,cal)); ok(!star(d,p2,ben)); });

// ---------- saving right after switching events ----------
test('saving right after switching events: each time and * stays on its own event',()=>{
  const r=[rec('A','M','50 FR',31.5),rec('A','M','100 BK','1:21.00')];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 FR',32); sw(p1,'ben','100 BK','1:22.00');
  const fr=sw(p2,'ben','50 FR',31,{at:at(3,10,0)}); const bk=sw(p2,'ben','100 BK','1:20.00',{at:at(3,10,1)});
  const d=D([p1,p2],r); ok(star(d,p2,fr)&&star(d,p2,bk));
  eq(p2.events[p2.entries.find(e=>e.id===fr).ev].stroke,'FR'); eq(p2.events[p2.entries.find(e=>e.id===bk).ev].stroke,'BK'); });
test('ROOT CAUSE: two phones build the same practice day with events in a different order, then sync',()=>{
  // what v98 did: heat "0-1" was whatever event each phone added first, and swims were keyed by it
  const A=day('pr20261103-A',3), B=day('pr20261103-A',3);
  evIdx(A,50,'FR'); evIdx(A,100,'BK'); evIdx(B,100,'BK'); evIdx(B,50,'FR');
  const mk=(m,k,ev,sid,t,when)=>{ m.heats.push({k,ev,heat:1}); m.entries.push({id:'p'+k+'-'+sid,ev,hk:k,lane:1,swimmers:[sid],relay:false}); m.swims['p'+k+'-'+sid]={time:t,at:when,tags:[],note:''}; };
  mk(A,'0-1',0,'ben',31,at(3,10)); mk(A,'1-1',1,'ben',80,at(3,10,5));     // phone A: 50 Free 31.00, then 100 Back 1:20.00
  mk(B,'0-1',0,'ben',81,at(3,10,30)); mk(B,'1-1',1,'ben',31.4,at(3,10,40)); // phone B: 100 Back 1:21.00, then 50 Free 31.40
  B.updatedAt=A.updatedAt+1000;
  const check=(m,label)=>{ const got=m.entries.map(e=>m.events[e.ev].dist+' '+m.events[e.ev].stroke+' '+m.swims[e.id].time).sort();
    eq(got,['100 BK 80','100 BK 81','50 FR 31','50 FR 31.4'],label); };
  const ab=mergeMeet(A,B); check(ab,'phone A after sync');
  const ba=mergeMeet(B,A); check(ba,'phone B after sync');
  check(mergeMeet(ab,B),'A syncing again'); check(mergeMeet(B,ab),'B taking A\'s copy'); check(mergeMeet(ab,ba),'both copies together');
  // and the * lands on the right event
  const p1=day('p1',2); sw(p1,'ben','50 FR',32); sw(p1,'ben','100 BK','1:25.00');
  const d=D([p1,ab],[rec('A','M','50 FR',31.5),rec('A','M','100 BK','1:22.00')]);
  const s=starIndex0(d).stars; const starred=ab.entries.filter(e=>s.has(ab.id+'|'+e.id)).map(e=>ab.events[e.ev].dist+' '+ab.events[e.ev].stroke+' '+ab.swims[e.id].time).sort();
  eq(starred,['100 BK 80','50 FR 31']); });
test('new practice heat keys are unique on every phone, so the same event added on two phones keeps both heats',()=>{
  const ev={dist:50,stroke:'FR'}; const ks=new Set(); for(let i=0;i<20000;i++) ks.add(newHeatKey(ev,1)); eq(ks.size,20000);
  ok(/^[A-Za-z0-9-]+$/.test(newHeatKey(ev,3)),'only letters, digits and dashes');
  const A=day('pr1',3), B=day('pr1',3); evIdx(A,50,'FR'); evIdx(B,50,'FR');
  const ka=newHeatKey(ev,1), kb=newHeatKey(ev,1);
  A.heats.push({k:ka,ev:0,heat:1}); A.entries.push({id:'p'+ka+'-ben',ev:0,hk:ka,swimmers:['ben']}); A.swims['p'+ka+'-ben']={time:31,at:at(3,10)};
  B.heats.push({k:kb,ev:0,heat:1}); B.entries.push({id:'p'+kb+'-ben',ev:0,hk:kb,swimmers:['ben']}); B.swims['p'+kb+'-ben']={time:31.4,at:at(3,11)};
  const m=mergeMeet(A,B); eq(m.entries.map(e=>m.swims[e.id].time).sort(),[31,31.4]); });
test('two phones timing one heat (same keys) still combine into one heat, lanes from both phones kept',()=>{
  const A=day('pr2',3); evIdx(A,50,'FR'); const k=newHeatKey({dist:50,stroke:'FR'},1);
  A.heats.push({k,ev:0,heat:1}); for(const s of ['ben','cal']) A.entries.push({id:'p'+k+'-'+s,ev:0,hk:k,swimmers:[s]});
  A.timers[k]={t0:at(3,10),hk:k,laps:{},fin:{}};
  const B=JSON.parse(JSON.stringify(A));
  A.swims['p'+k+'-ben']={time:31,at:at(3,10)}; A.timers[k].laps['p'+k+'-ben']=[31000]; A.timers[k].fin['p'+k+'-ben']=true;
  B.swims['p'+k+'-cal']={time:32,at:at(3,10)}; B.timers[k].laps['p'+k+'-cal']=[32000]; B.timers[k].fin['p'+k+'-cal']=true; B.updatedAt+=5;
  const m=mergeMeet(A,B); eq(m.heats.length,1); eq(m.entries.length,2); eq(m.swims['p'+k+'-ben'].time,31); eq(m.swims['p'+k+'-cal'].time,32); ok(m.timers[k].done,'heat done once both lanes are in'); });

// ---------- edits and deletes: the * is always worked out again ----------
test('deleting the swim that holds the *: the next best swim after it gets the *',()=>{
  const r=[rec('A','M','50 FR',31)];
  const p1=day('p1',2), p2=day('p2',3), p3=day('p3',4); sw(p1,'ben','50 FR',32); const s2=sw(p2,'ben','50 FR',30); const s3=sw(p3,'ben','50 FR',30.5);
  let d=D([p1,p2,p3],r); ok(star(d,p2,s2)&&!star(d,p3,s3),'before');
  delete p2.swims[s2].time; d=D([p1,p2,p3],r); ok(!star(d,p2,s2)&&star(d,p3,s3),'after deleting the time'); });
test('editing the swim that holds the *: the * moves to the swim that now earns it',()=>{
  const r=[rec('A','M','50 FR',31)];
  const p1=day('p1',2), p2=day('p2',3), p3=day('p3',4); sw(p1,'ben','50 FR',32); const s2=sw(p2,'ben','50 FR',30); const s3=sw(p3,'ben','50 FR',30.5);
  p2.swims[s2].time=33; let d=D([p1,p2,p3],r); ok(!star(d,p2,s2)&&star(d,p3,s3),'edited to 33.00');
  p2.swims[s2].time=30; p2.swims[s2].dq=true; d=D([p1,p2,p3],r); ok(!star(d,p2,s2)&&star(d,p3,s3),'marked DQ');
  delete p2.swims[s2].dq; d=D([p1,p2,p3],r); ok(star(d,p2,s2)&&!star(d,p3,s3),'DQ taken off again'); });
test('a meet swim needs the official time to be a record; the watch time alone never gets a *',()=>{
  const r=[rec('A','M','50 FR',32,'meet')];
  const m1=day('m1',2,{meet:true}), m2=day('m2',9,{meet:true}); sw(m1,'ben','50 FR',null,{official:33}); const w=sw(m2,'ben','50 FR',31.5);
  ok(!star(D([m1,m2],r),m2,w),'watch only'); m2.swims[w].official=31.6; ok(star(D([m1,m2],r),m2,w),'official 31.60'); });

// ---------- seed times and entered best times ----------
test('heat sheet seed in the same course counts as an earlier time (to beat, and to earn the *)',()=>{
  const r=[rec('A','M','50 FR',33.5,'meet')];
  const m=day('m1',9,{meet:true}); const a=sw(m,'ben','50 FR',null,{official:32.8,seed:33,seedSuf:true,seedCourse:''});
  ok(star(D([m],r),m,a),'beats a 33.00 seed');
  const n=day('m2',9,{meet:true}); const b=sw(n,'ben','50 FR',null,{official:32.8,seed:32,seedSuf:true,seedCourse:''});
  ok(!star(D([n],r),n,b),'slower than a 32.00 seed'); });
test('a seed from another course is never compared; one whose course is unknown can stop a * but not earn one',()=>{
  const r=[rec('A','M','50 FR',33.5,'meet')];
  const m=day('m1',9,{meet:true}); const a=sw(m,'ben','50 FR',null,{official:32.8,seed:33,seedSuf:true,seedCourse:'LCM'});
  ok(!star(D([m],r),m,a),'LCM seed: their first yards swim, so no *');
  const n=day('m2',9,{meet:true}); const b=sw(n,'ben','50 FR',null,{official:32.8,seed:33});
  ok(!star(D([n],r),n,b),'old heat sheet, course unknown: no *');
  const p=day('p0',2); sw(p,'ben','50 FR',33.2); const o=day('m3',9,{meet:true}); const c=sw(o,'ben','50 FR',null,{official:32.9,seed:32.5});
  ok(!star(D([p,o],r),o,c),'unknown-course seed faster than the swim still stops the *'); });
test('best times typed in Settings can stop a * but never earn one (they have no date)',()=>{
  const r=[rec('A','M','50 FR',33)];
  const ros=team(); ros[1].times['50 FR|SCY']=32;
  const p=day('p1',3); const a=sw(p,'ben','50 FR',31.5); ok(!star(D([p],r,ros),p,a),'no dated earlier swim');
  const ros2=team(); ros2[1].times['50 FR|SCY']=31;
  const q1=day('q1',2), q2=day('q2',3); sw(q1,'ben','50 FR',34); const b=sw(q2,'ben','50 FR',31.5); ok(!star(D([q1,q2],r,ros2),q2,b),'entered 31.00 is faster'); });

// ---------- record list details ----------
test('a record you set by hand only falls to a swim after you set it',()=>{
  const p0=day('p0',1), p1=day('p1',2), p2=day('p2',4); sw(p0,'ben','50 FR',35); const before=sw(p1,'ben','50 FR',33); const after=sw(p2,'ben','50 FR',32.9);
  const r=[rec('A','M','50 FR',36),rec('A','M','50 FR',34,'practice',{pin:true,at:at(3,12)})];
  const d=D([p0,p1,p2],r); ok(!star(d,p1,before),'swum before the hand-set record'); ok(star(d,p2,after),'after it, and faster'); });
test('a swim the coach marked "not a record" never gets a *',()=>{
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 FR',33); const a=sw(p2,'ben','50 FR',31,{rec:'no'});
  ok(!star(D([p1,p2],[rec('A','M','50 FR',32)]),p2,a)); });
test('test days and canceled days never count',()=>{
  const r=[rec('A','M','50 FR',32)];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 FR',33); const a=sw(p2,'ben','50 FR',31); p2.test=true;
  ok(!star(D([p1,p2],r),p2,a),'test day'); p2.test=false; p2.canceled=true; ok(!star(D([p1,p2],r),p2,a),'canceled day');
  p2.canceled=false; ok(star(D([p1,p2],r),p2,a),'real day'); });
test('a time that old copies left shared between two events gets no *, and shows in Check saved swims',()=>{
  const r=[rec('A','M','50 FR',32),rec('A','M','100 BK','1:30.00')];
  const p1=day('p1',2); sw(p1,'ben','50 FR',33); sw(p1,'ben','100 BK','1:35.00');
  const p2=day('p2',3); evIdx(p2,50,'FR'); evIdx(p2,100,'BK');
  p2.heats.push({k:'0-2',ev:0,heat:2},{k:'0-2',ev:1,heat:1});
  p2.entries.push({id:'p0-2-ben',ev:0,hk:'0-2',swimmers:['ben']},{id:'p0-2-ben',ev:1,hk:'0-2',swimmers:['ben']});
  p2.swims['p0-2-ben']={time:31,at:at(3,10)};
  const d=D([p1,p2],r); ok(!star(d,p2,'p0-2-ben')); ok(swimChecks0(d).some(x=>x.eid==='p0-2-ben'&&/shared/.test(x.why.join()))); });

// ---------- DQs ----------
test('DQ reasons: the event\'s stroke first, then False start; relays add Early takeoff; your edited list wins',()=>{
  const br=dqReasonsFor('BR',false); ok(br.indexOf('Alternating / flutter kick')===0&&br.includes('Scissors kick')&&br.includes('One-hand touch'),'breaststroke list'); eq(br[br.indexOf('Stood on the bottom')+1],'False start','False start comes right after the stroke\'s own reasons'); ok(br.includes('Elbows out of the water')&&br.includes('Unsportsmanlike conduct')&&!br.includes('Early takeoff'),'rulebook reasons; relay ones only for relays');
  ok(!br.includes('Not on the back off the wall'),'no backstroke reasons on a breaststroke');
  ok(dqReasonsFor('FR-R',true).includes('Early takeoff'),'relay');
  eq(dqReasonsFor('BR',false,{BR:['Custom kick'],ANY:['False start']}),['Custom kick','False start']); });
test('saving a DQ keeps the time and stores the reason; Undo puts the swim back exactly',()=>{
  const sw={time:41.2,splits:[20,41.2],at:5,tags:[],note:''}; const before=JSON.stringify(sw);
  const prev=dqSet(sw,'Scissors kick'); eq([sw.dq,sw.dqReason,sw.time],[true,'Scissors kick',41.2]);
  dqRestore(sw,prev); eq(JSON.stringify(sw),before,'undo');
  const p2=dqSet(sw,'Other','  15m on the turn '); eq(sw.dqReason,'Other: 15m on the turn'); dqSet(sw,'One-hand touch'); dqRestore(sw,p2); eq(JSON.stringify(sw),before,'undo after a change');
  const s3={time:30,dq:true,dqReason:'False start'}; const p3=dqClear(s3); ok(!s3.dq&&s3.dqReason===undefined&&s3.time===30,'remove keeps the time'); dqRestore(s3,p3); eq([s3.dq,s3.dqReason],[true,'False start'],'undo the remove'); });
test('a DQ\'d swim never gets a *, never counts as a best time or for a cut; undoing the DQ brings the * back',()=>{
  const r=[rec('A','M','50 BR',45)];
  const p1=day('p1',2), p2=day('p2',3); sw(p1,'ben','50 BR',46); const a=sw(p2,'ben','50 BR',44);
  ok(star(D([p1,p2],r),p2,a),'before the DQ');
  const prev=dqSet(p2.swims[a],'Scissors kick'); const d=D([p1,p2],r);
  ok(!star(d,p2,a)&&!starIndex0(d).best.has(p2.id+'|'+a),'DQ: no *, not a best time'); eq(entryTime(p2.swims[a]),null,'no time for cuts or bests');
  dqRestore(p2.swims[a],prev); ok(star(D([p1,p2],r),p2,a),'after Undo'); });

// ---------- heat sheets remember each seed's course ----------
test('heat sheet seeds keep their course letter (35.20L is long course)',()=>{
  const roster=[{id:'ava',first:'Ava',last:'Lee',gender:'F'},{id:'mia',first:'Mia',last:'Ortiz',gender:'F'},{id:'zoe',first:'Zoe',last:'Park',gender:'F'}];
  const lines=['Event 1 Girls 10 & Under 50 Yard Freestyle','Heat 1 of 1 Finals','3 Lee, Ava 9 WAVE-PV 35.20L','4 Ortiz, Mia 10 WAVE-PV 36.10','5 Park, Zoe 10 WAVE-PV 37.00Y'];
  const r=parseSheet(lines,roster,{lanes:8}); const by=id=>r.entries.find(e=>e.swimmers[0]===id);
  ok(by('ava')&&by('mia')&&by('zoe'),'all three found');
  eq([by('ava').seed,by('ava').seedSuf,by('ava').seedCourse],[35.2,true,'LCM']);
  eq([by('mia').seed,by('mia').seedSuf,by('mia').seedCourse],[36.1,true,'']);
  eq([by('zoe').seed,by('zoe').seedSuf,by('zoe').seedCourse],[37,true,'SCY']); });

console.log('\n'+pass+' passed, '+fail+' failed'+(fail?'\nFailed: '+fails.join('; '):''));
process.exit(fail?1:0);
