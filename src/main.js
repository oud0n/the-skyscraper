/**
 * Browser UI Controller wiring Canvas interaction, Tool Palette, Inspector, & Save/Load.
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

let world = createSample21Tower();
const renderer = new TowerRenderer(el('tower-canvas'));

const uiState = {
  speed: 1,
  tool: 'inspect',
  size: 'M',
  grade: 'std',
  selected: null, // { kind: 'unit'|'shaft'|'link', id }
  hover: null,
  activeTab: 'inspect',
  dragging: false,
  dragStartY: 0,
  dragStartScroll: 0,
  movedDuringDrag: false,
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

let bannerTimer = null;
function showBanner(msg, type = 'info') {
  const b = el('status-banner');
  b.textContent = (type === 'warn' || type === 'error' ? '⚠ ' : '') + msg;
  b.className = `status-banner ${type === 'info' ? '' : type}`;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    b.classList.add('hidden');
  }, 4200);
}

// --- HUD & Inspector Rendering ---

function updateHud() {
  el('hud-day').textContent = `第${world.quarter}期 Day ${world.day}`;
  el('hud-clock').textContent = formatClock(world.timeSec);
  el('hud-stars').textContent = '★'.repeat(world.starRank) + '☆'.repeat(Math.max(0, 4 - world.starRank));
  el('hud-pop').textContent = `${world.getOccupiedPax()} / ${world.getDemandCapPax()}`;
  el('hud-cash').textContent = formatMoney(world.ownerCash);
  el('hud-value').textContent = formatMoney(world.lastValuation.realEstateValue);
}

function updateBuildPreview() {
  const opts = el('unit-options');
  const def = USE_DEFS[uiState.tool];
  if (def && def.supportsSize) {
    opts.classList.remove('hidden');
    const cost = unitBuildCost(uiState.tool, uiState.size, uiState.grade);
    const base = defaultBasePrice(uiState.tool, uiState.size, uiState.grade);
    el('build-cost-preview').textContent = `建設費: ${formatMoney(cost)} / 基準${def.isCondoSale ? '売価' : '賃料'}: ${formatMoney(base)}`;
  } else {
    opts.classList.add('hidden');
  }
}

function renderInspector() {
  const body = el('tab-inspect');
  if (!uiState.selected) {
    body.innerHTML = `<div class="empty-hint">ビル内の区画・EV・階段をクリックすると、ストレス内訳・価格補正・停車階設定を確認できます。</div>`;
    return;
  }

  if (uiState.selected.kind === 'unit') {
    const u = world.units.find((x) => x.id === uiState.selected.id);
    if (!u) {
      uiState.selected = null;
      renderInspector();
      return;
    }
    const def = USE_DEFS[u.use];
    const m = world.dayMetrics.byUnit[u.id];
    const stressCls = u.lastStress >= 85 ? 'danger' : u.lastStress >= 55 ? 'warn' : 'ok';
    const modPct = Math.round((u.lastModifier - 1) * 100);
    const modStr = `${modPct >= 0 ? '+' : ''}${modPct}% (${u.lastModifier.toFixed(2)}x)`;
    const warnHtml = u.crimeDamagedQ > 0
      ? `<div class="danger-band">⚠ 盗難被害中（警備室充足で次期復旧）</div>`
      : u.warningQ > 0
      ? `<div class="warn-band">⚠ 退去・撤退予告中（${u.lastReason}）</div>`
      : '';

    const priceBlock = u.use === 'security' ? '' : `
      <div class="card-block">
        <div class="card-head"><span>基準価格と評価補正</span><span class="hud-num">${modStr}</span></div>
        <div class="price-controls">
          <input id="inp-ask" type="number" step="10" min="10" value="${u.askPrice}" />
          <button class="mini-btn" id="btn-ask-apply">適用</button>
          <button class="mini-btn" id="btn-ask-fair">適正</button>
        </div>
        <div class="kv-row"><span class="kv-label">補正後の実勢価格</span><span class="kv-val">${formatMoney(u.lastEffectivePrice)}</span></div>
        <div class="kv-row"><span class="kv-label">市場の適正上限(WTP)</span><span class="kv-val">${formatMoney(u.lastWtp)}</span></div>
      </div>`;

    body.innerHTML = `
      <div class="card-block">
        <div class="card-head">
          <span>${u.floor}F ${def.label} (${u.size} / ${GRADE_PARAMS[u.grade].label})</span>
          <button class="mini-btn danger" id="btn-del-sel">撤去</button>
        </div>
        ${warnHtml}
        <div class="kv-row"><span class="kv-label">状態</span><span class="kv-val">${u.occupied ? '稼働中' : '空室'} — ${u.lastReason}</span></div>
        <div class="kv-row"><span class="kv-label">ストレス</span><span class="kv-val">${u.lastStress.toFixed(1)} / 100</span></div>
        <div class="meter-track"><div class="meter-fill ${stressCls}" style="width:${Math.min(100, u.lastStress)}%"></div></div>
        ${u.use === 'shop' ? `<div class="kv-row"><span class="kv-label">本日の実入店 / 立寄り</span><span class="kv-val">${m ? m.shopEntries : 0} / ${m ? m.dropInEntries : 0}</span></div>` : ''}
        ${m ? `<div class="kv-row"><span class="kv-label">本日トリップ / 未接続 / 昼断念</span><span class="kv-val">${m.trips} / ${m.unconnected} / ${m.abandonedPre}</span></div>` : ''}
        ${m && m.fatigueN > 0 ? `<div class="kv-row"><span class="kv-label">平均階段疲労</span><span class="kv-val">${(m.fatigueSum / m.fatigueN).toFixed(1)}</span></div>` : ''}
      </div>
      ${priceBlock}
    `;

    el('btn-del-sel')?.addEventListener('click', () => {
      const res = world.removeEntity('unit', u.id);
      if (!res.ok) showBanner(res.error, 'error');
      else {
        uiState.selected = null;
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
      uiState.selected = null;
      renderInspector();
      return;
    }
    const candidateFloors = new Set([
      ...world.getSupportedFloorsAtX(sh.x),
      ...sh.stops,
    ]);
    const floors = Array.from(candidateFloors).sort((a, b) => b - a);

    const stopBtns = floors.map((fl) => {
      const on = sh.stops.includes(fl);
      return `<button class="stop-toggle ${on ? 'on' : ''}" data-stop-fl="${fl}">${fl}F</button>`;
    }).join('');

    body.innerHTML = `
      <div class="card-block">
        <div class="card-head">
          <span>${sh.serviceOnly ? '業務EV（台車専用）' : '標準EV'} #${sh.id}</span>
          <button class="mini-btn danger" id="btn-del-sel">撤去</button>
        </div>
        <div class="kv-row"><span class="kv-label">横位置 / 定員</span><span class="kv-val">X=${sh.x} / ${sh.cap}人</span></div>
        <div class="kv-row"><span class="kv-label">現在位置 / 乗車中</span><span class="kv-val">${sh.carFloor}F / ${(sh.onboard || []).reduce((a, o) => a + o.ag.size, 0)}人</span></div>
        <div class="kv-row"><span class="kv-label">本日輸送 / 乗り残し / 最大待機</span><span class="kv-val">${sh.boardedToday} / ${sh.missedToday} / ${sh.maxBay}</span></div>
      </div>
      <div class="card-block">
        <div class="card-head"><span>停車階 ON / OFF</span></div>
        <div class="stop-grid">${stopBtns}</div>
      </div>
    `;

    el('btn-del-sel')?.addEventListener('click', () => {
      const res = world.removeEntity('shaft', sh.id);
      if (!res.ok) showBanner(res.error, 'error');
      else {
        uiState.selected = null;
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
      uiState.selected = null;
      renderInspector();
      return;
    }
    const label = lk.kind === 'stairs' ? '階段（双方向）' : lk.toFloor > lk.fromFloor ? '上りエスカレーター' : '下りエスカレーター';
    body.innerHTML = `
      <div class="card-block">
        <div class="card-head">
          <span>${label}</span>
          <button class="mini-btn danger" id="btn-del-sel">撤去</button>
        </div>
        <div class="kv-row"><span class="kv-label">区間</span><span class="kv-val">${lk.fromFloor}F → ${lk.toFloor}F (X=${lk.x})</span></div>
        <div class="kv-row"><span class="kv-label">維持費 / 期</span><span class="kv-val">${lk.kind === 'stairs' ? 0 : EQUIP_COSTS.escUp.maint}</span></div>
      </div>
    `;
    el('btn-del-sel')?.addEventListener('click', () => {
      world.removeEntity('link', lk.id);
      uiState.selected = null;
      showBanner('移動設備を撤去しました');
      renderAllPanels();
    });
  }
}

function renderSummary() {
  const body = el('tab-summary');
  const v = world.lastValuation;
  const dm = world.dayMetrics;
  const secOver = world.starRank >= 2 && v.securityLoad > v.securityCap;
  const secWarn = secOver
    ? `<div class="warn-band">⚠ 治安負荷超過（${v.securityLoad} ＞ 処理枠 ${v.securityCap}）犯罪率 ${Math.round(v.crimeProb * 100)}%/期</div>`
    : '';

  const histRows = world.history.slice(-6).reverse().map((h) => `
    <div class="kv-row">
      <span class="kv-label">第${h.quarter}期 (退${h.evictions}/入${h.recruits})</span>
      <span class="kv-val">${formatMoney(h.realEstateValue)}</span>
    </div>
  `).join('');

  body.innerHTML = `
    <div class="card-block">
      <div class="card-head"><span>不動産価値とキャッシュ</span></div>
      <div class="kv-row"><span class="kv-label">ビル不動産価値 (Cap 8%)</span><span class="kv-val">${formatMoney(v.realEstateValue)}</span></div>
      <div class="kv-row"><span class="kv-label">持続可能 四半期NOI</span><span class="kv-val">${formatMoney(v.noiQ)}</span></div>
      <div class="kv-row"><span class="kv-label">設備固定維持費 / 期</span><span class="kv-val">${formatMoney(v.fixedOpex)}</span></div>
      <div class="kv-row"><span class="kv-label">手元資金 (Owner Cash)</span><span class="kv-val">${formatMoney(world.ownerCash)}</span></div>
    </div>
    <div class="card-block">
      <div class="card-head"><span>治安負荷と警備</span></div>
      ${secWarn}
      <div class="kv-row"><span class="kv-label">治安負荷 / 警備処理枠</span><span class="kv-val">${v.securityLoad} / ${v.securityCap}</span></div>
      <div class="kv-row"><span class="kv-label">想定犯罪率 / 期</span><span class="kv-val">${Math.round(v.crimeProb * 100)}%</span></div>
    </div>
    <div class="card-block">
      <div class="card-head"><span>本日の移動実績</span></div>
      <div class="kv-row"><span class="kv-label">定時 / 遅刻 / 未接続</span><span class="kv-val">${dm.completedOntime} / ${dm.completedLate} / ${dm.unconnected}</span></div>
      <div class="kv-row"><span class="kv-label">昼食出発前断念</span><span class="kv-val">${dm.abandonedPre}</span></div>
      <div class="kv-row"><span class="kv-label">実入店（うち乗換立寄り）</span><span class="kv-val">${dm.shopEntriesTotal} (${dm.dropInEntries})</span></div>
      <div class="kv-row"><span class="kv-label">待機枠あふれ回数</span><span class="kv-val">${dm.bayOverflowTotal}</span></div>
    </div>
    <div class="card-block">
      <div class="card-head"><span>直近の決算推移</span></div>
      ${histRows || '<div class="empty-hint">22:00 の期首決算後に履歴が記録されます</div>'}
    </div>
  `;
}

function renderLog() {
  const body = el('tab-log');
  if (world.eventLog.length === 0) {
    body.innerHTML = '<div class="empty-hint">まだログがありません</div>';
    return;
  }
  body.innerHTML = world.eventLog.map((item) => `
    <div class="log-item ${item.level === 'warn' ? 'warn' : ''}">
      <span class="log-time">D${item.day} ${formatClock(item.timeSec)}</span>
      <span>${item.message}</span>
    </div>
  `).join('');
}

function renderAllPanels() {
  updateHud();
  renderInspector();
  renderSummary();
  renderLog();
}

// --- Hit testing & Canvas clicks ---

function hitTest(floor, cell, includeStructure = false) {
  // Priority: EV shaft -> Link -> Unit (-> Lobby -> Slab when demolishing)
  const sh = world.shafts.find((s) => s.x === cell && floor >= Math.min(...s.stops, 1) && floor <= Math.max(...s.stops, 2));
  if (sh) return { kind: 'shaft', id: sh.id };
  const lk = world.links.find((l) => cell >= l.x && cell < l.x + 2 && (floor === l.fromFloor || floor === l.toFloor));
  if (lk) return { kind: 'link', id: lk.id };
  const u = world.units.find((x) => x.floor === floor && cell >= x.x && cell < x.x + unitWidthCells(x.use, x.size));
  if (u) return { kind: 'unit', id: u.id };
  if (includeStructure) {
    if ((world.lobbies[floor] || []).includes(cell)) {
      return { kind: 'lobby', id: `${floor}:${cell}` };
    }
    if (world.floors[floor]?.has(cell)) {
      return { kind: 'slab', id: `${floor}:${cell}` };
    }
  }
  return null;
}

function handleCanvasClick(floor, cell) {
  if (floor < 1 || floor > MAX_FLOOR || cell < 0 || cell >= GRID_WIDTH_CELLS) return;

  if (uiState.tool === 'inspect') {
    uiState.selected = hitTest(floor, cell, false);
    if (uiState.selected) switchTab('inspect');
    renderAllPanels();
    return;
  }

  if (uiState.tool === 'demolish') {
    const hit = hitTest(floor, cell, true);
    if (!hit) {
      showBanner('撤去できる対象がありません', 'warn');
      return;
    }
    const res = world.removeEntity(hit.kind, hit.id);
    if (!res.ok) showBanner(res.error, 'error');
    else {
      if (uiState.selected?.id === hit.id) uiState.selected = null;
      showBanner(hit.kind === 'slab' ? '空き床を撤去しました' : '撤去しました');
      renderAllPanels();
    }
    return;
  }

  let res;
  if (uiState.tool === 'floor') {
    res = world.placeFloor(floor, cell, 6);
  } else if (uiState.tool === 'lobby') {
    res = world.placeLobby(floor, cell, 6);
  } else if (USE_DEFS[uiState.tool]) {
    res = world.placeUnit(uiState.tool, uiState.size, uiState.grade, floor, cell);
    if (res.ok) uiState.selected = { kind: 'unit', id: res.unit.id };
  } else if (uiState.tool === 'evPass') {
    res = world.placeShaft(cell, false);
    if (res.ok) uiState.selected = { kind: 'shaft', id: res.shaft.id };
  } else if (uiState.tool === 'evSvc') {
    res = world.placeShaft(cell, true);
    if (res.ok) uiState.selected = { kind: 'shaft', id: res.shaft.id };
  } else if (uiState.tool === 'stairs') {
    res = world.placeLink('stairs', floor, cell, 1);
    if (res.ok) uiState.selected = { kind: 'link', id: res.link.id };
  } else if (uiState.tool === 'escUp') {
    res = world.placeLink('esc', floor, cell, 1);
    if (res.ok) uiState.selected = { kind: 'link', id: res.link.id };
  } else if (uiState.tool === 'escDown') {
    res = world.placeLink('esc', floor, cell, -1);
    if (res.ok) uiState.selected = { kind: 'link', id: res.link.id };
  }

  if (res && !res.ok) {
    showBanner(res.error, 'error');
  } else if (res && res.ok) {
    showBanner(`設置しました（費用 ${formatMoney(res.cost || 0)}）`);
    renderAllPanels();
  }
}

// --- Event Wiring ---

function switchTab(tab) {
  uiState.activeTab = tab;
  document.querySelectorAll('.pane-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  ['inspect', 'summary', 'log'].forEach((t) => el(`tab-${t}`).classList.toggle('hidden', t !== tab));
}

document.querySelectorAll('.pane-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.querySelectorAll('.speed-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.speed = Number(btn.dataset.speed);
    document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

document.querySelectorAll('.tool-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.tool = btn.dataset.tool;
    document.querySelectorAll('.tool-btn').forEach((b) => b.classList.toggle('active', b === btn));
    updateBuildPreview();
  });
});

document.querySelectorAll('#size-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.size = btn.dataset.size;
    document.querySelectorAll('#size-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    updateBuildPreview();
  });
});

document.querySelectorAll('#grade-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.grade = btn.dataset.grade;
    document.querySelectorAll('#grade-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    updateBuildPreview();
  });
});

document.querySelectorAll('[data-evpreset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const res = world.applyStopPreset(btn.dataset.evpreset);
    if (!res.ok) showBanner(res.error, 'warn');
    else showBanner(`停車階プリセット ${btn.dataset.evpreset} を適用しました`);
    renderAllPanels();
  });
});

el('btn-reset').addEventListener('click', () => {
  const mode = el('preset-select').value;
  world = mode === 'starter' ? createStarterTower() : createSample21Tower();
  uiState.selected = null;
  renderer.scrollY = 0;
  showBanner(mode === 'starter' ? '新規ビルを開始しました' : '21Fサンプルビルを読み込みました');
  renderAllPanels();
});

// Save / Load (LocalStorage + JSON File Export/Import)
el('btn-save-local').addEventListener('click', () => {
  try {
    const bytes = saveToLocalStorage(world);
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
    showBanner(`JSON「${file.name}」を読み込みました（第${world.quarter}期）`);
    renderAllPanels();
  } catch (err) {
    showBanner(`読み込み失敗（現在のビルは保持）: ${err.message}`, 'error');
  }
});

// Canvas pointer & wheel interactions
const canvas = el('tower-canvas');
canvas.addEventListener('mousemove', (ev) => {
  if (uiState.dragging) {
    const dy = ev.clientY - uiState.dragStartY;
    if (Math.abs(dy) > 4) uiState.movedDuringDrag = true;
    renderer.scrollY = uiState.dragStartScroll + dy;
    renderer.clampScroll();
  }
  uiState.hover = renderer.screenToGrid(ev.clientX, ev.clientY);
});

canvas.addEventListener('mousedown', (ev) => {
  uiState.dragging = true;
  uiState.movedDuringDrag = false;
  uiState.dragStartY = ev.clientY;
  uiState.dragStartScroll = renderer.scrollY;
});

window.addEventListener('mouseup', (ev) => {
  if (!uiState.dragging) return;
  uiState.dragging = false;
  if (!uiState.movedDuringDrag && ev.target === canvas) {
    const pos = renderer.screenToGrid(ev.clientX, ev.clientY);
    handleCanvasClick(pos.floor, pos.cell);
  }
});

canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  renderer.scrollY -= ev.deltaY * 0.7;
  renderer.clampScroll();
}, { passive: false });

canvas.addEventListener('mouseleave', () => {
  uiState.hover = null;
});

// Keyboard shortcuts (Space pause, 1..4 speed, Esc inspect)
window.addEventListener('keydown', (ev) => {
  if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'SELECT') return;
  if (ev.code === 'Space') {
    ev.preventDefault();
    uiState.speed = uiState.speed === 0 ? 1 : 0;
    document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.speed) === uiState.speed));
  } else if (ev.key === 'Escape') {
    uiState.tool = 'inspect';
    document.querySelectorAll('.tool-btn').forEach((b) => b.classList.toggle('active', b.dataset.tool === 'inspect'));
    updateBuildPreview();
  } else if (['1', '2', '3', '4'].includes(ev.key)) {
    const speeds = { '1': 1, '2': 3, '3': 10, '4': 25 };
    uiState.speed = speeds[ev.key];
    document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.speed) === uiState.speed));
  }
});

// --- Main Animation Loop ---
// Base real-time rate: 1x = 18 game-seconds per real second (~1 simulated day in ~45s at 1x, ~4.5s at 10x)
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
    if (uiState.activeTab === 'summary') renderSummary();
    else if (uiState.activeTab === 'log') renderLog();
    else if (uiState.selected) renderInspector();
  }

  requestAnimationFrame(tick);
}

renderAllPanels();
requestAnimationFrame(tick);
