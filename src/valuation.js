/**
 * Pure Stress, Valuation Modifier, Security Load, and Real Estate Valuation Engine.
 * Source of truth: docs/SPEC.md
 */

import {
  CAP_RATE_ANNUAL,
  CONDO_SALE_MULT,
  EQUIP_COSTS,
  GRADE_PARAMS,
  GRID_WIDTH_CELLS,
  SECURITY_CAP_PER_ROOM,
  SHOP_UNIT_MARGIN,
  SIZE_PARAMS,
  USE_DEFS,
  VACANT_CARRY_COST,
} from './constants.js';

export function valuationModifier(envScore) {
  if (envScore >= 0) {
    return Math.min(1.25, 1.0 + 0.25 * envScore);
  }
  return Math.max(0.40, 1.0 + 0.60 * envScore);
}

export function unitWidthCells(use, size) {
  return SIZE_PARAMS[use][size].width;
}

export function unitPax(use, size) {
  return SIZE_PARAMS[use][size].pax;
}

export function unitBuildCost(use, size, grade) {
  const def = USE_DEFS[use];
  const sMult = SIZE_PARAMS[use][size].mult;
  const gMult = def.supportsGrade ? GRADE_PARAMS[grade].buildMult : 1.0;
  return Math.round(def.baseBuild * sMult * gMult);
}

export function defaultBasePrice(use, size, grade) {
  const def = USE_DEFS[use];
  if (def.baseRent === 0) return 0;
  const sMult = SIZE_PARAMS[use][size].mult;
  const gMult = def.supportsGrade ? GRADE_PARAMS[grade].priceMult : 1.0;
  const quarterly = def.baseRent * sMult * gMult;
  return Math.round(def.isCondoSale ? quarterly * CONDO_SALE_MULT : quarterly);
}

export function fairMarketWtp(unit, modifier) {
  return defaultBasePrice(unit.use, unit.size, unit.grade) * modifier;
}

export function hasNoisyNeighbor(unit, allUnits) {
  const myNoise = USE_DEFS[unit.use].noiseLevel;
  const myLeft = unit.x;
  const myRight = unit.x + unitWidthCells(unit.use, unit.size) - 1;
  for (const other of allUnits) {
    if (other.id === unit.id || other.floor !== unit.floor) continue;
    const oNoise = USE_DEFS[other.use].noiseLevel;
    if (oNoise <= myNoise) continue;
    const oLeft = other.x;
    const oRight = other.x + unitWidthCells(other.use, other.size) - 1;
    const gap = Math.max(0, oLeft - myRight - 1, myLeft - oRight - 1);
    if (gap <= 6) return true;
  }
  return false;
}

export function isOuterWindow(unit) {
  const w = unitWidthCells(unit.use, unit.size);
  return unit.x <= 2 || unit.x + w >= GRID_WIDTH_CELLS - 2;
}

export function computeEnvScore(unit, fact, context) {
  if (fact.unconnectedRate >= 0.5) return -1.0;
  const gp = GRADE_PARAMS[unit.grade] || GRADE_PARAMS.std;
  let heightBonus = Math.min(0.30, (unit.floor / 24.0) * 0.25) + (isOuterWindow(unit) ? 0.10 : 0.0);
  if (unit.use === 'shop') heightBonus *= 0.35;

  const noiseBase =
    unit.use === 'condo' || unit.use === 'hotel' ? 0.35 :
    unit.use === 'office' ? 0.18 : 0.05;
  const noisePen = context.isNoisy ? -(noiseBase * gp.noiseMult) : 0.0;

  let accessPen = -0.08 * (fact.transfers || 0);
  if (fact.fatigueAvg > 10.0) {
    accessPen -= Math.min(0.45, (fact.fatigueAvg / 200.0) * 0.35 * gp.fatigueMult);
  }
  if (fact.bayOverflow > 10) {
    accessPen -= Math.min(0.25, (fact.bayOverflow / 200.0) * 0.25);
  }

  const svcPen = -0.35 * (1.0 - fact.serviceOkRate);
  const amenityBonus = Math.min(0.20, (context.shopCount > 0 ? 0.08 : 0) + (context.securityRooms > 0 ? 0.06 : 0) + (context.starRank - 1) * 0.02);

  return Math.max(-1.0, Math.min(1.0, heightBonus + noisePen + accessPen + svcPen + amenityBonus));
}

export function computeUnitStress(unit, fact, effectivePrice, wtp, isNoisy) {
  if (fact.unconnectedRate >= 0.5) return 200.0;
  const gp = GRADE_PARAMS[unit.grade] || GRADE_PARAMS.std;

  const traffic =
    0.35 * Math.max(0.0, fact.wait95 - 50.0) +
    75.0 * fact.missRate +
    85.0 * fact.lateRate +
    180.0 * fact.unconnectedRate;
  const fatigue = 0.45 * fact.fatigueAvg * gp.fatigueMult;
  const service = 120.0 * (1.0 - fact.serviceOkRate);
  const noise = isNoisy ? 20.0 * gp.noiseMult : 0.0;

  const ratio = effectivePrice / Math.max(1.0, wtp);
  const priceStress = ratio > 1.0 ? 90.0 * (ratio - 1.0) : -18.0 * (1.0 - ratio);

  const raw = (traffic + fatigue + service + noise) * gp.stressMult + priceStress;
  return Math.max(0.0, Math.min(200.0, raw));
}

