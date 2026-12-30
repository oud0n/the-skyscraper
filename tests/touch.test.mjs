import test from 'node:test';
import assert from 'node:assert/strict';
import { quote, commitQuote, panelState, Contacts } from '../src/touch.js';
import { createStarterTower, createSample21Tower } from '../src/world.js';
import { serializeWorld } from '../src/storage.js';
import { USE_DEFS } from '../src/constants.js';

function snapshot(world) {
  const {savedAt, ...data} = serializeWorld(world);
  return structuredClone([data,world.nextId,world.agents,world.dayMetrics]);
}
for (const tool of ['floor','lobby','stairs','escUp','escDown','evPass','evSvc',...Object.keys(USE_DEFS)]) {
  test('T3 '+tool+' quote and charge once',()=>{
    const w=createStarterTower();
    if (tool.startsWith('ev')) w.placeFloor(2,12);
    const before=snapshot(w);
    const q=quote(w,{tool,cell:tool==='lobby'?2:12,floor:tool==='floor'||(USE_DEFS[tool]&&tool!=='security')?2:1,
      size:'M',grade:'std',end:tool==='floor'?24:undefined});
    assert.deepEqual(snapshot(w),before);
    assert.ok(q.cost>0,q.error);
    const cash=w.ownerCash;
    assert.ok(commitQuote(w,q).ok);
    assert.equal(w.ownerCash,cash-q.cost);
    assert.ok(!commitQuote(w,q).ok);
    assert.equal(w.ownerCash,cash-q.cost);
  });
}
test('T3 recheck rejects changed layout, boundaries, fees and insufficient funds without creating lobby',()=>{
  const w=createSample21Tower();
  w.step(600);
  const q=quote(w,{tool:'floor',cell:4,floor:22});
  w.placeFloor(22,4,1);
  const before=snapshot(w);
  assert.ok(commitQuote(w,q).current.cost<q.cost);
  assert.ok(quote(w,{tool:'stairs',cell:48,floor:1}).error);
  assert.deepEqual(snapshot(w),before);
  const lobby=quote(w,{tool:'lobby',cell:6,floor:15});
  assert.ok(lobby.cost);
  w.ownerCash=0;
  const poor=snapshot(w);
  assert.ok(!commitQuote(w,lobby).ok);
  assert.deepEqual(snapshot(w),poor);
  assert.equal(w.lobbies[15],undefined);
});
test('T3 additional slab and warning, different size and grade',()=>{
  const w=createStarterTower();
  const a=quote(w,{tool:'office',floor:2,cell:12,size:'S',grade:'std'});
  const b=quote(w,{tool:'office',floor:2,cell:12,size:'L',grade:'high'});
  assert.ok(a.gaps.length && b.cost>a.cost && b.added.length>a.added.length);
  assert.equal(quote(w,{tool:'escUp',floor:1,cell:12}).added.length,2);
});
test('T4 contact interruption, mixed targets, release order and recovery',()=>{
  for(const cancel of [true,false]) {
    const c=new Contacts();
    c.down(1,1,1,true);
    c.down(2,3,1,true);
    assert.deepEqual(c.pair(),{x:2,y:1,distance:2});
    c.down(3,1,1,false);
    assert.equal(c.pair(),null);
    for (const id of [2,3,1]) assert.ok(!c.end(id,cancel));
    c.down(4,1,1,true);
    assert.equal(c.end(4,cancel),!cancel);
    assert.ok(!c.end(4,true));
    c.down(5,1,1,true);
    c.blocked=true;
    assert.ok(!c.end(5));
    c.down(6,1,1,true);
    assert.ok(c.end(6));
  }
});
test('T5 pin and mutually exclusive drawers',()=>{
  for (const [w,h,right,pin] of [[719,900,false,false],[720,900,true,false],[600,540,true,false],
    [600,541,false,false],[767,600,true,false],[768,599,true,false],[768,600,true,true]]) {
    assert.deepEqual(panelState(w,h,true,'finance',{}),{right,canPin:pin,pinned:pin,visible:'finance'});
    assert.equal(panelState(w,h,pin,null,{}).visible,'inspect');
  }
});

test('T2 count link passengers including waiting families separately from carts', async()=>{
  const {linkUsage} = await import('../src/touch.js');
  const current={state:'link_ride',route:{steps:[{id:1},{id:2}]},stepIdx:1,size:3,spec:{kind:'res_in'}};
  const sample=[current,{...current,size:2},{...current,spec:{kind:'service_cart'}},
    {...current,stepIdx:0},{...current,state:'walk'}];
  assert.deepEqual(linkUsage(sample,2),{people:5,carts:1});
  assert.deepEqual(linkUsage(sample,1),{people:3,carts:0});
});
