import { TowerWorld } from './world.js';
import { GRID_WIDTH_CELLS, MAX_FLOOR } from './constants.js';
import { validateSaveData, serializeWorld } from './storage.js';

const keys = Object.keys(new TowerWorld());
function check(ok) {
  if (!ok) throw new Error('自動保存の内容が不正です');
}
const floor = f => Number.isInteger(f) && f >= 1 && f <= MAX_FLOOR;
const cell = x => Number.isInteger(x) && x >= 0 && x < GRID_WIDTH_CELLS;

// Accidental corruption guard. Preserve Set/Map order, and validate aliases separately.
function checksum(data) {
  const str = JSON.stringify(data, (key, value) => {
    check(!['__proto__','constructor','prototype'].includes(key));
    if (typeof value === 'number') check(Number.isFinite(value));
    if (value instanceof Map) return {map:[...value]};
    if (value instanceof Set) return {set:[...value]};
    return value;
  });
  let hash = 2166136261;
  for (let i=0; i<str.length; i++) hash = Math.imul(hash ^ str.charCodeAt(i),16777619);
  return hash >>> 0;
}

const tripRoles = new Map([
  ['commute','worker'],['leave','worker'],['lunch_rt','worker'],
  ['res_out','resident'],['res_in','resident'],['hotel_in','guest'],['hotel_out','guest'],
  ['service_cart','service'],['shop_vis','visitor']
]);

function validateTrip(sp) {
  check(sp && tripRoles.has(sp.kind) && tripRoles.get(sp.kind)===sp.role);
  check(typeof sp.homeUnitId==='string' && sp.homeUnitId.length>0);
  check(floor(sp.origF) && floor(sp.destF) && cell(sp.origX) && cell(sp.destX));
  check([sp.start,sp.deadline,sp.tie].every(Number.isFinite) && [0,1,2].includes(sp.btype));
  check(Number.isInteger(sp.size) && sp.size>=1 && sp.size<=3);
  if(sp.kind==='service_cart') check(sp.hasCart===true && sp.isService===true && sp.size===3);
  if(sp.kind==='lunch_rt'||sp.kind==='shop_vis')
    check(typeof sp.targetShopId==='string' && Number.isFinite(sp.staySec));
}

function validatePeople(w) {
  const people = new Map(w.agents.map(a=>[a.id,a]));
  const seen = new Set();
  function member(a, state, s) {
    check(people.get(a.id)===a && !seen.has(a) && a.state===state);
    const step = a.route.steps[a.stepIdx];
    check(step.mode==='ev' && step.id===s.id);
    seen.add(a);
    return people.get(a.id);
  }
  for (const s of w.shafts) {
    for (const [key,list] of Object.entries(s.queues)) {
      check(Array.isArray(list));
      list.forEach((a,i)=>{
        list[i] = member(a,'queue',s);
        const st = a.route.steps[a.stepIdx];
        check(key===st.fromFloor+':'+Math.sign(st.toFloor-st.fromFloor));
      });
    }
    for (const rider of s.onboard) {
      rider.ag=member(rider.ag,'ev_ride',s);
      check(floor(rider.destFloor) && rider.destFloor===rider.ag.route.steps[rider.ag.stepIdx].toFloor);
    }
    // A reservation can outlive the queue entry until dispatch next runs.
    if (s.reserved) check(typeof s.reserved.agId==='string' && floor(s.reserved.floor));
  }
  for (const a of people.values()) {
    validateTrip(a.spec);
    check(a.spec.role===a.role && a.spec.size===a.size && ['out','back','dropin'].includes(a.phase));
    check([a.waitTotal,a.missed,a.skipsHere,a.stayTimer,a.linkTimer,a.linkTotal,a.fatigueTotal].every(Number.isFinite));
    check(typeof a.switched==='boolean' && typeof a.dropinChecked==='boolean');
    check(floor(a.linkStartF) && floor(a.linkEndF));
    check(['walk','queue','ev_ride','link_ride','shop_stay'].includes(a.state));
    check(floor(a.floor) && Number.isFinite(a.x) && a.x>=0 && a.x<GRID_WIDTH_CELLS);
    check(Number.isFinite(a.y) && a.y>=1 && a.y<=MAX_FLOOR && cell(a.targetX));
    check(Number.isInteger(a.stepIdx) && Number.isFinite(a.joinTime) && Number.isInteger(a.size) && a.size>0);
    check(Array.isArray(a.route.steps) && a.stepIdx>=0 && a.stepIdx<=a.route.steps.length);
    for(const step of a.route.steps) {
      check(['ev','stairs','esc'].includes(step.mode) && typeof step.id==='string');
      check(floor(step.fromFloor) && floor(step.toFloor) && cell(step.x));
    }
    if (a.state==='ev_ride') check(seen.has(a));
    if (a.state==='queue' && !seen.has(a)) {
      const st=a.route.steps[a.stepIdx];
      check(st.mode==='ev' && !w.shafts.some(s=>s.id===st.id));
    }
  }
}

