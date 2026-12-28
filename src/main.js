/**
 * Browser UI Controller — Skyscraper-First Direct Manipulation & Clear Mode Guidance.
 */

import {
  EQUIP_COSTS,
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
    desc: '1Fから床が繋がっている階へ高速に縦移動。設置後「みる」でEVを選ぶと停車階や高さを直接変更できます。',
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
  menuOpen: false,
  hover: null,
  demolishPreview: '',
  // Pointer interaction state
  pointerDown: false,
  pointerMode: null, // 'pan' | 'range' | 'shaft'
  dragStartX: 0,
  dragStartY: 0,
  dragStartScrollX: 0,
  dragStartScrollY: 0,
  movedDuringDrag: false,
  rangeDrag: null, // { tool, floor, startCell, curCell }
  shaftDrag: null, // { shaftId, targetFloor }
};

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
  el('hud-stars').textContent = '★'.repeat(world.starRank) + '☆'.repeat(Math.max(0, 4 - world.starRank));
  el('hud-pop').textContent = `${world.getOccupiedPax()} / ${world.getDemandCapPax()}`;
  el('hud-cash').textContent = formatMoney(world.ownerCash);
  el('hud-value').textContent = formatMoney(world.lastValuation.realEstateValue);
  el('btn-zoom-reset').textContent = `${Math.round(renderer.zoom * 100)}%`;
}

function getStarterNudge() {
  if (world.units.length > 0) return '';
  const hasF2 = world.floors[2] && world.floors[2].size > 0;
  const hasTransit = world.links.length > 0 || world.shafts.length > 0;
  if (!hasF2) return 'はじめの一歩: <strong>①「たてる」→「フロア」で 2F の床を横ドラッグ</strong> → ② 階段かEV → ③ オフィス';
  if (!hasTransit) return 'はじめの一歩: ① 2F床OK → <strong>②「縦移動」で 1F〜2F に階段かEVを置く</strong> → ③ オフィス';
  return 'はじめの一歩: ① 2F床OK → ② 縦移動OK → <strong>③「部屋」で 2F にオフィスを建てる</strong>';
}

function updateActionGuide() {
  const guide = el('action-guide');
  let tagCls = '';
  let tagLabel = 'みる';
  let text = '部屋やEVをクリックして確認・設定 ／ ドラッグで上下左右にスクロール';

  if (uiState.mode === 'inspect' && uiState.selected?.kind === 'shaft') {
    text = '選択中のEV: 横の ●/○ クリックで停車階を切替 ／ 上端の ▲ ドラッグで高さを伸縮';
  } else if (uiState.mode === 'build') {
    tagCls = 'build';
    tagLabel = 'たてる';
    const def = getToolDef(uiState.buildTool);
    if (uiState.buildTool === 'floor' || uiState.buildTool === 'lobby') {
      text = `${def.label}: ビル上で横ドラッグ（またはクリック）して床を伸ばす ／ Escで解除`;
    } else if (USE_DEFS[uiState.buildTool]) {
      const uDef = USE_DEFS[uiState.buildTool];
      const suffix = uDef.supportsSize ? `（${uiState.size}・${GRADE_PARAMS[uiState.grade].label}）` : '';
      text = `${def.label}${suffix}: 下に床がある位置をクリックして建設 ／ ドラッグで画面移動`;
    } else {
      text = `${def.label}: 設置したい位置をクリック ／ ドラッグで画面移動`;
    }
  } else if (uiState.mode === 'demolish') {
    tagCls = 'demolish';
    tagLabel = 'こわす';
    text = '撤去したい部屋・EV・階段・最上の空き床をクリック（ロビーと下支え床は撤去不可）';
  }

  const nudge = getStarterNudge();
  guide.innerHTML = `
    <div class="guide-main">
      <span class="guide-tag ${tagCls}">${tagLabel}</span>
      <span>${text}</span>
    </div>
    ${nudge ? `<div class="guide-steps">${nudge}</div>` : ''}
  `;
}

