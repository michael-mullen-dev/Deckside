#!/usr/bin/env node
/* Deckside party mode tests. No installs needed: run  node tests/party.test.js  from the repo folder.
   Runs the app's real sync code (from index.html) against a stand-in server that follows the same rules as
   supabase-party.sql, over a connection that drops. tests/party-db.test.js runs it against the real SQL. */
'use strict';
const vm=require('vm');
const {load}=require('./load-app');
const ctx=load();
vm.runInContext('this.T={partyQueue,partyPending,partyRefused,partyFlush,partyApply,partyCands,partyNeedsPick,partyPick,partySnapshot,partyMine,partyHelpMeet,partyOwnersOf,partyCode,partyCodeOk,starIndex0,entryTime,dqSet,mergeMeet,clone};',ctx);
const T=ctx.T;

let pass=0, fail=0; const fails=[]; const queue=[];
function test(name,fn){ queue.push([name,fn]); }
function eq(a,b,msg){ if(JSON.stringify(a)!==JSON.stringify(b)) throw new Error((msg?msg+': ':'')+'expected '+JSON.stringify(b)+', got '+JSON.stringify(a)); }
function ok(v,msg){ if(!v) throw new Error(msg||'expected true'); }

/* ---------- a stand-in server with the same rules as supabase-party.sql ---------- */
function server(meet){
  const S={meet, members:{}, times:{}, status:'open', endedAt:null, now:()=>Date.now()};
  S.key=(u,e)=>u+'|'+e;
  S.rows=()=>Object.values(S.times);
  S.submit=(uid,a)=>{ const mem=S.members[uid];
    if(!mem||mem.status!=='approved') return {data:{error:'no_access',member:mem?mem.status:'none',party:S.status}};
    if(S.status!=='open'&&(!S.endedAt||S.endedAt<S.now()-12*36e5)) return {data:{error:'ended',member:mem.status,party:S.status}};
    const ok=[], rejected=[];
    for(const r of a.p_rows){ const e=S.meet.entries.find(x=>x.id===r.entry_id);
      if(!e){ rejected.push({entry_id:r.entry_id,why:'unknown'}); continue; }
      if(!(mem.lanes.includes(e.lane)||mem.swimmers.includes(e.swimmers[0]))){ rejected.push({entry_id:r.entry_id,why:'not_yours'}); continue; }
      const k=S.key(uid,r.entry_id), cur=S.times[k];
      if(!cur||cur.rev<r.rev) S.times[k]={user_id:uid,entry_id:r.entry_id,time:r.time,splits:r.splits,split_dist:r.split_dist,dq:r.dq,dq_reason:r.dq_reason,rev:r.rev,finished_at:new Date(r.at).toISOString()};
      ok.push({entry_id:r.entry_id,rev:r.rev}); }
    mem.pending=a.p_pending; return {data:{ok,rejected,party:S.status,member:mem.status}}; };
  return S;
}
/* a connection that can drop before the request gets there, or after the server saved it (the reply is lost) */
function link(S,uid){ const L={mode:'up',calls:0};
  L.rpc=async(name,args)=>{ L.calls++; await null;
    if(L.mode==='down') throw new Error('Failed to fetch');
    const res=S.submit(uid,JSON.parse(JSON.stringify(args)));
    if(L.mode==='lose-reply') throw new Error('network connection was lost');
    if(L.mode==='error') return {data:null,error:{message:'503'}};
    return res; };
  return L; }

/* ---------- a meet the way the app saves it ---------- */
function meet(){ const m={id:'m1',name:'Fall Invite',date:'2026-11-21',course:'SCY',events:[{idx:0,num:'7',title:'Boys 50 Free',dist:50,stroke:'FR',relay:false,course:'SCY'}],
  heats:[{k:'h1',ev:0,heat:1,of:1}],entries:[],swims:{},timers:{}};
  for(const [l,sid] of [[3,'ben'],[4,'cal'],[5,'dan']]) m.entries.push({id:'e'+l,ev:0,hk:'h1',lane:l,swimmers:[sid],relay:false,seed:30+l});
  return m; }
