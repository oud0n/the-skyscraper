import test from 'node:test';
import assert from 'node:assert/strict';
import {capture, restore} from '../src/snapshot.js';
import {createSample21Tower,createStarterTower} from '../src/world.js';

for (const [name,create] of [['starter',createStarterTower],['sample',createSample21Tower]]) {
  test('T5a '+name+' exact resume across peak and settlement',()=>{
    const w=create();
    for(const sec of [0,3600,600,10800,21600,14398,2,3600]) {
      w.step(sec);
      const copy=restore(capture(w)).world;
      assert.deepEqual(copy,w);
      for(const s of copy.shafts) {
        for(const a of Object.values(s.queues).flat()) assert.ok(copy.agents.includes(a));
        for(const o of s.onboard) assert.ok(copy.agents.includes(o.ag));
      }
      const dt=22*3600-w.timeSec+3600;
      const other=structuredClone(w);
      Object.setPrototypeOf(other,Object.getPrototypeOf(w));
      for(const t of [600,dt-600]) {
        other.step(t); copy.step(t);
        assert.deepEqual(copy,other);
      }
    }
  });
}
function sampleWithPassenger() {
  const w=createSample21Tower();
  for(let i=0;i<3600;i++) {
    w.step(2);
    if(w.shafts.some(s=>s.onboard.length)) return w;
  }
  assert.fail('No passenger boarded during the morning rush');
}

test('T5a reject split passenger, duplicate, missing, allow historical references',()=>{
  const w=sampleWithPassenger();
  const s=w.shafts.find(s=>s.onboard.length);
  const a=s.onboard[0].ag;
  s.onboard[0].ag=structuredClone(a);
  assert.throws(()=>capture(w));
  s.onboard[0].ag=a;
  s.onboard.push(s.onboard[0]);
  assert.throws(()=>capture(w));
  s.onboard.pop();
  const rider=s.onboard.shift();
  assert.throws(()=>capture(w));
  s.onboard.unshift(rider);
  s.reserved={agId:'ag_0',floor:1,dir:1,size:2};
  assert.deepEqual(restore(capture(w)).world,w);
  const bad=capture(w);
  bad.data.world.ownerCash++;
  assert.throws(()=>restore(bad));
});
test('T5a reject malformed coordinates, passenger destination and view',()=>{
  const w=sampleWithPassenger();
  const a=w.agents[0],x=a.x;
  a.x=-1;assert.throws(()=>capture(w));a.x=x;
  const passenger=w.shafts.find(s=>s.onboard.length).onboard[0];
  const floor=passenger.destFloor;
  passenger.destFloor=0;assert.throws(()=>capture(w));passenger.destFloor=floor;
  for(const view of [{speed:'1'},{zoom:9,col:1,row:2},{observations:{}},{comparison:{original:[1]}}]) {
    assert.throws(()=>capture(w,view));
  }
});
test('T5a reject missing or malformed trip data in queue and future spawns',()=>{
  const w=createSample21Tower();
  for(let i=0;i<5000 && !w.agents.some(a=>a.state==='queue');i++) w.step(2);
  const a=w.agents.find(a=>a.state==='queue');
  const spec=a.spec;
  delete a.spec;
  assert.throws(()=>capture(w));
  for(const field of ['homeUnitId','origX','destF','kind','role','size','tie','btype','deadline','start']){
    a.spec={...spec,[field]:null};
    assert.throws(()=>capture(w),field);
  }
  a.spec=spec;
  assert.deepEqual(restore(capture(w)).world,w);
  delete w.pendingSpawns[0].role;
  assert.throws(()=>capture(w));
});
