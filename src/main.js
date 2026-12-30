import { quote, commitQuote, linkUsage, Contacts, panelState } from './touch.js';
import { sinceChange, reachableStops, accessMap, describeSteps, presetImpact, signature } from './access.js';
/**
 * Browser UI Controller — Skyscraper-First Direct Manipulation & Clear Mode Guidance.
 */

import {
  EQUIP_COSTS, STAIR_UP_SEC, STAIR_DOWN_SEC, STAIR_INTERVAL_SEC, ESC_INTERVAL_SEC, ESC_TRAVEL_SEC,
  GRADE_PARAMS,
  GRID_WIDTH_CELLS,
  MAX_FLOOR,
  USE_DEFS,
} from './constants.js';
import { TowerRenderer } from './renderer.js';
import {
  loadFromLocalStorage,
  parseSaveJson,
  saveToLocalStorage,
  serializeWorld,
} from './storage.js';
import { defaultBasePrice, unitBuildCost, unitWidthCells } from './valuation.js';
import { TowerWorld, createSample21Tower, createStarterTower } from './world.js';

const el = (id) => document.getElementById(id);

const BUILD_CATALOG = [
  {
    id: 'floor',
    cat: 'base',
    label: 'フロア（空床）',
    priceText: '¥10 / 幅1',
    desc: '上階を支える床を敷きます。横へドラッグすると好きな幅だけ一気に伸ばせます（維持費 ¥0）。',
    icon: '<rect x="2" y="11" width="14" height="3" rx="0.8" fill="currentColor"/><path d="M3 11V5h12v6" stroke="currentColor" stroke-width="1.3" fill="none" stroke-dasharray="2 2"/>',
  },
  {
    id: 'lobby',
    cat: 'base',
    label: 'ロビー',
    priceText: '¥40 / 幅1',
    desc: '1Fロビーはビルの玄関（入居上限を増やす）、9/15/21Fは乗換用スカイロビー。横ドラッグで延長できます。',
    icon: '<rect x="2" y="4" width="14" height="10" rx="1" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M6 4v10M12 4v10M2 12h14" stroke="currentColor" stroke-width="1.1"/>',
  },
  {
    id: 'office',
    cat: 'room',
    label: 'オフィス',
    priceText: '賃料収入',
    desc: '朝出勤・昼食・夕退勤の動線を生む基本テナント。2F以上の床に配置できます。',
    icon: '<rect x="2" y="3" width="14" height="12" rx="1" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M5 7h3M10 7h3M5 10h3M10 10h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  },
  {
    id: 'shop',
    cat: 'room',
    label: 'ショップ',
    priceText: '来店収益',
    desc: '実入店数で採算が決まる商業区画。ロビー階や乗換動線上に置くと繁盛します（業務EVが必要）。',
    icon: '<path d="M2 7l1.5-3.5h11L16 7v1.5a2 2 0 01-4 0 2 2 0 01-4 0 2 2 0 01-4 0V7z" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M3.5 10v5h11v-5" stroke="currentColor" stroke-width="1.3" fill="none"/>',
  },
  {
    id: 'hotel',
    cat: 'room',
    label: 'ホテル',
    priceText: '宿泊収益',
    desc: '静かな階が好まれる宿泊区画。清掃台車を通すため業務EVとの接続が必要です。',
    icon: '<path d="M2 14V7M16 14V9.5a2 2 0 00-2-2H7.5v4.5M2 12h14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/><circle cx="5" cy="9.5" r="1.4" fill="currentColor"/>',
  },
  {
    id: 'condo',
    cat: 'room',
    label: '分譲住居',
    priceText: '一括売却',
    desc: '入居時に一括で売却益を得ます。騒音や階段疲労に敏感なため静かな高層階向きです。',
    icon: '<path d="M2.5 9L9 3.5 15.5 9M4.5 8.5V15h9V8.5" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" fill="none"/>',
  },
  {
    id: 'security',
    cat: 'room',
    label: '警備室',
    priceText: '¥1,000',
    desc: '低価格テナント集中による治安悪化・盗難を防ぎます（1室で処理枠12・1Fにも設置可能）。',
    icon: '<path d="M9 2.5l5.5 2v4c0 3.5-2.3 5.8-5.5 7-3.2-1.2-5.5-3.5-5.5-7v-4l5.5-2z" stroke="currentColor" stroke-width="1.4" fill="none"/>',
  },
  {
    id: 'evPass',
    cat: 'transit',
    label: '標準EV',
    priceText: '¥2,000',
    desc: '1Fから床が繋がっている階へ高速に移動。設置後「見る」でEVを選ぶと停車階や高さを直接変更できます。',
    icon: '<rect x="4" y="2" width="10" height="14" rx="1" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M9 5l-2 2.5h4L9 5zM9 13l-2-2.5h4L9 13z" fill="currentColor"/>',
  },
  {
    id: 'evSvc',
    cat: 'transit',
    label: '業務EV',
    priceText: '¥1,000',
    desc: 'ホテル清掃・ショップ回収の台車専用EV。一般客は乗れないため業務動線を分離できます。',
    icon: '<rect x="4" y="2" width="10" height="14" rx="1" stroke="currentColor" stroke-width="1.4" fill="none"/><rect x="6.5" y="7" width="5" height="4.5" rx="0.5" fill="currentColor"/>',
  },
  {
    id: 'stairs',
    cat: 'transit',
    label: '階段',
    priceText: '¥50',
    desc: '上下1階を安く繋ぐ双方向階段（維持費 ¥0）。上り2階・下り3階まで使われ、階段疲労が発生します。',
    icon: '<path d="M3 14h3v-3h3V8h3V5h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  {
    id: 'escUp',
    cat: 'transit',
    label: '上りEsc',
    priceText: '¥200',
    desc: '上り専用エスカレーター。疲労ゼロで高速移動でき、商業階や中層フロア接続に最適です。',
    icon: '<path d="M3 13l10-8M9 5h4v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  {
    id: 'escDown',
    cat: 'transit',
    label: '下りEsc',
    priceText: '¥200',
    desc: '下り専用エスカレーター。上りEscと対にして置くとEV混雑を大幅に減らせます。',
    icon: '<path d="M5 5l10 8M11 13h4V9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
];

let world = createSample21Tower();
const renderer = new TowerRenderer(el('tower-canvas'));

const uiState = {
  speed: 1,
  mode: 'inspect', // 'inspect' | 'build' | 'demolish'
  buildCat: 'base',
  buildTool: 'floor',
  size: 'M',
  grade: 'std',
  selected: null, // { kind: 'unit'|'shaft'|'link', id }
  sheetMode: null, // null | 'inspect' | 'finance'
  financeTab: 'summary', // 'summary' | 'log'
  pending: null,
  hover: null,
  demolishPreview: '',
  rangeDrag: null, // { tool, floor, startCell, curCell }
  shaftDrag: null, // { shaftId, targetFloor }
};

// Inspection state is separate from the object being edited.
let inspectedWorld, layoutKey, origin, comparison, trackedId, lastChange;
let observations = new Map();
const sheet = el('side-sheet');
const content = el('sheet-body');
const strip = el('access-strip');
const dialog = el('access-dialog');

function updateAccess() {
  const key = signature(world);
  if (world !== inspectedWorld) {
    inspectedWorld = world;
    pinned=false;
    overlay=null;
    uiState.pending=uiState.hover=uiState.selected=null;
    abortDrag();
    layoutKey = origin = comparison = trackedId = lastChange = null;
    observations.clear();
    uiState.access = new Map();
    dialog.close();
  }
  if (layoutKey !== key) {
    if (comparison && key !== comparison.key) comparison = null;
    const next = accessMap(world);
    uiState.reachable = reachableStops(world);
    const fixed = [];
    for (const [id, a] of next) {
      const prev = uiState.access.get(id);
      if (prev?.gaps.length && !a.gaps.length) fixed.push(a);
      if (prev && ['gaps','inbound','outbound','cart'].some(
        part => JSON.stringify(prev[part]) !== JSON.stringify(a[part])
      )) {
        const m = world.dayMetrics.byUnit[id];
        observations.set(id, {quarter:world.quarter,time:world.timeSec,
          trips:m?.trips || 0,failed:m?.unconnected || 0});
      }
    }
    lastChange = fixed.length ? {id:(fixed.find(a=>a.u.id===trackedId) || fixed[0]).u.id, count:fixed.length,
      floor:new Set(fixed.map(a=>a.u.floor)).size===1 ? fixed[0].u.floor+'F ' : ''} : null;
    if (!next.has(trackedId)) trackedId = origin = null;
    for (const id of observations.keys()) if (!next.has(id)) observations.delete(id);
    uiState.access = next;
    layoutKey = key;
  }
  uiState.entry = world.lobbies[1]?.[0] ?? 0;
  uiState.tracked = uiState.access.get(trackedId);
  renderer.anchor = uiState.tracked;
  const issues = [...uiState.access.values()].filter(a=>a.gaps.length);
  const floors = new Set(issues.map(a=>a.u.floor));
  const warning = el('access-warning');
  warning.hidden = !issues.length;
  warning.textContent = '⚠ '+(floors.size===1 ? issues[0].u.floor+'F' : floors.size+'フロア')+' 未接続 '+issues.length+'室 ›';
  const result = el('access-result');
  const resume = el('access-resume');
  resume.hidden = !trackedId || lastChange?.id === trackedId ||
    (uiState.selected?.id === trackedId && !overlay);
  resume.textContent = (uiState.tracked?.u.floor || '')+'F 診断へ';
  result.hidden = !lastChange;
  if (lastChange) result.textContent = '✓ '+lastChange.floor+lastChange.count+'室 開通 ›';
  el('access-back').hidden = !origin;
  el('restore-note').hidden = !comparison;
  strip.hidden = !issues.length && result.hidden && !comparison && !origin;
}

function centerTarget(x=uiState.tracked?.x,floor=uiState.tracked?.u.floor) {
  renderer.resize();
  if (x==null) return;
  const bounds=sheet.getBoundingClientRect();
  const right=app.classList.contains('right');
  const width=right && bounds.width ? bounds.left : renderer.viewW;
  const height=!right && bounds.height ? bounds.top : renderer.viewH;
  renderer.scrollX += renderer.cellToX(x+.5)-(width+renderer.rulerW)/2;
  renderer.scrollY += (height+64)/2-renderer.floorToTopY(floor)-renderer.floorH/2;
  renderer.clampScroll();
}

function inspectRoom(id,jump=true) {
  origin ??= { zoom:renderer.zoom, x:renderer.scrollX, y:renderer.scrollY };
  if (id !== lastChange?.id) lastChange = null;
  trackedId = id;
  openPanel(null,{kind:'unit',id});
  selectedFloor=uiState.tracked.u.floor;
  if (jump) centerTarget();
  content.scrollTop = 0;
}

function openDialog(title, description, choices) {
  dialog.querySelector('h3').textContent = title;
  dialog.querySelector('p').textContent = description;
  const list = el('access-options');
  list.replaceChildren();
  for (const [label,action] of choices) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => { dialog.close(); action(); };
    list.append(b);
  }
  dialog.showModal();
}

el('access-warning').onclick = () => {
  const issues = [...uiState.access.values()].filter(a=>a.gaps.length);
  if (new Set(issues.map(a=>a.u.floor)).size===1) return inspectRoom(issues[0].u.id);
  openDialog('未接続の部屋','調べる場所を選択',issues.sort((a,b)=>a.u.floor-b.u.floor).map(a=>
    [a.u.floor+'F '+USE_DEFS[a.u.use].label+'・左から '+(a.u.x+1)+'　'+a.gaps[0],()=>inspectRoom(a.u.id)]));
};
el('access-resume').onclick = () => inspectRoom(trackedId);
el('access-result').onclick = () => inspectRoom(lastChange.id);
el('access-back').onclick = () => {
  const saved = origin;
  lastChange = null;
  origin = trackedId = null;
  pinned=false; uiState.selected=null; openPanel(null);
  renderer.setZoom(saved.zoom);
  renderer.resize();
  updateHud();
  renderer.scrollX = saved.x;
  renderer.scrollY = saved.y;
  renderer.clampScroll();
};
el('fold-sheet').onclick = () => {
  const folded = sheet.classList.toggle('folded');
  if (!folded) renderSheet();
  el('fold-sheet').textContent = folded ? '開く' : '畳む';
};
function reportLine(m, change, q) {
  const {base,trips,failed} = sinceChange(m,change,q);
  return (base ? formatClock(base.time)+' 変更後　' : '')+
    (trips || failed ? '移動 '+trips+'件・未接続 '+failed+'件' : '移動実績なし');
}

function routeCard(a) {
  if (!a) return '';
  const {u,inbound,outbound,cart,gaps} = a;
  const m = world.dayMetrics.byUnit[u.id];
  const change = observations.get(u.id);
  const prev = world.lastReport.get(u.id);
  const currentPath = sinceChange(m,change,world.quarter).path;
  const priorPath = prev && sinceChange(prev.metrics,change,prev.quarter).path;
  const routes = [['行き',inbound],['帰り',outbound]];
  if (a.needsCart) routes.push(['台車',cart]);
  const evs = world.shafts.map((s,i)=>s.serviceOnly && !a.needsCart ? '' :
    '<button data-ev="'+i+'">'+(s.serviceOnly?'業務EV ':'EV ')+(i+1)+'　'+s.stops.join('・')+'F　'+
    (s.stops.includes(u.floor)?'停車':Math.max(...s.stops)<u.floor?'範囲外':'通過')+' ›</button>').join('');
  return '<section class="route-card '+(gaps.length?'broken':'')+'"><strong>'+
    (gaps.length?gaps.join(' ／ '):'✓ 1Fと往復可能')+'</strong>'+
    '<div>本日　'+reportLine(m,change,world.quarter)+'</div>'+
    routes.map(([label,r])=>'<div>'+label+'候補　'+(r?describeSteps(r.steps):'なし')+'</div>').join('')+
    (currentPath?.length?'<div>直近の通過区間（'+formatClock(m.lastStart)+'出発）　'+describeSteps(currentPath)+'</div>':'')+
    '<div class="access-actions">'+evs+'<button data-links>移動　階段・エスカレーター ›</button></div>'+
    (prev?'<div>第'+prev.quarter+'期　'+reportLine(prev.metrics,change,prev.quarter)+
      '<br>'+ (prev.occupied?'入居':'空室')+'・ストレス '+prev.stress+
      (priorPath?.length?'<br>通過実績　'+describeSteps(priorPath):'')+'</div>':'')+'</section>';
}

content.addEventListener('click', e=>{
  const b = e.target.closest('button');
  if (!b) return;
  if (b.hasAttribute('data-links')) {
    uiState.buildCat = 'transit';
    uiState.buildTool = 'stairs';
    openPanel('tray');
  } else if (b.hasAttribute('data-ev')) {
    openPanel(null,{kind:'shaft',id:world.shafts[Number(b.dataset.ev)].id});
    content.scrollTop = 0;
  }
});

function compareStops(name) {
  const stops = name ? world.presetStops(name) : comparison?.original;
  if (!stops) return;
  const original = comparison?.original || world.shafts.filter(s=>!s.serviceOnly).slice(0,2).map(s=>s.stops.slice());
  const {key,lines,lost} = presetImpact(world,stops);
  const note = lines.join('\n')+'\n\n新たに経路を失う部屋　'+lost.length+'室\n'+
    lost.map(a=>a.u.floor+'F '+USE_DEFS[a.u.use].label+' '+a.gaps.join('・')).join('\n')+
    '\n設備や構造の変更・読込で復元終了。時刻と収支は戻りません。';
  openDialog(name?'停車設定 '+name:'比較前の停車階へ戻す',note,[[name?'適用する':'復元する',()=>{
    if (signature(world)!==key) {
      renderAllPanels();
      showBanner('構造が変わりました。再度確認してください','warn');
      return;
    }
    const result = world.replaceStops(stops,name);
    if (!result.ok) return showBanner(result.error,'warn');
    comparison = name ? {original,key:signature(world)} : null;
    renderAllPanels();
  }]]);
}
el('restore-note').onclick = ()=>compareStops(null);


// --- Helpers ---

function formatClock(sec) {
  const h = Math.floor(sec / 3600) % 24;
  const m = Math.floor((sec % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatMoney(v) {
  return `¥${Math.round(v).toLocaleString()}`;
}

function getToolDef(id) {
  return BUILD_CATALOG.find((item) => item.id === id) || BUILD_CATALOG[0];
}

let bannerTimer = null;
function showBanner(msg, type = 'info') {
  const b = el('status-banner');
  b.textContent = (type === 'warn' || type === 'error' ? '⚠ ' : '') + msg;
  b.className = `status-banner ${type === 'info' ? '' : type}`;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    b.classList.add('hidden');
  }, 3800);
}

// --- HUD, Guide & Tray Rendering ---

function updateHud() {
  el('hud-day').textContent = `第${world.quarter}期`;
  el('hud-clock').textContent = formatClock(world.timeSec);
  el('rate').textContent = uiState.speed ? '▶ '+uiState.speed+'×' : 'Ⅱ 停止';
  el('hud-cash').textContent = formatMoney(world.ownerCash);
  el('btn-zoom-reset').textContent = `${Math.round(renderer.zoom * 100)}%`;
}

function getStarterNudge() {
  if (world.units.length > 0) return '';
  const hasF2 = world.floors[2] && world.floors[2].size > 0;
  const hasTransit = world.links.length > 0 || world.shafts.length > 0;
  if (!hasF2) return 'はじめの一歩: <strong>①「＋」→「フロア」で 2F の床を横ドラッグ</strong> → ② 階段かEV → ③ オフィス';
  if (!hasTransit) return 'はじめの一歩: ① 2F床OK → <strong>②「移動」で 1F〜2F に階段かEVを置く</strong> → ③ オフィス';
  return 'はじめの一歩: ① 2F床OK → ② 移動OK → <strong>③「部屋」で 2F にオフィスを建てる</strong>';
}

function renderBuildTray() {
  if (overlay!=='tray' && overlay!=='place') return;
  el('action-guide').innerHTML = getStarterNudge();

  document.querySelectorAll('.tray-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cat === uiState.buildCat);
  });

  const items = BUILD_CATALOG.filter((item) => item.cat === uiState.buildCat);
  el('tray-items').innerHTML = items.map((item) => {
    const active = item.id === uiState.buildTool ? 'active' : '';
    let sub = item.priceText;
    if (USE_DEFS[item.id] && USE_DEFS[item.id].supportsSize) {
      sub = formatMoney(unitBuildCost(item.id, uiState.size, uiState.grade));
    }
    return `
      <button class="tray-item-btn ${active}" data-build-tool="${item.id}">
        <svg class="item-ico" viewBox="0 0 18 18" aria-hidden="true">${item.icon}</svg>
        <span class="item-meta">
          <strong>${item.label}</strong>
          <small>${sub}</small>
        </span>
      </button>
    `;
  }).join('');

  el('tray-items').querySelectorAll('[data-build-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiState.buildTool = btn.dataset.buildTool;
      openPanel('place');
    });
  });

  const cur = getToolDef(uiState.buildTool);
  el('tray-desc').textContent = cur.desc;

  const opts = el('unit-options');
  const uDef = USE_DEFS[uiState.buildTool];
  if (uDef && uDef.supportsSize) {
    opts.classList.remove('hidden');
    const cost = unitBuildCost(uiState.buildTool, uiState.size, uiState.grade);
    const base = defaultBasePrice(uiState.buildTool, uiState.size, uiState.grade);
    el('build-cost-preview').textContent = `建設費 ${formatMoney(cost)} ／ 基準${uDef.isCondoSale ? '売価' : '賃料'} ${formatMoney(base)}`;
  } else {
    opts.classList.add('hidden');
    const eqMap = {
      floor: `1セル ${formatMoney(EQUIP_COSTS.floorCell.build)}（維持費 ¥0）`,
      lobby: `1セル ${formatMoney(EQUIP_COSTS.lobbyCell.build)}（維持費 ¥${EQUIP_COSTS.lobbyCell.maint}/期）`,
      security: `建設費 ${formatMoney(USE_DEFS.security.baseBuild)}（維持費 ¥${USE_DEFS.security.baseMaint}/期）`,
      evPass: `建設費 ${formatMoney(EQUIP_COSTS.evPass.build)}（維持費 ¥${EQUIP_COSTS.evPass.maint}/期）`,
      evSvc: `建設費 ${formatMoney(EQUIP_COSTS.evSvc.build)}（維持費 ¥${EQUIP_COSTS.evSvc.maint}/期）`,
      stairs: `建設費 ${formatMoney(EQUIP_COSTS.stairs.build)}（維持費 ¥0）`,
      escUp: `建設費 ${formatMoney(EQUIP_COSTS.escUp.build)}（維持費 ¥${EQUIP_COSTS.escUp.maint}/期）`,
      escDown: `建設費 ${formatMoney(EQUIP_COSTS.escDown.build)}（維持費 ¥${EQUIP_COSTS.escDown.maint}/期）`,
    };
    el('build-cost-preview').textContent = eqMap[uiState.buildTool] || '';
  }
}