function renderBuildTray() {
  const tray = el('build-tray');
  tray.classList.toggle('hidden', uiState.mode !== 'build');
  if (uiState.mode !== 'build') return;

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
      renderBuildTray();
      updateActionGuide();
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

function updateModeButtons() {
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === uiState.mode);
  });
  const canvas = el('tower-canvas');
  canvas.className = uiState.mode === 'inspect' ? 'cursor-grab' : 'cursor-crosshair';
  el('btn-toggle-finance').classList.toggle('active', uiState.sheetMode === 'finance');
  el('btn-toggle-finance').setAttribute('aria-expanded', String(uiState.sheetMode === 'finance'));
  el('btn-toggle-menu').classList.toggle('active', uiState.menuOpen);
  el('btn-toggle-menu').setAttribute('aria-expanded', String(uiState.menuOpen));
  el('menu-popover').classList.toggle('hidden', !uiState.menuOpen);
}

// --- Contextual Side Sheet (Inspect / Finance) ---

function closeSheet() {
  uiState.sheetMode = null;
  uiState.selected = null;
  el('side-sheet').classList.add('hidden');
  updateModeButtons();
  updateActionGuide();
}

function renderSheet() {
  const sheet = el('side-sheet');
  if (!uiState.sheetMode) {
    sheet.classList.add('hidden');
    return;
  }
  sheet.classList.remove('hidden');

  if (uiState.sheetMode === 'finance') {
    renderFinanceSheet();
    return;
  }
  renderInspectSheet();
}

function renderInspectSheet() {
  const title = el('sheet-title');
  const body = el('sheet-body');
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
      ? `<div class="warn-band">⚠ 退去・撤退予告中（${u.lastReason}）</div>`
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
      <div class="card-block">
        <div class="card-head">
          <span>${u.occupied ? '稼働中' : '空室'}</span>
          <button class="mini-btn danger" id="btn-del-sel">撤去</button>
        </div>
        ${warnHtml}
        <div class="kv-row"><span class="kv-label">状況</span><span class="kv-val">${u.lastReason}</span></div>
        <div class="kv-row"><span class="kv-label">ストレス</span><span class="kv-val">${u.lastStress.toFixed(1)} / 100</span></div>
        <div class="meter-track"><div class="meter-fill ${stressCls}" style="width:${Math.min(100, u.lastStress)}%"></div></div>
        ${u.use === 'shop' ? `<div class="kv-row"><span class="kv-label">本日の実入店 / 立寄り</span><span class="kv-val">${m ? m.shopEntries : 0} / ${m ? m.dropInEntries : 0}</span></div>` : ''}
        ${m ? `<div class="kv-row"><span class="kv-label">移動回数 / 未接続 / 昼断念</span><span class="kv-val">${m.trips} / ${m.unconnected} / ${m.abandonedPre}</span></div>` : ''}
      </div>
      ${priceBlock}
    `;

    el('btn-del-sel')?.addEventListener('click', () => {
      const res = world.removeEntity('unit', u.id);
      if (!res.ok) showBanner(res.error, 'error');
      else {
        closeSheet();
        showBanner('区画を撤去しました');
        renderAllPanels();
      }
    });
    el('btn-ask-apply')?.addEventListener('click', () => {
      const val = Number(el('inp-ask').value);
      const res = world.setUnitAskPrice(u.id, val);
      if (!res.ok) showBanner(res.error, 'error');
      else {
        showBanner(`基準価格を ${formatMoney(val)} に更新しました`);
        renderAllPanels();
      }
    });
    el('btn-ask-fair')?.addEventListener('click', () => {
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

    const stopBtns = candidateFloors.map((fl) => {
      const on = sh.stops.includes(fl);
      return `<button class="stop-toggle ${on ? 'on' : ''}" data-stop-fl="${fl}">${fl}F</button>`;
    }).join('');

    body.innerHTML = `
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

    el('btn-del-sel')?.addEventListener('click', () => {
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
        renderAllPanels();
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
    body.innerHTML = `
      <div class="card-block">
        <div class="card-head">
          <span>${lk.fromFloor}F → ${lk.toFloor}F</span>
          <button class="mini-btn danger" id="btn-del-sel">撤去</button>
        </div>
        <div class="kv-row"><span class="kv-label">維持費 / 期</span><span class="kv-val">${formatMoney(lk.kind === 'stairs' ? 0 : EQUIP_COSTS.escUp.maint)}</span></div>
      </div>
    `;
    el('btn-del-sel')?.addEventListener('click', () => {
      world.removeEntity('link', lk.id);
      closeSheet();
      showBanner('移動設備を撤去しました');
      renderAllPanels();
    });
  }
}

function renderFinanceSheet() {
  el('sheet-title').textContent = '経営・診断';
  const body = el('sheet-body');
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
      <div class="seg-group full-width">
        <button class="seg-btn" data-evpreset="A">A 中層乗換</button>
        <button class="seg-btn" data-evpreset="B">B 直通分離</button>
        <button class="seg-btn" data-evpreset="C">C 全階停車</button>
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
      const res = world.applyStopPreset(btn.dataset.evpreset);
      if (!res.ok) showBanner(res.error, 'warn');
      else showBanner(`停車階プリセット ${btn.dataset.evpreset} を適用しました`);
      renderAllPanels();
    });
  });
}

