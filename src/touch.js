import { GRID_WIDTH_CELLS, MAX_FLOOR, USE_DEFS } from './constants.js';
import { inspectAccess, signature } from './access.js';
import { TowerWorld } from './world.js';

function place(w, {tool, floor, cell, end, size, grade}) {
  if (floor < 1 || floor > MAX_FLOOR || cell < 0 || cell >= GRID_WIDTH_CELLS)
    return {ok:false, error:'範囲外'};
  if (tool === 'floor') return w.placeFloorRange(floor, cell, end ?? cell + 5);
  if (tool === 'lobby') return w.placeLobbyRange(floor, cell, end ?? cell + 5);
  if (USE_DEFS[tool]) return w.placeUnit(tool, size, grade, floor, cell);
  if (tool === 'evPass' || tool === 'evSvc') return w.placeShaft(cell, tool === 'evSvc');
  return w.placeLink(tool === 'stairs' ? 'stairs' : 'esc', floor, cell, tool === 'escDown' ? -1 : 1);
}

// Copy construction inputs only. Passengers and their routes stay in the live simulation.
export function quote(world, request) {
  const { floors, lobbies, units, links, shafts, nextId, ownerCash, starRank } = world;
  const copy = Object.assign(new TowerWorld(), structuredClone({
    floors, lobbies, units, links, nextId, ownerCash, starRank,
    shafts: shafts.map(({id, x, stops, serviceOnly}) => ({id, x, stops, serviceOnly}))
  }));
  const result = place(copy, request);
  if (!result.ok) return {request, error:result.error};
  const gaps = result.unit && request.tool !== 'security' ? inspectAccess(copy, result.unit).gaps : [];
  const added = [];
  for (const [floor, cells] of Object.entries(copy.floors)) {
    for (const cell of cells) if (!floors[floor]?.has(cell)) added.push([Number(floor),cell]);
  }
  return {request, cost:result.cost, gaps, added, cells:result.cells, layout:signature(copy)};
}

export function commitQuote(world, pending) {
  const current = quote(world, pending.request);
  if (current.error || JSON.stringify(current) !== JSON.stringify(pending)) {
    return {ok:false, current, error:current.error || '条件が変わりました。見積を確認してください'};
  }
  return place(world, pending.request);
}

export function panelState(width, height, pinned, overlay, selected) {
  const right = width >= 720 || (width > height && height <= 540);
  const canPin = width >= 768 && height >= 600;
  return {right, canPin, pinned:canPin && pinned, visible:overlay || (selected ? 'inspect' : null)};
}

export class Contacts {
  points = new Map();
  blocked = false;
  down(id, x, y, canvas) {
    this.points.set(id, {x,y,canvas});
    if (this.points.size > 1) this.blocked = true;
  }
  end(id, cancelled = false) {
    if (!this.points.delete(id)) return false;
    if (cancelled) this.blocked = true;
    const allow = !this.blocked;
    if (!this.points.size) this.blocked = false;
    return allow;
  }
  pair() {
    const [a,b] = this.points.values();
    if (this.points.size !== 2 || !a.canvas || !b.canvas) return null;
    return {x:(a.x+b.x)/2, y:(a.y+b.y)/2, distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  }
}

// A family is one agent, a service cart consumes capacity but is not a passenger.
export function linkUsage(agents, id) {
  let people = 0;
  let carts = 0;
  for (const agent of agents) {
    if (agent.state !== 'link_ride' || agent.route.steps[agent.stepIdx].id !== id) continue;
    if (agent.spec.kind === 'service_cart') carts++;
    else people += agent.size;
  }
  return {people,carts};
}