const roster=()=>[{id:'ben',first:'Ben',last:'Ruiz',gender:'M',group:'A',notes:'private',times:{'50 FR|SCY':31.2}},{id:'cal',first:'Cal',last:'Ng',gender:'M',group:'A',times:{}},{id:'dan',first:'Dan',nick:'Danny',last:'Ortiz',gender:'M',group:'A',times:{}}];
/* a helper phone: its own copy of the heats, its own timers and swims */
function helper(S,uid,lanes){ S.members[uid]={status:'approved',lanes,swimmers:[],name:uid};
  return {id:'p1',snap:S.meet,lanes,swimmers:[],timers:{},swims:{},outbox:{},acked:{},bad:{}}; }
/* what the timer saves when a lane finishes */
function finish(P,eid,time,t0){ P.swims[eid]=Object.assign(P.swims[eid]||{tags:[],note:''},{time,splits:[+(time/2).toFixed(2),time],splitDist:25,at:t0||Date.parse('2026-11-21T10:00:00Z')}); }
const names=S=>{ const o={}; for(const u in S.members) o[u]=S.members[u].name; return o; };

console.log('Deckside party mode tests');

test('a finished time is saved on the phone first and waits there until the server has it',async()=>{
  const S=server(T.partySnapshot(meet(),roster())); const P=helper(S,'alex',[3]); const L=link(S,'alex');
  finish(P,'e3',31.42); eq(T.partyQueue(P),1,'queued');
  L.mode='down'; let r=await T.partyFlush(P,L.rpc); ok(r.offline,'offline'); eq(T.partyPending(P).length,1,'still waiting'); eq(S.rows().length,0,'server has nothing yet');
  r=await T.partyFlush(P,L.rpc); eq(T.partyPending(P).length,1,'still waiting after a second try with no signal');
  L.mode='up'; r=await T.partyFlush(P,L.rpc); eq([r.sent,r.pending],[1,0]); eq(S.rows().map(x=>[x.entry_id,x.time]),[['e3',31.42]]); });

test('dropped connection after the server saved it: sending again never makes a second copy',async()=>{
  const S=server(T.partySnapshot(meet(),roster())); const P=helper(S,'alex',[3,4]); const L=link(S,'alex');
  finish(P,'e3',31.42); finish(P,'e4',33.10); T.partyQueue(P);
  L.mode='lose-reply'; await T.partyFlush(P,L.rpc); eq(T.partyPending(P).length,2,'the phone never heard back, so it keeps both');
  eq(S.rows().length,2,'the server did save them');
  L.mode='up'; await T.partyFlush(P,L.rpc); await T.partyFlush(P,L.rpc); eq(T.partyPending(P).length,0);
  eq(S.rows().length,2,'still exactly two rows, one per swim'); eq(S.rows().map(x=>x.rev),[1,1]);
  const m=meet(); T.partyApply(m,S.rows(),names(S)); T.partyApply(m,S.rows(),names(S));
  eq(Object.keys(m.swims.e3.reports),['alex'],'the host keeps one report per helper per swim'); eq([m.swims.e3.time,m.swims.e3.by],[31.42,'alex']); });

test('a phone that was offline for a whole session sends everything once it reconnects, nothing lost or doubled',async()=>{
  const S=server(T.partySnapshot(meet(),roster())); const P=helper(S,'alex',[3,4,5]); const L=link(S,'alex'); L.mode='down';
  for(const [eid,t] of [['e3',31.42],['e4',33.1],['e5',29.95]]){ finish(P,eid,t); T.partyQueue(P); await T.partyFlush(P,L.rpc); }
  P.swims.e4.time=33.01; P.swims.e4.splits=[16.4,33.01]; T.partyQueue(P); await T.partyFlush(P,L.rpc);   // fixed a time while offline
  const saved=JSON.parse(JSON.stringify(P)); const P2=Object.assign({},saved);   // the app was closed and reopened: state came back from storage
  eq(T.partyPending(P2).length,3,'three swims waiting'); L.mode='up'; await T.partyFlush(P2,L.rpc);
  eq(S.rows().map(x=>[x.entry_id,x.time,x.rev]).sort(),[['e3',31.42,1],['e4',33.01,2],['e5',29.95,1]]); });

