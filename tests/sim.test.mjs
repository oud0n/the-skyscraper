import test from 'node:test';
import assert from 'node:assert/strict';

import { chooseRoute, enumerateRoutes } from '../src/routing.js';
import {
  computeSecurityLoad,
  defaultBasePrice,
  estimateBuildingValuation,
  valuationModifier,
} from '../src/valuation.js';
import {
  loadFromLocalStorage,
  parseSaveJson,
  saveToLocalStorage,
  serializeWorld,
} from '../src/storage.js';
import { TowerWorld, createSample21Tower, createStarterTower } from '../src/world.js';

test('Routing: Priority (Esc > EV > Stairs) & cumulative limits across EV transfers', () => {
  const topo = {
    shafts: [{ id: 'ev1', x: 20, stops: [3, 9], serviceOnly: false, cap: 16 }],
    links: [
      { id: 's1', kind: 'stairs', x: 20, fromFloor: 1, toFloor: 2 },
      { id: 's2', kind: 'stairs', x: 20, fromFloor: 2, toFloor: 3 },
      { id: 's3', kind: 'stairs', x: 20, fromFloor: 9, toFloor: 10 },
    ],
    isFloorConnected: () => true,
  };
  // 1F -> 9F: stairs up 2 + EV -> valid
  assert.equal(enumerateRoutes(topo, 1, 20, 9, 20, { maxSteps: 5 }).length, 1);
  // 1F -> 10F: stairs up 2 + EV + stairs up 1 = 3 > 2 -> rejected!
  assert.equal(enumerateRoutes(topo, 1, 20, 10, 20, { maxSteps: 5 }).length, 0);
  // 10F -> 1F: stairs dn 1 + EV + stairs dn 2 = 3 <= 3 -> allowed!
  assert.equal(enumerateRoutes(topo, 10, 20, 1, 20, { maxSteps: 5 }).length, 1);

  // Esc > EV > Stairs under normal EV wait (50s), Stairs > EV under jammed EV (180s)
  const topo2 = {
    shafts: [{ id: 'ev1', x: 20, stops: [1, 9, 10, 21], serviceOnly: false, cap: 16 }],
    links: [
      { id: 'st', kind: 'stairs', x: 18, fromFloor: 9, toFloor: 10 },
      { id: 'es', kind: 'esc', x: 18, fromFloor: 9, toFloor: 10 },
    ],
    isFloorConnected: () => true,
  };
  const routes = enumerateRoutes(topo2, 9, 18, 10, 18, {});
  const pickEsc = chooseRoute(routes, 1, 0, () => 50);
  assert.equal(pickEsc.route.steps[0].mode, 'esc');

  const routesNoEsc = routes.filter((r) => r.steps[0].mode !== 'esc');
  const pickEv = chooseRoute(routesNoEsc, 1, 0, () => 50);
  assert.equal(pickEv.route.steps[0].mode, 'ev');

  const pickStairsJam = chooseRoute(routesNoEsc, 2, 0, () => 180);
  assert.equal(pickStairsJam.route.steps[0].mode, 'stairs');
});

test('Access control: carts cannot use stairs/esc and general guests cannot use Service EV', () => {
  const topo = {
    shafts: [
      { id: 'ev0', x: 14, stops: [1, 9, 21], serviceOnly: false, cap: 16 },
      { id: 'svc0', x: 42, stops: [1, 8, 9, 10, 21], serviceOnly: true, cap: 12 },
    ],
    links: [{ id: 's1', kind: 'stairs', x: 10, fromFloor: 9, toFloor: 10 }],
    isFloorConnected: () => true,
  };
  const cartRoutes = enumerateRoutes(topo, 1, 42, 10, 16, { isService: true, hasCart: true });
  assert.equal(cartRoutes.length, 1);
  assert.equal(cartRoutes[0].steps[0].id, 'svc0');

  const genRoutes = enumerateRoutes(topo, 1, 42, 10, 16, { isService: false, hasCart: false });
  assert.ok(genRoutes.length > 0);
  assert.ok(genRoutes.every((r) => r.steps.every((st) => st.id !== 'svc0')));
});