function validateView(v) {
  const allowed=['buildingId','previousSpeed','speed','comparison','observations','origin','trackedId','lastChange','zoom','col','row'];
  check(v && Object.getPrototypeOf(v)===Object.prototype && Object.keys(v).every(k=>allowed.includes(k)));
  if ('buildingId' in v) check(typeof v.buildingId==='string' && !!v.buildingId);
  if ('speed' in v) check([0,1,3,10,25].includes(v.speed));
  if ('previousSpeed' in v) check([1,3,10,25].includes(v.previousSpeed));
  if ('zoom' in v || 'col' in v || 'row' in v)
    check([v.zoom,v.col,v.row].every(Number.isFinite) && v.zoom>=.7 && v.zoom<=2);
  if (v.trackedId!=null) check(typeof v.trackedId==='string');
  if (v.lastChange!=null) check(typeof v.lastChange.id==='string' && Number.isInteger(v.lastChange.count) && typeof v.lastChange.floor==='string');
  if (v.origin!=null) check([v.origin.zoom,v.origin.x,v.origin.y].every(Number.isFinite));
  if (v.observations!=null) {
    check(v.observations instanceof Map);
    for (const [id,m] of v.observations)
      check(typeof id==='string' && [m.quarter,m.time,m.trips,m.failed].every(Number.isFinite));
  }
  if (v.comparison!=null) {
    const {key,original}=v.comparison;
    check(typeof key==='string' && Array.isArray(original) && original.length===2 &&
      original.every(list=>Array.isArray(list) && list.length && list.every(floor)));
  }
}

function validate(w) {
  check(keys.every(k=>Object.hasOwn(w,k)) && Object.keys(w).length===keys.length);
  check(w.linkReady instanceof Map && w.lastReport instanceof Map);
  check(typeof w.name==='string' && Number.isFinite(w.ownerCash));
  for (const n of [w.day,w.quarter,w.nextId,w.starRank]) check(Number.isSafeInteger(n) && n>0);
  check(Number.isInteger(w.rngState) && w.rngState>=0 && w.rngState<=0xffffffff);
  for (const [f,cells] of Object.entries(w.floors)) check(floor(+f) && cells instanceof Set && [...cells].every(cell));
  for (const [f,cells] of Object.entries(w.lobbies)) check(floor(+f) && cells.every(cell));
  const ids=new Set();
  for (const item of [...w.units,...w.shafts,...w.links,...w.agents]) {
    check(typeof item.id==='string' && !ids.has(item.id));
    ids.add(item.id);
  }
  for (const s of w.shafts) check(cell(s.x) && s.stops.every((f,i)=>!i || f>s.stops[i-1]));
  for (const l of w.links) check(cell(l.x) && floor(l.fromFloor) && floor(l.toFloor));
  for(const sp of w.pendingSpawns) validateTrip(sp);
  check(w.pendingSpawns.every((p,i)=>Number.isFinite(p.start) && (!i || p.start>=w.pendingSpawns[i-1].start)));
  validateSaveData(serializeWorld(w));
  validatePeople(w);
}

export function capture(world, view={}) {
  const data = structuredClone({world,view,at:Date.now()});
  validate(data.world);
  validateView(data.view);
  return {format:'auto/1',data,check:checksum(data)};
}

export function restore(record) {
  check(record.format==='auto/1' && checksum(record.data)===record.check);
  const {world,view,at}=structuredClone(record.data);
  validate(world);
  validateView(view);
  check(Number.isFinite(at));
  return {world:Object.assign(new TowerWorld(),world),view,at};
}