function renderAllPanels() {
  updateHud();
  updateModeButtons();
  updateActionGuide();
  renderBuildTray();
  renderSheet();
}

// --- Hit Testing & Canvas Actions ---

function hitTest(floor, cell, includeStructure = false) {
  const sh = world.shafts.find((s) => s.x === cell && floor >= Math.min(...s.stops, 1) && floor <= Math.max(...s.stops, 2));
  if (sh) return { kind: 'shaft', id: sh.id, label: `${sh.serviceOnly ? '業務EV' : '標準EV'} #${sh.id}` };
  const lk = world.links.find((l) => cell >= l.x && cell < l.x + 2 && (floor === l.fromFloor || floor === l.toFloor));
  if (lk) return { kind: 'link', id: lk.id, label: lk.kind === 'stairs' ? '階段' : 'エスカレーター' };
  const u = world.units.find((x) => x.floor === floor && cell >= x.x && cell < x.x + unitWidthCells(x.use, x.size));
  if (u) return { kind: 'unit', id: u.id, label: `${u.floor}F ${USE_DEFS[u.use].label}` };
  if (includeStructure) {
    if ((world.lobbies[floor] || []).includes(cell)) {
      return { kind: 'lobby', id: `${floor}:${cell}`, label: 'ロビー（撤去不可）' };
    }
    if (world.floors[floor]?.has(cell)) {
      const supportsUp = floor < MAX_FLOOR && world.floors[floor + 1]?.has(cell);
      return {
        kind: 'slab',
        id: `${floor}:${cell}`,
        label: supportsUp ? `${floor}F 床（上階支持中・撤去不可）` : `${floor}F 空き床を撤去`,
      };
    }
  }
  return null;
}

function setMode(nextMode) {
  uiState.mode = nextMode;
  uiState.rangeDrag = null;
  uiState.shaftDrag = null;
  if (nextMode !== 'inspect' && uiState.sheetMode === 'inspect') {
    uiState.sheetMode = null;
    uiState.selected = null;
  }
  uiState.menuOpen = false;
  renderAllPanels();
}

