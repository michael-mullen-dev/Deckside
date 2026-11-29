#!/usr/bin/env node
/* Deckside party mode: the real supabase-party.sql, on a real Postgres running inside Node (PGlite), with
   stand-ins for Supabase's sign-in (auth.uid, auth.jwt, the anon and authenticated roles).
   Checks that approval, lanes, removal and ending are enforced by the database itself, and runs the app's
   own sync code (from index.html) against it over a connection that drops.
   Needs PGlite, once:  npm i --no-save @electric-sql/pglite   then  node tests/party-db.test.js
   (or set PGLITE to the path of an installed copy). Nothing here touches your Supabase project. */
'use strict';
const fs=require('fs'), path=require('path'), vm=require('vm');
const {load}=require('./load-app');

(async()=>{
  let PGlite;
  try{ ({PGlite}=await import(process.env.PGLITE||'@electric-sql/pglite')); }
  catch(e){ console.log('skipped: PGlite is not installed. Run  npm i --no-save @electric-sql/pglite  first.'); process.exit(0); }
  const ctx=load(); vm.runInContext('this.T={partyQueue,partyPending,partyRefused,partyFlush,partyApply,partyCands,partyNeedsPick,partyPick,partySnapshot};',ctx); const T=ctx.T;

  let pass=0, fail=0; const fails=[];
  async function test(name,fn){ try{ await fn(); pass++; console.log('  ok   '+name); }catch(e){ fail++; fails.push(name); console.log('  FAIL '+name+'\n       '+(e&&e.message)); } }
  function eq(a,b,msg){ if(JSON.stringify(a)!==JSON.stringify(b)) throw new Error((msg?msg+': ':'')+'expected '+JSON.stringify(b)+', got '+JSON.stringify(a)); }
  function ok(v,msg){ if(!v) throw new Error(msg||'expected true'); }

  const db=new PGlite();
  // what a Supabase project already has: the auth schema, the two API roles, and full table rights for them by default
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create role anon nologin; create role authenticated nologin;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
    grant usage on schema auth to anon, authenticated; grant execute on all functions in schema auth to anon, authenticated;
    grant usage on schema public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;`);
  const sql=fs.readFileSync(path.join(__dirname,'..','supabase-party.sql'),'utf8');
  await test('the setup SQL runs, and running it a second time is safe',async()=>{ await db.exec(sql); await db.exec(sql); });

  const U={coach:'11111111-1111-4111-8111-111111111111',coach2:'22222222-2222-4222-8222-222222222222',alex:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',sam:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',pat:'cccccccc-cccc-4ccc-8ccc-cccccccccccc'};
  for(const id of Object.values(U)) await db.query('insert into auth.users(id) values ($1)',[id]);
  const ANON=new Set([U.alex,U.sam,U.pat]);
  // run one statement as a signed-in user (helpers are anonymous sign-ins, coaches are real accounts)
  async function as(uid,text,params){ await db.exec('reset role');
    await db.query("select set_config('request.jwt.claims', $1, false)",[uid?JSON.stringify({sub:uid,role:'authenticated',is_anonymous:ANON.has(uid)}):'']);
    await db.exec(uid?'set role authenticated':'set role anon');
    try{ return await db.query(text,params||[]); } finally{ await db.exec('reset role'); } }
  async function fails_(p,re,msg){ let err=null; try{ await p; }catch(e){ err=e; } ok(err,msg+': expected an error'); if(re) ok(re.test(String(err.message)),msg+': '+err.message); }
  const call=async(uid,fn,args,types)=>{ const r=await as(uid,`select public.${fn}(${args.map((_,i)=>'$'+(i+1)+(types&&types[i]?'::'+types[i]:'')).join(',')}) as r`,args); return r.rows[0].r; };
  // the same call the app makes through supabase-js: rpc(name, {p_party, p_rows, p_pending}) -> {data, error}
  const rpcFor=(uid,link)=>async(name,a)=>{ if(link&&link.mode==='down') throw new Error('Failed to fetch');
    try{ const d=await call(uid,'deckside_party_submit',[a.p_party,JSON.stringify(a.p_rows),a.p_pending],['uuid','jsonb','int']);
      if(link&&link.mode==='lose-reply') throw new Error('network connection was lost'); return {data:d,error:null}; }
    catch(e){ if(/lost/.test(e.message)) throw e; return {data:null,error:{message:e.message}}; } };

  // the meet, the way the host's phone sends it
  const meet={id:'m1',name:'Fall Invite',date:'2026-11-21',course:'SCY',events:[{idx:0,num:'7',title:'Boys 50 Free',dist:50,stroke:'FR',relay:false,course:'SCY'}],heats:[{k:'h1',ev:0,heat:1,of:1}],swims:{},timers:{},
    entries:[[3,'ben'],[4,'cal'],[5,'dan']].map(([l,s])=>({id:'e'+l,ev:0,hk:'h1',lane:l,swimmers:[s],relay:false,seed:30+l}))};
  const roster=[{id:'ben',first:'Ben',last:'Ruiz'},{id:'cal',first:'Cal',last:'Ng'},{id:'dan',first:'Dan',last:'Ortiz'}];
  const snap=T.partySnapshot(meet,roster);
  let party;

  await test('only a signed-in coach can start a party; a helper (anonymous) or a stranger cannot',async()=>{
    await fails_(call(U.alex,'deckside_party_start',['m1',JSON.stringify(snap),'Alex'],['text','jsonb','text']),/sign in/,'anonymous host');
    await fails_(call(null,'deckside_party_start',['m1',JSON.stringify(snap),'X'],['text','jsonb','text']),/permission denied/,'not signed in at all');
    party=await call(U.coach,'deckside_party_start',['m1',JSON.stringify(snap),'Coach Mike'],['text','jsonb','text']);
    ok(/^[A-HJ-NP-Z2-9]{6}$/.test(party.code),'code '+party.code); });

  await test('there is no list of parties: helpers and other coaches see no rows in any table',async()=>{
    for(const uid of [U.alex,U.coach2,null]) for(const t of ['deckside_parties','deckside_party_members','deckside_party_times']){
      let n; try{ n=(await as(uid,`select count(*)::int as n from public.${t}`)).rows[0].n; }catch(e){ n=/permission denied/.test(e.message)?0:-1; } eq(n,0,t+' as '+(uid||'anon')); } });

  await test('nobody can write to the tables directly, only through the checked functions',async()=>{
    await fails_(as(U.alex,"insert into public.deckside_party_times(party_id,user_id,entry_id,time) values ($1,$2,'e3',30)",[party.id,U.alex]),/permission denied/,'helper insert');
    await fails_(as(U.coach,"update public.deckside_parties set status='open' where id=$1",[party.id]),/permission denied/,'host update');
    await fails_(as(U.alex,"update public.deckside_party_members set status='approved'"),/permission denied/,'helper approving themselves'); });

  await test('a helper asks with the code and waits; they get no heats and can send nothing until approved',async()=>{
    const r=await call(U.alex,'deckside_party_request',[party.code.toLowerCase().replace(/(...)/,'$1-'),'Alex'],['text','text']);   // typed loosely: "k7q-4p2"
    eq([r.party_id,r.status,r.host_name],[party.id,'pending','Coach Mike']);
    const st=await call(U.alex,'deckside_party_state',[party.id,null],['uuid','timestamptz']); eq([st.member,st.meet],['pending',null]);
    const s=await call(U.alex,'deckside_party_submit',[party.id,JSON.stringify([{entry_id:'e3',time:31.4,rev:1,at:Date.now()}]),0],['uuid','jsonb','int']); eq(s.error,'no_access');
    const wrong=await call(U.sam,'deckside_party_request',['ZZZZZZ','Sam'],['text','text']); eq(wrong.error,'not_found');
    await fails_(call(U.coach2,'deckside_party_member_set',[party.id,U.alex,'approved',null,null],['uuid','uuid','text','int[]','text[]']),/not your party/,'another coach approving');
    const mine=(await as(U.alex,'select status from public.deckside_party_members')).rows; eq(mine,[{status:'pending'}],'a helper sees only their own request'); });

  await test('the host sees the request, approves it and gives lanes; the helper then gets the heats',async()=>{
    const mem=(await as(U.coach,'select user_id,name,status from public.deckside_party_members where party_id=$1',[party.id])).rows; eq(mem.map(x=>[x.name,x.status]),[['Alex','pending']]);
    await call(U.coach,'deckside_party_member_set',[party.id,U.alex,'approved','{3}',null],['uuid','uuid','text','int[]','text[]']);
    const st=await call(U.alex,'deckside_party_state',[party.id,null],['uuid','timestamptz']); eq([st.member,st.party,st.lanes],['approved','open',[3]]);
    ok(st.meet&&st.meet.entries.length===3&&!('swims' in st.meet),'heats, no times');
    const again=await call(U.alex,'deckside_party_state',[party.id,st.updated_at],['uuid','timestamptz']); eq(again.meet,null,'unchanged heats are not sent again'); });

  await test('a helper can only send their own lanes',async()=>{
    const s=await call(U.alex,'deckside_party_submit',[party.id,JSON.stringify([{entry_id:'e3',time:31.42,rev:1,at:Date.now()},{entry_id:'e4',time:33.1,rev:1,at:Date.now()},{entry_id:'nope',time:30,rev:1}]),0],['uuid','jsonb','int']);
    eq(s.ok.map(x=>[x.entry_id,x.rev]),[['e3',1]]); eq(s.rejected.map(x=>x.why),['not_yours','unknown']);
    const bad=await call(U.alex,'deckside_party_submit',[party.id,JSON.stringify([{entry_id:'e3',time:-4,rev:2},{entry_id:'e3',time:'abc',rev:3}]),0],['uuid','jsonb','int']);
    eq(bad.rejected.map(x=>x.why),['bad','bad'],'nonsense times are refused');
    const rows=(await as(U.coach,'select entry_id,time::float as time,rev from public.deckside_party_times')).rows; eq(rows,[{entry_id:'e3',time:31.42,rev:1}]); });

  await test('the app\'s own sync code over a dropping connection: every time arrives once, no duplicates',async()=>{
    await call(U.coach,'deckside_party_member_set',[party.id,U.alex,null,'{3,4,5}',null],['uuid','uuid','text','int[]','text[]']);
    const P={id:party.id,snap,lanes:[3,4,5],swimmers:[],timers:{},swims:{},outbox:{},acked:{},bad:{}}; const link={mode:'down'}; const rpc=rpcFor(U.alex,link);
    const fin=(eid,t)=>{ P.swims[eid]=Object.assign(P.swims[eid]||{},{time:t,splits:[+(t/2).toFixed(2),t],splitDist:25,at:Date.parse('2026-11-21T10:00:00Z')}); };
    fin('e4',33.1); fin('e5',29.95); T.partyQueue(P); let r=await T.partyFlush(P,rpc); ok(r.offline,'no signal');
    link.mode='lose-reply'; r=await T.partyFlush(P,rpc); eq(T.partyPending(P).length,2,'reply lost, so the phone still has them waiting');
    link.mode='up'; r=await T.partyFlush(P,rpc); eq([r.sent,r.pending],[2,0]); await T.partyFlush(P,rpc);
    fin('e5',29.9); T.partyQueue(P); await T.partyFlush(P,rpc);
    const rows=(await as(U.coach,"select entry_id,time::float as time,rev from public.deckside_party_times where user_id=$1 order by entry_id",[U.alex])).rows;
    eq(rows,[{entry_id:'e3',time:31.42,rev:1},{entry_id:'e4',time:33.1,rev:1},{entry_id:'e5',time:29.9,rev:2}],'one row per swim'); });

  await test('two helpers time the same swim: the database keeps both, and the host is asked to pick',async()=>{
    await call(U.sam,'deckside_party_request',[party.code,'Sam'],['text','text']);
    await call(U.coach,'deckside_party_member_set',[party.id,U.sam,'approved','{3}',null],['uuid','uuid','text','int[]','text[]']);
    await call(U.sam,'deckside_party_submit',[party.id,JSON.stringify([{entry_id:'e3',time:31.65,rev:1,at:Date.now()}]),0],['uuid','jsonb','int']);
    const rows=(await as(U.coach,'select t.user_id,t.entry_id,t.time::float as time,t.rev,m.name from public.deckside_party_times t join public.deckside_party_members m using (party_id,user_id) where t.entry_id=$1 order by m.name',['e3'])).rows;
    eq(rows.map(x=>[x.name,x.time]),[['Alex',31.42],['Sam',31.65]]);
    const m=JSON.parse(JSON.stringify(meet)); const names={}; for(const x of rows) names[x.user_id]=x.name;
    T.partyApply(m,rows,names); eq(m.swims.e3.time,31.42); ok(T.partyNeedsPick(m.swims.e3),'pick'); eq(T.partyCands(m.swims.e3).length,2); });

  await test('a removed helper loses access at once: no heats, nothing sent',async()=>{
    await call(U.coach,'deckside_party_member_set',[party.id,U.sam,'removed',null,null],['uuid','uuid','text','int[]','text[]']);
    const st=await call(U.sam,'deckside_party_state',[party.id,null],['uuid','timestamptz']); eq([st.member,st.meet],['removed',null]);
    const s=await call(U.sam,'deckside_party_submit',[party.id,JSON.stringify([{entry_id:'e3',time:31.6,rev:2,at:Date.now()}]),0],['uuid','jsonb','int']); eq(s.error,'no_access');
    const t=(await as(U.coach,'select time::float as time from public.deckside_party_times where user_id=$1',[U.sam])).rows; eq(t,[{time:31.65}],'their earlier time is untouched'); });

  await test('ending the party: the code stops working and helpers stop getting the heats; times from before still get through',async()=>{
    const P={id:party.id,snap,lanes:[3],swimmers:[],timers:{},swims:{e3:{time:31.38,at:Date.now()}},outbox:{},acked:{},bad:{}};
    P.outbox.e3={entry_id:'e3',time:31.38,splits:null,split_dist:null,dq:false,dq_reason:'',rev:5,at:Date.now()};
    await fails_(call(U.alex,'deckside_party_end',[party.id],['uuid']),/not your party/,'a helper ending it');
    await call(U.coach,'deckside_party_end',[party.id],['uuid']);
    eq((await call(U.pat,'deckside_party_request',[party.code,'Pat'],['text','text'])).error,'not_found','code is dead');
    const st=await call(U.alex,'deckside_party_state',[party.id,null],['uuid','timestamptz']); eq([st.party,st.meet],['ended',null]);
    const r=await T.partyFlush(P,rpcFor(U.alex)); eq([r.sent,r.pending],[1,0],'a time timed before the end still lands');
    await as(U.coach,'select 1'); await db.exec("update public.deckside_parties set ended_at = now() - interval '13 hours' where id = '"+party.id+"'");
    P.outbox.e3.rev=6; const r2=await T.partyFlush(P,rpcFor(U.alex)); eq(r2.refused,'ended','13 hours later it is closed for good'); });

  await test('a new party gets a new code; the old party\'s helpers have no access to it',async()=>{
    const p2=await call(U.coach,'deckside_party_start',['m1',JSON.stringify(snap),'Coach Mike'],['text','jsonb','text']); ok(p2.id!==party.id);
    const st=await call(U.alex,'deckside_party_state',[p2.id,null],['uuid','timestamptz']); eq(st.member,'none');
    const s=await call(U.alex,'deckside_party_submit',[p2.id,JSON.stringify([{entry_id:'e3',time:31,rev:1}]),0],['uuid','jsonb','int']); eq(s.error,'no_access');
    const open=(await as(U.coach,"select count(*)::int as n from public.deckside_parties where status='open'")).rows[0].n; eq(open,1,'starting a new one ended any other open party'); });

  console.log('\n'+pass+' passed, '+fail+' failed'+(fail?'\nFailed: '+fails.join('; '):'')); process.exit(fail?1:0);
})();
