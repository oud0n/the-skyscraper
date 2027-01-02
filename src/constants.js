/**
 * The Skyscraper — Core Simulation Constants (units explicitly named).
 * Source of truth: docs/SPEC.md
 */

export const SAVE_SCHEMA_VERSION = 1;

export const GRID_WIDTH_CELLS = 48;
export const MAX_FLOOR = 24;
export const LOBBY_FLOORS = new Set([1, 9, 15, 21]);

// Physical movement parameters
export const CELL_METERS = 2.0;
export const WALK_SPEED_MPS = 1.25;
export const WALK_SEC_PER_CELL = CELL_METERS / WALK_SPEED_MPS; // 1.6 s/cell
export const FLOOR_HEIGHT_METERS = 4.0;

export const EV_PASS_CAP = 16;
export const EV_SVC_CAP = 12;
export const EV_MAX_SPEED_MPS = 3.0;
export const EV_ACCEL_MPS2 = 1.0;
export const EV_DOOR_OPEN_SEC = 2.0;
export const EV_DOOR_CLOSE_SEC = 2.0;
export const EV_ALIGHT_SEC_PER_PAX = 0.6;
export const EV_BOARD_SEC_PER_PAX = 0.8;
export const LANDING_BAY_CAP = 24;

export const STAIR_UP_SEC = 18.0;
export const STAIR_DOWN_SEC = 12.0;
export const STAIR_INTERVAL_SEC = 1.0; // 1 pax/s
export const ESC_TRAVEL_SEC = 20.0;
export const ESC_INTERVAL_SEC = 0.5;   // 2 pax/s

export const STAIRS_UP_LIMIT = 2;
export const STAIRS_DOWN_LIMIT = 3;
export const ESC_TOTAL_LIMIT = 4;

export const WAIT_WINDOW_SEC = 120.0;
export const SWITCH_MIN_GAIN_SEC = 20.0;

// Time scale: 0..86400 game seconds per day (1 day = 1 quarter)
export const DAY_SECONDS = 86400;
export const START_TIME_SEC = 7 * 3600 + 30 * 60; // 07:30

// Grades
export const GRADE_PARAMS = Object.freeze({
  std: {
    id: 'std',
    label: '標準',
    priceMult: 1.0,
    buildMult: 1.0,
    maintMult: 1.0,
    stressMult: 1.0,
    fatigueMult: 0.5,
    noiseMult: 1.0,
  },
  high: {
    id: 'high',
    label: '上級',
    priceMult: 1.5,
    buildMult: 1.6,
    maintMult: 1.4,
    stressMult: 1.35,
    fatigueMult: 1.2,
    noiseMult: 1.5,
  },
  lux: {
    id: 'lux',
    label: '最高級',
    priceMult: 2.25,
    buildMult: 2.5,
    maintMult: 2.0,
    stressMult: 1.8,
    fatigueMult: 2.2,
    noiseMult: 2.2,
  },
});

// Sizes S/M/L
export const SIZE_PARAMS = Object.freeze({
  office: {
    S: { width: 3, pax: 12, mult: 1.0 },
    M: { width: 5, pax: 20, mult: 1.6 },
    L: { width: 6, pax: 24, mult: 2.0 },
  },
  shop: {
    S: { width: 4, pax: 48, mult: 1.0 },
    M: { width: 6, pax: 72, mult: 1.5 },
    L: { width: 8, pax: 96, mult: 2.0 },
  },
  hotel: {
    S: { width: 3, pax: 2, mult: 1.0 },
    M: { width: 5, pax: 3, mult: 1.55 },
    L: { width: 6, pax: 4, mult: 2.0 },
  },
  condo: {
    S: { width: 5, pax: 4, mult: 1.0 },
    M: { width: 8, pax: 6, mult: 1.55 },
    L: { width: 10, pax: 8, mult: 2.0 },
  },
  security: {
    S: { width: 4, pax: 4, mult: 1.0 },
  },
});

export const USE_DEFS = Object.freeze({
  office: {
    id: 'office',
    label: 'オフィス',
    short: 'OFF',
    noiseLevel: 2,
    baseBuild: 400,
    baseMaint: 0,
    baseRent: 100,
    isCondoSale: false,
    supportsGrade: true,
    supportsSize: true,
  },
  shop: {
    id: 'shop',
    label: 'ショップ・飲食',
    short: 'SHP',
    noiseLevel: 3,
    baseBuild: 900,
    baseMaint: 0,
    baseRent: 150,
    isCondoSale: false,
    supportsGrade: true,
    supportsSize: true,
  },
  hotel: {
    id: 'hotel',
    label: 'ホテル',
    short: 'HTL',
    noiseLevel: 1,
    baseBuild: 350,
    baseMaint: 0,
    baseRent: 130,
    isCondoSale: false,
    supportsGrade: true,
    supportsSize: true,
  },
  condo: {
    id: 'condo',
    label: '分譲住居',
    short: 'CND',
    noiseLevel: 0,
    baseBuild: 800,
    baseMaint: 0,
    baseRent: 120,
    isCondoSale: true,
    supportsGrade: true,
    supportsSize: true,
  },
  security: {
    id: 'security',
    label: '警備室',
    short: 'SEC',
    noiseLevel: 0,
    baseBuild: 1000,
    baseMaint: 150,
    baseRent: 0,
    isCondoSale: false,
    supportsGrade: false,
    supportsSize: false,
  },
});

export const CONDO_SALE_MULT = 15.0;
export const CAP_RATE_ANNUAL = 0.08; // Real Estate Value = 4 * quarterlyNOI / 0.08 = 50 * NOI

// Equipment costs
export const EQUIP_COSTS = Object.freeze({
  floorCell: { build: 10, maint: 0 },
  lobbyCell: { build: 40, maint: 4 },
  evPass: { build: 2000, maint: 100, width: 1 },
  evSvc: { build: 1000, maint: 100, width: 1 },
  stairs: { build: 50, maint: 0, width: 2 },
  escUp: { build: 200, maint: 50, width: 2 },
  escDown: { build: 200, maint: 50, width: 2 },
});

export const SECURITY_CAP_PER_ROOM = 12.0;
export const VACANT_CARRY_COST = 10.0;
export const SHOP_UNIT_MARGIN = 1.6;
export const DEMAND_PER_1F_LOBBY_PAX = 18;
