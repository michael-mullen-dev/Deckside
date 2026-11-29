#!/usr/bin/env node
/* Deckside Lessons tests. No installs needed: run  node tests/lessons.test.js  from the repo folder.
   Lesson best times come from the same record engine as the team (starIndex0), keyed by event + course +
   start. Lessons are kept apart: they never touch team bests, records or *s, and helpers never get them. */
'use strict';
const vm=require('vm');
const {load}=require('./load-app');
const ctx=load();
vm.runInContext('this.T={starIndex0,lessonIndex,lessonBests,lessonHistory,lessonPrior,lessonGo,lessonSetStart,lessonKeyLabel,partySnapshot,partyHelpMeet,hund,entryTime};',ctx);
const T=ctx.T;

let pass=0, fail=0; const fails=[];
function test(name,fn){ try{ fn(); pass++; console.log('  ok   '+name); }catch(e){ fail++; fails.push(name); console.log('  FAIL '+name+'\n       '+e.message); } }
function eq(a,b,msg){ if(JSON.stringify(a)!==JSON.stringify(b)) throw new Error((msg?msg+': ':'')+'expected '+JSON.stringify(b)+', got '+JSON.stringify(a)); }
function ok(v,msg){ if(!v) throw new Error(msg||'expected true'); }

const day=n=>'2026-11-'+String(n).padStart(2,'0');
const at=(n,h)=>Date.parse(day(n)+'T'+String(h||16).padStart(2,'0')+':00:00Z');
/* a lessons store the way the app saves it; swims are timed through lessonGo, like the Start timer button */
function store(){ return {v:1,swimmers:{ls_ava:{id:'ls_ava',first:'Ava',last:'Lee',notes:''},ls_max:{id:'ls_max',first:'Max',last:'',notes:'goggles'}},lessons:{}}; }
function lesson(S,id,n){ return S.lessons[id]=S.lessons[id]||{id,lesson:true,practice:true,date:day(n),course:'SCY',location:'',notes:'',events:[],heats:[],entries:[],swims:{},timers:{}}; }
/* time one set: [[swimmerId, time, {dq}]], returns the entry ids */
function set(L,n,q,times,hour){ const k=T.lessonGo(L,Object.assign({ids:times.map(t=>t[0])},q)); const t0=at(n,hour);
  return times.map(([sid,t,o])=>{ const id='p'+k+'-'+sid; if(t!=null) L.swims[id]=Object.assign({tags:[],note:'',time:t,splits:[t/2,t],splitDist:25,at:t0},o||{}); return L.id+'|'+id; }); }
const FR50={dist:50,stroke:'FR',course:'SCY'};

console.log('Deckside Lessons tests');

test('best times only compare the exact same event, course and start',()=>{
  const S=store(); const a=lesson(S,'L1',2), b=lesson(S,'L2',9), c=lesson(S,'L3',16);
  set(a,2,FR50,[['ls_ava',40.0]]);                                   // push (the default)
  const [dive]=set(b,9,{...FR50,start:'dive'},[['ls_ava',38.0]]);   // a dive start is its own event
  const [scm]=set(b,9,{dist:50,stroke:'FR',course:'SCM'},[['ls_ava',45.0]],17);
  const [push2]=set(c,16,FR50,[['ls_ava',39.5]]);
  const [bk]=set(c,16,{dist:50,stroke:'BK',course:'SCY'},[['ls_ava',39.0]],17);
  const idx=T.lessonIndex(S), bests=T.lessonBests(idx,'ls_ava');
  eq(Object.fromEntries(Object.entries(bests).map(([k,v])=>[k,v.h])),{'50 FR|SCY|push':3950,'50 FR|SCY|dive':3800,'50 FR|SCM|push':4500,'50 BK|SCY|push':3900});
  ok(idx.best.has(push2),'39.50 push beats the 40.00 push');
  ok(!idx.best.has(dive),'the 38.00 dive is not a new push best (and is the first dive)');
  ok(!idx.best.has(scm)&&!idx.best.has(bk),'other course and other stroke never compared');
  eq(T.lessonHistory(idx,'ls_ava','50 FR|SCY|push').map(x=>[x.h,x.best]),[[4000,false],[3950,true]]);
  eq(T.lessonPrior(idx,'ls_ava','50 FR|SCY|push',push2,at(16)),4000,'best before the 39.50');
  eq(T.lessonKeyLabel('50 FR|SCY|dive'),'50 Free · SCY · dive start'); });

test('the same rules as team records: ties, DQs, mistaps and splits never count',()=>{
  const S=store(); const a=lesson(S,'L1',2), b=lesson(S,'L2',9), c=lesson(S,'L3',16), d=lesson(S,'L4',23);
  set(a,2,FR50,[['ls_ava',40.0]]);
  const [tie]=set(b,9,FR50,[['ls_ava',40.0]]);
  const [dq]=set(c,16,FR50,[['ls_ava',35.0,{dq:true,dqReason:'No touch at the turn'}]]);
  const [tap]=set(d,23,FR50,[['ls_ava',9.0]]);   // a 50 in 9 seconds is a mistap
  const idx=T.lessonIndex(S);
  ok(!idx.best.has(tie),'a tie is not a new best'); ok(!idx.best.has(dq),'a DQ never counts'); ok(!idx.best.has(tap),'faster than world record pace never counts');
  eq(T.lessonBests(idx,'ls_ava')['50 FR|SCY|push'].h,4000,'the best is still the first 40.00');
  eq(T.lessonHistory(idx,'ls_ava','50 FR|SCY|push').length,2,'the DQ and the mistap are not in the history of valid times');
  const S2=store(); const e=lesson(S2,'L1',2); const k=T.lessonGo(e,{dist:100,stroke:'FR',course:'SCY',ids:['ls_ava']}); e.swims['p'+k+'-ls_ava']={time:80,splits:[38,80],splitDist:50,at:at(2)};
  eq(Object.keys(T.lessonBests(T.lessonIndex(S2),'ls_ava')),['100 FR|SCY|push'],'the 50 split of a 100 is not a 50 time'); });