function handleCanvasClick(floor, cell, sx, sy) {
  if (uiState.menuOpen) {
    uiState.menuOpen = false;
    updateModeButtons();
  }

  if (uiState.mode === 'inspect') {
    // Check direct click on selected EV's stop dots first
    if (uiState.selected?.kind === 'shaft') {
      const selSh = world.shafts.find((s) => s.id === uiState.selected.id);
      if (selSh) {
        const stopFl = renderer.hitTestShaftStopDot(world, selSh, sx, sy);
        if (stopFl !== null) {
          const res = world.toggleShaftStop(selSh.id, stopFl);
          if (!res.ok) showBanner(res.error, 'warn');
          else showBanner(`${selSh.id} の ${stopFl}F 停車を切り替えました`);
          renderAllPanels();
          return;
        }
      }
    }

    if (floor < 1 || floor > MAX_FLOOR || cell < 0 || cell >= GRID_WIDTH_CELLS) {
      closeSheet();
      return;
    }
    const hit = hitTest(floor, cell, false);
    if (hit) {
      uiState.selected = { kind: hit.kind, id: hit.id };
      uiState.sheetMode = 'inspect';
      renderAllPanels();
    } else if (uiState.sheetMode === 'inspect') {
      closeSheet();
    }
    return;
  }

  if (floor < 1 || floor > MAX_FLOOR || cell < 0 || cell >= GRID_WIDTH_CELLS) return;

  if (uiState.mode === 'demolish') {
    const hit = hitTest(floor, cell, true);
    if (!hit) {
      showBanner('撤去できる対象がありません', 'warn');
      return;
    }
    const res = world.removeEntity(hit.kind, hit.id);
    if (!res.ok) showBanner(res.error, 'error');
    else {
      if (uiState.selected?.id === hit.id) closeSheet();
      showBanner(hit.kind === 'slab' ? '空き床を撤去しました' : `${hit.label}を撤去しました`);
      renderAllPanels();
    }
    return;
  }

  // Build mode single click
  const tool = uiState.buildTool;
  let res;
  if (tool === 'floor') {
    res = world.placeFloor(floor, cell, 6);
  } else if (tool === 'lobby') {
    res = world.placeLobby(floor, cell, 6);
  } else if (USE_DEFS[tool]) {
    res = world.placeUnit(tool, uiState.size, uiState.grade, floor, cell);
  } else if (tool === 'evPass') {
    res = world.placeShaft(cell, false);
  } else if (tool === 'evSvc') {
    res = world.placeShaft(cell, true);
  } else if (tool === 'stairs') {
    res = world.placeLink('stairs', floor, cell, 1);
  } else if (tool === 'escUp') {
    res = world.placeLink('esc', floor, cell, 1);
  } else if (tool === 'escDown') {
    res = world.placeLink('esc', floor, cell, -1);
  }

  if (res && !res.ok) {
    showBanner(res.error, 'error');
  } else if (res && res.ok) {
    showBanner(`${getToolDef(tool).label}を建設しました（${formatMoney(res.cost || 0)}）`);
    renderAllPanels();
  }
}

// --- Event Wiring ---

document.querySelectorAll('.speed-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.speed = Number(btn.dataset.speed);
    document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

document.querySelectorAll('.tray-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.buildCat = btn.dataset.cat;
    const first = BUILD_CATALOG.find((item) => item.cat === uiState.buildCat);
    if (first) uiState.buildTool = first.id;
    renderBuildTray();
    updateActionGuide();
  });
});

el('btn-close-tray').addEventListener('click', () => setMode('inspect'));
el('btn-close-sheet').addEventListener('click', () => closeSheet());

el('btn-toggle-finance').addEventListener('click', () => {
  uiState.menuOpen = false;
  if (uiState.sheetMode === 'finance') {
    closeSheet();
  } else {
    uiState.sheetMode = 'finance';
    renderAllPanels();
  }
});

el('btn-toggle-menu').addEventListener('click', (ev) => {
  ev.stopPropagation();
  uiState.menuOpen = !uiState.menuOpen;
  updateModeButtons();
});

document.querySelectorAll('#size-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.size = btn.dataset.size;
    document.querySelectorAll('#size-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderBuildTray();
    updateActionGuide();
  });
});

document.querySelectorAll('#grade-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.grade = btn.dataset.grade;
    document.querySelectorAll('#grade-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderBuildTray();
    updateActionGuide();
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
  uiState.selected = null;
  uiState.sheetMode = null;
  uiState.menuOpen = false;
  renderer.scrollX = 0;
  renderer.scrollY = 0;
  showBanner('21F サンプルビルを読み込みました');
  renderAllPanels();
});

el('btn-preset-starter').addEventListener('click', () => {
  world = createStarterTower();
  uiState.selected = null;
  uiState.sheetMode = null;
  uiState.menuOpen = false;
  renderer.scrollX = 0;
  renderer.scrollY = 0;
  showBanner('1F から新規ビルを開始しました');
  renderAllPanels();
});

el('btn-save-local').addEventListener('click', () => {
  try {
    const bytes = saveToLocalStorage(world);
    uiState.menuOpen = false;
    updateModeButtons();
    showBanner(`ブラウザに保存しました（第${world.quarter}期 / ${bytes} bytes）`);
  } catch (err) {
    showBanner(err.message, 'error');
  }
});