const canvas = el('tower-canvas');
const app = el('app');
let pinned = false;
let overlay = null;
let selectedFloor = 1;

function syncPanels() {
  const state = panelState(innerWidth,innerHeight,pinned,overlay,uiState.selected);
  pinned = state.pinned;
  app.classList.toggle('right',state.right);
  el('pin').hidden = !state.canPin || state.visible !== 'inspect';
  el('pin').setAttribute('aria-pressed', String(pinned));
  uiState.sheetMode = ['finance','inspect'].includes(state.visible) ? state.visible : null;
  uiState.mode = overlay === 'place' ? 'build' : overlay === 'remove' ? 'demolish' : 'inspect';
  app.classList.toggle('busy', !!overlay && !uiState.sheetMode);
  app.classList.toggle('detail', !!uiState.sheetMode);
  app.classList.toggle('pinned', !!uiState.sheetMode && pinned);
  for (const [id,name] of [['time-panel','time'],['menu-popover','menu'],['build-tray','tray']]) {
    el(id).classList.toggle('hidden', overlay !== name);
  }
  for (const [id,name] of [['clock','time'],['btn-toggle-finance','finance'],['btn-toggle-menu','menu']]) {
    el(id).setAttribute('aria-expanded',String(overlay === name));
  }
  el('plus').hidden = !!overlay || (!!uiState.sheetMode && !pinned);
  sheet.classList.toggle('hidden', !uiState.sheetMode);
  el('placement').classList.toggle('hidden',uiState.mode === 'inspect');
  canvas.className = uiState.mode === 'inspect' ? 'cursor-grab' : 'cursor-crosshair';
}

