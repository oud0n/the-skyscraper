/**
 * Core Real-Time Simulation World (DOM-independent pure ES module).
 * Implements vertical circulation (Esc > EV > Stairs), Service EV carts,
 * real estate valuation & security load, and full Save/Load hydration.
 */

import {
  DAY_SECONDS,
  DEMAND_PER_1F_LOBBY_PAX,
  EQUIP_COSTS,
  ESC_INTERVAL_SEC,
  ESC_TRAVEL_SEC,
  EV_ALIGHT_SEC_PER_PAX,
  EV_BOARD_SEC_PER_PAX,
  EV_DOOR_CLOSE_SEC,
  EV_DOOR_OPEN_SEC,
  EV_PASS_CAP,
  EV_SVC_CAP,
  GRADE_PARAMS,
  GRID_WIDTH_CELLS,
  LANDING_BAY_CAP,
  LOBBY_FLOORS,
  MAX_FLOOR,
  SECURITY_CAP_PER_ROOM,
  SHOP_UNIT_MARGIN,
  SIZE_PARAMS,
  STAIR_DOWN_SEC,
  STAIR_INTERVAL_SEC,
  STAIR_UP_SEC,
  START_TIME_SEC,
  SWITCH_MIN_GAIN_SEC,
  USE_DEFS,
  VACANT_CARRY_COST,
  WAIT_WINDOW_SEC,
  WALK_SEC_PER_CELL,
} from './constants.js';
import {
  chooseRoute,
  enumerateRoutes,
  evFlightSec,
  nominalShaftCycleSec,
} from './routing.js';
import {
  computeCrimeProbability,
  computeEnvScore,
  computeFixedOpexQuarterly,
  computeSecurityLoad,
  computeUnitStress,
  defaultBasePrice,
  estimateBuildingValuation,
  fairMarketWtp,
  hasNoisyNeighbor,
  unitBuildCost,
  unitPax,
  unitWidthCells,
  valuationModifier,
} from './valuation.js';

export class TowerWorld {
  constructor(name = 'The Skyscraper', seed = 12345) {
    this.name = name;
    this.day = 1;
    this.quarter = 1;
    this.timeSec = START_TIME_SEC;
    this.ownerCash = 20000;
    this.starRank = 1;
    this.rngState = seed >>> 0;
    this.nextId = 1;

    // Floor slabs: floor (1..MAX_FLOOR) -> Set<cellX>
    this.floors = {};
    // Lobbies: floor -> number[] (cellX)
    this.lobbies = {};
    this.units = [];
    this.shafts = [];
    this.links = [];
    this.history = [];
    this.lastReport = new Map();
    this.eventLog = [];

    // Dynamic daily state (rebuilt / reset cleanly on day start or load)
    this.agents = [];
    this.pendingSpawns = [];
    this.linkReady = new Map();
    this.dayMetrics = this._emptyDayMetrics();
    this.lastValuation = {
      fixedOpex: 0,
      noiQ: 0,
      realEstateValue: 0,
      securityLoad: 0,
      securityCap: 0,
      crimeProb: 0,
    };
  }