test('a newer report replaces only that helper\'s own; an older one arriving late never overwrites it',async()=>{
  const S=server(T.partySnapshot(meet(),roster())); const P=helper(S,'alex',[3]); const L=link(S,'alex');
  finish(P,'e3',31.42); T.partyQueue(P); const old=JSON.parse(JSON.stringify(P.outbox.e3));
  P.swims.e3.time=31.24; T.partyQueue(P); await T.partyFlush(P,L.rpc);
  eq([S.rows()[0].time,S.rows()[0].rev],[31.24,2]);
  S.submit('alex',{p_rows:[old],p_pending:0});   // a stale copy of the first report shows up late
  eq([S.rows()[0].time,S.rows()[0].rev],[31.24,2],'still the newer time'); });

test('two people time the same swim: both are kept with their names, and the host picks',async()=>{
  const S=server(T.partySnapshot(meet(),roster())); const A=helper(S,'alex',[3]), B=helper(S,'sam',[3]);
  S.members.alex.name='Alex'; S.members.sam.name='Sam';
  finish(A,'e3',31.42); T.partyQueue(A); await T.partyFlush(A,link(S,'alex').rpc);
  const m=meet(); T.partyApply(m,S.rows(),names(S)); eq([m.swims.e3.time,m.swims.e3.by],[31.42,'Alex']); ok(!T.partyNeedsPick(m.swims.e3),'one time: nothing to pick');
  finish(B,'e3',31.65); T.partyQueue(B); await T.partyFlush(B,link(S,'sam').rpc);
  T.partyApply(m,S.rows(),names(S)); const sw=m.swims.e3;
  eq(sw.time,31.42,'the time in use is not swapped silently'); ok(T.partyNeedsPick(sw),'host is asked to pick');
  eq(T.partyCands(sw).map(c=>[c.by,c.time]).sort(),[['Alex',31.42],['Sam',31.65]],'both times, with who timed each');
  T.partyPick(sw,'sam'); eq([sw.time,sw.by,sw.src],[31.65,'Sam','sam']); ok(!T.partyNeedsPick(sw),'picked');
  A.swims.e3.time=31.40; T.partyQueue(A); await T.partyFlush(A,link(S,'alex').rpc); T.partyApply(m,S.rows(),names(S));
  eq(sw.time,31.65,'a new time from the other helper still does not replace the picked one'); ok(T.partyNeedsPick(sw),'asked again, since there is new information');
  eq(T.partyCands(sw).find(c=>c.by==='Alex').time,31.4); });

test('the same time from two people needs no pick; the host\'s own time is never replaced by a helper\'s',async()=>{
  const m=meet(); const own=m.swims.e3={tags:[],note:'',time:31.5,splits:[15.6,31.5],splitDist:25,at:1};
  T.partyApply(m,[{user_id:'alex',entry_id:'e3',time:31.5,rev:1}],{alex:'Alex'}); ok(!T.partyNeedsPick(own),'same time');
  T.partyApply(m,[{user_id:'sam',entry_id:'e3',time:31.71,rev:1}],{sam:'Sam'});
  eq([own.time,own.src],[31.5,undefined],'still the host\'s own time'); ok(T.partyNeedsPick(own));
  T.partyPick(own,'sam'); eq([own.time,own.by],[31.71,'Sam']); eq(own.own.time,31.5,'the host\'s own time is kept aside');
  T.partyPick(own,'me'); eq([own.time,own.src,own.splits],[31.5,undefined,[15.6,31.5]],'and can be picked back'); });

test('a helper who takes a time back (undo) never leaves a time nobody timed',async()=>{
  const S=server(T.partySnapshot(meet(),roster())); const A=helper(S,'alex',[3]); const L=link(S,'alex'); const m=meet();
  finish(A,'e3',31.42); T.partyQueue(A); await T.partyFlush(A,L.rpc); T.partyApply(m,S.rows(),{alex:'Alex'}); eq(m.swims.e3.time,31.42);
  delete A.swims.e3.time; delete A.swims.e3.splits; T.partyQueue(A); await T.partyFlush(A,L.rpc); T.partyApply(m,S.rows(),{alex:'Alex'});
  eq([m.swims.e3.time,m.swims.e3.src],[undefined,undefined],'time gone with it'); });