function openPanel(name, selection = null) {
  abortDrag();
  // An overlay may outlive the wide layout that pinned the underlying selection.
  if (selection || (!pinned && !overlay)) uiState.selected = selection;
  if (name==='finance') uiState.financeTab='summary';
  overlay = name;
  el('status-banner').classList.add('hidden');
  uiState.pending = uiState.hover = null;
  sheet.classList.remove('folded');
  el('fold-sheet').textContent = '畳む';
  el('tool-info').open = true;
  el('placement').classList.remove('expanded');
  renderAllPanels();
  content.scrollTop = 0;
  el('placement').scrollTop = 0;
}
function closeSheet() {
  if (!overlay) pinned = false;
  openPanel(null);
}
function toggle(name) {
  if (overlay === name) closeSheet();
  else openPanel(name);
}
el('pin').onclick = () => { pinned = !pinned; syncPanels(); };
el('clock').onclick = () => toggle('time');
el('btn-toggle-menu').onclick = () => toggle('menu');
el('btn-toggle-finance').onclick = () => toggle('finance');
el('plus').onclick = el('reselect').onclick = () => openPanel('tray');
el('remove').onclick = () => openPanel('remove');
el('cancel').onclick = el('btn-close-sheet').onclick = el('btn-close-tray').onclick = closeSheet;
el('more').onclick = () => el('placement').classList.toggle('expanded');

