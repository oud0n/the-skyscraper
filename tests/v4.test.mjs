import test from 'node:test';
import assert from 'node:assert/strict';
import {createSample21Tower,createStarterTower} from '../src/world.js';
import {signals,lines,waitLevel,queueText} from '../src/signals.js';
import {accessMap} from '../src/access.js';
import {hasNoisyNeighbor,unitWidthCells} from '../src/valuation.js';
import {panAxis,spans,extension} from '../src/floor.js';
import {commitQuote} from '../src/touch.js';
import {capture,restore} from '../src/snapshot.js';

test('T1 separate carts from customers without counting incomplete trips as failures',()=>{
  for(const use of ['shop','hotel']){
    const w=createSample21Tower();
    const u=w.placeUnit(use,'M','std',2,17).unit;
    function alerts(){
      const a=accessMap(w);
      signals(w,a);
      assert(!a.has(w.units.find(x=>x.use==='security').id));
      return a.get(u.id).alerts;
    }
    assert(alerts()[0].route);
    assert(w.toggleShaftStop(w.shafts[0].id,2).ok);
    assert(alerts()[0].service && !alerts()[0].red);
    const m=w._ensureUnitMetric(u.id);
    m.serviceTotal=3;
    assert(w.toggleShaftStop(w.shafts[2].id,2).ok);
    for(const late of [0,1]){
      m.late=late;
      assert(!alerts().some(a=>a.service));
    }
    u.crimeDamagedQ=1;
    u.askPrice=9999;
    assert(alerts()[0].crime && alerts().some(a=>a.price));
    u.crimeDamagedQ=0;
    u.askPrice=10;
    assert(!alerts().some(a=>a.price||a.crime));
    w.agents=[{state:'queue',spec:{homeUnitId:u.id},stepIdx:0,route:{steps:[{fromFloor:1,toFloor:2}]}}];
    for(const sec of [59,60,89,90]){
      w.agents[0].joinTime=w.timeSec-sec;
      assert.equal(alerts().find(a=>a.step)?.red,sec>=60?sec>=90:undefined);
    }
  }
});
test('T1 noise boundary and sold condo price',()=>{
  const w=createSample21Tower();
  const u=w.units.find(u=>u.use==='condo');
  const shop=w.units.find(u=>u.use==='shop');
  for(const gap of [6,7]) assert.equal(hasNoisyNeighbor(u,[{...shop,floor:u.floor,x:u.x+unitWidthCells(u.use,u.size)+gap}]),gap===6);
  u.soldPrice=1000;
  u.askPrice=100000;
  const a=accessMap(w);signals(w,a);assert(a.get(u.id).alerts.some(i=>i.price));
});
test('T2 right and left, first gap only, funds, stale quote, continuous span',()=>{
  for(const dir of [-1,1]){
    const w=createStarterTower();
    w.placeFloorRange(2,18,19);
    w.placeFloorRange(2,23,24);
    const span=spans(w,2)[dir===1?0:1];
    const plan=n=>extension(w,span,dir,n*dir*14,14);
    assert(plan(0).error && plan(-1).error);
    assert.equal(plan(1).added.length,1);
    const q=plan(40);
    assert.deepEqual(q.cells,[20,21,22]);
    w.ownerCash=q.cost-1;
    assert(!commitQuote(w,q).ok);
    w.ownerCash=q.cost;
    assert(commitQuote(w,q).ok);
    assert.equal(w.ownerCash,0);
    assert(!commitQuote(w,q).ok);
    assert.equal(spans(w,2).length,1);
    assert(plan(1).error);
  }
});
test('T2 no lower support, outward movement clamped at board, lobby unchanged',()=>{
  const w=createStarterTower();
  w.placeFloorRange(2,10,11);
  assert(extension(w,spans(w,2)[0],-1,-20,14).error);
  const q=extension(w,spans(w,1)[0],-1,-1000,14);
  assert.equal(q.cells[0],0);
  assert(commitQuote(w,q).ok);
  assert.equal(w.lobbies[1].length,28);
});
test('T3 axis threshold and tie',()=>{
  assert.equal(panAxis(7,0),null);
  assert.equal(panAxis(-8,0),'x');
  assert.equal(panAxis(0,9),'y');
  assert.equal(panAxis(6,-6),'y');
});
test('T4 mixed line occupancy, time boundaries and pure order',()=>{
  assert.deepEqual([29,30,59,60,89,90].map(waitLevel),[0,1,1,2,2,3]);
  for(const n of [0,1,9,10,11,24,25]){
    const q=Array.from({length:n},(_,i)=>({joinTime:i,size:1,spec:{}}));
    const s={stops:[1],queues:{'1:1':q}};
    const row=lines(s,100)[0];
    assert.equal(row?.icons.length||0,Math.min(10,n));
    assert.equal(row?.people||0,n);
  }
  const family={joinTime:1,size:4,spec:{}}, cart={joinTime:1,size:3,spec:{hasCart:true}};
  const sh={stops:[1],queues:{'2:-1':[cart],'2:1':[family]}};
  const orig=structuredClone(sh);
  const row=lines(sh,92)[0];
  assert.equal(row.icons[0].a,family);
  assert.equal(row.icons.length,5);
  assert.equal(row.carts,1);
  assert.match(queueText(sh,92),/停車外.*↑4人.*↓0人.*台車1台/);
  assert.deepEqual(sh,orig);
});
test('T4 T5a paused queue survives stop deletion or shaft removal',()=>{
  const w=createSample21Tower();
  for(let i=0;i<6000;i++){
    w.step(2);
    const sh=w.shafts.find(s=>!s.onboard.length && lines(s,w.timeSec).length);
    if(!sh)continue;
    const row=lines(sh,w.timeSec)[0];
    const {a}=row.entries[0];
    sh.stops=sh.stops.filter(f=>f!==row.floor);
    assert(!lines(sh,w.timeSec)[0].stopped);
    assert.deepEqual(restore(capture(w)).world,w);
    assert(w.removeEntity('shaft',sh.id).ok);
    const copy=restore(capture(w)).world;
    assert(copy.agents.some(p=>p.id===a.id && p.state==='queue'));
    copy.step(1000);w.step(1000);assert.deepEqual(copy,w);
    return;
  }
  assert.fail('missing queue');
});
test('T4 adjacent queues at minimum zoom keep labels in separate lanes',async()=>{
  const {drawLines}=await import('../src/signals.js');
  const labels=[];
  const ctx=new Proxy({measureText:t=>({width:t.length*7}),fillText:(t,x,y,width)=>labels.push({t,x,y,width})},
    {get:(obj,k)=>obj[k]??(()=>{})});
  const r={ctx,rulerW:44,viewW:390,viewH:600,cellW:10,floorH:24,floorToBottomY:()=>400,cellToX:x=>x*10};
  const shafts=[12,14].map(x=>({x,stops:[1],queues:{'1:1':Array.from({length:25},()=>({joinTime:0,size:1,spec:{}}))}}));
  drawLines(r,{shafts,timeSec:123});
  assert.deepEqual(labels.map(l=>l.t),['25','!123s','25','!123s']);
  assert(labels.every(l=>l.width<20));
});
