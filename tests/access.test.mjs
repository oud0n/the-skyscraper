import test from 'node:test';
import assert from 'node:assert/strict';
import {createSample21Tower, TowerWorld} from '../src/world.js';
import {serializeWorld} from '../src/storage.js';
import {sinceChange,accessMap, inspectAccess, previewRoom, presetImpact, signature, linkCost} from '../src/access.js';

function sample(use='office') {
  const w=createSample21Tower();
  const {unit:u}=w.placeUnit(use,'M','std',2,17);
  assert.ok(u);
  return {w,u};
}

test('T01 preview has no side effects, general and service routes differ',()=>{
  const {w,u}=sample('hotel');
  const key=signature(w);
  assert.equal(previewRoom(w,{...u,x:24}).gaps.length,3);
  assert.equal(signature(w),key);
  assert.ok(w.toggleShaftStop(w.shafts[2].id,2).ok);
  assert.equal(inspectAccess(w,u).gaps.length,2);
  assert.ok(w.placeLink('esc',1,16,1).ok);
  assert.deepEqual(inspectAccess(w,u).gaps,['1Fへ帰れません']);
  assert.ok(w.placeLink('esc',1,17,-1).ok);
  assert.deepEqual(inspectAccess(w,u).gaps,[]);
  w.toggleShaftStop(w.shafts[2].id,2);
  assert.deepEqual(inspectAccess(w,u).gaps,['台車が到達不可']);
  assert.equal(accessMap(w).has(w.units.find(s=>s.use==='security').id),false);
  w.lobbies[1]=[];
  assert.equal(inspectAccess(w,u).inbound,null);
});

test('T03 candidate vs travelled segments survive re-routing',()=>{
  const {w,u}=sample();
  const room=w.units.find(s=>s.floor===21);
  const route=inspectAccess(w,room).inbound;
  assert.deepEqual(route.steps.map(s=>s.toFloor),[9,21]);
  assert.equal(w.dayMetrics.byUnit[room.id]?.lastPath,undefined);
  w.step(7200);
  assert.deepEqual(w.dayMetrics.byUnit[room.id].lastPath.map(s=>s.toFloor),[9,21]);
  assert.equal(w.dayMetrics.byUnit[u.id]?.lastPath,undefined);
  const a={spec:{homeUnitId:u.id,kind:'commute'},stepIdx:0,route,phase:'out'};
  w._advanceAfterStep(a);
  a.stepIdx=0;
  a.route={steps:[{mode:'stairs',fromFloor:9,toFloor:10}]};
  w._advanceAfterStep(a);
  assert.deepEqual(w.dayMetrics.byUnit[u.id].lastPath.map(s=>s.toFloor),[9,10]);
});

test('T04 link costs, failure and removal preserve authoritative world state',()=>{
  const {w,u}=sample();
  const key=signature(w);
  const money=w.ownerCash;
  assert.equal(w.placeLink('stairs',1,0).ok,false);
  assert.equal(w.ownerCash,money);
  w.ownerCash=0;
  assert.equal(w.placeLink('stairs',1,15).ok,false);
  assert.equal(signature(w),key);
  w.ownerCash=money;
  const cost=linkCost(w,'stairs',1,15);
  assert.equal(w.placeLink('stairs',1,15).cost,cost);
  assert.equal(inspectAccess(w,u).gaps.length,0);
  assert.ok(w.removeEntity('link',w.links.at(-1).id).ok);
  assert.equal(inspectAccess(w,u).gaps.length,2);
});

for(const method of ['EV','stairs'])test('T05 '+method+' recovery and quarter separation',()=>{
  const {w,u}=sample();
  w.step(22*3600-w.timeSec);
  assert.match(u.lastReason,/1Fから到達不可/);
  assert.equal(w.lastReport.get(u.id).metrics?.trips??0,0);
  if(method==='EV')w.toggleShaftStop(w.shafts[0].id,2);
  else w.placeLink('stairs',1,15);
  assert.equal(inspectAccess(w,u).gaps.length,0);
  assert.ok(u.warningQ);
  w.step(22*3600-w.timeSec);
  assert.equal(u.warningQ,0);
  assert.equal(w.lastReport.get(u.id).occupied,true);
  assert.ok(w.lastReport.get(u.id).metrics.trips>0);
  assert.equal(w.lastReport.get(u.id).metrics.unconnected,0);
  assert.equal(w.lastReport.get(u.id).metrics.lastPath.at(-1).mode,method==='EV'?'ev':'stairs');
  const data=serializeWorld(w);
  assert.ok(!('lastReport' in data));
  assert.equal(TowerWorld.fromSaveData(data).lastReport.size,0);
});

test('T01 past failures after repair and shop warnings',()=>{
  const {w,u}=sample('shop');
  w.settleQuarter();
  assert.match(u.lastReason,/到達不可/);
  const b=sample();
  b.w.planDaySchedule();
  b.w.step(50000);
  b.w.toggleShaftStop(b.w.shafts[0].id,2);
  b.w.step(1000);
  assert.match(b.u.lastReason,/当期の未接続率/);
});

for(const name of ['A','B','C'])test('T06 '+name+' preview, third shaft, invalidation and restoration',()=>{
  const {w,u}=sample();
  w.toggleShaftStop(w.shafts[0].id,2);
  const pair=w.shafts.slice(0,2).map(s=>s.stops.slice());
  const before=presetImpact(w,w.presetStops(name));
  assert.ok(before.lost.some(a=>a.u.id===u.id));
  assert.equal(signature(w),before.key);
  assert.ok(w.placeShaft(8,false,[1,2]).ok);
  assert.notEqual(signature(w),before.key);
  assert.equal(presetImpact(w,w.presetStops(name)).lost.length,0);
  assert.ok(w.applyStopPreset(name).ok);
  assert.deepEqual(w.shafts.at(-1).stops,[1,2]);
  assert.ok(w.replaceStops(pair,null).ok);
  assert.deepEqual(w.shafts.slice(0,2).map(s=>s.stops),pair);
});

test('T03/T05 pre-edit segments and later return failures are split by arrival time',()=>{
  const change={quarter:1,time:200,trips:1,failed:0};
  const m={trips:1,unconnected:1,lastPath:[{arrived:200},{arrived:210}]};
  const actual=sinceChange(m,change,1);
  assert.equal(actual.trips,0);
  assert.equal(actual.failed,1);
  assert.deepEqual(actual.path,[{arrived:210}]);
  assert.equal(sinceChange(m,change,2).path.length,2);
});
