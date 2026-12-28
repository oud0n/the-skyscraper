/**
 * Pure Route Enumeration & Choice Engine.
 * - Enforces one-way cumulative limits across EV transfers (stairs up<=2, dn<=3, esc<=4)
 * - Priority: Escalator > EV > Stairs normally, Stairs spillover on EV congestion
 * - Fixed behavior types (near / easy / avoid) + 'near' tie-breaker (transfers -> score)
 * - Access rules: general guests forbidden from Service EV; carts forbidden from stairs/esc
 */

import {
  ESC_TOTAL_LIMIT,
  ESC_TRAVEL_SEC,
  EV_ALIGHT_SEC_PER_PAX,
  EV_BOARD_SEC_PER_PAX,
  EV_DOOR_CLOSE_SEC,
  EV_DOOR_OPEN_SEC,
  FLOOR_HEIGHT_METERS,
  STAIRS_DOWN_LIMIT,
  STAIRS_UP_LIMIT,
  STAIR_DOWN_SEC,
  STAIR_UP_SEC,
  WALK_SEC_PER_CELL,
} from './constants.js';

export function stairsFatigueSecEq(upFloors, downFloors) {
  return (60.0 * upFloors * upFloors + 15.0 * upFloors) +
         (50.0 * downFloors * downFloors + 15.0 * downFloors);
}

export function evFlightSec(fromFloor, toFloor) {
  const df = Math.abs(toFloor - fromFloor);
  if (df === 0) return 0;
  const distM = FLOOR_HEIGHT_METERS * df;
  return distM < 9.0 ? 2.0 * Math.sqrt(distM) : distM / 3.0 + 3.0;
}

export function nominalShaftCycleSec(stops, cap) {
  if (!stops || stops.length < 2) return 40.0;
  const lo = Math.min(...stops);
  const hi = Math.max(...stops);
  const inter = Math.max(0, stops.length - 2);
  return (
    2.0 * evFlightSec(lo, hi) +
    (2 + inter) * (EV_DOOR_OPEN_SEC + EV_DOOR_CLOSE_SEC) +
    cap * (EV_BOARD_SEC_PER_PAX + EV_ALIGHT_SEC_PER_PAX)
  );
}

/**
 * Enumerate all valid routes up to maxSteps segments.
 * @param {object} topology - { shafts, links, isFloorConnected(floor, x1, x2) }
 */
export function enumerateRoutes(
  topology,
  origFloor,
  origX,
  destFloor,
  destX,
  { isService = false, hasCart = false, maxSteps = 4 } = {}
) {
  const isConn = topology.isFloorConnected || (() => true);

  if (origFloor === destFloor) {
    if (!isConn(origFloor, origX, destX)) return [];
    const walk = Math.abs(destX - origX) * WALK_SEC_PER_CELL;
    return [{
      steps: [],
      firstWalk: walk,
      totalWalk: walk,
      moveTime: 0,
      fatigue: 0,
      transfers: 0,
      stUp: 0,
      stDown: 0,
      escN: 0,
    }];
  }

  const hasServiceEv = topology.shafts.some((s) => s.serviceOnly && s.stops.length >= 2);
  const allowedShafts = topology.shafts.filter((s) => {
    if (s.stops.length < 2) return false;
    if (isService && hasServiceEv) return s.serviceOnly;
    return !s.serviceOnly;
  });
  const allowedLinks = hasCart ? [] : topology.links;

  const results = [];

  function dfs(curF, curX, visited, steps, firstWalk, totalWalk, moveTime, stUp, stDown, escN) {
    if (curF === destFloor) {
      if (!isConn(curF, curX, destX)) return;
      const wEnd = Math.abs(destX - curX) * WALK_SEC_PER_CELL;
      const fatigue = stairsFatigueSecEq(stUp, stDown);
      let transfers = 0;
      for (let i = 1; i < steps.length; i += 1) {
        if (steps[i - 1].mode !== steps[i].mode || steps[i - 1].x !== steps[i].x) {
          transfers += 1;
        }
      }
      results.push({
        steps: steps.slice(),
        firstWalk: firstWalk === null ? wEnd : firstWalk,
        totalWalk: totalWalk + wEnd,
        moveTime,
        fatigue,
        transfers,
        stUp,
        stDown,
        escN,
      });
      return;
    }
    if (steps.length >= maxSteps) return;

    // 1. Try EV shafts
    for (const sh of allowedShafts) {
      if (!sh.stops.includes(curF)) continue;
      if (steps.length > 0 && steps[steps.length - 1].mode === 'ev' && steps[steps.length - 1].id === sh.id) {
        continue;
      }
      if (!isConn(curF, curX, sh.x)) continue;
      const w = Math.abs(sh.x - curX) * WALK_SEC_PER_CELL;
      const nfw = firstWalk === null ? w : firstWalk;
      for (const nf of sh.stops) {
        if (nf === curF || visited.has(nf)) continue;
        const mt = evFlightSec(curF, nf) + EV_DOOR_OPEN_SEC + EV_DOOR_CLOSE_SEC + 4.0;
        visited.add(nf);
        steps.push({ mode: 'ev', id: sh.id, x: sh.x, fromFloor: curF, toFloor: nf });
        dfs(nf, sh.x, visited, steps, nfw, totalWalk + w, moveTime + mt, stUp, stDown, escN);
        steps.pop();
        visited.delete(nf);
      }
    }

    // 2. Try stairs / escalators (cumulative one-way limits persist across EVs!)
    for (const lk of allowedLinks) {
      let nf = null;
      if (lk.fromFloor === curF) {
        nf = lk.toFloor;
      } else if (lk.kind === 'stairs' && lk.toFloor === curF) {
        nf = lk.fromFloor;
      }
      if (nf === null || visited.has(nf)) continue;
      if (!isConn(curF, curX, lk.x)) continue;

      let nUp = stUp;
      let nDown = stDown;
      let nEsc = escN;
      let lmt = 0;

      if (lk.kind === 'stairs') {
        if (nf > curF) {
          nUp += 1;
          if (nUp > STAIRS_UP_LIMIT) continue;
          lmt = STAIR_UP_SEC;
        } else {
          nDown += 1;
          if (nDown > STAIRS_DOWN_LIMIT) continue;
          lmt = STAIR_DOWN_SEC;
        }
      } else {
        nEsc += 1;
        if (nEsc > ESC_TOTAL_LIMIT) continue;
        lmt = ESC_TRAVEL_SEC;
      }

      const w = Math.abs(lk.x - curX) * WALK_SEC_PER_CELL;
      const nfw = firstWalk === null ? w : firstWalk;
      visited.add(nf);
      steps.push({ mode: lk.kind, id: lk.id, x: lk.x, fromFloor: curF, toFloor: nf });
      dfs(nf, lk.x, visited, steps, nfw, totalWalk + w, moveTime + lmt, nUp, nDown, nEsc);
      steps.pop();
      visited.delete(nf);
    }
  }

  dfs(origFloor, origX, new Set([origFloor]), [], null, 0, 0, 0, 0, 0);
  return results;
}