test('several swimmers in one set: each gets a lane, and their bests stay their own',()=>{
  const S=store(); const a=lesson(S,'L1',2), b=lesson(S,'L2',9);
  set(a,2,FR50,[['ls_ava',40.0],['ls_max',42.0]]); const [av,mx]=set(b,9,FR50,[['ls_ava',41.0],['ls_max',41.5]]);
  eq(a.entries.map(e=>[e.lane,e.swimmers[0]]),[[1,'ls_ava'],[2,'ls_max']]);
  const idx=T.lessonIndex(S); ok(idx.best.has(mx)&&!idx.best.has(av),'Max improved; Ava did not');
  eq(T.lessonBests(idx,'ls_ava')['50 FR|SCY|push'].h,4000); eq(T.lessonBests(idx,'ls_max')['50 FR|SCY|push'].h,4150);
  eq(a.events.length,1,'one event for the set'); eq(a.events[0].start,'push','push is the default start'); });

test('changing a set\'s start moves the whole set to that event, and the bests follow',()=>{
  const S=store(); const a=lesson(S,'L1',2), b=lesson(S,'L2',9);
  set(a,2,FR50,[['ls_ava',40.0]]); const [s2]=set(b,9,FR50,[['ls_ava',38.0]]);
  ok(T.lessonIndex(S).best.has(s2),'as a push it beats the 40.00');
  ok(T.lessonSetStart(b,b.heats[0].k,'dive'));
  eq([b.events[b.heats[0].ev].start,b.entries[0].ev],['dive',b.heats[0].ev]);
  const idx=T.lessonIndex(S); ok(!idx.best.has(s2),'as a dive it is a first dive, not a push best'); eq(T.lessonBests(idx,'ls_ava')['50 FR|SCY|push'].h,4000); ok(idx.unsure.size===0,'heat and swim agree on the event'); });

test('lesson times never touch team bests, records or *s, even for a swimmer who is also on the team',()=>{
  // Ava is on the team (id ava) and takes lessons (id ls_ava). Her lesson times are far faster.
  const roster=[{id:'ava',first:'Ava',last:'Lee',gender:'F',group:'A',times:{}}];
  const p1={id:'p1',practice:true,date:day(2),course:'SCY',events:[{idx:0,num:'1',title:'50 FR',dist:50,stroke:'FR',relay:false,course:'SCY'}],heats:[{k:'a',ev:0,heat:1}],entries:[{id:'pa',ev:0,hk:'a',lane:1,swimmers:['ava']}],swims:{pa:{time:41,at:at(2),tags:[],note:''}}};
  const p2=JSON.parse(JSON.stringify(p1)); p2.id='p2'; p2.date=day(9); p2.swims.pa.time=40.5; p2.swims.pa.at=at(9);
  const team={meets:{p1,p2},roster,records:[{grp:'A',g:'F',ev:'50 FR',name:'Old Holder',time:40.8,date:'2026-01-01',kind:'practice'}]};
  const before=T.starIndex0(team); const sig=x=>JSON.stringify([[...x.stars],[...x.best],[...x.rec],[...x.unsure]]);
  const S=store(); const L=lesson(S,'L1',5); set(L,5,FR50,[['ls_ava',33.0]]);   // a lesson time that would smash the record
  const after=T.starIndex0(team);
  eq(sig(after),sig(before),'team stars, bests and records are exactly the same');
  ok(after.stars.has('p2|pa'),'the team * still belongs to her team swim');
  ok(!Object.keys(team.meets).some(k=>k.startsWith('L')),'lessons are not in the team meets');
  const li=T.lessonIndex(S); eq([li.stars.size,li.rec.size],[0,0],'lessons have no records and no *s at all'); });

test('party helpers never get lesson data',()=>{
  const S=store(); S.swimmers.ls_zed={id:'ls_zed',first:'Zed',last:'Private',notes:'private lesson notes'}; const L=lesson(S,'L1',5); L.location='Home pool'; L.notes='worked on turns'; set(L,5,FR50,[['ls_zed',33.0]]);
  eq(T.partySnapshot(L,Object.values(S.swimmers)),null,'a lesson can never be a party meet');
  const meet={id:'m1',name:'Fall Invite',date:day(21),course:'SCY',events:[{idx:0,num:'7',title:'50 Free',dist:50,stroke:'FR',relay:false}],heats:[{k:'h1',ev:0,heat:1}],entries:[{id:'e3',ev:0,hk:'h1',lane:3,swimmers:['ava']}],swims:{},timers:{}};
  const roster=[{id:'ava',first:'Ava',last:'Lee'}];
  const j=JSON.stringify(T.partySnapshot(meet,roster));
  ok(!/Zed|Private|ls_|lesson|turns|Home pool|33/.test(j),'nothing from Lessons in what helpers get: '+j);
  const hm=T.partyHelpMeet({id:'p1',snap:JSON.parse(j),lanes:[3],swimmers:[]}); ok(!/Zed|ls_/.test(JSON.stringify(hm)),'nor in the helper\'s timer'); });

console.log('\n'+pass+' passed, '+fail+' failed'+(fail?'\nFailed: '+fails.join('; '):''));
process.exit(fail?1:0);