test('a helper DQ goes through the same DQ save: the time stays, no *, not a best time',async()=>{
  // Ben's 31.00 beats his 32.00 and the 31.50 record, so a coach-timed 31.00 gets a *
  const rec=[{grp:'A',g:'M',ev:'50 FR',name:'Old Holder',time:31.5,date:'2026-01-01',kind:'practice'}];
  const mk=()=>{ const p={id:'p0',practice:true,date:'2026-11-01',course:'SCY',events:[{idx:0,num:'1',title:'50 FR',dist:50,stroke:'FR',relay:false,course:'SCY'}],heats:[{k:'a',ev:0,heat:1}],entries:[{id:'pa',ev:0,hk:'a',lane:1,swimmers:['ben']}],swims:{pa:{time:32,at:Date.parse('2026-11-01T10:00:00Z'),tags:[],note:''}}};
    const d=meet(); d.practice=true; d.date='2026-11-21'; return [p,d]; };
  const [p,d]=mk(); const S=server(T.partySnapshot(d,roster())); const A=helper(S,'alex',[3]); const L=link(S,'alex');
  finish(A,'e3',31.0); T.partyQueue(A); await T.partyFlush(A,L.rpc); T.partyApply(d,S.rows(),{alex:'Alex'});
  const D={meets:{p0:p,m1:d},roster:roster(),records:rec};
  ok(T.starIndex0(D).stars.has('m1|e3'),'a helper\'s time earns the * exactly like the coach\'s would');
  A.swims.e3.dq=true; A.swims.e3.dqReason='No touch at the turn'; T.partyQueue(A); await T.partyFlush(A,L.rpc); T.partyApply(d,S.rows(),{alex:'Alex'});
  eq([d.swims.e3.dq,d.swims.e3.dqReason,d.swims.e3.time],[true,'No touch at the turn',31.0]);
  const idx=T.starIndex0(D); ok(!idx.stars.has('m1|e3')&&!idx.best.has('m1|e3'),'DQ: no *, not a best'); eq(T.entryTime(d.swims.e3),null,'no time for bests or cuts');
  delete A.swims.e3.dq; delete A.swims.e3.dqReason; T.partyQueue(A); await T.partyFlush(A,L.rpc); T.partyApply(d,S.rows(),{alex:'Alex'});
  ok(!d.swims.e3.dq&&T.starIndex0(D).stars.has('m1|e3'),'the helper took the DQ off: the * is back'); });

test('a helper\'s DQ never removes a DQ the coach made',()=>{
  const m=meet(); m.swims.e3={tags:[],note:'',time:31,dq:true,dqReason:'False start'};
  T.partyApply(m,[{user_id:'alex',entry_id:'e3',time:31,dq:false,rev:1}],{alex:'Alex'}); eq([m.swims.e3.dq,m.swims.e3.dqReason],[true,'False start']);
  T.partyApply(m,[{user_id:'alex',entry_id:'e3',time:31,dq:true,dq_reason:'Scissors kick',rev:2}],{alex:'Alex'}); eq(m.swims.e3.dqReason,'False start','the coach\'s reason stays'); });

test('a lane that isn\'t theirs is turned down and stays on the helper\'s phone; it isn\'t retried until it changes',async()=>{
  const S=server(T.partySnapshot(meet(),roster())); const P=helper(S,'alex',[3]); const L=link(S,'alex');
  finish(P,'e4',33.1); T.partyQueue(P); await T.partyFlush(P,L.rpc);
  eq(S.rows().length,0); eq(T.partyRefused(P).map(x=>x.entry_id),['e4'],'kept on the phone'); eq(T.partyPending(P).length,0);
  const calls=L.calls; await T.partyFlush(P,L.rpc); eq(L.calls,calls,'not sent again');
  S.members.alex.lanes=[3,4]; P.lanes=[3,4]; P.swims.e4.time=33.0; T.partyQueue(P); await T.partyFlush(P,L.rpc);
  eq(S.rows().map(x=>x.time),[33.0],'sent once it is their lane'); eq(T.partyRefused(P).length,0); });

test('a removed helper is turned away at once and their unsent times stay on their phone',async()=>{
  const S=server(T.partySnapshot(meet(),roster())); const P=helper(S,'alex',[3]); const L=link(S,'alex');
  finish(P,'e3',31.42); T.partyQueue(P); S.members.alex.status='removed';
  const r=await T.partyFlush(P,L.rpc); eq([r.refused,P.member],['no_access','removed']); eq(T.partyPending(P).length,1); eq(S.rows().length,0); });

