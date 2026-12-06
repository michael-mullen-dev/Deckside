#!/usr/bin/env node
/* Deckside timer sync tests: putting a lane back on the clock, and adding seconds for a late start.
   No installs needed: run  node tests/timer.test.js  from the repo folder.
   Runs the app's real merge code (from index.html), the same one that joins this phone's copy of a meet
   with the cloud's or another phone's. */
'use strict';
const vm=require('vm');
const {load}=require('./load-app');
const ctx=load();
vm.runInContext('this.T={mergeMeet,clone};',ctx);
const {mergeMeet,clone}=ctx.T;

let pass=0, fail=0;
function test(name,fn){ try{ fn(); pass++; }catch(e){ fail++; console.log('FAIL',name,'\n  ',e.message); } }
function eq(a,b,msg){ if(JSON.stringify(a)!==JSON.stringify(b)) throw new Error((msg?msg+': ':'')+'expected '+JSON.stringify(b)+', got '+JSON.stringify(a)); }

const T0=1_800_000_000_000;
/* one heat, two lanes, a 50 timed with 25 splits */
function meet(){ return { id:'m1', rev:1, updatedAt:T0,
  events:[{idx:0,num:'1',dist:50,stroke:'Free',course:'SCY',title:'50 Free'}],
  heats:[{k:'h1',ev:0,heat:1}],
  entries:[{id:'a',hk:'h1',ev:0,lane:3,swimmers:['Ava Lee']},{id:'b',hk:'h1',ev:0,lane:4,swimmers:['Bo Kim']}],
  swims:{}, timers:{} }; }
/* both lanes finished: Ava 31.00, Bo 33.00 (copy as it sits in the cloud) */
function finished(){ const m=meet();
  m.timers.h1={hk:'h1',t0:T0,splitDist:25,laps:{a:[15000,31000],b:[16000,33000]},fin:{a:true,b:true},done:true,doneAt:T0+33000};
  m.swims={a:{time:31,splits:[15,31],splitDist:25,at:T0,tags:[],note:''},b:{time:33,splits:[16,33],splitDist:25,at:T0,tags:[],note:''}};
  m.updatedAt=T0+34000; return m; }
/* what resume does on this phone: the stop comes off, the lane is stamped, the heat is running again */
function resumed(m,id,at){ const T=m.timers.h1; T.laps[id].pop(); delete T.fin[id]; T.done=false; delete T.doneAt; (T.ed=T.ed||{})[id]=at;
  delete m.swims[id].time; delete m.swims[id].splits; m.updatedAt=at; return m; }

test('a resumed lane stays resumed when the cloud still has the old stop',()=>{
  const cloud=finished(), phone=resumed(finished(),'a',T0+40000);
  for(const mg of [mergeMeet(phone,cloud),mergeMeet(cloud,phone)]){
    const T=mg.timers.h1;
    eq(!!T.fin.a,false,'Ava is not finished'); eq(T.laps.a,[15000],'only her 25 split is left');
    eq(!!T.done,false,'the heat is running again'); eq(mg.swims.a.time,undefined,'her old time is gone');
    eq(!!T.fin.b,true,'Bo is untouched'); eq(mg.swims.b.time,33,'Bo keeps his time'); }
});

test('after resuming, the new finish wins over the old stop',()=>{
  const cloud=finished(), phone=resumed(finished(),'a',T0+40000);
  const T=phone.timers.h1; T.laps.a.push(36000); T.fin.a=true; T.done=true; T.doneAt=T0+36000;
  phone.swims.a=Object.assign(phone.swims.a,{time:36,splits:[15,36],splitDist:25,at:T0}); phone.updatedAt=T0+50000;
  for(const mg of [mergeMeet(phone,cloud),mergeMeet(cloud,phone)]){
    eq(mg.timers.h1.laps.a,[15000,36000],'new finish'); eq(mg.swims.a.time,36,'new time'); eq(!!mg.timers.h1.done,true,'heat done'); }
});