export function estimateRouteCost(route, btype, getWaitSec) {
  const useLive = btype === 2;
  let wait = 0;
  for (const st of route.steps) {
    if (st.mode === 'ev') {
      const dir = st.toFloor > st.fromFloor ? 1 : -1;
      wait += getWaitSec(st.id, st.fromFloor, dir, useLive);
    }
  }
  const clockSec = route.totalWalk + route.moveTime + wait;
  return { clockSec, scoreSec: clockSec + route.fatigue };
}

/**
 * Choose best route according to fixed behavior types & tie-breaking rules.
 * btype: 0=near, 1=easy, 2=avoid
 */
export function chooseRoute(routes, btype, tie, getWaitSec, budgetSec = null) {
  if (!routes || routes.length === 0) return null;

  let scored = routes.map((route) => ({
    route,
    ...estimateRouteCost(route, btype, getWaitSec),
  }));

  if (budgetSec !== null) {
    const feasible = scored.filter((item) => item.clockSec <= budgetSec + 1e-6);
    if (feasible.length > 0) {
      scored = feasible;
    } else {
      scored.sort((a, b) => a.clockSec - b.clockSec);
      return scored[0];
    }
  }

  let cands = scored;
  if (btype === 0) {
    // near: firstWalk + fatigue -> fewest transfers -> lowest scoreSec
    const minPrimary = Math.min(...cands.map((c) => c.route.firstWalk + c.route.fatigue));
    cands = cands.filter((c) => Math.abs((c.route.firstWalk + c.route.fatigue) - minPrimary) < 1e-6);
    const minTr = Math.min(...cands.map((c) => c.route.transfers));
    cands = cands.filter((c) => c.route.transfers === minTr);
    const minScore = Math.min(...cands.map((c) => c.scoreSec));
    cands = cands.filter((c) => Math.abs(c.scoreSec - minScore) < 1e-6);
  } else if (btype === 1) {
    // easy: fewest transfers -> lowest scoreSec
    const minTr = Math.min(...cands.map((c) => c.route.transfers));
    cands = cands.filter((c) => c.route.transfers === minTr);
    const minScore = Math.min(...cands.map((c) => c.scoreSec));
    cands = cands.filter((c) => Math.abs(c.scoreSec - minScore) < 1e-6);
  } else {
    // avoid: lowest live scoreSec
    const minScore = Math.min(...cands.map((c) => c.scoreSec));
    cands = cands.filter((c) => Math.abs(c.scoreSec - minScore) < 1e-6);
  }

  const idx = Math.floor(tie * cands.length) % cands.length;
  return cands[idx];
}