function renderPlacement() {
  if (uiState.mode === 'inspect') return;
  const removing = overlay === 'remove';
  const q = uiState.pending;
  el('tool-name').textContent = removing ? '撤去中' : getToolDef(uiState.buildTool).label;
  el('more').hidden = removing;
  el('more').textContent = USE_DEFS[uiState.buildTool]?.supportsSize ? uiState.size+'・'+GRADE_PARAMS[uiState.grade].label+' ▾' : '費用 ▾';
  el('confirm-build').hidden = removing;
  el('confirm-build').disabled = !q || !!q.error;
  el('estimate').classList.toggle('warn', !!(q?.error || q?.gaps?.length));
  el('estimate').textContent = removing ? '対象を選択' : !q ? '位置を指定' :
    q.error || [q.request.floor+'F', formatMoney(q.cost), ...q.gaps].join(' ');
}

function estimate(position) {
  const {buildTool:tool,size,grade} = uiState;
  const {floor,cell,end} = position;
  uiState.pending = quote(world,{tool,size,grade,floor,cell,end});
  uiState.hover = {floor,cell};
  renderPlacement();
}

el('confirm-build').onclick = () => {
  const pending = uiState.pending;
  if (!pending || pending.error || overlay !== 'place') return;
  uiState.pending = null;
  const result = commitQuote(world,pending);
  if (!result.ok) {
    uiState.pending = result.current;
    showBanner(result.error,'warn');
  } else {
    uiState.hover = null;
    showBanner(getToolDef(uiState.buildTool).label+'を建設しました（'+formatMoney(result.cost)+'）');
  }
  renderAllPanels();
};

function renderSheet() {
  if (uiState.sheetMode === 'finance') renderFinanceSheet();
  if (uiState.sheetMode === 'inspect') renderInspectSheet();
}

// Keep focused controls and the scroll container mounted while time advances.
function patchLive(node, next) {
  if (!node.isEqualNode(next)) {
    if (node.nodeType===Node.TEXT_NODE) {
      node.data=next.data;
      return;
    }
    if (node.matches('input')) return;
    for (const name of node.getAttributeNames()) {
      if (!next.hasAttribute(name)) node.removeAttribute(name);
    }
    for (const attr of next.attributes) if (node.getAttribute(attr.name)!==attr.value) node.setAttribute(attr.name,attr.value);
    const children=[...next.childNodes];
    children.forEach((child,i)=>{
      const current=node.childNodes[i];
      if (!current) node.append(child);
      else if (current.nodeName!==child.nodeName || current.id!==child.id) current.replaceWith(child);
      else patchLive(current,child);
    });
    while (node.childNodes.length>children.length) node.lastChild.remove();
  }
}