test('another phone that resumed a lane wins over this phone\'s older copy',()=>{
  const mine=finished(); mine.updatedAt=T0+60000;   // saved later, but knows nothing of the resume
  mine.swims.b.note='good turn';
  const other=resumed(finished(),'a',T0+40000);
  const mg=mergeMeet(mine,other);
  eq(!!mg.timers.h1.fin.a,false,'Ava back on the clock'); eq(mg.swims.a.time,undefined,'no old time'); eq(mg.swims.b.note,'good turn','other edits kept');
});

test('two copies with no resume still join as before',()=>{
  const x=meet(), y=meet();
  x.timers.h1={hk:'h1',t0:T0,splitDist:25,laps:{a:[15000,31000]},fin:{a:true}};
  y.timers.h1={hk:'h1',t0:T0,splitDist:25,laps:{b:[16000,33000]},fin:{b:true}};
  const mg=mergeMeet(x,y); eq(mg.timers.h1.laps,{a:[15000,31000],b:[16000,33000]}); eq([!!mg.timers.h1.fin.a,!!mg.timers.h1.fin.b],[true,true]); eq(!!mg.timers.h1.done,true,'every lane done');
});

test('seconds added for a late start survive a join with the old copy',()=>{
  const cloud=meet(); cloud.timers.h1={hk:'h1',t0:T0,splitDist:25,laps:{a:[5000]},fin:{}}; cloud.updatedAt=T0+6000;
  const phone=clone(cloud); const T=phone.timers.h1; T.s0=T0; T.t0=T0-10000; T.add=10000; T.addAt=T0+7000; T.laps.a=[15000]; phone.updatedAt=T0+7000;
  for(const mg of [mergeMeet(phone,cloud),mergeMeet(cloud,phone)]){
    eq(mg.timers.h1.t0,T0-10000,'clock started 10s earlier'); eq(mg.timers.h1.laps.a,[15000],'split moved with it, not doubled'); eq(mg.timers.h1.add,10000); }
});

test('a split from the other phone moves onto the late-start clock',()=>{
  const base=meet(); base.timers.h1={hk:'h1',t0:T0,splitDist:25,laps:{},fin:{}};
  const phone=clone(base); Object.assign(phone.timers.h1,{s0:T0,t0:T0-5000,add:5000,addAt:T0+2000}); phone.updatedAt=T0+2000;
  const other=clone(base); other.timers.h1.laps.b=[14000]; other.updatedAt=T0+14000;   // tapped on the old clock
  for(const mg of [mergeMeet(phone,other),mergeMeet(other,phone)]){
    eq(mg.timers.h1.t0,T0-5000); eq(mg.timers.h1.laps.b,[19000],'Bo\'s split reads on the new clock'); }
});

test('seconds taken off for an early start survive a join too',()=>{
  const cloud=meet(); cloud.timers.h1={hk:'h1',t0:T0,splitDist:25,laps:{a:[16000]},fin:{}}; cloud.updatedAt=T0+17000;
  const phone=clone(cloud); Object.assign(phone.timers.h1,{s0:T0,t0:T0+3000,add:-3000,addAt:T0+18000}); phone.timers.h1.laps.a=[13000]; phone.updatedAt=T0+18000;
  for(const mg of [mergeMeet(phone,cloud),mergeMeet(cloud,phone)]){ eq(mg.timers.h1.t0,T0+3000,'clock started 3s later'); eq(mg.timers.h1.laps.a,[13000],'split moved with it'); }
});

test('a restarted heat still replaces the old run',()=>{
  const old=meet(); old.timers.h1={hk:'h1',t0:T0,splitDist:25,laps:{a:[15000]},fin:{},s0:T0,add:0};
  const fresh=meet(); fresh.timers.h1={hk:'h1',t0:T0+90000,splitDist:25,laps:{},fin:{}}; fresh.updatedAt=T0+90000;
  eq(mergeMeet(old,fresh).timers.h1.t0,T0+90000); eq(mergeMeet(fresh,old).timers.h1.t0,T0+90000);
});

console.log(pass+' passed, '+fail+' failed'); if(fail) process.exit(1);