el('btn-load-local').addEventListener('click', () => {
  try {
    const data = loadFromLocalStorage();
    world = TowerWorld.fromSaveData(data);
    uiState.selected = null;
    uiState.sheetMode = null;
    uiState.menuOpen = false;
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
  uiState.menuOpen = false;
  updateModeButtons();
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
    uiState.selected = null;
    uiState.sheetMode = null;
    uiState.menuOpen = false;
    showBanner(`JSON「${file.name}」を読み込みました（第${world.quarter}期）`);
    renderAllPanels();
  } catch (err) {
    showBanner(`読み込み失敗（現在のビルは保持）: ${err.message}`, 'error');
  }
});

// Close menu popover on outside click
document.addEventListener('click', (ev) => {
  if (!uiState.menuOpen) return;
  if (!el('menu-popover').contains(ev.target) && !el('btn-toggle-menu').contains(ev.target)) {
    uiState.menuOpen = false;
    updateModeButtons();
  }
});

// --- Canvas Pointer & Wheel Interactions ---

const canvas = el('tower-canvas');

canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 && ev.pointerType === 'mouse') return;
  canvas.setPointerCapture(ev.pointerId);
  const pos = renderer.screenToGrid(ev.clientX, ev.clientY);

  uiState.pointerDown = true;
  uiState.movedDuringDrag = false;
  uiState.dragStartX = ev.clientX;
  uiState.dragStartY = ev.clientY;
  uiState.dragStartScrollX = renderer.scrollX;
  uiState.dragStartScrollY = renderer.scrollY;

  // 1. Selected EV Top Handle drag?
  if (uiState.mode === 'inspect' && uiState.selected?.kind === 'shaft') {
    const selSh = world.shafts.find((s) => s.id === uiState.selected.id);
    if (selSh && renderer.hitTestShaftHandle(selSh, pos.sx, pos.sy)) {
      uiState.pointerMode = 'shaft';
      uiState.shaftDrag = { shaftId: selSh.id, targetFloor: Math.max(...selSh.stops) };
      canvas.className = 'cursor-ns';
      return;
    }
  }

  // 2. Floor / Lobby horizontal range drag in Build mode?
  if (
    uiState.mode === 'build' &&
    (uiState.buildTool === 'floor' || uiState.buildTool === 'lobby') &&
    pos.floor >= 1 &&
    pos.floor <= MAX_FLOOR &&
    pos.cell >= 0 &&
    pos.cell < GRID_WIDTH_CELLS
  ) {
    uiState.pointerMode = 'range';
    uiState.rangeDrag = {
      tool: uiState.buildTool,
      floor: pos.floor,
      startCell: pos.cell,
      curCell: pos.cell,
    };
    return;
  }

  // 3. Default: pan on drag, click action on release
  uiState.pointerMode = 'pan';
  if (uiState.mode === 'inspect') canvas.className = 'cursor-grabbing';
});

