import {drawLines,waitColor} from './signals.js';
import { previewRoom, linkCost } from './access.js';
/**
 * Original 2D Architectural Cutaway Canvas Renderer.
 * Features time-of-day sky lighting, glowing windows at dusk/night, miniature interiors,
 * live elevator cars, animated escalators, and role-coded people silhouettes.
 */

import {
  GRADE_PARAMS,
  GRID_WIDTH_CELLS,
  LOBBY_FLOORS,
  MAX_FLOOR,
  USE_DEFS,
} from './constants.js';
import { unitWidthCells } from './valuation.js';

const STOP_RADIUS = 6.5;

export class TowerRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.zoom = 1.0;
    this.cellW = 19;
    this.floorH = 34;
    this.rulerW = 44;
    this.groundPad = 114;
    this.scrollX = 0; // horizontal pan offset (when zoomed in)
    this.scrollY = 0; // pixels scrolled up from bottom (0 = ground at bottom)
    this.animTime = 0;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const widthChanged = this.viewW && this.viewW !== w;
    const center = widthChanged && (this.viewW/2 + this.rulerW/2 - this.baseOriginX + this.scrollX) / this.cellW;
    const screenChanged = this.screenW !== window.innerWidth || this.screenH !== window.innerHeight;
    this.screenW = window.innerWidth;
    this.screenH = window.innerHeight;
    this.viewW = w;
    if (this.viewH && h !== this.viewH && this.anchor) {
      const prev = this.floorToTopY(this.anchor.u.floor);
      // Preserve the selected floor on panel toggles, reframe on rotation or unfolding.
      const desired = screenChanged ? h * 0.65 : prev;
      const target = Math.max(0, Math.min(Math.max(4,desired), h - this.floorH * 2 - 4));
      this.scrollY += this.viewH - h + target - prev;
    }
    this.viewH = h;
    const usableW = w - this.rulerW - 24;
    const baseCellW = Math.max(14, Math.min(24, Math.floor(usableW / GRID_WIDTH_CELLS)));
    this.cellW = Math.max(10, Math.round(baseCellW * this.zoom));
    this.floorH = Math.max(22, Math.round(34 * this.zoom));
    const gridW = this.cellW * GRID_WIDTH_CELLS;
    this.baseOriginX = this.rulerW + Math.max(12, Math.floor((usableW - gridW) / 2));
    if (widthChanged) {
      const focus = this.anchor?.x ?? (this.scrollX > 0 ? center : null);
      if (focus != null) this.scrollX = this.baseOriginX + focus*this.cellW - (w + this.rulerW)/2;
    }
    this.clampScroll();
  }

  getMaxScroll() {
    const totalH = MAX_FLOOR * this.floorH + this.groundPad + 64;
    return Math.max(0, totalH - (this.viewH || 600));
  }

  getMaxScrollX() {
    const usableW = (this.viewW || 800) - this.rulerW - 24;
    const gridW = this.cellW * GRID_WIDTH_CELLS;
    return Math.max(0, gridW - usableW);
  }

  clampScroll() {
    // Keep the same pan limits with drawers open or closed.
    const edge = Math.min(this.viewW * .5, 380);
    this.scrollY = Math.max(this.groundPad + this.floorH - this.viewH + 64,
      Math.min(this.getMaxScroll() + 96, this.scrollY));
    this.scrollX = Math.max(-edge, Math.min(this.getMaxScrollX()+edge, this.scrollX));
  }

  setZoom(nextZoom) {
    const clamped = Math.max(0.7, Math.min(2.0, Math.round(nextZoom * 100) / 100));
    if (clamped === this.zoom) return this.zoom;
    const oldFloorH = this.floorH || 34;
    const centerFloor = ((this.viewH || 600) * 0.5 + this.scrollY) / oldFloorH;
    this.zoom = clamped;
    this.resize();
    this.scrollY = centerFloor * this.floorH - (this.viewH || 600) * 0.5;
    this.clampScroll();
    return this.zoom;
  }

  floorToBottomY(floor) {
    const groundY = this.viewH - this.groundPad + this.scrollY;
    return groundY - (floor - 1) * this.floorH;
  }

  floorToTopY(floor) {
    return this.floorToBottomY(floor) - this.floorH;
  }

  cellToX(cell) {
    return (this.baseOriginX || this.rulerW + 12) - this.scrollX + cell * this.cellW;
  }

  screenToGrid(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const originX = (this.baseOriginX || this.rulerW + 12) - this.scrollX;
    const cell = Math.floor((sx - originX) / this.cellW);
    const groundY = this.viewH - this.groundPad + this.scrollY;
    const floor = Math.floor((groundY - sy) / this.floorH) + 1;
    return { cell, floor, sx, sy };
  }

  getShaftHandleRect(sh) {
    const topF = Math.max(...sh.stops, 2);
    const cx = this.cellToX(sh.x) + this.cellW * 0.5;
    const cy = this.floorToTopY(topF) - 10;
    return { x: cx - 12, y: cy - 10, w: 24, h: 18, cx, cy, topF };
  }

  hitTestShaftHandle(sh, sx, sy) {
    const r = this.getShaftHandleRect(sh);
    return sx >= r.x - 4 && sx <= r.x + r.w + 4 && sy >= r.y - 4 && sy <= r.y + r.h + 4;
  }

  hitTestShaftStopDot(world, sh, sx, sy, directHit = false) {
    const radius = directHit ? STOP_RADIUS : 10;
    const supported = world.getSupportedFloorsAtX(sh.x);
    const dotX = this.cellToX(sh.x) + this.cellW + 12;
    for (const fl of supported) {
      const dotY = this.floorToTopY(fl) + this.floorH * 0.5;
      const dx = sx - dotX;
      const dy = sy - dotY;
      if (dx * dx + dy * dy <= radius * radius) {
        return fl;
      }
    }
    return null;
  }

  // --- Time-of-day sky & ambient lighting ---

  _skyPalette(timeSec) {
    const hr = timeSec / 3600;
    if (hr < 8.0) {
      return { top: '#2b4770', bot: '#d9a88e', nightFactor: 0.35, skyline: '#354866' };
    }
    if (hr < 15.8) {
      return { top: '#4a85b8', bot: '#cbe2f2', nightFactor: 0.0, skyline: '#7ea2be' };
    }
    if (hr < 18.5) {
      const f = (hr - 15.8) / 2.7;
      return {
        top: f < 0.5 ? '#486b99' : '#2a3759',
        bot: f < 0.5 ? '#e4a472' : '#c46c59',
        nightFactor: 0.25 + f * 0.55,
        skyline: '#3a3b55',
      };
    }
    return { top: '#131a2e', bot: '#263452', nightFactor: 0.92, skyline: '#1a2236' };
  }

  render(world, uiState, dtRealSec = 0.016) {
    this.anchor = uiState.tracked;
    this.animTime += dtRealSec;
    this.resize();
    const ctx = this.ctx;
    const sky = this._skyPalette(world.timeSec);

    // 1. Sky gradient
    const grad = ctx.createLinearGradient(0, 0, 0, this.viewH);
    grad.addColorStop(0, sky.top);
    grad.addColorStop(1, sky.bot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // 2. Subtle architectural clouds / stars & distant city silhouette
    this._drawBackground(ctx, sky, world.timeSec);

    // 3. Ground & Streetscape
    const groundY = this.floorToBottomY(1);
    if (groundY < this.viewH + 60) {
      ctx.fillStyle = sky.nightFactor > 0.5 ? '#262b35' : '#6c737f';
      ctx.fillRect(0, groundY, this.viewW, this.viewH - groundY + 60);
      ctx.fillStyle = sky.nightFactor > 0.5 ? '#353c48' : '#8b929e';
      ctx.fillRect(0, groundY, this.viewW, 5);
      // Subtle avenue trees flanking tower
      this._drawStreetTree(ctx, this.cellToX(0) - 16, groundY, sky.nightFactor);
      this._drawStreetTree(ctx, this.cellToX(GRID_WIDTH_CELLS) + 16, groundY, sky.nightFactor);
    }

    // 4. Floor ruler & subtle sky-lobby guide lines
    this._drawRuler(ctx, sky);

    // 5. Floor slabs & Lobbies
    this._drawSlabsAndLobbies(ctx, world, sky);

    // 6. Units (original procedural cutaway rooms!)
    for (const u of world.units) {
      const isSelected = uiState.selected?.kind === 'unit' && uiState.selected.id === u.id;
      this._drawUnit(ctx, u, sky, isSelected);
    }

    // 7. Stairs & Escalators
    for (const lk of world.links) {
      const isSelected = uiState.selected?.kind === 'link' && uiState.selected.id === lk.id;
      this._drawLink(ctx, lk, isSelected);
    }

    // 8. Elevator Shafts, Stop LEDs, Queues, & Moving Cars
    for (const sh of world.shafts) {
      const isSelected = uiState.selected?.kind === 'shaft' && uiState.selected.id === sh.id;
      this._drawShaft(ctx, sh, isSelected);
    }

    // 9. Miniature People (walking, queuing, riding stairs/escalators)
    const queued=drawLines(this,world);
    this._drawAgents(ctx,world.agents.filter(a=>!queued.has(a)),world.timeSec);

    this._drawAccess(ctx, uiState);

    // 10. Direct EV Shaft Controls (Stop Dots & Top Extension Handle) when selected in inspect mode
    if (uiState.mode === 'inspect' && uiState.selected?.kind === 'shaft') {
      const selSh = world.shafts.find((s) => s.id === uiState.selected.id);
      if (selSh) {
        this._drawSelectedShaftControls(ctx, world, selSh, uiState);
      }
    }

    // 11. Placement Drag Range Preview OR Hover Ghost
    const failed = uiState.pending?.error && uiState.pending.request;
    if (failed && failed.end !== undefined && !uiState.rangeDrag) {
      this._drawDragRangePreview(ctx, world, {
        tool:failed.tool, floor:failed.floor, startCell:failed.cell, curCell:failed.end
      },uiState.pending.error);
    } else if (uiState.pending && !uiState.rangeDrag && uiState.hover?.cell===uiState.pending.request.cell &&
        uiState.hover.floor===uiState.pending.request.floor && !uiState.pending.error) {
      const q=uiState.pending;
      ctx.fillStyle='rgba(90,170,195,.55)';
      for (const [floor,cell] of q.added) ctx.fillRect(this.cellToX(cell), this.floorToTopY(floor)+this.floorH-5,this.cellW,5);
      if (q.cells) {
        for (const cell of q.cells) ctx.fillRect(this.cellToX(cell),this.floorToTopY(q.request.floor),this.cellW,this.floorH);
      } else this._drawHoverGhost(ctx,world,uiState);
    } else if (uiState.rangeDrag) {
      this._drawDragRangePreview(ctx, world, uiState.rangeDrag);
    } else if (uiState.hover && uiState.mode !== 'inspect') {
      this._drawHoverGhost(ctx, world, uiState);
    }
  }

  _drawBackground(ctx, sky, timeSec) {
    const groundY = this.floorToBottomY(1);
    // Subtle clouds in daytime, soft stars at night
    if (sky.nightFactor < 0.5) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      const drift = (timeSec * 0.004) % (this.viewW + 200);
      for (let i = 0; i < 4; i += 1) {
        const cx = ((i * 290 + drift) % (this.viewW + 220)) - 110;
        const cy = 50 + (i % 3) * 68;
        ctx.beginPath();
        ctx.roundRect(cx, cy, 92 + (i % 2) * 36, 16, 8);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = 'rgba(235, 242, 255, 0.5)';
      for (let i = 0; i < 28; i += 1) {
        const sx = ((i * 97 + 41) % Math.max(100, this.viewW));
        const sy = ((i * 53 + 17) % Math.max(100, Math.min(this.viewH * 0.65, groundY)));
        ctx.fillRect(sx, sy, 1.5, 1.5);
      }
    }

    // Distant urban skyline silhouette
    ctx.fillStyle = sky.skyline;
    ctx.globalAlpha = 0.45;
    const bldgs = [
      [0.02, 0.07, 130], [0.10, 0.06, 195], [0.17, 0.08, 110],
      [0.75, 0.07, 165], [0.83, 0.08, 220], [0.92, 0.07, 140],
    ];
    for (const [xf, wf, h] of bldgs) {
      const bx = this.viewW * xf;
      const bw = this.viewW * wf;
      ctx.fillRect(bx, groundY - h, bw, h);
    }
    ctx.globalAlpha = 1;
  }

  _drawStreetTree(ctx, x, groundY, nightFactor) {
    ctx.fillStyle = '#5c4b3c';
    ctx.fillRect(x - 2, groundY - 12, 4, 12);
    ctx.fillStyle = nightFactor > 0.5 ? '#264638' : '#4a7c59';
    ctx.beginPath();
    ctx.arc(x, groundY - 18, 9, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawRuler(ctx, sky) {
    ctx.fillStyle = sky.nightFactor > 0.5 ? 'rgba(20, 24, 34, 0.72)' : 'rgba(236, 237, 241, 0.75)';
    ctx.fillRect(0, 0, this.rulerW, this.viewH);
    ctx.strokeStyle = 'rgba(130, 140, 160, 0.35)';
    ctx.beginPath();
    ctx.moveTo(this.rulerW, 0);
    ctx.lineTo(this.rulerW, this.viewH);
    ctx.stroke();

    ctx.font = '600 10px -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let fl = 1; fl <= MAX_FLOOR; fl += 1) {
      const yTop = this.floorToTopY(fl);
      if (yTop > this.viewH || yTop + this.floorH < 0) continue;
      const isLobbyFl = LOBBY_FLOORS.has(fl);
      ctx.fillStyle = isLobbyFl
        ? (sky.nightFactor > 0.5 ? '#86bac8' : '#2b5868')
        : (sky.nightFactor > 0.5 ? '#96a0b5' : '#565a69');
      ctx.fillText(`${fl}F`, this.rulerW - 6, yTop + this.floorH / 2);

      // Faint grid guide for sky-lobby floors
      if (isLobbyFl) {
        ctx.strokeStyle = 'rgba(134, 186, 200, 0.22)';
        ctx.beginPath();
        ctx.moveTo(this.cellToX(0), yTop + this.floorH);
        ctx.lineTo(this.cellToX(GRID_WIDTH_CELLS), yTop + this.floorH);
        ctx.stroke();
      }
    }
  }

  _drawSlabsAndLobbies(ctx, world, sky) {
    for (let fl = 1; fl <= MAX_FLOOR; fl += 1) {
      const slab = world.floors[fl];
      if (!slab || slab.size === 0) continue;
      const yTop = this.floorToTopY(fl);
      if (yTop > this.viewH + 20 || yTop + this.floorH < -20) continue;

      const sorted = Array.from(slab).sort((a, b) => a - b);
      // Merge contiguous spans
      let start = sorted[0];
      let prev = sorted[0];
      const spans = [];
      for (let i = 1; i < sorted.length; i += 1) {
        if (sorted[i] !== prev + 1) {
          spans.push([start, prev]);
          start = sorted[i];
        }
        prev = sorted[i];
      }
      spans.push([start, prev]);

      for (const [s, e] of spans) {
        const rx = this.cellToX(s);
        const rw = (e - s + 1) * this.cellW;
        // Interior corridor backdrop
        ctx.fillStyle = sky.nightFactor > 0.5 ? '#262b38' : '#dcdde2';
        ctx.fillRect(rx, yTop + 3, rw, this.floorH - 5);
        // Subtle architectural curtain-wall pillars on empty floor spans
        ctx.strokeStyle = sky.nightFactor > 0.5 ? 'rgba(130, 145, 175, 0.14)' : 'rgba(90, 102, 120, 0.14)';
        ctx.lineWidth = 1;
        for (let cx = s + 2; cx <= e; cx += 4) {
          const px = this.cellToX(cx);
          ctx.beginPath();
          ctx.moveTo(px, yTop + 3);
          ctx.lineTo(px, yTop + this.floorH - 3);
          ctx.stroke();
        }
        // Subtle architectural ceiling + structural slab floor
        ctx.fillStyle = '#474e5d';
        ctx.fillRect(rx, yTop, rw, 3);
        ctx.fillStyle = '#333946';
        ctx.fillRect(rx, yTop + this.floorH - 3, rw, 3);
      }

      // Draw lobby glass & marble finish on lobby cells
      const lob = world.lobbies[fl];
      if (lob && lob.length > 0) {
        const minL = Math.min(...lob);
        const maxL = Math.max(...lob);
        const lx = this.cellToX(minL);
        const lw = (maxL - minL + 1) * this.cellW;
        ctx.fillStyle = sky.nightFactor > 0.5 ? '#344157' : '#e6eff3';
        ctx.fillRect(lx, yTop + 3, lw, this.floorH - 6);
        // Vertical glass curtain mullions
        ctx.strokeStyle = sky.nightFactor > 0.5 ? 'rgba(150,190,215,0.28)' : 'rgba(65,105,125,0.25)';
        ctx.lineWidth = 1;
        for (let cx = minL; cx <= maxL + 1; cx += 2) {
          const mx = this.cellToX(cx);
          ctx.beginPath();
          ctx.moveTo(mx, yTop + 3);
          ctx.lineTo(mx, yTop + this.floorH - 3);
          ctx.stroke();
        }
        // Polished marble floor band
        ctx.fillStyle = sky.nightFactor > 0.5 ? '#55657d' : '#b7c7d1';
        ctx.fillRect(lx, yTop + this.floorH - 6, lw, 3);
        // Subtle lobby label
        ctx.fillStyle = sky.nightFactor > 0.5 ? '#b9d9e6' : '#335a68';
        ctx.font = '600 9px -apple-system, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(fl === 1 ? '1F ENTRANCE LOBBY' : `${fl}F SKY LOBBY`, lx + 6, yTop + 11);
      }
    }
  }

  _drawUnit(ctx, u, sky, isSelected) {
    const wCells = unitWidthCells(u.use, u.size);
    const rx = this.cellToX(u.x) + 1;
    const ry = this.floorToTopY(u.floor) + 3;
    const rw = wCells * this.cellW - 2;
    const rh = this.floorH - 6;
    if (ry > this.viewH + 20 || ry + rh < -20) return;

    const lit = u.occupied && u.crimeDamagedQ === 0;
    const night = sky.nightFactor;

    // 1. Interior wall base color (distinct per use & occupied state)
    const wallMap = {
      office:   lit ? (night > 0.5 ? '#48596e' : '#dbe5ef') : '#5d6370',
      shop:     lit ? (night > 0.5 ? '#6e523a' : '#f4e6d2') : '#665f5a',
      hotel:    lit ? (night > 0.5 ? '#5c4b62' : '#eae0ee') : '#615a66',
      condo:    lit ? (night > 0.5 ? '#665344' : '#f0e6d9') : '#655f59',
      security: '#36495c',
    };
    ctx.fillStyle = wallMap[u.use] || '#d8dbe2';
    ctx.fillRect(rx, ry, rw, rh);

    // Warm interior night glow when lit
    if (lit && night > 0.35 && u.use !== 'security') {
      ctx.fillStyle = `rgba(255, 224, 150, ${(night - 0.3) * 0.25})`;
      ctx.fillRect(rx, ry, rw, rh);
    }

    // 2. Grade architectural trim band (top cornice)
    if (u.grade === 'high') {
      ctx.fillStyle = '#5c7c99';
      ctx.fillRect(rx, ry, rw, 3);
    } else if (u.grade === 'lux') {
      ctx.fillStyle = '#b88c42';
      ctx.fillRect(rx, ry, rw, 3.5);
    }

    // 3. Original miniature furniture silhouettes (procedural, non-copied!)
    ctx.save();
    ctx.beginPath();
    ctx.rect(rx + 1, ry + 1, rw - 2, rh - 2);
    ctx.clip();

    if (u.use === 'office') {
      // Desks & glowing monitors
      const deskColor = lit ? '#7d8a9c' : '#4a4f5a';
      ctx.fillStyle = deskColor;
      for (let dx = rx + 6; dx < rx + rw - 10; dx += 18) {
        ctx.fillRect(dx, ry + rh - 8, 12, 6);
        if (lit) {
          ctx.fillStyle = '#8ad0e6';
          ctx.fillRect(dx + 3, ry + rh - 12, 6, 4);
          ctx.fillStyle = deskColor;
        }
      }
    } else if (u.use === 'shop') {
      // Warm storefront awning stripes + counter & pendant lamps
      ctx.fillStyle = u.grade === 'lux' ? '#8c3b3b' : '#c06a3c';
      ctx.fillRect(rx, ry + 3, rw, 5);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      for (let sx = rx + 4; sx < rx + rw; sx += 10) {
        ctx.fillRect(sx, ry + 3, 4, 5);
      }
      if (lit) {
        ctx.fillStyle = '#f8d27a';
        for (let lx = rx + 12; lx < rx + rw - 8; lx += 20) {
          ctx.fillRect(lx, ry + 10, 4, 3);
        }
      }
      ctx.fillStyle = '#7a5a44';
      ctx.fillRect(rx + 5, ry + rh - 7, rw - 10, 5);
    } else if (u.use === 'hotel') {
      // Neat bed + headboard + warm bedside lamp
      ctx.fillStyle = '#6f5578';
      ctx.fillRect(rx + 6, ry + rh - 11, 4, 9);
      ctx.fillStyle = lit ? '#f7f4f9' : '#85808b';
      ctx.fillRect(rx + 10, ry + rh - 8, Math.min(24, rw - 18), 6);
      if (lit) {
        ctx.fillStyle = '#f5c76e';
        ctx.beginPath();
        ctx.arc(rx + rw - 10, ry + 12, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (u.use === 'condo') {
      // Warm wood floor + sofa + bookshelf + lamp
      ctx.fillStyle = '#9c7857';
      ctx.fillRect(rx, ry + rh - 3, rw, 3);
      ctx.fillStyle = '#b56752';
      ctx.fillRect(rx + 8, ry + rh - 10, 18, 7);
      ctx.fillStyle = '#6e5846';
      ctx.fillRect(rx + rw - 14, ry + 7, 9, rh - 10);
      if (lit) {
        ctx.fillStyle = '#ffe099';
        ctx.fillRect(rx + 30, ry + 9, 4, 4);
      }
    } else if (u.use === 'security') {
      // Monitor bank
      ctx.fillStyle = '#1f2c38';
      ctx.fillRect(rx + 6, ry + 6, rw - 12, rh - 12);
      ctx.fillStyle = '#7fd4a8';
      for (let mx = rx + 9; mx < rx + rw - 12; mx += 11) {
        ctx.fillRect(mx, ry + 9, 8, 6);
      }
    }
    ctx.restore();

    // 4. Unit border & Status signifier (shape + symbol, never color alone!)
    ctx.strokeStyle = isSelected ? '#ffd166' : 'rgba(55, 62, 78, 0.55)';
    ctx.lineWidth = isSelected ? 2.5 : 1;
    ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);

    // Label tag (compact, readable)
    const def = USE_DEFS[u.use];
    const gradeMark = u.grade === 'lux' ? '★★★' : u.grade === 'high' ? '★★' : '';
    ctx.font = '600 9px -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = lit && night < 0.5 && u.use !== 'security' ? '#2c3240' : '#eef1f6';
    ctx.fillText(`${def.short}${u.size}${gradeMark ? ' ' + gradeMark : ''}`, rx + 4, ry + 4);

    // Warning / Vacancy / Crime badges
    if (!u.occupied) {
      ctx.fillStyle = 'rgba(28, 32, 42, 0.72)';
      ctx.fillRect(rx + rw - 28, ry + 4, 24, 12);
      ctx.fillStyle = '#e2e6ef';
      ctx.font = '600 8px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('空室', rx + rw - 16, ry + 6);
    } else if (u.crimeDamagedQ > 0) {
      ctx.fillStyle = '#a52c3e';
      ctx.fillRect(rx + rw - 32, ry + 4, 28, 12);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 8px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('⚠盗難', rx + rw - 18, ry + 6);
    } else if (u.warningQ > 0 || u.lastStress >= 85) {
      ctx.fillStyle = '#a14a06';
      ctx.fillRect(rx + rw - 32, ry + 4, 28, 12);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 8px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('⚠注意', rx + rw - 18, ry + 6);
    }
  }

  _drawLink(ctx, lk, isSelected) {
    const lowF = Math.min(lk.fromFloor, lk.toFloor);
    const highF = Math.max(lk.fromFloor, lk.toFloor);
    const x1 = this.cellToX(lk.x);
    const w = this.cellW * 2;
    const yBot = this.floorToBottomY(lowF) - 3;
    const yTop = this.floorToBottomY(highF) - 3;
    if (yTop > this.viewH + 30 || yBot < -30) return;

    ctx.save();
    if (lk.kind === 'stairs') {
      // Crisp architectural diagonal stair steps
      ctx.strokeStyle = isSelected ? '#ffd166' : '#586475';
      ctx.lineWidth = isSelected ? 3 : 2;
      ctx.beginPath();
      const steps = 6;
      for (let i = 0; i <= steps; i += 1) {
        const px = x1 + 3 + ((w - 6) * i) / steps;
        const py = yBot - ((yBot - yTop) * i) / steps;
        if (i === 0) ctx.moveTo(px, py);
        else {
          ctx.lineTo(px, yBot - ((yBot - yTop) * (i - 1)) / steps);
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    } else {
      // Animated directional Escalator truss
      const goingUp = lk.toFloor > lk.fromFloor;
      ctx.strokeStyle = isSelected ? '#ffd166' : (goingUp ? '#2e7d63' : '#3a688c');
      ctx.lineWidth = isSelected ? 5 : 4;
      ctx.beginPath();
      ctx.moveTo(x1 + 3, yBot);
      ctx.lineTo(x1 + w - 3, yTop);
      ctx.stroke();

      // Animated moving chevrons showing exact flow direction!
      const phase = (this.animTime * 1.4) % 1;
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < 4; i += 1) {
        let t = (i / 4 + (goingUp ? phase : 1 - phase)) % 1;
        const px = x1 + 3 + (w - 6) * t;
        const py = yBot - (yBot - yTop) * t;
        ctx.beginPath();
        ctx.arc(px, py, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawShaft(ctx, sh, isSelected) {
    const minF = Math.min(...sh.stops, 1);
    const maxF = Math.max(...sh.stops, 2);
    const sx = this.cellToX(sh.x);
    const sw = this.cellW;
    const yTop = this.floorToTopY(maxF);
    const yBot = this.floorToBottomY(minF);

    // Shaftway column
    ctx.fillStyle = sh.serviceOnly ? 'rgba(60, 52, 42, 0.85)' : 'rgba(38, 46, 60, 0.84)';
    ctx.fillRect(sx, yTop, sw, yBot - yTop);
    ctx.strokeStyle = isSelected ? '#ffd166' : (sh.serviceOnly ? '#c49449' : '#6f8199');
    ctx.lineWidth = isSelected ? 2 : 1;
    ctx.strokeRect(sx + 0.5, yTop + 0.5, sw - 1, yBot - yTop - 1);

    // Center cable rail
    ctx.strokeStyle = 'rgba(200, 212, 228, 0.25)';
    ctx.beginPath();
    ctx.moveTo(sx + sw / 2, yTop);
    ctx.lineTo(sx + sw / 2, yBot);
    ctx.stroke();

    // Stop-floor indicator doors & waiting queue badges
    for (const fl of sh.stops) {
      const fy = this.floorToTopY(fl);
      if (fy > this.viewH + 20 || fy + this.floorH < -20) continue;
      ctx.fillStyle = sh.serviceOnly ? 'rgba(218, 166, 84, 0.35)' : 'rgba(134, 186, 200, 0.32)';
      ctx.fillRect(sx + 2, fy + 6, sw - 4, this.floorH - 9);

    }

    // Moving EV Car!
    const carBotY = this.floorToBottomY(sh.carY);
    const carH = this.floorH - 6;
    const carY = carBotY - carH - 3;
    const onboardPax = (sh.onboard || []).reduce((a, o) => a + o.ag.size, 0);
    const fillFrac = Math.min(1, onboardPax / Math.max(1, sh.cap));

    ctx.fillStyle = sh.serviceOnly ? '#d4a259' : '#d6e3ec';
    ctx.fillRect(sx + 2, carY, sw - 4, carH);
    // Occupancy fill bar inside car
    if (fillFrac > 0) {
      ctx.fillStyle = fillFrac >= 0.9 ? '#c94c4c' : '#3d7b8c';
      ctx.fillRect(sx + 3, carY + carH - Math.round((carH - 4) * fillFrac) - 2, sw - 6, Math.round((carH - 4) * fillFrac));
    }
    ctx.strokeStyle = '#1f2633';
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 2, carY, sw - 4, carH);
  }

  _drawAgents(ctx, agents, now) {
    for (const ag of agents) {
      if (ag.state === 'ev_ride' || ag.state === 'shop_stay' || ag.state === 'done') continue;
      const px = this.cellToX(ag.x) + this.cellW * 0.5;
      const py = this.floorToBottomY(ag.y) - 4;
      if (py < -20 || py > this.viewH + 20) continue;

      let color = '#2c4a6b'; // worker
      if (ag.role === 'resident') color = '#c45d4a';
      else if (ag.role === 'visitor' || ag.role === 'guest') color = '#2d7a64';
      else if (ag.role === 'service') color = '#c98824';
      // Shift color subtly if waiting impatiently
      if (ag.state === 'queue') color = waitColor(now-ag.joinTime);

      // Draw crisp miniature person silhouette (head + body; cart box for service; extra head for family!)
      ctx.fillStyle = color;
      ctx.fillRect(px - 2, py - 9, 4, 6);
      ctx.beginPath();
      ctx.arc(px, py - 11, 2, 0, Math.PI * 2);
      ctx.fill();

      if (ag.spec.hasCart) {
        ctx.fillStyle = '#e0b35a';
        ctx.fillRect(px + 2.5, py - 6, 4.5, 4);
      } else if (ag.size > 1) {
        ctx.fillStyle = color;
        ctx.fillRect(px + 3, py - 7, 3, 4);
        ctx.beginPath();
        ctx.arc(px + 4.5, py - 8.5, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  _drawSelectedShaftControls(ctx, world, sh, uiState) {
    const supported = world.getSupportedFloorsAtX(sh.x);
    const dotX = this.cellToX(sh.x) + this.cellW + 12;

    // 1. Direct clickable Stop Dots on every built floor
    for (const fl of supported) {
      const dotY = this.floorToTopY(fl) + this.floorH * 0.5;
      if (dotY < -20 || dotY > this.viewH + 20) continue;
      const isStop = sh.stops.includes(fl);
      ctx.beginPath();
      ctx.arc(dotX, dotY, STOP_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = isStop ? '#33606f' : 'rgba(28, 33, 44, 0.85)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = isStop ? '#a6dae8' : '#8a95aa';
      ctx.stroke();

      if (isStop) {
        ctx.beginPath();
        ctx.arc(dotX, dotY, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
    }

    // 2. Top Extension Handle (drag up/down to extend or shorten EV shaft)
    const hr = this.getShaftHandleRect(sh);
    ctx.fillStyle = '#33606f';
    ctx.strokeStyle = '#a6dae8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(hr.x, hr.y, hr.w, hr.h, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 10px -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('▲', hr.cx, hr.cy + 0.5);

    // 3. Live ghost when dragging the shaft top handle
    if (uiState.shaftDrag && uiState.shaftDrag.shaftId === sh.id) {
      const targetF = Math.max(1, Math.min(MAX_FLOOR, uiState.shaftDrag.targetFloor));
      const minStop = Math.min(...sh.stops);
      const valid = supported.includes(targetF) && targetF > minStop;
      const sx = this.cellToX(sh.x);
      const yTop = this.floorToTopY(targetF);
      const yBot = this.floorToBottomY(minStop);
      ctx.fillStyle = valid ? 'rgba(90, 170, 195, 0.28)' : 'rgba(205, 62, 76, 0.28)';
      ctx.fillRect(sx, yTop, this.cellW, Math.max(this.floorH, yBot - yTop));
      ctx.strokeStyle = valid ? '#86bac8' : '#ef6f7c';
      ctx.lineWidth = 2;
      ctx.strokeRect(sx + 0.5, yTop + 0.5, this.cellW - 1, Math.max(this.floorH, yBot - yTop) - 1);

      const pill = valid ? `最上階: ${targetF}F` : `${targetF}F 延伸不可（床が必要）`;
      this._drawCanvasPill(ctx, sx + this.cellW + 8, yTop + 6, pill, !valid);
    }
  }

  _drawDragRangePreview(ctx, world, drag, error = null) {
    const isLobby = drag.tool === 'lobby';
    const lobbyOk = !isLobby || LOBBY_FLOORS.has(drag.floor);
    const resolved = lobbyOk
      ? world.resolveFloorSpan(drag.floor, drag.startCell, drag.curCell)
      : { ok: false, cells: [], error: 'ロビーは 1・9・15・21F のみ' };

    const lo = Math.max(0, Math.min(drag.startCell, drag.curCell));
    const hi = Math.min(GRID_WIDTH_CELLS - 1, Math.max(drag.startCell, drag.curCell));
    const cells = resolved.ok ? resolved.cells : [];
    const drawLo = cells.length > 0 ? cells[0] : lo;
    const drawHi = cells.length > 0 ? cells[cells.length - 1] : hi;
    const rx = this.cellToX(drawLo);
    const ry = this.floorToTopY(drag.floor);
    const rw = (drawHi - drawLo + 1) * this.cellW;

    const existing = isLobby ? new Set(world.lobbies[drag.floor] || []) : (world.floors[drag.floor] || new Set());
    const newCount = cells.filter((cx) => !existing.has(cx)).length;
    const unitCost = isLobby ? 40 : 10;
    const ok = !error && resolved.ok && newCount > 0;

    ctx.fillStyle = ok ? 'rgba(90, 170, 195, 0.36)' : 'rgba(205, 62, 76, 0.34)';
    ctx.fillRect(rx, ry, rw, this.floorH);
    ctx.strokeStyle = ok ? '#86bac8' : '#ef6f7c';
    ctx.lineWidth = 2;
    ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, this.floorH - 1);

    const label = ok
      ? `${isLobby ? 'ロビー' : 'フロア'} +${newCount}セル（¥${(newCount * unitCost).toLocaleString()}）`
      : (error || resolved.error || 'すでに敷設済み');
    this._drawCanvasPill(ctx, rx, ry - 20, label, !ok);
  }

  _drawCanvasPill(ctx, x, y, text, isDanger = false) {
    ctx.font = '600 11px -apple-system, sans-serif';
    const tw = ctx.measureText(text).width + 12;
    const lx = Math.min(this.viewW - tw - 6, Math.max(this.rulerW + 4, x));
    const ly = Math.max(6, y);
    ctx.fillStyle = isDanger ? 'rgba(54, 18, 24, 0.92)' : 'rgba(22, 34, 44, 0.90)';
    ctx.beginPath();
    ctx.roundRect(lx, ly, tw, 18, 4);
    ctx.fill();
    ctx.fillStyle = isDanger ? '#ffb5be' : '#e6f4f8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, lx + 6, ly + 9.5);
  }

  _drawAccess(ctx, state) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.rulerW, 0, this.viewW, this.viewH);
    ctx.clip();
    const px = x=>this.cellToX(x)+this.cellW/2;
    const py = f=>this.floorToTopY(f)+this.floorH*.6;
    const a = state.tracked;
    if (a) {
      ctx.fillStyle = 'rgba(0,105,113,.15)';
      for (const [floor,x] of state.reachable) {
        ctx.fillRect(this.cellToX(x),this.floorToTopY(floor),this.cellW,this.floorH);
      }
      const route = a.inbound || a.outbound;
      const start = route === a.outbound && route ? [a.x,a.u.floor] : [route?.lobby ?? state.entry,1];
      const points = [start];
      for (const s of route?.steps || []) points.push([s.x,s.fromFloor],[s.x,s.toFloor]);
      if (route) points.push(a.inbound ? [a.x,a.u.floor] : [route.lobby,1]);
      ctx.beginPath();
      for (const [x,f] of points) ctx.lineTo(px(x),py(f));
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#f7ffff';
      ctx.stroke();
      ctx.setLineDash([8,4]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#006971';
      ctx.stroke();
      ctx.setLineDash([]);
      for (const [x,f] of [...points,[a.x,a.u.floor]]) {
        ctx.beginPath();
        ctx.arc(px(x),py(f),4,0,Math.PI*2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.stroke();
      }
      ctx.strokeRect(this.cellToX(a.u.x),this.floorToTopY(a.u.floor),
        this.cellW*unitWidthCells(a.u.use,a.u.size),this.floorH-2);
    }
    this.markers=[];
    for(const entry of state.access.values()) {
      const alert=entry.alerts?.[0];
      if(!alert) continue;
      const x=px(entry.x),y=py(entry.u.floor)-2;
      if(x<this.rulerW || x>this.viewW || y<0 || y>this.viewH) continue;
      const near=this.markers.find(m=>Math.abs(x-m.x)<21 && Math.abs(y-m.y)<21);
      if(near) { near.entries.push(entry); continue; }
      this.markers.push({x,y,entries:[entry]});
    }
    for(const {x,y,entries} of this.markers) {
      const alert=entries.find(e=>e.alerts[0].red)?.alerts[0] || entries[0].alerts[0];
      ctx.fillStyle=alert.red?'#b21d39':'#ffd85a';
      ctx.strokeStyle=alert.red?'white':'#725221';
      ctx.lineWidth=1.2;
      ctx.beginPath();
      if(alert.red) ctx.roundRect(x-10,y-10,20,20,5);
      else {ctx.moveTo(x,y-11);ctx.lineTo(x+11,y+9);ctx.lineTo(x-11,y+9);ctx.closePath();}
      ctx.fill(); ctx.stroke();
      ctx.fillStyle=alert.red?'white':'#302308';
      ctx.font='bold 12px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
      if(entries.length===1 && alert.icon==='bin') {
        ctx.fillRect(x-4,y,8,7);
        ctx.fillRect(x-5,y-2,10,1.5);
        ctx.fillRect(x-2,y-4,4,2);
        ctx.fillStyle='#ffd85a';
        ctx.fillRect(x-2,y+1,1,5); ctx.fillRect(x+1,y+1,1,5);
      } else ctx.fillText(entries.length>1?String(entries.length):alert.icon,x,y+(alert.red?0:2));
    }
    ctx.restore();
  }


  _drawHoverGhost(ctx, world, uiState) {
    const { floor, cell } = uiState.hover;
    if (floor < 1 || floor > MAX_FLOOR || cell < 0 || cell >= GRID_WIDTH_CELLS) return;

    if (uiState.mode === 'demolish') {
      const rx = this.cellToX(cell);
      const ry = this.floorToTopY(floor);
      ctx.fillStyle = 'rgba(205, 62, 76, 0.32)';
      ctx.fillRect(rx, ry, this.cellW, this.floorH);
      ctx.strokeStyle = '#ef6f7c';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx + 0.5, ry + 0.5, this.cellW - 1, this.floorH - 1);
      if (uiState.demolishPreview) {
        this._drawCanvasPill(ctx, rx, ry - 20, uiState.demolishPreview, true);
      }
      return;
    }

    const tool = uiState.buildTool;
    const check = world.canPlace(tool, floor, cell, {
      size: uiState.size,
      grade: uiState.grade,
    });
    if (!uiState.rangeDrag && uiState.pending?.error &&
        floor===uiState.pending.request.floor && cell===uiState.pending.request.cell) {
      check.ok=false;
      check.reason=uiState.pending.error;
    }
    const baseFloor = check.baseFloor ?? floor;
    const rx = this.cellToX(cell);
    const ry = this.floorToTopY(baseFloor + check.height - 1);
    const rw = check.width * this.cellW;
    const rh = check.height * this.floorH;

    ctx.fillStyle = check.ok ? 'rgba(90, 170, 195, 0.32)' : 'rgba(205, 62, 76, 0.32)';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = check.ok ? '#86bac8' : '#ef6f7c';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);

    if (!check.ok && check.reason) {
      this._drawCanvasPill(ctx, rx, ry - 20, check.reason, true);
    } else if (check.ok && USE_DEFS[tool] && tool !== 'security') {
      const key = [tool, floor, cell, uiState.size].join('/');
      if (this.previewKey !== key || this.previewMap !== uiState.access) {
        this.previewKey = key;
        this.previewMap = uiState.access;
        this.preview = previewRoom(world,{use:tool,size:uiState.size,floor,x:cell});
      }
      if (this.preview.gaps.length) {
        ctx.fillStyle = '#a14a06';
        const label = '⚠ '+this.preview.gaps[0];
        ctx.font='bold 12px sans-serif';
        const width = ctx.measureText(label).width+16;
        const left = Math.min(rx,this.viewW-width);
        const top = Math.max(2,ry-25);
        ctx.fillRect(left,top,width,22);
        ctx.fillStyle = 'white';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label,left+8,top+11);
      }
    } else if (check.ok && ['stairs','escUp','escDown'].includes(tool)) {
      this._drawCanvasPill(ctx,rx,ry-20,'床込み ¥'+linkCost(world,tool,floor,cell));
    }
  }
}