test('Valuation: asymmetric downside margin, price-hike guard, and security load non-divergence', () => {
  assert.equal(valuationModifier(1.0), 1.25);
  assert.equal(valuationModifier(-1.0), 0.40);

  const w = createSample21Tower();
  const baseVal = estimateBuildingValuation(w, w.buildCurrentFacts()).realEstateValue;
  // Inflating askPrice 4x MUST NOT inflate Real Estate Value!
  for (const u of w.units) {
    if (u.use === 'office') u.askPrice *= 4;
  }
  const hikeVal = estimateBuildingValuation(w, w.buildCurrentFacts()).realEstateValue;
  assert.ok(hikeVal <= baseVal, `Expected hikeVal (${hikeVal}) <= baseVal (${baseVal})`);

  // Security load depends ONLY on askPrice tier & grade, not valuation drop
  const w2 = createStarterTower();
  w2.placeUnit('office', 'S', 'std', 2, 12, { free: true, customAskPrice: defaultBasePrice('office', 'S', 'std') });
  assert.equal(computeSecurityLoad(w2.units), 0);
  w2.setUnitAskPrice(w2.units[0].id, 60); // <= 75% of 100
  assert.equal(computeSecurityLoad(w2.units), 1.5);
});

test('Full simulated day & quarterly settlement run cleanly on Sample 21F Tower', () => {
  const w = createSample21Tower();
  assert.ok(w.units.length >= 10);
  assert.ok(w.shafts.length === 3);

  // Step from 07:50 to past 22:00 (52,000 game seconds)
  for (let i = 0; i < 520; i += 1) {
    w.step(100);
  }
  assert.equal(w.quarter, 2);
  assert.equal(w.history.length, 1);
  assert.ok(w.history[0].realEstateValue > 0, `Expected positive value, got ${JSON.stringify(w.history[0])}`);
  assert.ok(w.history[0].shopEntries > 0, 'Expected real shop visits during the day');
});

test('Save/Load round-trip fidelity (JSON + localStorage) and corrupt input rejection', () => {
  const w = createSample21Tower();
  w.applyStopPreset('B');
  w.step(1800); // advance 30 game minutes
  const targetUnit = w.units.find((u) => u.use === 'office');
  w.setUnitAskPrice(targetUnit.id, 260);

  // 1. JSON export -> parse -> hydrate
  const jsonText = JSON.stringify(serializeWorld(w));
  const parsed = parseSaveJson(jsonText);
  const restored = TowerWorld.fromSaveData(parsed);

  assert.equal(restored.quarter, w.quarter);
  assert.equal(restored.day, w.day);
  assert.equal(Math.round(restored.ownerCash), Math.round(w.ownerCash));
  assert.equal(restored.units.length, w.units.length);
  assert.equal(restored.shafts.length, w.shafts.length);
  assert.deepEqual(restored.shafts[1].stops, [1, 21]); // Preset B preserved!
  const restoredUnit = restored.units.find((u) => u.id === targetUnit.id);
  assert.equal(restoredUnit.askPrice, 260);

  // 2. localStorage save & load with in-memory mock
  const store = new Map();
  const mockStorage = {
    setItem: (k, v) => store.set(k, v),
    getItem: (k) => store.get(k) ?? null,
  };
  const bytes = saveToLocalStorage(w, mockStorage);
  assert.ok(bytes > 200);
  const loadedFromStore = loadFromLocalStorage(mockStorage);
  assert.equal(loadedFromStore.meta.quarter, w.quarter);

  // 3. Corrupt / unsupported save must throw cleanly
  assert.throws(() => parseSaveJson('{bad json'), /JSON/);
  assert.throws(() => parseSaveJson(JSON.stringify({ version: 999 })), /未対応のセーブ版/);
  assert.throws(() => loadFromLocalStorage({ getItem: () => null }), /見つかりません/);
});