canvas.addEventListener('pointermove', (ev) => {
  const pos = renderer.screenToGrid(ev.clientX, ev.clientY);
  uiState.hover = pos;

  if (uiState.mode === 'demolish') {
    const hit = hitTest(pos.floor, pos.cell, true);
    uiState.demolishPreview = hit ? hit.label : '';
  } else {
    uiState.demolishPreview = '';
  }

  if (!uiState.pointerDown) {
    // Dynamic hover cursor for EV handle / stop dots in inspect mode
    if (uiState.mode === 'inspect') {
      let cursor = 'cursor-grab';
      if (uiState.selected?.kind === 'shaft') {
        const selSh = world.shafts.find((s) => s.id === uiState.selected.id);
        if (selSh && renderer.hitTestShaftHandle(selSh, pos.sx, pos.sy)) {
          cursor = 'cursor-ns';
        } else if (selSh && renderer.hitTestShaftStopDot(world, selSh, pos.sx, pos.sy) !== null) {
          cursor = 'cursor-pointer';
        }
      }
      if (cursor === 'cursor-grab' && hitTest(pos.floor, pos.cell, false)) {
        cursor = 'cursor-pointer';
      }
      canvas.className = cursor;
    }
    return;
  }

  const dx = ev.clientX - uiState.dragStartX;
  const dy = ev.clientY - uiState.dragStartY;
  if (Math.hypot(dx, dy) > 6) {
    uiState.movedDuringDrag = true;
  }

  if (uiState.pointerMode === 'shaft' && uiState.shaftDrag) {
    uiState.shaftDrag.targetFloor = Math.max(1, Math.min(MAX_FLOOR, pos.floor));
    return;
  }

  if (uiState.pointerMode === 'range' && uiState.rangeDrag) {
    uiState.rangeDrag.curCell = Math.max(0, Math.min(GRID_WIDTH_CELLS - 1, pos.cell));
    return;
  }

  if (uiState.pointerMode === 'pan' && uiState.movedDuringDrag) {
    renderer.scrollX = uiState.dragStartScrollX - dx;
    renderer.scrollY = uiState.dragStartScrollY + dy;
    renderer.clampScroll();
  }
});

canvas.addEventListener('pointerup', (ev) => {
  if (!uiState.pointerDown) return;
  const pos = renderer.screenToGrid(ev.clientX, ev.clientY);
  const pMode = uiState.pointerMode;
  const wasDrag = uiState.movedDuringDrag;
  const dragData = uiState.rangeDrag;
  const shaftData = uiState.shaftDrag;

  uiState.pointerDown = false;
  uiState.pointerMode = null;
  uiState.rangeDrag = null;
  uiState.shaftDrag = null;
  updateModeButtons();

  if (pMode === 'shaft' && shaftData) {
    const res = world.extendShaftToFloor(shaftData.shaftId, shaftData.targetFloor);
    if (!res.ok) showBanner(res.error, 'error');
    else if (!res.unchanged) showBanner(`EVの最上階を ${shaftData.targetFloor}F に変更しました`);
    renderAllPanels();
    return;
  }

  if (pMode === 'range' && dragData) {
    if (wasDrag && dragData.curCell !== dragData.startCell) {
      const res = dragData.tool === 'lobby'
        ? world.placeLobbyRange(dragData.floor, dragData.startCell, dragData.curCell)
        : world.placeFloorRange(dragData.floor, dragData.startCell, dragData.curCell);
      if (!res.ok) showBanner(res.error, 'error');
      else {
        const label = dragData.tool === 'lobby' ? 'ロビー' : 'フロア';
        showBanner(`${label}を ${res.cells.length}セル敷設しました（${formatMoney(res.cost)}）`);
        renderAllPanels();
      }
      return;
    }
    // Short click with floor/lobby -> default width placement
    handleCanvasClick(dragData.floor, dragData.startCell, pos.sx, pos.sy);
    return;
  }

  if (!wasDrag) {
    handleCanvasClick(pos.floor, pos.cell, pos.sx, pos.sy);
  }
});

canvas.addEventListener('pointerleave', () => {
  if (!uiState.pointerDown) {
    uiState.hover = null;
    uiState.demolishPreview = '';
  }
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
  if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'SELECT') return;
  if (ev.code === 'Space') {
    ev.preventDefault();
    uiState.speed = uiState.speed === 0 ? 1 : 0;
    document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.speed) === uiState.speed));
  } else if (ev.key === 'Escape') {
    if (uiState.menuOpen) {
      uiState.menuOpen = false;
      updateModeButtons();
    } else if (uiState.mode !== 'inspect') {
      setMode('inspect');
    } else if (uiState.sheetMode) {
      closeSheet();
    }
  } else if (ev.key === 'b' || ev.key === 'B') {
    setMode('build');
  } else if (ev.key === 'd' || ev.key === 'D') {
    setMode('demolish');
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
    if (uiState.sheetMode === 'finance') renderFinanceSheet();
    else if (uiState.sheetMode === 'inspect' && uiState.selected && document.activeElement?.id !== 'inp-ask') {
      renderInspectSheet();
    }
  }

  requestAnimationFrame(tick);
}

renderAllPanels();
requestAnimationFrame(tick);