function renderInspectSheet(body=content) {
  const title = el('sheet-title');

  if (!uiState.selected) {
    closeSheet();
    return;
  }

  if (uiState.selected.kind === 'unit') {
    const u = world.units.find((x) => x.id === uiState.selected.id);
    if (!u) {
      closeSheet();
      return;
    }
    const def = USE_DEFS[u.use];
    title.textContent = `${u.floor}F ${def.label}（${u.size}・${GRADE_PARAMS[u.grade].label}）`;
    const m = world.dayMetrics.byUnit[u.id];
    const stressCls = u.lastStress >= 85 ? 'danger' : u.lastStress >= 55 ? 'warn' : 'ok';
    const modPct = Math.round((u.lastModifier - 1) * 100);
    const modStr = `${modPct >= 0 ? '+' : ''}${modPct}%`;
    const warnHtml = u.crimeDamagedQ > 0
      ? `<div class="danger-band">⚠ 盗難被害中（警備室が足りると次期復旧）</div>`
      : u.warningQ > 0
      ? `<div class="warn-band">⚠ 第${world.quarter-1}期 退去・撤退予告（${u.lastReason}）</div>`
      : '';

    const priceBlock = u.use === 'security' ? '' : `
      <div class="card-block">
        <div class="card-head"><span>基準価格と評価補正</span><span class="hud-num">${modStr}</span></div>
        <div class="price-controls">
          <input id="inp-ask" type="number" step="10" min="10" value="${u.askPrice}" />
          <button class="mini-btn" id="btn-ask-apply">適用</button>
          <button class="mini-btn" id="btn-ask-fair">標準値</button>
        </div>
        <div class="kv-row"><span class="kv-label">補正後の実勢価格</span><span class="kv-val">${formatMoney(u.lastEffectivePrice)}</span></div>
        <div class="kv-row"><span class="kv-label">市場の適正上限</span><span class="kv-val">${formatMoney(u.lastWtp)}</span></div>
      </div>`;

    body.innerHTML = `
      ${routeCard(uiState.access.get(u.id))}
      <div class="card-block">
        <div class="card-head">
          <span>${u.occupied ? '入居中' : '空室'}</span>
          <button class="mini-btn danger" id="btn-del-sel">撤去</button>
        </div>
        ${warnHtml}
        <div class="kv-row"><span class="kv-label">${world.lastReport.has(u.id)? "前期決算":"記録"}</span><span class="kv-val">${u.lastReason === '稼働中' ? '初回決算前' : u.lastReason}</span></div>
        <div class="kv-row"><span class="kv-label">決算ストレス</span><span class="kv-val">${u.lastReason === "稼働中" ? "未集計" : u.lastStress.toFixed(1)}</span></div>
        <div class="meter-track"><div class="meter-fill ${stressCls}" style="width:${Math.min(100, u.lastStress)}%"></div></div>
        ${u.use === 'shop' ? `<div class="kv-row"><span class="kv-label">本日の実入店 / 立寄り</span><span class="kv-val">${m ? m.shopEntries : 0} / ${m ? m.dropInEntries : 0}</span></div>` : ''}
        ${m ? `<div class="kv-row"><span class="kv-label">移動回数 / 未接続 / 昼断念</span><span class="kv-val">${m.trips} / ${m.unconnected} / ${m.abandonedPre}</span></div>` : ''}
      </div>
      ${priceBlock}
    `;

    body.querySelector('#btn-del-sel')?.addEventListener('click', () => {
      if (!confirm(title.textContent+' ・ 左から'+(u.x+1)+' を撤去しますか？')) return;
      const res = world.removeEntity('unit', u.id);
      if (!res.ok) showBanner(res.error, 'error');
      else {
        closeSheet();
        showBanner('区画を撤去しました');
        renderAllPanels();
      }
    });
    body.querySelector('#btn-ask-apply')?.addEventListener('click', () => {
      const val = Number(el('inp-ask').value);
      const res = world.setUnitAskPrice(u.id, val);
      if (!res.ok) showBanner(res.error, 'error');
      else {
        showBanner(`基準価格を ${formatMoney(val)} に更新しました`);
        renderAllPanels();
      }
    });
    body.querySelector('#btn-ask-fair')?.addEventListener('click', () => {
      const fair = defaultBasePrice(u.use, u.size, u.grade);
      world.setUnitAskPrice(u.id, fair);
      showBanner(`基準価格を標準値 ${formatMoney(fair)} に戻しました`);
      renderAllPanels();
    });
    return;
  }

  if (uiState.selected.kind === 'shaft') {
    const sh = world.shafts.find((x) => x.id === uiState.selected.id);
    if (!sh) {
      closeSheet();
      return;
    }
    title.textContent = `${sh.serviceOnly ? '業務EV（台車専用）' : '標準EV'} #${sh.id}`;
    const candidateFloors = Array.from(new Set([
      ...world.getSupportedFloorsAtX(sh.x),
      ...sh.stops,
    ])).sort((a, b) => b - a);

    const floor = uiState.tracked?.u.floor;
    const quick = floor && candidateFloors.includes(floor) ?
      `<button class="quick-stop" data-stop-fl="${floor}">${floor}F　${sh.stops.includes(floor)?'停車中 ・ 停車を解除':'停車を追加'}</button>` : '';
    const stopBtns = candidateFloors.map((fl) => {
      const on = sh.stops.includes(fl);
      return `<button class="stop-toggle ${on ? 'on' : ''}" data-stop-fl="${fl}">${fl}F</button>`;
    }).join('');

    body.innerHTML = `
      ${quick}
      <div class="card-block">
        <div class="card-head">
          <span>稼働状況</span>
          <button class="mini-btn danger" id="btn-del-sel">撤去</button>
        </div>
        <div class="kv-row"><span class="kv-label">現在階 / 乗車中</span><span class="kv-val">${sh.carFloor}F / ${(sh.onboard || []).reduce((a, o) => a + o.ag.size, 0)} / ${sh.cap}人</span></div>
        <div class="kv-row"><span class="kv-label">本日輸送 / 乗り残し / 最大待機</span><span class="kv-val">${sh.boardedToday} / ${sh.missedToday} / ${sh.maxBay}</span></div>
      </div>
      <div class="card-block">
        <div class="card-head"><span>停車階 ON / OFF</span></div>
        <div class="tip-note">ビル上の ●/○ を直接クリック、またはシャフト上端の ▲ をドラッグして高さを変えられます。</div>
        <div class="stop-grid">${stopBtns}</div>
      </div>
    `;

    body.querySelector('#btn-del-sel')?.addEventListener('click', () => {
      if (!confirm(title.textContent+' ・ '+sh.stops.join('・')+'F 左から'+(sh.x+1)+' を撤去しますか？')) return;
      const res = world.removeEntity('shaft', sh.id);
      if (!res.ok) showBanner(res.error, 'error');
      else {
        closeSheet();
        showBanner('EVシャフトを撤去しました');
        renderAllPanels();
      }
    });
    body.querySelectorAll('[data-stop-fl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fl = Number(btn.dataset.stopFl);
        const res = world.toggleShaftStop(sh.id, fl);
        if (!res.ok) showBanner(res.error, 'warn');
        const selector=(btn.classList.contains('quick-stop')?'.quick-stop':'.stop-toggle')+'[data-stop-fl="'+fl+'"]';
        renderAllPanels();
        content.querySelector(selector)?.focus({preventScroll:true});
      });
    });
    return;
  }

  if (uiState.selected.kind === 'link') {
    const lk = world.links.find((x) => x.id === uiState.selected.id);
    if (!lk) {
      closeSheet();
      return;
    }
    const label = lk.kind === 'stairs' ? '階段（双方向）' : lk.toFloor > lk.fromFloor ? '上りエスカレーター' : '下りエスカレーター';
    title.textContent = label;
    const {people,carts}=linkUsage(world.agents,lk.id);
    const stairs=lk.kind==='stairs';
    body.innerHTML = `
      <div class="card-block">
        <div class="card-head">
          <span>${lk.fromFloor}F ${stairs?"↔":"→"} ${lk.toFloor}F</span>
          <button class="mini-btn danger" id="btn-del-sel">撤去</button>
        </div>
        <p>利用中（待ち含む） ${people}人・台車${carts}台</p>
        <p>${stairs?'上り'+STAIR_UP_SEC+'秒・下り'+STAIR_DOWN_SEC+'秒':ESC_TRAVEL_SEC+'秒'} ／ 進入間隔 ${stairs?STAIR_INTERVAL_SEC:ESC_INTERVAL_SEC}秒</p>
        <div class="kv-row"><span class="kv-label">維持費 / 期</span><span class="kv-val">${formatMoney(lk.kind === 'stairs' ? 0 : EQUIP_COSTS.escUp.maint)}</span></div>
      </div>
    `;
    body.querySelector('#btn-del-sel')?.addEventListener('click', () => {
      if (!confirm(title.textContent+' ・ '+lk.fromFloor+'→'+lk.toFloor+'F 左から'+(lk.x+1)+' を撤去しますか？')) return;
      const result=world.removeEntity('link', lk.id);
      if (!result.ok) return showBanner(result.error,'error');
      closeSheet();
      showBanner('移動設備を撤去しました');
      renderAllPanels();
    });
  }
}