test('Structural support: upper floors require full lower-floor slab & cannot float', () => {
  const w = createStarterTower(); // 1F lobby x=10..37

  // Reject floating constructions without lower floor
  assert.equal(w.placeUnit('office', 'S', 'std', 3, 12).ok, false);
  assert.equal(w.placeUnit('office', 'S', 'std', 2, 8).ok, false); // overhangs left of x=10
  assert.equal(w.placeFloor(3, 12, 6).ok, false);
  assert.equal(w.placeLobby(9, 12, 6).ok, false);
  assert.equal(w.placeLink('stairs', 2, 12, 1).ok, false);
  assert.equal(w.placeShaft(14, false).ok, false); // only 1F exists at x=14

  // Build bottom-up: 2F floor -> 3F office -> EV shaft (1F-2F) -> 1F-2F stairs
  const f2 = w.placeFloor(2, 10, 6);
  assert.equal(f2.ok, true);
  assert.equal(w.placeUnit('office', 'S', 'std', 3, 10).ok, true);
  const shRes = w.placeShaft(14, false);
  assert.equal(shRes.ok, true);
  assert.deepEqual(shRes.shaft.stops, [1, 2]);
  // Cannot extend EV stop to unbuilt 5F
  assert.equal(w.toggleShaftStop(shRes.shaft.id, 5).ok, false);
  // Stairs from 1F to 2F succeed where 1F exists
  assert.equal(w.placeLink('stairs', 1, 16, 1).ok, true);

  // Demolition integrity: cannot remove lobby or slab supporting an upper floor
  assert.equal(w.removeEntity('lobby', '1:10').ok, false);
  assert.equal(w.removeEntity('slab', '2:10').ok, false); // supports 3F office
  assert.equal(w.removeEntity('slab', '2:15').ok, true);  // empty top-most cell

  // Built-in 21F sample tower must have full lower-floor support on every floor 2F..21F
  const sample = createSample21Tower();
  for (let fl = 2; fl <= 21; fl += 1) {
    const slab = sample.floors[fl];
    assert.ok(slab && slab.size > 0, `Expected structural slab on ${fl}F`);
    for (const cx of slab) {
      assert.ok(sample.floors[fl - 1]?.has(cx), `Floating cell detected at ${fl}F x=${cx}`);
    }
  }
});

test('Direct manipulation: horizontal range floor build & EV shaft top extension/shortening', () => {
  const w = createStarterTower(); // 1F lobby x=10..37

  // Dragging right-to-left across 2F stops cleanly at 1F boundary (x=10) without overhanging
  const drag2 = w.placeFloorRange(2, 18, 5);
  assert.equal(drag2.ok, true);
  assert.deepEqual(drag2.cells, [10, 11, 12, 13, 14, 15, 16, 17, 18]);

  // Build 3F & 4F at x=14..18 so EV can be extended upward
  assert.equal(w.placeFloorRange(3, 14, 18).ok, true);
  assert.equal(w.placeFloorRange(4, 14, 18).ok, true);

  const shRes = w.placeShaft(14, false, [1, 2]);
  assert.equal(shRes.ok, true);
  // Extend top from 2F to 4F succeeds
  const ext4 = w.extendShaftToFloor(shRes.shaft.id, 4);
  assert.equal(ext4.ok, true);
  assert.deepEqual(ext4.stops, [1, 2, 4]);
  // Extend to unbuilt 6F fails
  assert.equal(w.extendShaftToFloor(shRes.shaft.id, 6).ok, false);
  // Shorten top from 4F to 3F succeeds
  const short3 = w.extendShaftToFloor(shRes.shaft.id, 3);
  assert.equal(short3.ok, true);
  assert.deepEqual(short3.stops, [1, 2, 3]);
  // Cannot shorten to or below minStop (1F)
  assert.equal(w.extendShaftToFloor(shRes.shaft.id, 1).ok, false);
});