test('after the host ends the party, times timed before the end still get through (for 12 hours)',async()=>{
  const S=server(T.partySnapshot(meet(),roster())); const P=helper(S,'alex',[3]); const L=link(S,'alex');
  finish(P,'e3',31.42); T.partyQueue(P); L.mode='down'; await T.partyFlush(P,L.rpc);
  S.status='ended'; S.endedAt=Date.now(); L.mode='up'; await T.partyFlush(P,L.rpc); eq([S.rows().length,P.party],[1,'ended']);
  const P2=helper(S,'sam',[4]); finish(P2,'e4',33); T.partyQueue(P2); S.endedAt=Date.now()-13*36e5; const r=await T.partyFlush(P2,link(S,'sam').rpc);
  eq(r.refused,'ended','too late'); eq(T.partyPending(P2).length,1,'still kept on the phone'); });

test('helpers get the heats and first names only: no times, notes, entered best times or roster details',()=>{
  const m=meet(); m.swims.e3={time:31,note:'secret note',tags:['tired']}; m.timers.h1={t0:5,laps:{},fin:{}}; m.notes='coach notes';
  const snap=T.partySnapshot(m,roster()); const j=JSON.stringify(snap);
  ok(!/secret|tired|coach notes|private|31\.2|Ruiz|Ortiz/.test(j),'nothing private: '+j.slice(0,200));
  eq(snap.names,{ben:{first:'Ben',last:'R.'},cal:{first:'Cal',last:'N.'},dan:{first:'Danny',last:'O.'}});
  ok(!('swims' in snap)&&!('timers' in snap),'no swims or timers');
  eq(T.partySnapshot({id:'L1',lesson:true,entries:[],events:[],heats:[]},roster()),null,'a lesson is never sent to helpers'); });

test('each helper\'s timer only has their lanes or swimmers; the host sees who times what',()=>{
  const snap=T.partySnapshot(meet(),roster());
  eq(T.partyMine(snap,[3,5],[]).map(e=>e.id),['e3','e5']); eq(T.partyMine(snap,[],['cal']).map(e=>e.id),['e4']); eq(T.partyMine(snap,[],[]).length,0);
  const hm=T.partyHelpMeet({id:'p1',snap,lanes:[4],swimmers:[]}); eq([hm.party,hm.entries.map(e=>e.id),hm.heats.length],[true,['e4'],1]);
  const own=T.partyOwnersOf(snap.entries,{a:{status:'approved',lanes:[3],swimmers:[],name:'Alex'},b:{status:'approved',lanes:[3],swimmers:['dan'],name:'Sam'},c:{status:'pending',lanes:[4],name:'Pat'}});
  eq(own,{e3:['Alex','Sam'],e5:['Sam']}); });

test('party codes: six letters and numbers that can\'t be misread (no O/0, I/1, L)',()=>{
  ok(T.partyCodeOk('k7q4p2')&&T.partyCodeOk(' K7Q-4P2 '),'typed loosely'); ok(!T.partyCodeOk('K7Q4P0')&&!T.partyCodeOk('K7Q4P')&&!T.partyCodeOk('ILOVE1')); eq(T.partyCode('k7q-4p2'),'K7Q4P2'); });

test('host-side party fields survive a sync between the host\'s own devices',()=>{
  const a=meet(); T.partyApply(a,[{user_id:'alex',entry_id:'e3',time:31.42,rev:1},{user_id:'sam',entry_id:'e3',time:31.65,rev:1}],{alex:'Alex',sam:'Sam'}); a.updatedAt=2;
  const b=meet(); b.updatedAt=1;
  const m=T.mergeMeet(b,a); eq(Object.keys(m.swims.e3.reports).sort(),['alex','sam']); eq([m.swims.e3.time,m.swims.e3.by],[31.42,'Alex']);
  const m2=T.mergeMeet(a,b); eq(Object.keys(m2.swims.e3.reports).sort(),['alex','sam'],'either way round'); });

(async()=>{ for(const [name,fn] of queue){ try{ await fn(); pass++; console.log('  ok   '+name); }catch(e){ fail++; fails.push(name); console.log('  FAIL '+name+'\n       '+e.message); } }
  console.log('\n'+pass+' passed, '+fail+' failed'+(fail?'\nFailed: '+fails.join('; '):'')); process.exit(fail?1:0); })();