function renderFinanceSheet(body=content) {
  el('sheet-title').textContent = '経営・診断';

  const v = world.lastValuation;
  const dm = world.dayMetrics;
  const secOver = world.starRank >= 2 && v.securityLoad > v.securityCap;
  const secWarn = secOver
    ? `<div class="warn-band">⚠ 治安負荷超過（${v.securityLoad} ＞ 処理枠 ${v.securityCap}）犯罪率 ${Math.round(v.crimeProb * 100)}%/期</div>`
    : '';

  const passShafts = world.shafts.filter((s) => !s.serviceOnly);
  const canPresets = passShafts.length >= 2 &&
    world.getSupportedFloorsAtX(passShafts[0].x).includes(21) &&
    world.getSupportedFloorsAtX(passShafts[1].x).includes(21);

  const presetCard = canPresets ? `
    <div class="card-block">
      <div class="card-head"><span>21F 停車階比較プリセット</span></div>
      <div class="tip-note">標準EV 2基の停車構成を一括で切り替えて不動産価値の違いを比較できます。</div>
      <div class="preset-list">
        <button class="seg-btn" data-evpreset="A">A 中層乗換</button>
        <button class="seg-btn" data-evpreset="B">B 直通分離</button>
        <button class="seg-btn" data-evpreset="C">C 両基とも1・9・21F</button>
      </div>
    </div>
  ` : '';

  const histRows = world.history.slice(-6).reverse().map((h) => `
    <div class="kv-row">
      <span class="kv-label">第${h.quarter}期（退${h.evictions}/入${h.recruits}）</span>
      <span class="kv-val">${formatMoney(h.realEstateValue)}</span>
    </div>
  `).join('');

  const logRows = world.eventLog.slice(0, 14).map((item) => `
    <div class="log-item ${item.level === 'warn' ? 'warn' : ''}">
      <span class="log-time">D${item.day} ${formatClock(item.timeSec)}</span>
      <span>${item.message}</span>
    </div>
  `).join('');

  body.innerHTML = `
    <strong>第${world.quarter}期　${'★'.repeat(world.starRank)}　入居 ${world.getOccupiedPax()} / ${world.getDemandCapPax()}</strong>
    <div class="seg-group full-width" style="grid-template-columns:1fr 1fr">
      <button class="seg-btn ${uiState.financeTab === 'summary' ? 'active' : ''}" data-ftab="summary">収支・治安</button>
      <button class="seg-btn ${uiState.financeTab === 'log' ? 'active' : ''}" data-ftab="log">移動・履歴</button>
    </div>
    ${uiState.financeTab === 'summary' ? `
      <div class="card-block">
        <div class="card-head"><span>不動産価値とキャッシュ</span></div>
        <div class="kv-row"><span class="kv-label">ビル不動産価値</span><span class="kv-val">${formatMoney(v.realEstateValue)}</span></div>
        <div class="kv-row"><span class="kv-label">持続可能 四半期NOI</span><span class="kv-val">${formatMoney(v.noiQ)}</span></div>
        <div class="kv-row"><span class="kv-label">設備固定維持費 / 期</span><span class="kv-val">${formatMoney(v.fixedOpex)}</span></div>
        <div class="kv-row"><span class="kv-label">手元資金</span><span class="kv-val">${formatMoney(world.ownerCash)}</span></div>
      </div>
      <div class="card-block">
        <div class="card-head"><span>治安と警備</span></div>
        ${secWarn}
        <div class="kv-row"><span class="kv-label">治安負荷 / 警備処理枠</span><span class="kv-val">${v.securityLoad} / ${v.securityCap}</span></div>
        <div class="kv-row"><span class="kv-label">想定犯罪率 / 期</span><span class="kv-val">${Math.round(v.crimeProb * 100)}%</span></div>
      </div>
      ${presetCard}
      <div class="card-block">
        <div class="card-head"><span>直近の決算推移</span></div>
        ${histRows || '<div class="tip-note">22:00 の期首決算後に履歴が記録されます</div>'}
      </div>
    ` : `
      <div class="card-block">
        <div class="card-head"><span>本日の移動実績</span></div>
        <div class="kv-row"><span class="kv-label">定時 / 遅刻 / 未接続</span><span class="kv-val">${dm.completedOntime} / ${dm.completedLate} / ${dm.unconnected}</span></div>
        <div class="kv-row"><span class="kv-label">昼食出発前断念</span><span class="kv-val">${dm.abandonedPre}</span></div>
        <div class="kv-row"><span class="kv-label">実入店（うち乗換立寄り）</span><span class="kv-val">${dm.shopEntriesTotal} (${dm.dropInEntries})</span></div>
        <div class="kv-row"><span class="kv-label">待機枠あふれ</span><span class="kv-val">${dm.bayOverflowTotal}</span></div>
      </div>
      <div class="card-block">
        <div class="card-head"><span>最近の出来事</span></div>
        ${logRows || '<div class="tip-note">まだ履歴がありません</div>'}
      </div>
    `}
  `;

  body.querySelectorAll('[data-ftab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiState.financeTab = btn.dataset.ftab;
      renderFinanceSheet();
    });
  });
  body.querySelectorAll('[data-evpreset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      compareStops(btn.dataset.evpreset);
    });
  });
}

function renderAllPanels() {
  updateAccess();
  updateHud();
  syncPanels();
  renderPlacement();
  renderBuildTray();
  renderSheet();
  renderer.resize();
}

// --- Hit Testing & Canvas Actions ---

