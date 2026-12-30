import { enumerateRoutes } from './routing.js';
import { unitWidthCells } from './valuation.js';
import { EQUIP_COSTS } from './constants.js';

export function reachableStops(w) {
  const topo = w.getTopology();
  const result = [];
  for (const s of w.shafts.filter(s=>!s.serviceOnly)) {
    for (const f of s.stops) {
      if (lobbyEntries(w).some(x=>enumerateRoutes(topo,1,x,f,s.x)[0])) result.push([f,s.x]);
    }
  }
  return result;
}

// One representative per continuous lobby span. No random route choice in diagnostics.
function lobbyEntries(w) {
  return [...(w.lobbies[1] || [])].sort((a,b) => a-b)
    .filter((v,i,a) => !i || v !== a[i-1]+1);
}

export function inspectAccess(w, u, topo = w.getTopology()) {
  const x = u.x + Math.floor(unitWidthCells(u.use, u.size) / 2);
  const entries = lobbyEntries(w);
  const find = (back, cart = false) => {
    for (const lobby of entries) {
      const ends = back ? [u.floor,x,1,lobby] : [1,lobby,u.floor,x];
      const route = enumerateRoutes(topo, ...ends, { isService: cart, hasCart: cart })[0];
      if (route) return { lobby, steps: route.steps };
    }
    return null;
  };
  const inbound = find(false);
  const outbound = find(true);
  const needsCart = ['hotel','shop'].includes(u.use);
  const cart = needsCart ? find(false, true) : null;
  const gaps = [];
  if (!inbound) gaps.push('1Fから到達不可');
  if (!outbound) gaps.push('1Fへ帰れません');
  if (needsCart && !cart) gaps.push('台車が到達不可');
  return { u, x, inbound, outbound, cart, needsCart, gaps };
}

export function accessMap(w, topology = w.getTopology()) {
  return new Map(w.units.filter(u => u.use !== 'security')
    .map(u => [u.id, inspectAccess(w,u,topology)]));
}

export function previewRoom(w, u) {
  const copy = Object.create(w);
  copy.floors = { ...w.floors, [u.floor]:new Set(w.floors[u.floor]) };
  const width = unitWidthCells(u.use,u.size);
  copy.ensureFloorSlab(u.floor,u.x,width);
  copy._connectSlabToNearestShaft(u.floor,u.x,width);
  return inspectAccess(copy,u);
}

export function linkCost(w, tool, floor, x) {
  return EQUIP_COSTS[tool].build + w._countMissingSlab(floor+1,x,2)*EQUIP_COSTS.floorCell.build;
}

export function signature(w) {
  return JSON.stringify([w.shafts.map(s=>[s.id,s.x,s.stops]),w.links,w.lobbies,
    Object.entries(w.floors).map(([fl,cells])=>[fl,[...cells]]),w.units.map(u=>u.id)]);
}

export function presetImpact(w, stops) {
  const pair = w.shafts.filter(s=>!s.serviceOnly).slice(0,2);
  const topo = w.getTopology();
  topo.shafts = w.shafts.map(s=>pair.includes(s) ? {...s,stops:stops[pair.indexOf(s)]} : s);
  const before = accessMap(w);
  const after = accessMap(w,topo);
  const lost = [...after.values()].filter(a=>a.gaps.some(g=>!before.get(a.u.id).gaps.includes(g)));
  const lines = pair.map((s,i)=>{
    const removed = s.stops.filter(f=>!stops[i].includes(f));
    return 'EV '+(i+1)+'　'+stops[i].join('・')+'F　除外 '+(removed.length? removed.join('・')+'F':'なし');
  });
  return { lost, lines, key:signature(w) };
}

export function describeSteps(steps) {
  return steps.map(s=>s.fromFloor+'F '+({ev:'EV',stairs:'階段',esc:'エスカレーター'}[s.mode])+' → '+s.toFloor+'F').join(' ／ ');
}

// Failures can occur on a return journey that started before the edit.
export function sinceChange(metrics, change, quarter) {
  const base = change?.quarter === quarter ? change : null;
  return {
    base,
    trips:(metrics?.trips ?? 0) - (base?.trips ?? 0),
    failed:(metrics?.unconnected ?? 0) - (base?.failed ?? 0),
    path:metrics?.lastPath?.filter(step=>!base || step.arrived > base.time),
  };
}
