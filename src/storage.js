/**
 * Save/Load Serialization & Validation (JSON export/import + localStorage slots).
 * Validates all external inputs at boundary so corrupt saves never overwrite active state.
 */

import {
  GRADE_PARAMS,
  GRID_WIDTH_CELLS,
  MAX_FLOOR,
  SAVE_SCHEMA_VERSION,
  SIZE_PARAMS,
  USE_DEFS,
} from './constants.js';

export const LOCAL_STORAGE_KEY = 'the_skyscraper_autosave_v1';

export function serializeWorld(world) {
  return {
    version: SAVE_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    meta: {
      name: world.name || 'The Skyscraper',
      day: world.day,
      quarter: world.quarter,
      timeSec: Math.round(world.timeSec * 100) / 100,
      ownerCash: Math.round(world.ownerCash * 100) / 100,
      starRank: world.starRank,
      rngState: world.rngState,
      nextId: world.nextId,
      lastValuation: world.lastValuation,
    },
    floors: Object.fromEntries(
      Object.entries(world.floors).map(([fl, set]) => [fl, Array.from(set).sort((a, b) => a - b)])
    ),
    lobbies: Object.fromEntries(
      Object.entries(world.lobbies).map(([fl, arr]) => [fl, arr.slice().sort((a, b) => a - b)])
    ),
    units: world.units.map((u) => ({
      id: u.id,
      use: u.use,
      size: u.size,
      grade: u.grade,
      floor: u.floor,
      x: u.x,
      askPrice: u.askPrice,
      occupied: u.occupied,
      warningQ: u.warningQ,
      crimeDamagedQ: u.crimeDamagedQ,
      soldPrice: u.soldPrice,
      lastStress: u.lastStress,
      lastModifier: u.lastModifier,
      lastEffectivePrice: u.lastEffectivePrice,
      lastWtp: u.lastWtp,
      lastNoi: u.lastNoi,
      lastReason: u.lastReason,
    })),
    shafts: world.shafts.map((s) => ({
      id: s.id,
      x: s.x,
      serviceOnly: s.serviceOnly,
      stops: s.stops.slice().sort((a, b) => a - b),
      carFloor: s.carFloor,
      carDir: s.carDir,
    })),
    links: world.links.map((l) => ({
      id: l.id,
      kind: l.kind,
      x: l.x,
      fromFloor: l.fromFloor,
      toFloor: l.toFloor,
    })),
    history: world.history.slice(-32),
  };
}

export function validateSaveData(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('セーブデータがオブジェクト形式ではありません');
  }
  if (data.version !== SAVE_SCHEMA_VERSION) {
    throw new Error(`未対応のセーブ版です（version=${String(data.version)}、対応=${SAVE_SCHEMA_VERSION}）`);
  }
  if (!data.meta || typeof data.meta.ownerCash !== 'number' || Number.isNaN(data.meta.ownerCash)) {
    throw new Error('meta.ownerCash が不正です');
  }
  if (typeof data.meta.timeSec !== 'number' || data.meta.timeSec < 0 || data.meta.timeSec > 86400) {
    throw new Error(`meta.timeSec が範囲外です（${String(data.meta.timeSec)}）`);
  }
  if (!Array.isArray(data.units) || !Array.isArray(data.shafts) || !Array.isArray(data.links)) {
    throw new Error('units / shafts / links の配列が欠落しています');
  }
  for (const u of data.units) {
    if (!USE_DEFS[u.use]) throw new Error(`不明な用途です: ${String(u.use)}`);
    if (!SIZE_PARAMS[u.use][u.size]) throw new Error(`用途 ${u.use} に対して不正なサイズです: ${String(u.size)}`);
    if (USE_DEFS[u.use].supportsGrade && !GRADE_PARAMS[u.grade]) {
      throw new Error(`不正なグレードです: ${String(u.grade)}`);
    }
    if (!Number.isInteger(u.floor) || u.floor < 1 || u.floor > MAX_FLOOR) {
      throw new Error(`ユニット階数が範囲外です: ${String(u.floor)}`);
    }
    if (!Number.isInteger(u.x) || u.x < 0 || u.x >= GRID_WIDTH_CELLS) {
      throw new Error(`ユニット横位置が範囲外です: ${String(u.x)}`);
    }
  }
  for (const s of data.shafts) {
    if (!Array.isArray(s.stops) || s.stops.some((fl) => !Number.isInteger(fl) || fl < 1 || fl > MAX_FLOOR)) {
      throw new Error(`EVシャフト ${String(s.id)} の停車階が不正です`);
    }
  }
  for (const l of data.links) {
    if (!['stairs', 'esc'].includes(l.kind)) {
      throw new Error(`不明な縦移動設備です: ${String(l.kind)}`);
    }
  }
  return data;
}

export function parseSaveJson(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(`JSONの読み込みに失敗しました: ${err.message}`);
  }
  return validateSaveData(parsed);
}

export function saveToLocalStorage(world, storage = globalThis.localStorage) {
  if (!storage) throw new Error('localStorage が利用できません');
  const payload = JSON.stringify(serializeWorld(world));
  storage.setItem(LOCAL_STORAGE_KEY, payload);
  return payload.length;
}

export function loadFromLocalStorage(storage = globalThis.localStorage) {
  if (!storage) throw new Error('localStorage が利用できません');
  const raw = storage.getItem(LOCAL_STORAGE_KEY);
  if (!raw) throw new Error('ブラウザ内に保存されたセーブデータが見つかりません');
  return parseSaveJson(raw);
}