function hits(floor,cell,sx,touch) {
  const direct = [], near = [];
  function add(kind, obj, width, label) {
    const item = {kind,id:obj.id,label:label+' ・ 左から'+(obj.x+1)};
    if (cell >= obj.x && cell < obj.x+width) direct.push(item);
    else if (touch && kind !== 'unit' && Math.abs(renderer.cellToX(obj.x+width/2)-sx)<=16) near.push(item);
  }
  for (const s of world.shafts) if (floor <= Math.max(...s.stops,2))
    add('shaft',s,1,(s.serviceOnly?'業務EV':'標準EV')+' #'+s.id);
  for (const l of world.links) if ([l.fromFloor,l.toFloor].includes(floor))
    add('link',l,2,(l.kind==='stairs'?'階段':'エスカレーター')+' '+l.fromFloor+'→'+l.toFloor+'F');
  for (const u of world.units) if (u.floor===floor) add('unit',u,unitWidthCells(u.use,u.size),USE_DEFS[u.use].label);
  if (!direct.length && overlay==='remove' && world.floors[floor]?.has(cell)) {
    const lobby = world.lobbies[floor]?.includes(cell);
    direct.push({kind:lobby?'lobby':'slab',id:floor+':'+cell,label:(lobby?'ロビー':'床')+' ・ 左から'+(cell+1)});
  }
  return direct.length ? direct : near;
}

function selectHit(item,floor) {
  selectedFloor = floor;
  if (overlay==='remove') {
    if (!confirm(floor+'F '+item.label+' を撤去しますか？')) return;
    const result = world.removeEntity(item.kind,item.id);
    if (!result.ok) return showBanner(result.error,'error');
    if (uiState.selected?.id===item.id) { pinned=false; uiState.selected=null; }
    closeSheet();
    showBanner('撤去しました');
  } else if (item.kind==='unit' && uiState.access.has(item.id)) inspectRoom(item.id,false);
  else openPanel(null,item);
}

function tapCanvas({floor,cell,sx,sy},touch) {
  if (overlay && overlay!=='remove') return closeSheet();
  if (!overlay && uiState.selected?.kind==='shaft') {
    const sh = world.shafts.find(s=>s.id===uiState.selected.id);
    const stop = renderer.hitTestShaftStopDot(world,sh,sx,sy,hits(floor,cell,sx,false).length>0);
    if (stop!==null) {
      const res=world.toggleShaftStop(sh.id,stop);
      showBanner(res.ok ? stop+'Fの停車を切り替えました' : res.error, res.ok?'info':'warn');
      renderAllPanels();
      return;
    }
  }
  const items = floor>=1 && floor<=MAX_FLOOR && sx>=renderer.rulerW ? hits(floor,cell,sx,touch) : [];
  if (items.length>1) openDialog(floor+'F','設備を選択',items.map(i=>[i.label,()=>selectHit(i,floor)]));
  else if (items.length) selectHit(items[0],floor);
  else if (!pinned || overlay) closeSheet();
}

// --- Event Wiring ---

document.querySelectorAll('.speed-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.speed = Number(btn.dataset.speed);
    closeSheet();
    document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

document.querySelectorAll('.tray-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.buildCat = btn.dataset.cat;
    const first = BUILD_CATALOG.find((item) => item.cat === uiState.buildCat);
    if (first) uiState.buildTool = first.id;
    renderBuildTray();
    if (uiState.pending) estimate(uiState.pending.request);
  });
});

document.querySelectorAll('#size-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.size = btn.dataset.size;
    document.querySelectorAll('#size-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderBuildTray();
    if (uiState.pending) estimate(uiState.pending.request);
  });
});

document.querySelectorAll('#grade-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.grade = btn.dataset.grade;
    document.querySelectorAll('#grade-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderBuildTray();
    if (uiState.pending) estimate(uiState.pending.request);
  });
});

// Zoom buttons
el('btn-zoom-in').addEventListener('click', () => {
  renderer.setZoom(renderer.zoom + 0.15);
  updateHud();
});
el('btn-zoom-out').addEventListener('click', () => {
  renderer.setZoom(renderer.zoom - 0.15);
  updateHud();
});
el('btn-zoom-reset').addEventListener('click', () => {
  renderer.setZoom(1.0);
  updateHud();
});

// Menu popover actions
el('btn-preset-sample21').addEventListener('click', () => {
  world = createSample21Tower();
  renderer.scrollX = 0;
  renderer.scrollY = 0;
  showBanner('21F サンプルビルを読み込みました');
  renderAllPanels();
});

el('btn-preset-starter').addEventListener('click', () => {
  world = createStarterTower();
  renderer.scrollX = 0;
  renderer.scrollY = 0;
  showBanner('1F から新規ビルを開始しました');
  renderAllPanels();
});

el('btn-save-local').addEventListener('click', () => {
  try {
    const bytes = saveToLocalStorage(world);
    closeSheet();
    showBanner(`ブラウザに保存しました（第${world.quarter}期 / ${bytes} bytes）`);
  } catch (err) {
    showBanner(err.message, 'error');
  }
});

el('btn-load-local').addEventListener('click', () => {
  try {
    const data = loadFromLocalStorage();
    world = TowerWorld.fromSaveData(data);
    showBanner(`ブラウザから読み込みました（第${world.quarter}期 ${formatClock(world.timeSec)}）`);
    renderAllPanels();
  } catch (err) {
    showBanner(err.message, 'error');
  }
});

el('btn-export-json').addEventListener('click', () => {
  const json = JSON.stringify(serializeWorld(world), null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `the-skyscraper-save-q${world.quarter}.json`;
  a.click();
  URL.revokeObjectURL(url);
  closeSheet();
  showBanner(`セーブJSON（the-skyscraper-save-q${world.quarter}.json）を書き出しました`);
});

el('btn-import-json').addEventListener('click', () => {
  el('file-import').value = '';
  el('file-import').click();
});

el('file-import').addEventListener('change', async (ev) => {
  const file = ev.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = parseSaveJson(text);
    world = TowerWorld.fromSaveData(data);
    showBanner(`JSON「${file.name}」を読み込みました（第${world.quarter}期）`);
    renderAllPanels();
  } catch (err) {
    showBanner(`読み込み失敗（現在のビルは保持）: ${err.message}`, 'error');
  }
});

const contacts = new Contacts();
let drag, pinch, suppressClick = false;

function abortDrag() {
  drag = pinch = uiState.rangeDrag = uiState.shaftDrag = null;
  uiState.hover = uiState.pending?.request ?? null;
}