/**
 * Security load calculated strictly from player-set grade & askPrice tier,
 * NEVER from post-valuation effectivePrice.
 */
export function computeSecurityLoad(units) {
  let load = 0.0;
  for (const u of units) {
    if (!u.occupied || u.use === 'security') continue;
    const neutralWtp = defaultBasePrice(u.use, u.size, u.grade);
    const askRatio = u.askPrice / Math.max(1.0, neutralWtp);
    if (u.grade === 'std' && askRatio <= 0.75) {
      load += 1.5;
    } else if (u.grade === 'std' && askRatio <= 0.90) {
      load += 0.6;
    } else if (askRatio <= 0.70) {
      load += 1.0;
    }
  }
  return Math.round(load * 100) / 100;
}

export function computeCrimeProbability(secLoad, secCap, starRank) {
  if (starRank < 2) return 0.0;
  const excess = Math.max(0.0, secLoad - secCap);
  if (excess <= 0.0) return 0.0;
  return Math.min(0.35, 0.04 * excess);
}

export function computeFixedOpexQuarterly(world) {
  let total = 0;
  // Lobby maintenance
  for (const fl of Object.keys(world.lobbies)) {
    total += (world.lobbies[fl]?.length || 0) * EQUIP_COSTS.lobbyCell.maint;
  }
  // Shaft maintenance
  for (const sh of world.shafts) {
    total += sh.serviceOnly ? EQUIP_COSTS.evSvc.maint : EQUIP_COSTS.evPass.maint;
  }
  // Link maintenance
  for (const lk of world.links) {
    total += lk.kind === 'stairs' ? EQUIP_COSTS.stairs.maint : EQUIP_COSTS.escUp.maint;
  }
  // Security rooms maintenance
  for (const u of world.units) {
    if (u.use === 'security') total += USE_DEFS.security.baseMaint;
  }
  return total;
}

/**
 * Evaluate a single snapshot of sustainable NOI & Real Estate Value without mutating units.
 */
export function estimateBuildingValuation(world, factsByUnitId) {
  const fixedOpex = computeFixedOpexQuarterly(world);
  const securityRooms = world.units.filter((u) => u.use === 'security').length;
  const shopCount = world.units.filter((u) => u.use === 'shop' && u.occupied).length;
  let noi = -fixedOpex;

  for (const u of world.units) {
    if (u.use === 'security') continue;
    if (!u.occupied) {
      noi -= VACANT_CARRY_COST;
      continue;
    }
    const fact = factsByUnitId[u.id] || {
      wait95: 60, missRate: 0, lateRate: 0, unconnectedRate: 0,
      fatigueAvg: 0, serviceOkRate: 1, shopEntries: 0, transfers: 0, bayOverflow: 0,
    };
    const isNoisy = hasNoisyNeighbor(u, world.units);
    const env = computeEnvScore(u, fact, { isNoisy, shopCount, securityRooms, starRank: world.starRank });
    const mod = valuationModifier(env);
    const eff = u.askPrice * mod;
    const wtp = fairMarketWtp(u, mod);
    const stress = computeUnitStress(u, fact, eff, wtp, isNoisy);

    if (u.use === 'shop') {
      const grossRev = fact.shopEntries * 3.0 * SHOP_UNIT_MARGIN;
      const opex = 40.0 * SIZE_PARAMS.shop[u.size].mult;
      const supportable = Math.max(0, grossRev - opex);
      const stab = u.crimeDamagedQ > 0 || fact.unconnectedRate >= 0.5 ? 0.0 : (grossRev - opex - eff < 0 ? 0.7 : 1.0);
      noi += Math.min(eff, wtp, supportable) * stab;
    } else {
      const stab = (fact.unconnectedRate >= 0.5 || u.crimeDamagedQ > 0)
        ? 0.0
        : stress <= 50 ? 1.0 : Math.max(0.0, 1.0 - (stress - 50.0) / 100.0);
      if (USE_DEFS[u.use].isCondoSale) {
        const equivRent = (defaultBasePrice(u.use, u.size, u.grade) / CONDO_SALE_MULT) * mod;
        noi += equivRent * stab;
      } else {
        noi += Math.min(eff, wtp) * stab;
      }
    }
  }

  const realEstateValue = Math.max(0, (4.0 * noi) / CAP_RATE_ANNUAL);
  const secLoad = computeSecurityLoad(world.units);
  const secCap = securityRooms * SECURITY_CAP_PER_ROOM;
  return {
    fixedOpex: Math.round(fixedOpex),
    noiQ: Math.round(noi * 10) / 10,
    realEstateValue: Math.round(realEstateValue),
    securityLoad: secLoad,
    securityCap: secCap,
    crimeProb: computeCrimeProbability(secLoad, secCap, world.starRank),
  };
}