  _rand() {
    // Deterministic LCG (Numerical Recipes)
    this.rngState = (Math.imul(1664525, this.rngState) + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  _allocId(prefix) {
    const id = `${prefix}_${this.nextId}`;
    this.nextId += 1;
    return id;
  }

  _log(message, level = 'info') {
    this.eventLog.unshift({
      timeSec: this.timeSec,
      day: this.day,
      level,
      message,
    });
    if (this.eventLog.length > 40) this.eventLog.pop();
  }

  _emptyDayMetrics() {
    return {
      byUnit: {},
      byShaft: {},
      totalTrips: 0,
      completedOntime: 0,
      completedLate: 0,
      abandonedPre: 0,
      abandonedShop: 0,
      unconnected: 0,
      dropInEntries: 0,
      shopEntriesTotal: 0,
      bayOverflowTotal: 0,
    };
  }

  _ensureUnitMetric(unitId) {
    if (!this.dayMetrics.byUnit[unitId]) {
      this.dayMetrics.byUnit[unitId] = {
        waits: [],
        missed: 0,
        late: 0,
        trips: 0,
        unconnected: 0,
        fatigueSum: 0,
        fatigueN: 0,
        shopEntries: 0,
        dropInEntries: 0,
        abandonedPre: 0,
        serviceOk: 0,
        serviceTotal: 0,
        transfersSum: 0,
        bayOverflow: 0,
      };
    }
    return this.dayMetrics.byUnit[unitId];
  }

  _ensureShaftRuntime(sh) {
    if (!sh.queues) sh.queues = {};
    if (!sh.history) sh.history = {};
    if (!sh.onboard) sh.onboard = [];
    if (sh.carY === undefined) sh.carY = sh.carFloor;
    if (sh.state === undefined) sh.state = 'idle';
    if (sh.stateTimer === undefined) sh.stateTimer = 0;
    if (sh.targetFloor === undefined) sh.targetFloor = sh.carFloor;
    if (sh.reserved === undefined) sh.reserved = null;
    if (sh.maxBay === undefined) sh.maxBay = 0;
    if (sh.boardedToday === undefined) sh.boardedToday = 0;
    if (sh.missedToday === undefined) sh.missedToday = 0;
    sh.cap = sh.serviceOnly ? EV_SVC_CAP : EV_PASS_CAP;
    sh.cycleSec = nominalShaftCycleSec(sh.stops, sh.cap);
    for (const fl of sh.stops) {
      for (const d of [1, -1]) {
        const key = `${fl}:${d}`;
        if (!sh.queues[key]) sh.queues[key] = [];
        if (!sh.history[key]) sh.history[key] = [];
      }
    }
  }

  // --- Spatial / Floor helpers ---

  hasSlabRange(floor, xStart, width) {
    if (floor < 1 || floor > MAX_FLOOR) return false;
    if (xStart < 0 || xStart + width > GRID_WIDTH_CELLS) return false;
    const slab = this.floors[floor];
    if (!slab) return false;
    for (let cx = xStart; cx < xStart + width; cx += 1) {
      if (!slab.has(cx)) return false;
    }
    return true;
  }

  hasLowerSupport(floor, xStart, width) {
    if (floor < 1 || floor > MAX_FLOOR) return false;
    if (xStart < 0 || xStart + width > GRID_WIDTH_CELLS) return false;
    if (floor === 1) return true;
    return this.hasSlabRange(floor - 1, xStart, width);
  }

  resolveFloorSpan(floor, startX, endX) {
    if (floor < 1 || floor > MAX_FLOOR) {
      return { ok: false, cells: [], error: `階数が範囲外です（1〜${MAX_FLOOR}F）` };
    }
    if (startX < 0 || startX >= GRID_WIDTH_CELLS) {
      return { ok: false, cells: [], error: '盤面の外にはみ出しています' };
    }
    if (floor >= 2 && !this.hasLowerSupport(floor, startX, 1)) {
      return { ok: false, cells: [], error: `下の階（${floor - 1}F）に床がないため建設できません` };
    }
    const clampedEnd = Math.max(0, Math.min(GRID_WIDTH_CELLS - 1, endX));
    const step = clampedEnd >= startX ? 1 : -1;
    const cells = [];
    for (let cx = startX; ; cx += step) {
      if (floor >= 2 && !this.hasLowerSupport(floor, cx, 1)) break;
      cells.push(cx);
      if (cx === clampedEnd) break;
    }
    if (cells.length === 0) {
      return { ok: false, cells: [], error: `下の階（${floor - 1}F）に床がないため建設できません` };
    }
    cells.sort((a, b) => a - b);
    return { ok: true, cells };
  }

  resolveFloorCells(floor, x, width = 6) {
    return this.resolveFloorSpan(floor, x, x + Math.max(1, width) - 1);
  }

  ensureFloorSlab(floor, xStart, width) {
    if (!this.floors[floor]) this.floors[floor] = new Set();
    let added = 0;
    for (let x = xStart; x < xStart + width; x += 1) {
      if (x >= 0 && x < GRID_WIDTH_CELLS && !this.floors[floor].has(x)) {
        this.floors[floor].add(x);
        added += 1;
      }
    }
    return added;
  }

  isFloorConnected(floor, x1, x2) {
    const slab = this.floors[floor];
    if (!slab) return false;
    const lo = Math.min(Math.round(x1), Math.round(x2));
    const hi = Math.max(Math.round(x1), Math.round(x2));
    for (let x = lo; x <= hi; x += 1) {
      if (!slab.has(x)) return false;
    }
    return true;
  }

  getDemandCapPax() {
    const lobby1Cells = (this.lobbies[1] || []).length;
    return lobby1Cells * DEMAND_PER_1F_LOBBY_PAX;
  }

  getOccupiedPax() {
    let total = 0;
    for (const u of this.units) {
      if (u.occupied && u.use !== 'security') {
        total += unitPax(u.use, u.size);
      }
    }
    return total;
  }

  getTopology() {
    return {
      shafts: this.shafts,
      links: this.links,
      isFloorConnected: (fl, x1, x2) => this.isFloorConnected(fl, x1, x2),
    };
  }

  // --- Construction & Editing Actions ---

  placeFloorRange(floor, startX, endX, { free = false } = {}) {
    const resolved = this.resolveFloorSpan(floor, startX, endX);
    if (!resolved.ok) return { ok: false, error: resolved.error };
    const existing = this.floors[floor] || new Set();
    const newCells = resolved.cells.filter((cx) => !existing.has(cx));
    if (newCells.length === 0) {
      return { ok: false, error: 'すでに床が敷設されています' };
    }
    const cost = free ? 0 : newCells.length * EQUIP_COSTS.floorCell.build;
    if (this.ownerCash < cost) return { ok: false, error: `資金不足です（必要 ${cost}）` };
    this.ownerCash -= cost;
    if (!this.floors[floor]) this.floors[floor] = new Set();
    for (const cx of newCells) {
      this.floors[floor].add(cx);
    }
    this.refreshValuation();
    return { ok: true, cost, cells: newCells };
  }

  placeFloor(floor, x, width = 6, opts = {}) {
    return this.placeFloorRange(floor, x, x + Math.max(1, width) - 1, opts);
  }

  placeLobbyRange(floor, startX, endX, { free = false } = {}) {
    if (!LOBBY_FLOORS.has(floor)) {
      return { ok: false, error: `ロビーは ${Array.from(LOBBY_FLOORS).join('・')} 階のみ設置可能です` };
    }
    const resolved = this.resolveFloorSpan(floor, startX, endX);
    if (!resolved.ok) return { ok: false, error: resolved.error };
    if (!this.lobbies[floor]) this.lobbies[floor] = [];
    const existing = new Set(this.lobbies[floor]);
    const newCells = resolved.cells.filter((cx) => !existing.has(cx));
    if (newCells.length === 0) return { ok: false, error: 'すでにロビーが設置されています' };
    const cost = free ? 0 : newCells.length * EQUIP_COSTS.lobbyCell.build;
    if (this.ownerCash < cost) return { ok: false, error: `資金不足です（必要 ${cost}）` };
    this.ownerCash -= cost;
    for (const cx of newCells) {
      this.lobbies[floor].push(cx);
    }
    this.lobbies[floor].sort((a, b) => a - b);
    if (!this.floors[floor]) this.floors[floor] = new Set();
    for (const cx of resolved.cells) {
      this.floors[floor].add(cx);
    }
    this.refreshValuation();
    return { ok: true, cost, cells: newCells };
  }

  placeLobby(floor, x, width = 6, opts = {}) {
    return this.placeLobbyRange(floor, x, x + Math.max(1, width) - 1, opts);
  }

  placeUnit(use, size, grade, floor, x, { free = false, occupied = true, customAskPrice = null } = {}) {
    const def = USE_DEFS[use];
    if (!def) return { ok: false, error: `不明な用途: ${use}` };
    const effSize = def.supportsSize ? size : 'S';
    const effGrade = def.supportsGrade ? grade : 'std';
    if (floor === 1 && use !== 'security') {
      return { ok: false, error: '1階はロビー（または警備室）専用です' };
    }
    if (floor < 1 || floor > MAX_FLOOR) return { ok: false, error: `階数が範囲外です（1〜${MAX_FLOOR}F）` };
    const w = unitWidthCells(use, effSize);
    if (x < 0 || x + w > GRID_WIDTH_CELLS) return { ok: false, error: '盤面の外にはみ出しています' };
    if (floor >= 2 && !this.hasLowerSupport(floor, x, w)) {
      return { ok: false, error: `下の階（${floor - 1}F）に床がないため建設できません` };
    }

    // Check overlap with existing units on same floor
    for (const u of this.units) {
      if (u.floor !== floor) continue;
      const uw = unitWidthCells(u.use, u.size);
      if (!(x + w <= u.x || u.x + uw <= x)) {
        return { ok: false, error: '他の区画と重なっています' };
      }
    }

    const slabNeeded = this._countMissingSlab(floor, x, w);
    const buildCost = free ? 0 : unitBuildCost(use, effSize, effGrade) + slabNeeded * EQUIP_COSTS.floorCell.build;
    if (this.ownerCash < buildCost) {
      return { ok: false, error: `資金不足です（必要 ${buildCost}）` };
    }

    this.ownerCash -= buildCost;
    this.ensureFloorSlab(floor, x, w);

    const askPrice = customAskPrice !== null ? customAskPrice : defaultBasePrice(use, effSize, effGrade);
    const unit = {
      id: this._allocId(use),
      use,
      size: effSize,
      grade: effGrade,
      floor,
      x,
      askPrice,
      occupied: use === 'security' ? true : occupied,
      warningQ: 0,
      crimeDamagedQ: 0,
      soldPrice: def.isCondoSale && occupied ? askPrice : 0,
      lastStress: 0,
      lastModifier: 1.0,
      lastEffectivePrice: askPrice,
      lastWtp: askPrice,
      lastNoi: 0,
      lastReason: '稼働中',
    };
    this.units.push(unit);
    // Bridge floor slab toward nearest shaft on same floor only where supported by floor below
    this._connectSlabToNearestShaft(floor, x, w);
    this.refreshValuation();
    return { ok: true, unit, cost: buildCost };
  }

  _countMissingSlab(floor, x, w) {
    const slab = this.floors[floor];
    if (!slab) return w;
    let missing = 0;
    for (let cx = x; cx < x + w; cx += 1) {
      if (!slab.has(cx)) missing += 1;
    }
    return missing;
  }

  _connectSlabToNearestShaft(floor, x, w) {
    const stopsHere = this.shafts.filter((s) => s.stops.includes(floor));
    if (stopsHere.length === 0) return;
    let bestX = stopsHere[0].x;
    let bestDist = Infinity;
    for (const sh of stopsHere) {
      const dist = Math.abs(sh.x - (x + w / 2));
      if (dist < bestDist) {
        bestDist = dist;
        bestX = sh.x;
      }
    }
    const lo = Math.min(x, bestX);
    const hi = Math.max(x + w - 1, bestX);
    if (this.hasLowerSupport(floor, lo, hi - lo + 1)) {
      this.ensureFloorSlab(floor, lo, hi - lo + 1);
    }
  }

  getSupportedFloorsAtX(x) {
    const floors = [];
    for (let fl = 1; fl <= MAX_FLOOR; fl += 1) {
      if (!this.hasSlabRange(fl, x, 1)) break;
      floors.push(fl);
    }
    return floors;
  }

  placeShaft(x, serviceOnly = false, stops = null, { free = false } = {}) {
    if (x < 1 || x >= GRID_WIDTH_CELLS - 1) return { ok: false, error: '横位置が範囲外です' };
    if (this.shafts.some((s) => Math.abs(s.x - x) < 2)) {
      return { ok: false, error: '他のEVシャフトと間隔（2セル以上）が必要です' };
    }
    if (!this.hasSlabRange(1, x, 1)) {
      return { ok: false, error: '1Fにロビーまたは床がある位置にEVを設置してください' };
    }

    const supportedFloors = this.getSupportedFloorsAtX(x);
    let initialStops;
    if (stops) {
      initialStops = Array.from(new Set(stops)).sort((a, b) => a - b);
      for (const fl of initialStops) {
        if (!this.hasSlabRange(fl, x, 1) || (fl >= 2 && !this.hasLowerSupport(fl, x, 1))) {
          return { ok: false, error: `${fl}Fのこの位置には床がないためEVを設置できません` };
        }
      }
    } else {
      initialStops = supportedFloors;
    }
    if (initialStops.length < 2) {
      return { ok: false, error: 'EV設置にはこの位置に2F以上の床が必要です（先に「フロア」で上階を作成してください）' };
    }

    const cost = free ? 0 : (serviceOnly ? EQUIP_COSTS.evSvc.build : EQUIP_COSTS.evPass.build);
    if (this.ownerCash < cost) return { ok: false, error: `資金不足です（必要 ${cost}）` };

    this.ownerCash -= cost;
    const shaft = {
      id: this._allocId(serviceOnly ? 'svc_ev' : 'ev'),
      x,
      serviceOnly,
      stops: initialStops,
      carFloor: initialStops[0] || 1,
      carY: initialStops[0] || 1,
      carDir: 1,
    };
    this._ensureShaftRuntime(shaft);
    this.shafts.push(shaft);
    this.refreshValuation();
    return { ok: true, shaft, cost };
  }

  toggleShaftStop(shaftId, floor) {
    const sh = this.shafts.find((s) => s.id === shaftId);
    if (!sh) return { ok: false, error: 'EVが見つかりません' };
    if (floor < 1 || floor > MAX_FLOOR) return { ok: false, error: '階数が範囲外です' };
    const idx = sh.stops.indexOf(floor);
    if (idx >= 0) {
      if (sh.stops.length <= 2) return { ok: false, error: 'EVには最低2つの停車階が必要です' };
      sh.stops.splice(idx, 1);
    } else {
      const supported = this.getSupportedFloorsAtX(sh.x);
      if (!supported.includes(floor)) {
        return { ok: false, error: `${floor}Fまで床が繋がっていないため停車階にできません（下の階からフロアを建設してください）` };
      }
      sh.stops.push(floor);
      sh.stops.sort((a, b) => a - b);
    }
    // Invalidate stale wait history on modified shaft
    sh.history = {};
    this._ensureShaftRuntime(sh);
    this._log(`${sh.id} の停車階を更新: [${sh.stops.join(', ')}]`);
    this.refreshValuation();
    return { ok: true, stops: sh.stops.slice() };
  }

  extendShaftToFloor(shaftId, targetFloor) {
    const sh = this.shafts.find((s) => s.id === shaftId);
    if (!sh) return { ok: false, error: 'EVが見つかりません' };
    if (targetFloor < 1 || targetFloor > MAX_FLOOR) return { ok: false, error: '階数が範囲外です' };
    const supported = this.getSupportedFloorsAtX(sh.x);
    if (!supported.includes(targetFloor)) {
      return { ok: false, error: `${targetFloor}Fまで床が繋がっていないため延伸できません` };
    }
    const minStop = Math.min(...sh.stops);
    const maxStop = Math.max(...sh.stops);
    if (targetFloor <= minStop) {
      return { ok: false, error: `最下停車階（${minStop}F）より上の階を指定してください` };
    }
    if (targetFloor === maxStop) {
      return { ok: true, stops: sh.stops.slice(), unchanged: true };
    }
    if (targetFloor < maxStop && sh.onboard && sh.onboard.some((o) => o.destFloor > targetFloor)) {
      return { ok: false, error: '上階へ向かう乗客が降りてから短縮してください' };
    }
    if (targetFloor > maxStop) {
      sh.stops.push(targetFloor);
      sh.stops.sort((a, b) => a - b);
    } else {
      sh.stops = sh.stops.filter((fl) => fl <= targetFloor);
      if (!sh.stops.includes(targetFloor)) sh.stops.push(targetFloor);
      sh.stops.sort((a, b) => a - b);
      if (sh.carFloor > targetFloor) {
        sh.carFloor = targetFloor;
        sh.carY = targetFloor;
      }
    }
    sh.history = {};
    this._ensureShaftRuntime(sh);
    this._log(`${sh.id} の最上停車階を ${targetFloor}F に変更しました`);
    this.refreshValuation();
    return { ok: true, stops: sh.stops.slice() };
  }

  applyStopPreset(preset) {
    const passShafts = this.shafts.filter((s) => !s.serviceOnly);
    if (passShafts.length < 2) return { ok: false, error: '標準EVが2基以上必要です' };
    const stops = this.presetStops(preset);
    if (!stops) return { ok:false, error:'不明なプリセット' };
    return this.replaceStops(stops, preset);
  }

  presetStops(preset) {
    if (!['A','B','C'].includes(preset)) return null;
    return { A:[[1,9],[9,21]], B:[[1,9],[1,21]], C:[[1,9,21],[1,9,21]] }[preset];
  }

  replaceStops([stops0, stops1], preset) {
    const [ev0, ev1] = this.shafts.filter(s=>!s.serviceOnly);
    if (!ev1) return { ok:false, error:'標準EVが2基以上必要です' };
    const sup0 = this.getSupportedFloorsAtX(ev0.x);
    const sup1 = this.getSupportedFloorsAtX(ev1.x);
    if (!stops0.every((fl) => sup0.includes(fl)) || !stops1.every((fl) => sup1.includes(fl))) {
      return { ok: false, error: 'プリセット適用には9F・21Fまで床が繋がっている必要があります' };
    }
    ev0.stops = stops0;
    ev1.stops = stops1;
    for (const sh of [ev0, ev1]) {
      sh.history = {};
      this._ensureShaftRuntime(sh);
    }
    this._log(preset === null ? '停車階を復元しました' : `停車階プリセット ${preset} を適用しました`);
    this.refreshValuation();
    return { ok: true };
  }

  placeLink(kind, floor, x, direction = 1, { free = false } = {}) {
    // kind: 'stairs' (bidirectional floor <-> floor+1) or 'esc' (unidirectional)
    if (floor < 1 || floor >= MAX_FLOOR) return { ok: false, error: `設置可能階は 1〜${MAX_FLOOR - 1}F です` };
    if (x < 0 || x + 2 > GRID_WIDTH_CELLS) return { ok: false, error: '盤面の外にはみ出しています' };
    if (!this.hasSlabRange(floor, x, 2)) {
      return { ok: false, error: `${floor}Fのこの位置に床がないため設置できません（先に床を敷設してください）` };
    }
    const fromFloor = direction >= 0 ? floor : floor + 1;
    const toFloor = direction >= 0 ? floor + 1 : floor;

    const dup = this.links.some(
      (l) => l.kind === kind && l.x === x && l.fromFloor === fromFloor && l.toFloor === toFloor
    );
    if (dup) return { ok: false, error: '同じ位置に同設備がすでにあります' };

    const upperMissing = this._countMissingSlab(floor + 1, x, 2);
    const baseCost = kind === 'stairs' ? EQUIP_COSTS.stairs.build : EQUIP_COSTS.escUp.build;
    const cost = free ? 0 : baseCost + upperMissing * EQUIP_COSTS.floorCell.build;
    if (this.ownerCash < cost) return { ok: false, error: `資金不足です（必要 ${cost}）` };
    this.ownerCash -= cost;

    const link = {
      id: this._allocId(kind),
      kind,
      x,
      fromFloor,
      toFloor,
    };
    this.links.push(link);
    this.ensureFloorSlab(floor + 1, x, 2);
    this._connectSlabToNearestShaft(floor, x, 2);
    this._connectSlabToNearestShaft(floor + 1, x, 2);
    this.refreshValuation();
    return { ok: true, link, cost };
  }

  canPlace(tool, floor, x, { size = 'M', grade = 'std' } = {}) {
    if (floor < 1 || floor > MAX_FLOOR || x < 0 || x >= GRID_WIDTH_CELLS) {
      return { ok: false, width: 1, height: 1, reason: '範囲外' };
    }
    if (tool === 'floor') {
      const r = this.resolveFloorCells(floor, x, 6);
      if (!r.ok) return { ok: false, width: Math.min(6, GRID_WIDTH_CELLS - x), height: 1, reason: r.error };
      const existing = this.floors[floor] || new Set();
      const hasNew = r.cells.some((cx) => !existing.has(cx));
      return { ok: hasNew, width: r.cells.length, height: 1, reason: hasNew ? '' : '敷設済み' };
    }
    if (tool === 'lobby') {
      if (!LOBBY_FLOORS.has(floor)) {
        return { ok: false, width: Math.min(6, GRID_WIDTH_CELLS - x), height: 1, reason: 'ロビー設置不可階' };
      }
      const r = this.resolveFloorCells(floor, x, 6);
      if (!r.ok) return { ok: false, width: Math.min(6, GRID_WIDTH_CELLS - x), height: 1, reason: r.error };
      const existing = new Set(this.lobbies[floor] || []);
      const hasNew = r.cells.some((cx) => !existing.has(cx));
      return { ok: hasNew, width: r.cells.length, height: 1, reason: hasNew ? '' : '設置済み' };
    }
    if (USE_DEFS[tool]) {
      const def = USE_DEFS[tool];
      const effSize = def.supportsSize ? size : 'S';
      const w = unitWidthCells(tool, effSize);
      if (floor === 1 && tool !== 'security') {
        return { ok: false, width: w, height: 1, reason: '1Fはロビー/警備室専用' };
      }
      if (x + w > GRID_WIDTH_CELLS) return { ok: false, width: w, height: 1, reason: '盤面外' };
      if (floor >= 2 && !this.hasLowerSupport(floor, x, w)) {
        return { ok: false, width: w, height: 1, reason: `${floor - 1}Fの床が必要` };
      }
      for (const u of this.units) {
        if (u.floor !== floor) continue;
        const uw = unitWidthCells(u.use, u.size);
        if (!(x + w <= u.x || u.x + uw <= x)) {
          return { ok: false, width: w, height: 1, reason: '他区画と重複' };
        }
      }
      return { ok: true, width: w, height: 1, reason: '' };
    }
    if (tool === 'evPass' || tool === 'evSvc') {
      if (x < 1 || x >= GRID_WIDTH_CELLS - 1) return { ok: false, width: 1, height: 1, reason: '範囲外' };
      if (this.shafts.some((s) => Math.abs(s.x - x) < 2)) {
        return { ok: false, width: 1, height: 1, reason: 'EV間隔不足' };
      }
      const supported = this.getSupportedFloorsAtX(x);
      if (supported.length < 2) {
        return { ok: false, width: 1, height: 1, reason: '2F以上の床が必要' };
      }
      return { ok: true, width: 1, height: supported.length, baseFloor: 1, reason: '' };
    }
    if (['stairs', 'escUp', 'escDown'].includes(tool)) {
      if (floor >= MAX_FLOOR || x + 2 > GRID_WIDTH_CELLS) {
        return { ok: false, width: 2, height: 2, reason: '範囲外' };
      }
      if (!this.hasSlabRange(floor, x, 2)) {
        return { ok: false, width: 2, height: 2, reason: `${floor}Fの床が必要` };
      }
      const kind = tool === 'stairs' ? 'stairs' : 'esc';
      const fromFloor = tool === 'escDown' ? floor + 1 : floor;
      const toFloor = tool === 'escDown' ? floor : floor + 1;
      const dup = this.links.some(
        (l) => l.kind === kind && l.x === x && l.fromFloor === fromFloor && l.toFloor === toFloor
      );
      return { ok: !dup, width: 2, height: 2, reason: dup ? '設置済み' : '' };
    }
    return { ok: true, width: 1, height: 1, reason: '' };
  }

  setUnitAskPrice(unitId, newAskPrice) {
    const u = this.units.find((item) => item.id === unitId);
    if (!u || u.use === 'security') return { ok: false, error: '価格変更できない対象です' };
    if (!Number.isFinite(newAskPrice) || newAskPrice < 10) {
      return { ok: false, error: '基準価格は 10 以上で指定してください' };
    }
    u.askPrice = Math.round(newAskPrice);
    this.refreshValuation();
    return { ok: true };
  }

  removeEntity(kind, id) {
    if (kind === 'unit') {
      const idx = this.units.findIndex((u) => u.id === id);
      if (idx < 0) return { ok: false, error: '区画が見つかりません' };
      const u = this.units[idx];
      if (USE_DEFS[u.use].isCondoSale && u.occupied && u.soldPrice > 0) {
        if (this.ownerCash < u.soldPrice) {
          return { ok: false, error: `入居中の分譲住居撤去には返金 ${u.soldPrice} が必要です` };
        }
        this.ownerCash -= u.soldPrice;
      }
      this.units.splice(idx, 1);
      this.refreshValuation();
      return { ok: true };
    }
    if (kind === 'shaft') {
      const idx = this.shafts.findIndex((s) => s.id === id);
      if (idx < 0) return { ok: false, error: 'EVが見つかりません' };
      const sh = this.shafts[idx];
      if (sh.onboard && sh.onboard.length > 0) {
        return { ok: false, error: '乗車中の乗客が降りるまで撤去できません' };
      }
      this.shafts.splice(idx, 1);
      this.refreshValuation();
      return { ok: true };
    }
    if (kind === 'link') {
      const idx = this.links.findIndex((l) => l.id === id);
      if (idx < 0) return { ok: false, error: '設備が見つかりません' };
      this.links.splice(idx, 1);
      this.refreshValuation();
      return { ok: true };
    }
    if (kind === 'lobby') {
      return { ok: false, error: 'ロビーは建物の要となるため撤去できません' };
    }
    if (kind === 'slab') {
      const [flStr, cxStr] = String(id).split(':');
      const fl = Number(flStr);
      const cx = Number(cxStr);
      const slab = this.floors[fl];
      if (!slab || !slab.has(cx)) return { ok: false, error: '床が見つかりません' };
      if ((this.lobbies[fl] || []).includes(cx)) {
        return { ok: false, error: 'ロビーは建物の要となるため撤去できません' };
      }
      if (fl < MAX_FLOOR && this.floors[fl + 1]?.has(cx)) {
        return { ok: false, error: `上の階（${fl + 1}F）を支えているため床を撤去できません` };
      }
      if (this.units.some((u) => u.floor === fl && cx >= u.x && cx < u.x + unitWidthCells(u.use, u.size))) {
        return { ok: false, error: '区画が置かれている床は先に区画を撤去してください' };
      }
      if (this.shafts.some((s) => s.x === cx && fl >= Math.min(...s.stops) && fl <= Math.max(...s.stops))) {
        return { ok: false, error: 'EVシャフトが通っている床は撤去できません' };
      }
      if (this.links.some((l) => (l.fromFloor === fl || l.toFloor === fl) && cx >= l.x && cx < l.x + 2)) {
        return { ok: false, error: '階段・エスカレーターが接続している床は撤去できません' };
      }
      slab.delete(cx);
      this.refreshValuation();
      return { ok: true };
    }
    return { ok: false, error: '不明な削除対象' };
  }

  // --- Wait Estimation & Route Choice ---

  getWaitSec(shaftId, floor, dir, useLive) {
    const sh = this.shafts.find((s) => s.id === shaftId);
    if (!sh) return 9999;
    this._ensureShaftRuntime(sh);
    const base = sh.cycleSec / 2.0;
    if (!useLive) return base;
    const key = `${floor}:${dir}`;
    const hist = sh.history[key] || [];
    while (hist.length > 0 && hist[0].t < this.timeSec - WAIT_WINDOW_SEC) {
      hist.shift();
    }
    const recent = hist.length > 0 ? hist.reduce((acc, h) => acc + h.w, 0) / hist.length : base;
    const q = sh.queues[key] || [];
    const qPax = q.reduce((acc, ag) => acc + ag.size, 0);
    const backlog = (qPax * sh.cycleSec) / sh.cap;
    return Math.max(recent, backlog);
  }

  // --- Daily Schedule Generation ---

  planDaySchedule() {
    this.pendingSpawns = [];
    this.agents = [];
    this.linkReady.clear();
    this.dayMetrics = this._emptyDayMetrics();
    for (const sh of this.shafts) {
      this._ensureShaftRuntime(sh);
      sh.queues = {};
      sh.history = {};
      sh.onboard = [];
      sh.reserved = null;
      sh.state = 'idle';
      sh.stateTimer = 0;
      sh.maxBay = 0;
      sh.boardedToday = 0;
      sh.missedToday = 0;
      this._ensureShaftRuntime(sh);
    }

    const lobbies1 = this.lobbies[1] || [20];
    const pickLobbyX = () => lobbies1[Math.floor(this._rand() * lobbies1.length)];
    const pickBType = (role) => {
      const u = this._rand();
      if (role === 'worker') return u < 0.40 ? 0 : u < 0.70 ? 1 : 2;
      if (role === 'resident') return u < 0.50 ? 0 : u < 0.80 ? 1 : 2;
      if (role === 'service') return 2;
      return u < 0.65 ? 0 : u < 0.95 ? 1 : 2;
    };

    const occupiedShops = this.units.filter((u) => u.use === 'shop' && u.occupied);
    const pickShop = () => (occupiedShops.length > 0 ? occupiedShops[Math.floor(this._rand() * occupiedShops.length)] : null);

    // Generate daily trips for each occupied unit
    for (const u of this.units) {
      if (!u.occupied || u.use === 'security') continue;
      const ux = u.x + Math.floor(unitWidthCells(u.use, u.size) / 2);
      const pax = unitPax(u.use, u.size);

      if (u.use === 'office') {
        // Morning commute (08:00-09:15), Lunch (11:45-13:15), Evening leave (17:00-18:30)
        for (let k = 0; k < pax; k += 1) {
          const bt = pickBType('worker');
          const tie = this._rand();
          const lx = pickLobbyX();
          const tMorn = 8 * 3600 + this._rand() * 4500;
          this.pendingSpawns.push({
            start: tMorn, role: 'worker', kind: 'commute', homeUnitId: u.id,
            origF: 1, origX: lx, destF: u.floor, destX: ux,
            size: 1, btype: bt, tie, deadline: tMorn + 600,
          });

          // Lunch trip to a shop if any shop exists
          const shop = pickShop();
          if (shop && this._rand() < 0.75) {
            const sx = shop.x + Math.floor(unitWidthCells('shop', shop.size) / 2);
            const tLunch = 11.75 * 3600 + this._rand() * 5400;
            this.pendingSpawns.push({
              start: tLunch, role: 'worker', kind: 'lunch_rt', homeUnitId: u.id, targetShopId: shop.id,
              origF: u.floor, origX: ux, destF: shop.floor, destX: sx,
              size: 1, btype: bt, tie, deadline: tLunch + 2100, staySec: 900, marginSec: 240,
            });
          }

          const tEve = 17 * 3600 + this._rand() * 5400;
          this.pendingSpawns.push({
            start: tEve, role: 'worker', kind: 'leave', homeUnitId: u.id,
            origF: u.floor, origX: ux, destF: 1, destX: lx,
            size: 1, btype: bt, tie, deadline: tEve + 900,
            dropinWant: occupiedShops.length > 0 && this._rand() < 0.45,
          });
        }
      } else if (u.use === 'condo') {
        // Morning resident departures (including families 2-3!) & Evening returns
        let rem = pax;
        while (rem > 0) {
          const sz = rem >= 3 && this._rand() < 0.45 ? 3 : rem >= 2 && this._rand() < 0.5 ? 2 : 1;
          rem -= sz;
          const bt = pickBType('resident');
          const tie = this._rand();
          const lx = pickLobbyX();
          const tOut = 8 * 3600 + this._rand() * 4500;
          this.pendingSpawns.push({
            start: tOut, role: 'resident', kind: 'res_out', homeUnitId: u.id,
            origF: u.floor, origX: ux, destF: 1, destX: lx,
            size: sz, btype: bt, tie, deadline: tOut + 720,
          });
          const tIn = 17.25 * 3600 + this._rand() * 5400;
          this.pendingSpawns.push({
            start: tIn, role: 'resident', kind: 'res_in', homeUnitId: u.id,
            origF: 1, origX: lx, destF: u.floor, destX: ux,
            size: sz, btype: bt, tie, deadline: tIn + 720,
          });
        }
      } else if (u.use === 'hotel') {
        // Checkout morning + Checkin afternoon + Service cart housekeeping!
        for (let k = 0; k < pax; k += 1) {
          const bt = pickBType('visitor');
          const lx = pickLobbyX();
          const tOut = 8.5 * 3600 + this._rand() * 3600;
          this.pendingSpawns.push({
            start: tOut, role: 'guest', kind: 'hotel_out', homeUnitId: u.id,
            origF: u.floor, origX: ux, destF: 1, destX: lx,
            size: 1, btype: bt, tie: this._rand(), deadline: tOut + 720,
          });
          const tIn = 16 * 3600 + this._rand() * 5400;
          this.pendingSpawns.push({
            start: tIn, role: 'guest', kind: 'hotel_in', homeUnitId: u.id,
            origF: 1, origX: lx, destF: u.floor, destX: ux,
            size: 1, btype: bt, tie: this._rand(), deadline: tIn + 720,
          });
        }
        // Housekeeping cart from 1F depot
        const tSvc = 10.5 * 3600 + this._rand() * 3600;
        this.pendingSpawns.push({
          start: tSvc, role: 'service', kind: 'service_cart', homeUnitId: u.id,
          origF: 1, origX: pickLobbyX(), destF: u.floor, destX: ux,
          size: 3, btype: 2, tie: this._rand(), deadline: tSvc + 480,
          isService: true, hasCart: true,
        });
      } else if (u.use === 'shop') {
        // External shoppers (lunch + evening) + Garbage cart!
        const visCount = Math.round(unitPax('shop', u.size) * 0.8);
        for (let k = 0; k < visCount; k += 1) {
          const tVis = (k % 2 === 0 ? 11.75 : 17.0) * 3600 + this._rand() * 5400;
          this.pendingSpawns.push({
            start: tVis, role: 'visitor', kind: 'shop_vis', homeUnitId: u.id, targetShopId: u.id,
            origF: 1, origX: pickLobbyX(), destF: u.floor, destX: ux,
            size: 1, btype: pickBType('visitor'), tie: this._rand(),
            deadline: tVis + 2400, staySec: 600,
          });
        }
        const tSvc = 14.5 * 3600 + this._rand() * 3600;
        this.pendingSpawns.push({
          start: tSvc, role: 'service', kind: 'service_cart', homeUnitId: u.id,
          origF: 1, origX: pickLobbyX(), destF: u.floor, destX: ux,
          size: 3, btype: 2, tie: this._rand(), deadline: tSvc + 480,
          isService: true, hasCart: true,
        });
      }
    }

    this.pendingSpawns.sort((a, b) => a.start - b.start);
  }

  // --- Simulation Step ---

  step(dtGameSec) {
    if (dtGameSec <= 0) return;
    // Substep to keep physics & animation accurate even at 10x speed
    const maxSub = 2.0;
    let rem = dtGameSec;
    while (rem > 0) {
      const dt = Math.min(maxSub, rem);
      this._substep(dt);
      rem -= dt;
    }
  }

  _substep(dt) {
    this.timeSec += dt;

    // 1. Spawn scheduled trips
    while (this.pendingSpawns.length > 0 && this.pendingSpawns[0].start <= this.timeSec) {
      const sp = this.pendingSpawns.shift();
      this._spawnAgent(sp);
    }

    // 2. Update EV cars
    for (const sh of this.shafts) {
      this._updateShaft(sh, dt);
    }

    // 3. Update active agents
    const stillActive = [];
    for (const ag of this.agents) {
      this._updateAgent(ag, dt);
      if (ag.state !== 'done') stillActive.push(ag);
    }
    this.agents = stillActive;

    // 4. End-of-day quarterly settlement (at 22:00 for crisp playtest tempo!)
    if (this.timeSec >= 22 * 3600) {
      this.settleQuarter();
      this.day += 1;
      this.quarter += 1;
      this.timeSec = START_TIME_SEC;
      this.planDaySchedule();
    }
  }

  _spawnAgent(sp) {
    this.dayMetrics.totalTrips += 1;
    const um = this._ensureUnitMetric(sp.homeUnitId);
    um.trips += 1;
    if (sp.isService) um.serviceTotal += 1;

    const topo = this.getTopology();
    const getW = (sid, fl, dir, live) => this.getWaitSec(sid, fl, dir, live);

    // Pre-departure lunch round-trip budget check
    if (sp.kind === 'lunch_rt') {
      const outRoutes = enumerateRoutes(topo, sp.origF, sp.origX, sp.destF, sp.destX, {});
      const backRoutes = enumerateRoutes(topo, sp.destF, sp.destX, sp.origF, sp.origX, {});
      const outPick = chooseRoute(outRoutes, sp.btype, sp.tie, getW);
      const backPick = chooseRoute(backRoutes, sp.btype, sp.tie, getW);
      if (!outPick || !backPick) {
        um.unconnected += 1;
        this.dayMetrics.unconnected += 1;
        return;
      }
      const budget = (sp.deadline - sp.start) - (sp.staySec || 900) - (sp.marginSec || 240);
      if (outPick.clockSec + backPick.clockSec > budget + 1e-6) {
        um.abandonedPre += 1;
        this.dayMetrics.abandonedPre += 1;
        return;
      }
      this._activateAgent(sp, outPick.route);
      return;
    }

    const routes = enumerateRoutes(topo, sp.origF, sp.origX, sp.destF, sp.destX, {
      isService: Boolean(sp.isService),
      hasCart: Boolean(sp.hasCart),
    });
    const pick = chooseRoute(routes, sp.btype, sp.tie, getW, sp.deadline ? sp.deadline - this.timeSec : null);
    if (!pick) {
      um.unconnected += 1;
      this.dayMetrics.unconnected += 1;
      return;
    }
    this._activateAgent(sp, pick.route);
  }

  _activateAgent(sp, route) {
    const ag = {
      id: this._allocId('ag'),
      spec: sp,
      role: sp.role,
      size: sp.size,
      route,
      stepIdx: 0,
      phase: 'out',
      state: 'walk', // walk | queue | ev_ride | link_ride | shop_stay | done
      floor: sp.origF,
      x: sp.origX,
      y: sp.origF,
      targetX: sp.destX,
      waitTotal: 0,
      joinTime: this.timeSec,
      missed: 0,
      skipsHere: 0,
      switched: false,
      dropinChecked: false,
      stayTimer: 0,
      linkTimer: 0,
      linkTotal: 0,
      linkStartF: sp.origF,
      linkEndF: sp.origF,
      fatigueTotal: route.fatigue,
    };
    const um = this._ensureUnitMetric(sp.homeUnitId);
    um.transfersSum += route.transfers;
    if (route.steps.length === 0) {
      ag.targetX = sp.destX;
    } else {
      ag.targetX = route.steps[0].x;
    }
    this.agents.push(ag);
  }

  _updateAgent(ag, dt) {
    if (ag.state === 'walk') {
      const speedCells = 1.0 / WALK_SEC_PER_CELL; // 0.625 cells/s
      const dx = ag.targetX - ag.x;
      const stepDist = speedCells * dt;
      if (Math.abs(dx) <= stepDist) {
        ag.x = ag.targetX;
        this._onWalkArrived(ag);
      } else {
        ag.x += Math.sign(dx) * stepDist;
      }
      ag.y = ag.floor;
    } else if (ag.state === 'link_ride') {
      ag.linkTimer += dt;
      const frac = Math.min(1, ag.linkTimer / Math.max(0.1, ag.linkTotal));
      ag.y = ag.linkStartF + (ag.linkEndF - ag.linkStartF) * frac;
      if (ag.linkTimer >= ag.linkTotal) {
        ag.floor = ag.linkEndF;
        ag.y = ag.floor;
        this._advanceAfterStep(ag);
      }
    } else if (ag.state === 'shop_stay') {
      ag.stayTimer -= dt;
      if (ag.stayTimer <= 0) {
        this._leaveShop(ag);
      }
    }
  }

  _onWalkArrived(ag) {
    if (ag.route && ag.stepIdx < ag.route.steps.length) {
      const st = ag.route.steps[ag.stepIdx];
      if (st.mode === 'ev') {
        const sh = this.shafts.find((s) => s.id === st.id);
        if (!sh || !sh.stops.includes(st.fromFloor) || !sh.stops.includes(st.toFloor)) {
          // Route lost mid-trip -> re-route once
          this._rerouteFromHere(ag);
          return;
        }
        const dir = st.toFloor > st.fromFloor ? 1 : -1;
        const key = `${st.fromFloor}:${dir}`;
        this._ensureShaftRuntime(sh);
        ag.state = 'queue';
        ag.joinTime = this.timeSec;
        ag.skipsHere = 0;
        sh.queues[key].push(ag);
        const landingPax = this._landingPax(sh, st.fromFloor);
        sh.maxBay = Math.max(sh.maxBay, landingPax);
        if (landingPax > LANDING_BAY_CAP) {
          this.dayMetrics.bayOverflowTotal += 1;
          this._ensureUnitMetric(ag.spec.homeUnitId).bayOverflow += 1;
        }
      } else {
        // Stairs or escalator portal
        const dir = st.toFloor > st.fromFloor ? 1 : -1;
        const pKey = `${st.id}:${dir}`;
        const interval = st.mode === 'stairs' ? STAIR_INTERVAL_SEC : ESC_INTERVAL_SEC;
        const travel = st.mode === 'stairs' ? (dir > 0 ? STAIR_UP_SEC : STAIR_DOWN_SEC) : ESC_TRAVEL_SEC;
        const ready = this.linkReady.get(pKey) || 0;
        const enter = Math.max(this.timeSec, ready);
        ag.waitTotal += Math.max(0, enter - this.timeSec);
        this.linkReady.set(pKey, enter + interval);
        ag.state = 'link_ride';
        ag.linkStartF = st.fromFloor;
        ag.linkEndF = st.toFloor;
        ag.linkTimer = 0;
        ag.linkTotal = travel + Math.max(0, enter - this.timeSec);
      }
    } else {
      // Arrived at leg final X on destination floor!
      this._onLegComplete(ag);
    }
  }

  _advanceAfterStep(ag) {
    // Only alighting or completing a link proves that the segment was used.
    ag.traversed ??= [];
    ag.traversed.push({ ...ag.route.steps[ag.stepIdx], arrived:this.timeSec });
    const metric = this._ensureUnitMetric(ag.spec.homeUnitId);
    metric.lastPath = ag.traversed.slice();
    metric.lastStart = ag.spec.start;
    ag.stepIdx += 1;
    // Check optional evening transfer drop-in at any transfer floor with a visible shop!
    if (
      ag.stepIdx < ag.route.steps.length &&
      ag.spec.kind === 'leave' &&
      ag.spec.dropinWant &&
      !ag.dropinChecked
    ) {
      const nextStep = ag.route.steps[ag.stepIdx];
      const lo = Math.min(ag.x, nextStep.x);
      const hi = Math.max(ag.x, nextStep.x);
      const visibleShop = this.units.find((u) => {
        if (u.use !== 'shop' || !u.occupied || u.floor !== ag.floor) return false;
        const cx = u.x + unitWidthCells('shop', u.size) / 2;
        return cx >= lo - 2 && cx <= hi + 2;
      });
      if (visibleShop) {
        ag.dropinChecked = true;
        ag.phase = 'dropin';
        ag.spec.targetShopId = visibleShop.id;
        ag.targetX = visibleShop.x + Math.floor(unitWidthCells('shop', visibleShop.size) / 2);
        ag.route = { ...ag.route, steps: [] };
        ag.stepIdx = 0;
        ag.state = 'walk';
        return;
      }
    }

    if (ag.stepIdx < ag.route.steps.length) {
      ag.state = 'walk';
      ag.targetX = ag.route.steps[ag.stepIdx].x;
    } else {
      ag.state = 'walk';
      ag.targetX = ag.phase === 'back' ? ag.spec.origX : ag.spec.destX;
    }
  }

  _onLegComplete(ag) {
    const sp = ag.spec;
    if ((ag.phase === 'out' && (sp.kind === 'lunch_rt' || sp.kind === 'shop_vis')) || ag.phase === 'dropin') {
      const shopId = sp.targetShopId;
      if (shopId) {
        const sm = this._ensureUnitMetric(shopId);
        sm.shopEntries += 1;
        this.dayMetrics.shopEntriesTotal += 1;
        if (ag.phase === 'dropin') {
          sm.dropInEntries += 1;
          this.dayMetrics.dropInEntries += 1;
        }
      }
      ag.state = 'shop_stay';
      ag.stayTimer = ag.phase === 'dropin' ? 360 : (sp.staySec || 600);
      return;
    }

    // Trip finished! Record factual metrics
    const um = this._ensureUnitMetric(sp.homeUnitId);
    um.waits.push(ag.waitTotal);
    um.missed += ag.missed > 0 ? 1 : 0;
    um.fatigueSum += ag.fatigueTotal;
    um.fatigueN += 1;

    const isLate = sp.deadline !== null && this.timeSec > sp.deadline + 1e-6;
    if (isLate) {
      um.late += 1;
      this.dayMetrics.completedLate += 1;
    } else {
      this.dayMetrics.completedOntime += 1;
    }
    if (sp.isService && !isLate) um.serviceOk += 1;
    ag.state = 'done';
  }

  _leaveShop(ag) {
    const sp = ag.spec;
    const destF = ag.phase === 'dropin' ? 1 : sp.origF;
    const destX = ag.phase === 'dropin' ? sp.destX : sp.origX;
    ag.phase = 'back';
    const routes = enumerateRoutes(this.getTopology(), ag.floor, ag.x, destF, destX, {});
    const pick = chooseRoute(routes, sp.btype, sp.tie, (sid, fl, d, live) => this.getWaitSec(sid, fl, d, live));
    if (!pick) {
      this._ensureUnitMetric(sp.homeUnitId).unconnected += 1;
      this.dayMetrics.unconnected += 1;
      ag.state = 'done';
      return;
    }
    ag.route = pick.route;
    ag.fatigueTotal += pick.route.fatigue;
    ag.stepIdx = 0;
    ag.state = 'walk';
    ag.targetX = pick.route.steps.length > 0 ? pick.route.steps[0].x : destX;
  }

  _rerouteFromHere(ag) {
    const sp = ag.spec;
    const destF = ag.phase === 'back' ? sp.origF : sp.destF;
    const destX = ag.phase === 'back' ? sp.origX : sp.destX;
    const routes = enumerateRoutes(this.getTopology(), ag.floor, ag.x, destF, destX, {
      isService: Boolean(sp.isService),
      hasCart: Boolean(sp.hasCart),
    });
    const pick = chooseRoute(routes, sp.btype, sp.tie, (sid, fl, d, live) => this.getWaitSec(sid, fl, d, live));
    if (!pick) {
      this._ensureUnitMetric(sp.homeUnitId).unconnected += 1;
      this.dayMetrics.unconnected += 1;
      ag.state = 'done';
      return;
    }
    ag.route = pick.route;
    ag.stepIdx = 0;
    ag.state = 'walk';
    ag.targetX = pick.route.steps.length > 0 ? pick.route.steps[0].x : destX;
  }

  _landingPax(sh, floor) {
    const qUp = sh.queues[`${floor}:1`] || [];
    const qDn = sh.queues[`${floor}:-1`] || [];
    return qUp.reduce((a, b) => a + b.size, 0) + qDn.reduce((a, b) => a + b.size, 0);
  }

  // --- EV Car State Machine ---

  _updateShaft(sh, dt) {
    this._ensureShaftRuntime(sh);

    if (sh.state === 'moving') {
      const dist = sh.targetFloor - sh.carY;
      const totalFlight = Math.max(0.5, evFlightSec(sh.carFloor, sh.targetFloor));
      const speedFloorsPerSec = Math.abs(sh.targetFloor - sh.carFloor) / totalFlight;
      const step = speedFloorsPerSec * dt;
      if (Math.abs(dist) <= step) {
        sh.carY = sh.targetFloor;
        sh.carFloor = sh.targetFloor;
        this._serviceShaftStop(sh);
      } else {
        sh.carY += Math.sign(dist) * step;
      }
      for (const item of sh.onboard) {
        item.ag.x = sh.x;
        item.ag.y = sh.carY;
      }
      return;
    }

    if (sh.state === 'doors_open') {
      sh.stateTimer -= dt;
      if (sh.stateTimer <= 0) {
        sh.state = 'idle';
      } else {
        return;
      }
    }

    // Idle: check if current floor needs service or pick next floor
    const nxt = this._pickNextShaftFloor(sh);
    if (!nxt) return;
    sh.carDir = nxt.dir;
    if (nxt.floor === sh.carFloor) {
      this._serviceShaftStop(sh);
    } else {
      sh.targetFloor = nxt.floor;
      sh.state = 'moving';
    }
  }

  _pickNextShaftFloor(sh) {
    const cur = sh.carFloor;
    let d = sh.carDir;

    if (sh.onboard.length > 0) {
      let ahead = sh.onboard.filter((o) => (o.destFloor - cur) * d > 0).map((o) => o.destFloor);
      if (ahead.length === 0) {
        d = -d;
        ahead = sh.onboard.filter((o) => (o.destFloor - cur) * d > 0).map((o) => o.destFloor);
      }
      const cands = ahead.slice();
      const used = sh.onboard.reduce((a, o) => a + o.ag.size, 0);
      if (used < sh.cap) {
        for (const fl of sh.stops) {
          if ((fl - cur) * d > 0 && (sh.queues[`${fl}:${d}`]?.length || 0) > 0) {
            cands.push(fl);
          }
        }
      }
      return { floor: d > 0 ? Math.min(...cands) : Math.max(...cands), dir: d };
    }

    if (sh.reserved) {
      const rq = sh.queues[`${sh.reserved.floor}:${sh.reserved.dir}`] || [];
      if (rq.some((ag) => ag.id === sh.reserved.agId)) {
        const nd = sh.reserved.floor > cur ? 1 : sh.reserved.floor < cur ? -1 : sh.reserved.dir;
        return { floor: sh.reserved.floor, dir: nd };
      }
      sh.reserved = null;
    }

    if ((sh.queues[`${cur}:${d}`]?.length || 0) > 0) return { floor: cur, dir: d };
    if ((sh.queues[`${cur}:${-d}`]?.length || 0) > 0) return { floor: cur, dir: -d };

    // Longest-waiting hall call priority
    let oldestTime = Infinity;
    let oldestFloor = null;
    let oldestDir = d;
    for (const fl of sh.stops) {
      for (const cd of [1, -1]) {
        const q = sh.queues[`${fl}:${cd}`];
        if (q && q.length > 0 && q[0].joinTime < oldestTime) {
          oldestTime = q[0].joinTime;
          oldestFloor = fl;
          oldestDir = cd;
        }
      }
    }
    if (oldestFloor === null) return null;
    return { floor: oldestFloor, dir: oldestFloor > cur ? 1 : oldestFloor < cur ? -1 : oldestDir };
  }

  _serviceShaftStop(sh) {
    const cur = sh.carFloor;
    let dwell = 0;

    // 1. Alight passengers (ALWAYS unobstructed even if bay is full!)
    const alighting = [];
    const staying = [];
    for (const item of sh.onboard) {
      if (item.destFloor === cur) alighting.push(item.ag);
      else staying.push(item);
    }
    sh.onboard = staying;
    for (const ag of alighting) {
      dwell += EV_ALIGHT_SEC_PER_PAX * ag.size;
      ag.floor = cur;
      ag.y = cur;
      ag.x = sh.x;
      this._advanceAfterStep(ag);
    }

    // 2. Determine boarding direction
    let d = sh.carDir;
    if (staying.length > 0) {
      d = staying[0].destFloor > cur ? 1 : -1;
    } else if (sh.reserved && sh.reserved.floor === cur) {
      d = sh.reserved.dir;
    } else if ((sh.queues[`${cur}:${d}`]?.length || 0) === 0 && (sh.queues[`${cur}:${-d}`]?.length || 0) > 0) {
      d = -d;
    }
    sh.carDir = d;

    // 3. Board waiting passengers (with family non-split & 2-skip reservation!)
    const qKey = `${cur}:${d}`;
    const q = sh.queues[qKey] || [];
    const used = sh.onboard.reduce((a, o) => a + o.ag.size, 0);
    let rem = sh.cap - used;
    let resHold = 0;
    if (sh.reserved && (sh.reserved.floor !== cur || sh.reserved.dir !== d)) {
      resHold = sh.reserved.size;
    }

    const boarded = [];
    const left = [];

    if (sh.reserved && sh.reserved.floor === cur && sh.reserved.dir === d) {
      const rIdx = q.findIndex((ag) => ag.id === sh.reserved.agId);
      if (rIdx >= 0 && q[rIdx].size <= rem) {
        const [fam] = q.splice(rIdx, 1);
        boarded.push(fam);
        rem -= fam.size;
        sh.reserved = null;
      }
    }

    let avail = Math.max(0, rem - resHold);
    while (q.length > 0) {
      const ag = q.shift();
      if (ag.size <= avail) {
        boarded.push(ag);
        avail -= ag.size;
        rem -= ag.size;
      } else {
        left.push(ag);
        if (avail === 0) {
          left.push(...q);
          q.length = 0;
          break;
        }
      }
    }

    for (const ag of boarded) {
      const w = Math.max(0, this.timeSec - ag.joinTime);
      ag.waitTotal += w;
      ag.state = 'ev_ride';
      ag.skipsHere = 0;
      sh.history[qKey].push({ t: this.timeSec, w });
      const st = ag.route.steps[ag.stepIdx];
      sh.onboard.push({ ag, destFloor: st.toFloor });
      sh.boardedToday += ag.size;
      dwell += EV_BOARD_SEC_PER_PAX * ag.size;
    }

    // 4. Process left-behind passengers (2-skip reservation & 1-time voluntary switch for 'avoid')
    for (const ag of left) {
      ag.missed += 1;
      ag.skipsHere += 1;
      sh.missedToday += ag.size;
      if (ag.size > 1 && ag.skipsHere >= 2 && !sh.reserved) {
        sh.reserved = { agId: ag.id, floor: cur, dir: d, size: ag.size };
      }

      let switched = false;
      if (ag.spec.btype === 2 && !ag.switched && !ag.spec.hasCart) {
        const destF = ag.phase === 'back' ? ag.spec.origF : ag.spec.destF;
        const destX = ag.phase === 'back' ? ag.spec.origX : ag.spec.destX;
        const curEst = this.getWaitSec(sh.id, cur, d, true) + evFlightSec(cur, destF) + 8.0;
        const altRoutes = enumerateRoutes(this.getTopology(), cur, sh.x, destF, destX, {})
          .filter((r) => r.steps.length > 0 && !(r.steps[0].mode === 'ev' && r.steps[0].id === sh.id));
        const bestAlt = chooseRoute(altRoutes, 2, ag.spec.tie, (sid, fl, dr, live) => this.getWaitSec(sid, fl, dr, live));
        if (bestAlt && curEst - bestAlt.scoreSec > SWITCH_MIN_GAIN_SEC) {
          ag.switched = true;
          ag.waitTotal += Math.max(0, this.timeSec - ag.joinTime);
          ag.route = bestAlt.route;
          ag.fatigueTotal += bestAlt.route.fatigue;
          ag.stepIdx = 0;
          ag.state = 'walk';
          ag.targetX = bestAlt.route.steps[0].x;
          switched = true;
        }
      }
      if (!switched) q.push(ag);
    }

    if (alighting.length > 0 || boarded.length > 0) {
      sh.state = 'doors_open';
      sh.stateTimer = EV_DOOR_OPEN_SEC + EV_DOOR_CLOSE_SEC + dwell;
    } else {
      sh.state = 'idle';
    }
  }

  // --- Quarterly Evaluation & Settlement ---

  buildCurrentFacts() {
    const facts = {};
    const topo = this.getTopology();
    const lobby1 = (this.lobbies[1] && this.lobbies[1][0]) ?? 20;

    for (const u of this.units) {
      if (u.use === 'security') continue;
      const m = this.dayMetrics.byUnit[u.id];
      const ux = u.x + Math.floor(unitWidthCells(u.use, u.size) / 2);
      const genRoutes = enumerateRoutes(topo, 1, lobby1, u.floor, ux, {});
      const isConnected = genRoutes.length > 0;

      if (!m || m.trips === 0) {
        const svcNeeded = u.use === 'hotel' || u.use === 'shop';
        const svcRoutes = svcNeeded ? enumerateRoutes(topo, 1, lobby1, u.floor, ux, { isService: true, hasCart: true }) : [1];
        const minTr = isConnected ? Math.min(...genRoutes.map((r) => r.transfers)) : 0;
        const minFat = isConnected ? Math.min(...genRoutes.map((r) => r.fatigue)) : 0;
        facts[u.id] = {
          wait95: 60,
          missRate: 0,
          lateRate: 0,
          noEntry: !isConnected,
          unconnectedRate: isConnected ? 0 : 1,
          fatigueAvg: minFat,
          serviceOkRate: svcRoutes.length > 0 ? 1 : 0,
          shopEntries: m ? m.shopEntries : 0,
          transfers: minTr,
          bayOverflow: m ? m.bayOverflow : 0,
        };
      } else {
        const sortedW = m.waits.slice().sort((a, b) => a - b);
        const w95 = sortedW.length > 0 ? sortedW[Math.max(0, Math.ceil(0.95 * sortedW.length) - 1)] : 60;
        const nDone = Math.max(1, m.waits.length);
        facts[u.id] = {
          wait95: Math.round(w95 * 10) / 10,
          missRate: m.missed / nDone,
          lateRate: m.late / nDone,
          noEntry: !isConnected,
          unconnectedRate: isConnected ? (m.unconnected / Math.max(1, m.trips)) : 1.0,
          fatigueAvg: m.fatigueN > 0 ? m.fatigueSum / m.fatigueN : 0,
          serviceOkRate: m.serviceTotal > 0 ? m.serviceOk / m.serviceTotal : 1.0,
          shopEntries: m.shopEntries,
          transfers: m.transfersSum / Math.max(1, m.trips),
          bayOverflow: m.bayOverflow,
        };
      }
    }
    return facts;
  }

  refreshValuation() {
    const facts = this.buildCurrentFacts();
    this.lastValuation = estimateBuildingValuation(this, facts);
    return this.lastValuation;
  }

  settleQuarter() {
    const facts = this.buildCurrentFacts();
    const fixedOpex = computeFixedOpexQuarterly(this);
    const securityRooms = this.units.filter((u) => u.use === 'security').length;
    const secLoad = computeSecurityLoad(this.units);
    const secCap = securityRooms * SECURITY_CAP_PER_ROOM;
    const cProb = computeCrimeProbability(secLoad, secCap, this.starRank);
    const shopCount = this.units.filter((u) => u.use === 'shop' && u.occupied).length;
    const demandCap = this.getDemandCapPax();

    let cashIn = 0;
    let cashOut = fixedOpex;
    let evictions = 0;
    let recruits = 0;
    let crimeHits = 0;

    for (const u of this.units) {
      if (u.use === 'security') continue;
      const fact = facts[u.id];
      const accessReason = fact.unconnectedRate < 0.5 ? '' :
        fact.noEntry ? '決算時に1Fから到達不可' : '当期の未接続率50%以上';
      const isNoisy = hasNoisyNeighbor(u, this.units);
      const env = computeEnvScore(u, fact, { isNoisy, shopCount, securityRooms, starRank: this.starRank });
      const mod = valuationModifier(env);
      const eff = Math.round(u.askPrice * mod);
      const wtp = fairMarketWtp(u, mod);
      const stress = computeUnitStress(u, fact, eff, wtp, isNoisy);

      u.lastModifier = Math.round(mod * 100) / 100;
      u.lastEffectivePrice = eff;
      u.lastWtp = Math.round(wtp);
      u.lastStress = Math.round(stress * 10) / 10;

      // Crime recovery & incident check
      if (u.crimeDamagedQ > 0) {
        u.crimeDamagedQ = secLoad <= secCap ? 0 : u.crimeDamagedQ - 1;
        cashOut += 20;
      }
      if (u.occupied && u.crimeDamagedQ === 0 && cProb > 0 && this._rand() < cProb) {
        u.crimeDamagedQ = 1;
        crimeHits += 1;
        u.lastReason = '盗難被害（警備不足）';
      }

      if (u.occupied) {
        if (u.use === 'shop') {
          const grossRev = fact.shopEntries * 3.0 * SHOP_UNIT_MARGIN;
          const opex = 40.0 * SIZE_PARAMS.shop[u.size].mult;
          const profit = grossRev - opex - eff;
          const bad = profit < 0 || fact.unconnectedRate >= 0.5;
          u.warningQ = bad ? u.warningQ + 1 : 0;
          if (u.warningQ >= 2) {
            u.occupied = false;
            u.warningQ = 0;
            evictions += 1;
            cashOut += VACANT_CARRY_COST;
            u.lastReason = fact.unconnectedRate >= 0.5 ? '未接続で撤退' : `来客不足で撤退（入店${fact.shopEntries}）`;
          } else {
            if (u.crimeDamagedQ === 0) cashIn += eff;
            u.lastReason = bad ? (accessReason || `採算悪化・予告（入店${fact.shopEntries}）`) : `好調（入店${fact.shopEntries}）`;
          }
        } else {
          const bad = stress >= 100 || fact.unconnectedRate >= 0.5;
          u.warningQ = bad ? u.warningQ + 1 : 0;
          if (u.warningQ >= 2) {
            u.occupied = false;
            u.warningQ = 0;
            evictions += 1;
            if (USE_DEFS[u.use].isCondoSale && u.soldPrice > 0) {
              cashOut += u.soldPrice;
              u.soldPrice = 0;
            }
            cashOut += VACANT_CARRY_COST;
            u.lastReason = fact.unconnectedRate >= 0.5 ? '未接続で退去' : `高ストレスで退去（${u.lastStress}）`;
          } else {
            if (!USE_DEFS[u.use].isCondoSale && u.crimeDamagedQ === 0) {
              cashIn += eff;
            }
            if (bad) {
              const cause = accessReason || (fact.fatigueAvg > 40 ? '階段疲労' : fact.serviceOkRate < 0.8 ? '業務未達' : isNoisy ? '騒音' : '混雑/割高');
              u.lastReason = `退去予告（主因: ${cause}）`;
            } else {
              u.lastReason = '良好';
            }
          }
        }
      } else {
        // Vacant unit recovery (no healthy-neighbor lock!)
        cashOut += VACANT_CARRY_COST;
        const paxNeed = unitPax(u.use, u.size);
        const priceOk = eff <= 1.25 * wtp;
        const stressOk = stress < 85 && fact.unconnectedRate < 0.5;
        const demandOk = this.getOccupiedPax() + paxNeed <= demandCap;
        if (priceOk && stressOk && demandOk && u.crimeDamagedQ === 0) {
          u.occupied = true;
          u.warningQ = 0;
          recruits += 1;
          if (USE_DEFS[u.use].isCondoSale) {
            u.soldPrice = eff;
            cashIn += eff;
          }
          u.lastReason = '新規入居';
        } else {
          u.lastReason = fact.unconnectedRate >= 0.5 ? '空室（未接続）'
            : !demandOk ? '空室（1Fロビー需要枠不足）'
            : !priceOk ? '空室（割高）'
            : '空室（環境/混雑要改善）';
        }
      }
    }

    this.ownerCash = Math.round((this.ownerCash + cashIn - cashOut) * 10) / 10;

    // Star rank progression
    const pop = this.getOccupiedPax();
    if (this.starRank === 1 && pop >= 40) this.starRank = 2;
    else if (this.starRank === 2 && pop >= 90 && securityRooms >= 1) this.starRank = 3;
    else if (this.starRank === 3 && pop >= 160 && secLoad <= secCap) this.starRank = 4;

    const val = this.refreshValuation();
    const summary = {
      quarter: this.quarter,
      pop,
      cashNet: Math.round(cashIn - cashOut),
      ownerCash: Math.round(this.ownerCash),
      noiQ: val.noiQ,
      realEstateValue: val.realEstateValue,
      evictions,
      recruits,
      crimeHits,
      shopEntries: this.dayMetrics.shopEntriesTotal,
      abandonedPre: this.dayMetrics.abandonedPre,
    };
    this.lastReport = new Map(this.units.map(u => [u.id, {
      quarter:this.quarter, reason:u.lastReason, occupied:u.occupied, stress:u.lastStress,
      metrics:this.dayMetrics.byUnit[u.id],
    }]));
    this.history.push(summary);
    this._log(
      `第${this.quarter}期 決算: 収支 ${summary.cashNet >= 0 ? '+' : ''}${summary.cashNet} / 評価額 ${summary.realEstateValue.toLocaleString()} (退去${evictions}・入居${recruits}${crimeHits ? `・盗難${crimeHits}` : ''})`,
      evictions > 0 || crimeHits > 0 ? 'warn' : 'info'
    );
    return summary;
  }

  // --- Hydrate from validated SaveData ---

  static fromSaveData(data) {
    const w = new TowerWorld(data.meta.name || 'Loaded Building', data.meta.rngState >>> 0);
    w.day = data.meta.day;
    w.quarter = data.meta.quarter;
    w.timeSec = data.meta.timeSec;
    w.ownerCash = data.meta.ownerCash;
    w.starRank = data.meta.starRank;
    w.nextId = data.meta.nextId || 1;
    w.floors = {};
    for (const [fl, arr] of Object.entries(data.floors || {})) {
      w.floors[Number(fl)] = new Set(arr);
    }
    w.lobbies = {};
    for (const [fl, arr] of Object.entries(data.lobbies || {})) {
      w.lobbies[Number(fl)] = arr.slice();
    }
    w.units = data.units.map((u) => ({ ...u }));
    w.shafts = data.shafts.map((s) => {
      const sh = { ...s, stops: s.stops.slice(), carY: s.carFloor };
      w._ensureShaftRuntime(sh);
      return sh;
    });
    w.links = data.links.map((l) => ({ ...l }));
    w.history = (data.history || []).slice();
    w.planDaySchedule();
    // Skip past spawns earlier than loaded timeSec so reload doesn't duplicate morning rush!
    w.pendingSpawns = w.pendingSpawns.filter((sp) => sp.start >= w.timeSec);
    w.refreshValuation();
    w._log(`セーブデータ「${w.name}」を読み込みました（第${w.quarter}期）`);
    return w;
  }
}

// --- Built-in Playable Presets ---

export function createSample21Tower() {
  const w = new TowerWorld('21F 比較サンプルビル', 20261228);
  w.ownerCash = 18000;
  w.starRank = 2;

  // 1F Ground Lobby (40 cells -> 720 pax demand cap)
  w.placeLobby(1, 4, 40, { free: true });
  // Continuous structural floor slabs 2F..21F (supported full-width from 1F up)
  for (let fl = 2; fl <= 21; fl += 1) {
    w.ensureFloorSlab(fl, 4, 40);
  }
  // 9F Sky Lobby
  w.placeLobby(9, 4, 40, { free: true });

  // 2 Standard EVs (Default = A: Mid Transfer 1-9 / 9-21) + 1 Service EV (all stops)
  w.placeShaft(14, false, [1, 9], { free: true });
  w.placeShaft(34, false, [9, 21], { free: true });
  w.placeShaft(42, true, [1, 8, 9, 10, 21], { free: true });

  // 9F shops right along the transfer corridor (front!)
  w.placeUnit('shop', 'M', 'high', 9, 17, { free: true });
  w.placeUnit('shop', 'M', 'high', 9, 24, { free: true });

  // 8F & 10F Hotels (connected to 9F via stairs initially -> try upgrading to Escalators!)
  w.placeLink('stairs', 8, 10, 1, { free: true });
  w.placeLink('stairs', 9, 10, 1, { free: true });
  w.placeUnit('hotel', 'M', 'high', 8, 16, { free: true });
  w.placeUnit('hotel', 'M', 'high', 8, 22, { free: true });
  w.placeUnit('hotel', 'M', 'lux', 10, 16, { free: true });
  w.placeUnit('hotel', 'M', 'lux', 10, 22, { free: true });

  // 21F Upper Offices + Luxury Condos + Security Room
  w.placeUnit('office', 'M', 'std', 21, 5, { free: true });
  w.placeUnit('office', 'M', 'high', 21, 16, { free: true });
  w.placeUnit('office', 'L', 'high', 21, 22, { free: true });
  w.placeUnit('condo', 'M', 'lux', 21, 36, { free: true });
  w.placeUnit('security', 'S', 'std', 1, 44, { free: true });

  w.timeSec = 7 * 3600 + 50 * 60; // 07:50 (rush begins immediately!)
  w.planDaySchedule();
  w.refreshValuation();
  w._log('21Fサンプルビルを起動。EV停車階（A/B/C）や9F店配置・階段/Escをいじって評価額の変化を試せます。');
  return w;
}

export function createStarterTower() {
  const w = new TowerWorld('新規ビル', 7777);
  w.ownerCash = 20000;
  w.starRank = 1;
  w.placeLobby(1, 10, 28, { free: true });
  w.timeSec = 7 * 3600 + 50 * 60;
  w.planDaySchedule();
  w.refreshValuation();
  w._log('1Fロビーから開始します。EVとオフィス・ショップ・住居を配置してみてください。');
  return w;
}