document.addEventListener('pointerdown', e=>{
  if (e.button !== 0) return;
  const {pointerId:id,clientX:x,clientY:y,target} = e;
  const fresh = !contacts.points.size;
  contacts.down(id,x,y,target===canvas);
  if (fresh) suppressClick = false;
  if (target===canvas) canvas.setPointerCapture(id);
  if (contacts.blocked) {
    const canPinch = contacts.points.size===2 && !suppressClick;
    suppressClick = true;
    abortDrag();
    const p=contacts.pair();
    if (p && canPinch) {
      pinch={...p,zoom:renderer.zoom,col:(p.x-renderer.cellToX(0))/renderer.cellW,
        row:(renderer.floorToBottomY(1)-p.y)/renderer.floorH};
    }
    return;
  }
  if (target!==canvas) {
    if (target.closest('.handle') && !target.closest('button,input,summary')) {
      target.setPointerCapture(id);
      drag={kind:'handle',x,y};
    }
    return;
  }
  const pos=renderer.screenToGrid(x,y);
  drag={x,y,pos,left:renderer.scrollX,top:renderer.scrollY,kind:'pan'};
  if (overlay==='place') {
    drag.kind='place';
    uiState.hover=pos;
    if (['floor','lobby'].includes(uiState.buildTool)) {
      uiState.rangeDrag={tool:uiState.buildTool,floor:pos.floor,startCell:pos.cell,curCell:pos.cell};
    }
  } else if (!overlay && uiState.selected?.kind==='shaft') {
    const sh=world.shafts.find(s=>s.id===uiState.selected.id);
    if (renderer.hitTestShaftHandle(sh,pos.sx,pos.sy)) {
      drag.kind='shaft';
      uiState.shaftDrag={shaftId:sh.id,targetFloor:Math.max(...sh.stops)};
    }
  }
},true);

document.addEventListener('pointermove',e=>{
  const point=contacts.points.get(e.pointerId);
  const {clientX:x,clientY:y}=e;
  const pos=renderer.screenToGrid(x,y);
  if (!point) {
    if (!contacts.points.size && e.target===canvas && !uiState.pending && e.pointerType==='mouse') uiState.hover=pos;
    return;
  }
  Object.assign(point,{x,y});
  if (contacts.blocked) {
    const p=contacts.pair();
    if (pinch && p) {
      renderer.setZoom(pinch.zoom*p.distance/pinch.distance);
      renderer.scrollX += renderer.cellToX(pinch.col)-p.x;
      renderer.scrollY += p.y-renderer.floorToBottomY(1)+pinch.row*renderer.floorH;
      renderer.clampScroll();
      updateHud();
    }
    return;
  }
  if (!drag) return;
  const dx=x-drag.x, dy=y-drag.y;
  if (Math.hypot(dx,dy)>6) drag.moved=true;
  if (!drag.moved) return;
  if (drag.kind==='pan') {
    renderer.scrollX=drag.left-dx;
    renderer.scrollY=drag.top+dy;
    renderer.clampScroll();
  } else if (drag.kind==='shaft') uiState.shaftDrag.targetFloor=pos.floor;
  else if (drag.kind==='place') {
    if (uiState.rangeDrag) uiState.rangeDrag.curCell=pos.cell;
    uiState.hover=pos;
  }
},true);

function finishPointer(e) {
  if (!contacts.points.has(e.pointerId)) return;
  if (!contacts.end(e.pointerId,e.type!=='pointerup')) {
    suppressClick=true;
    abortDrag();
    return;
  }
  if (!drag) return;
  // Touch browsers can retarget click to a control just revealed by pointerup.
  // Canvas actions run here, so their compatibility click must never activate a button.
  suppressClick=true;
  const {kind,moved,x,y}=drag;
  const pos=renderer.screenToGrid(e.clientX,e.clientY);
  const range=uiState.rangeDrag, shaft=uiState.shaftDrag;
  abortDrag();
  if (kind==='handle') {
    const dy=e.clientY-y;
    if (dy>=40 && dy>Math.abs(e.clientX-x)) closeSheet();
  } else if (kind==='place') {
    if (range) estimate({floor:range.floor,cell:range.startCell,end:moved && pos.cell!==range.startCell?pos.cell:undefined});
    else estimate(pos);
  } else if (kind==='shaft' && moved) {
    const result=world.extendShaftToFloor(shaft.shaftId,shaft.targetFloor);
    if (!result.ok) showBanner(result.error,'warn');
    renderAllPanels();
  } else if (kind==='pan' && !moved) tapCanvas(pos,e.pointerType!=='mouse');
}
for (const event of ['pointerup','pointercancel','lostpointercapture']) document.addEventListener(event,finishPointer,true);
document.addEventListener('click',e=>{
  if (suppressClick && (e.detail || e.pointerType)) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
},true);
canvas.onpointerleave=()=>{ if (!drag && !uiState.pending) uiState.hover=null; };
window.addEventListener('resize',()=>{
  if (contacts.points.size) contacts.blocked=suppressClick=true;
  abortDrag();
  syncPanels();
  renderer.resize();
  const s=uiState.selected;
  if (!s) return;
  const obj=[...world.units,...world.links,...world.shafts].find(it=>it.id===s.id);
  if (obj) centerTarget(obj.x, obj.floor ?? obj.fromFloor ?? selectedFloor);
});

canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  if (ev.ctrlKey || ev.metaKey) {
    const step = ev.deltaY < 0 ? 0.1 : -0.1;
    renderer.setZoom(renderer.zoom + step);
    updateHud();
    return;
  }
  renderer.scrollY -= ev.deltaY * 0.75;
  renderer.scrollX += (ev.shiftKey ? ev.deltaY : ev.deltaX) * 0.75;
  renderer.clampScroll();
}, { passive: false });

// Keyboard shortcuts
window.addEventListener('keydown', (ev) => {
  if (dialog.open || (ev.code==='Space' && ev.target.tagName==='BUTTON' && ev.target.matches(':focus-visible'))) return;
  if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'SELECT') return;
  if (ev.code === 'Space') {
    ev.preventDefault();
    uiState.speed = uiState.speed === 0 ? 1 : 0;
    document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.speed) === uiState.speed));
  } else if (ev.key === 'Escape') {
    closeSheet();
  } else if (ev.key === 'b' || ev.key === 'B') {
    openPanel('tray');
  } else if (ev.key === 'd' || ev.key === 'D') {
    openPanel('remove');
  } else if (ev.key === '+' || ev.key === '=') {
    renderer.setZoom(renderer.zoom + 0.15);
    updateHud();
  } else if (ev.key === '-') {
    renderer.setZoom(renderer.zoom - 0.15);
    updateHud();
  } else if (['1', '2', '3', '4'].includes(ev.key)) {
    const speeds = { '1': 1, '2': 3, '3': 10, '4': 25 };
    uiState.speed = speeds[ev.key];
    document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.speed) === uiState.speed));
  }
});

// --- Main Animation Loop ---
const BASE_GAME_SEC_PER_REAL_SEC = 18.0;
let lastTs = performance.now();
let uiAccum = 0;

function tick(now) {
  const dtReal = Math.min(0.05, (now - lastTs) / 1000);
  lastTs = now;

  if (uiState.speed > 0) {
    world.step(dtReal * BASE_GAME_SEC_PER_REAL_SEC * uiState.speed);
  }

  renderer.render(world, uiState, dtReal);

  uiAccum += dtReal;
  if (uiAccum >= 0.25) {
    uiAccum = 0;
    world.refreshValuation();
    updateHud();
    if (uiState.sheetMode && !dialog.open && !sheet.classList.contains('folded')) {
      const next=content.cloneNode(false);
      if (uiState.sheetMode==='finance') renderFinanceSheet(next);
      else renderInspectSheet(next);
      patchLive(content,next);
    }
  }

  requestAnimationFrame(tick);
}

renderAllPanels();
requestAnimationFrame(tick);
