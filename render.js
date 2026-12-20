// Canvas renderer: arena, terrain, units, flags, projectiles, effects and particles. Uses sprite cache.
import { ARENA, UNITS, STANCE, TERRAIN, FLAG } from './balance.js';
import { T } from './terrain.js';
import { getSprite, TEAM, SPRITE_SIZE } from './sprites.js';
import { OBJ, ST, UDEF } from './units.js';
import { prefs } from './settings.js';

const INK = '#1c1d22';
const MAXP = 5000;

export class Renderer {
  constructor(canvas) {
    this.cv = canvas; this.g = canvas.getContext('2d');
    this.dpr = 1; this.s = 1; this.cx = 640; this.cy = 360; this.zoom = 1;
    this.camX = 640; this.camY = 360; this.camZ = 1; this.camTarget = null;
    this.time = 0; this.shake = 0; this.quality = 'high'; this.autoLow = false;
    this.terrLayer = null; this.terrKey = ''; this.trees = []; this.waterCells = []; this.lavaCells = [];
    // particles (struct of arrays)
    this.p = { n: 0, x: new Float32Array(MAXP), y: new Float32Array(MAXP), vx: new Float32Array(MAXP), vy: new Float32Array(MAXP), life: new Float32Array(MAXP), max: new Float32Array(MAXP), size: new Float32Array(MAXP), col: new Array(MAXP), g: new Float32Array(MAXP), kind: new Uint8Array(MAXP) };
    this.fx = []; // transient vector effects
    this.corpses = [];
    this.dying = [];
    this.texts = [];
    this.resize();
  }
  setQuality(q) { this.quality = q; this.terrKey = ''; }
  get q() { return this.autoLow ? 'low' : this.quality === 'auto' ? 'high' : this.quality; }
  resize() {
    const r = this.cv.getBoundingClientRect();
    const dprCap = this.q === 'low' ? 1 : 2;
    this.dpr = Math.min(dprCap, window.devicePixelRatio || 1);
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    this.cv.width = Math.round(this.w * this.dpr); this.cv.height = Math.round(this.h * this.dpr);
    this.s = Math.min(this.w / ARENA.W, this.h / ARENA.H);
    this.ox = (this.w - ARENA.W * this.s) / 2; this.oy = (this.h - ARENA.H * this.s) / 2;
    this.rect = r;
    this.terrKey = '';
  }
  toLogical(clientX, clientY) {
    const r = this.cv.getBoundingClientRect();
    return { x: (clientX - r.left - this.ox) / this.s, y: (clientY - r.top - this.oy) / this.s };
  }
  toScreen(x, y) { const r = this.cv.getBoundingClientRect(); return { x: r.left + this.ox + x * this.s, y: r.top + this.oy + y * this.s }; }
  // arena rect in CSS px relative to canvas
  arenaRect() { return { x: this.ox, y: this.oy, w: ARENA.W * this.s, h: ARENA.H * this.s }; }

  // dt: real seconds (camera, shake); gdt: game-time seconds (animations), so walk cycles match the battle pace
  begin(dt, gdt = dt) {
    this.time += gdt;
    const g = this.g;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#fff'; g.fillRect(0, 0, this.cv.width, this.cv.height);
    // camera (kill-cam)
    const tgt = this.camTarget;
    const tz = tgt ? tgt.z : 1, tx = tgt ? tgt.x : 640, ty = tgt ? tgt.y : 360;
    const k = Math.min(1, dt * 4);
    this.camZ += (tz - this.camZ) * k; this.camX += (tx - this.camX) * k; this.camY += (ty - this.camY) * k;
    let sx = 0, sy = 0;
    if (this.shake > 0 && prefs.shake && !prefs.reducedMotion) { sx = (Math.random() - 0.5) * this.shake; sy = (Math.random() - 0.5) * this.shake; this.shake = Math.max(0, this.shake - dt * 30); }
    const S = this.s * this.dpr * this.camZ;
    const cxp = (this.ox + ARENA.W * this.s / 2) * this.dpr, cyp = (this.oy + ARENA.H * this.s / 2) * this.dpr;
    g.setTransform(S, 0, 0, S, cxp - this.camX * S + sx * this.dpr, cyp - this.camY * S + sy * this.dpr);
    g.lineCap = 'round'; g.lineJoin = 'round';
  }

  background(hideHalf = -1) {
    const g = this.g;
    g.fillStyle = '#fff'; g.fillRect(0, 0, ARENA.W, ARENA.H);
    // faint team tint at the outer edges
    const gl = g.createLinearGradient(0, 0, 160, 0); gl.addColorStop(0, hexA(TEAM[0].main, 0.09)); gl.addColorStop(1, hexA(TEAM[0].main, 0));
    g.fillStyle = gl; g.fillRect(0, 0, 160, ARENA.H);
    const gr = g.createLinearGradient(ARENA.W, 0, ARENA.W - 160, 0); gr.addColorStop(0, hexA(TEAM[1].main, 0.09)); gr.addColorStop(1, hexA(TEAM[1].main, 0));
    g.fillStyle = gr; g.fillRect(ARENA.W - 160, 0, 160, ARENA.H);
    g.strokeStyle = '#eef0f4'; g.lineWidth = 2; g.strokeRect(1, 1, ARENA.W - 2, ARENA.H - 2);
    // centre line
    g.save(); g.setLineDash([10, 9]); g.strokeStyle = '#c9cdd6'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(640, 0); g.lineTo(640, ARENA.H); g.stroke(); g.restore();
  }

  // ---------- terrain ----------
  buildTerrainLayer(terr) {
    const k = Math.min(2, this.s * this.dpr * 1.0);
    const key = terr.navVersion + ':' + k.toFixed(2) + ':' + this.q;
    if (key === this.terrKey) return;
    this.terrKey = key;
    const W = Math.ceil(ARENA.W * k), H = Math.ceil(ARENA.H * k);
    if (!this.terrLayer || this.terrLayer.width !== W || this.terrLayer.height !== H) {
      this.terrLayer = document.createElement('canvas'); this.terrLayer.width = W; this.terrLayer.height = H;
    }
    const g = this.terrLayer.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
    g.setTransform(k, 0, 0, k, 0, 0);
    const cs = terr.cs, w = terr.w, h = terr.h, t = terr.t;
    this.trees = []; this.waterCells = []; this.lavaCells = [];
    const fills = { [T.WALL]: '#4a4f5c', [T.WATER]: '#bfe4ff', [T.LAVA]: '#ff7a33', [T.ASH]: '#d9d9dc' };
    for (let cy = 0; cy < h; cy++) for (let cx = 0; cx < w; cx++) {
      const v = t[cy * w + cx];
      if (v === T.EMPTY) continue;
      if (v === T.TREE) { this.trees.push([(cx + 0.5) * cs, (cy + 0.5) * cs, cy * w + cx]); continue; }
      g.fillStyle = fills[v]; g.fillRect(cx * cs - 0.3, cy * cs - 0.3, cs + 0.6, cs + 0.6);
      if (v === T.WATER) this.waterCells.push([(cx + 0.5) * cs, (cy + 0.5) * cs]);
      if (v === T.LAVA) this.lavaCells.push([(cx + 0.5) * cs, (cy + 0.5) * cs]);
      if (v === T.ASH && ((cx * 7 + cy * 13) % 3 === 0)) { g.fillStyle = '#b7b7bd'; g.fillRect(cx * cs + 2, cy * cs + 3, 2, 2); }
    }
    // outlines where types change (hand-drawn look)
    const edge = { [T.WALL]: INK, [T.WATER]: '#5bb2ec', [T.LAVA]: '#c2361c' };
    for (const v of [T.WALL, T.WATER, T.LAVA]) {
      g.strokeStyle = edge[v]; g.lineWidth = v === T.WALL ? 2.6 : 1.8; g.beginPath();
      for (let cy = 0; cy < h; cy++) for (let cx = 0; cx < w; cx++) {
        if (t[cy * w + cx] !== v) continue;
        const x = cx * cs, y = cy * cs;
        if (cy === 0 || t[(cy - 1) * w + cx] !== v) { g.moveTo(x, y); g.lineTo(x + cs, y); }
        if (cy === h - 1 || t[(cy + 1) * w + cx] !== v) { g.moveTo(x, y + cs); g.lineTo(x + cs, y + cs); }
        if (cx === 0 || t[cy * w + cx - 1] !== v) { g.moveTo(x, y); g.lineTo(x, y + cs); }
        if (cx === w - 1 || t[cy * w + cx + 1] !== v) { g.moveTo(x + cs, y); g.lineTo(x + cs, y + cs); }
      }
      g.stroke();
    }
    // wall top highlight
    g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 1; g.beginPath();
    for (let cy = 1; cy < h; cy++) for (let cx = 0; cx < w; cx++) if (t[cy * w + cx] === T.WALL && t[(cy - 1) * w + cx] !== T.WALL) { g.moveTo(cx * cs + 1, cy * cs + 2.5); g.lineTo(cx * cs + cs - 1, cy * cs + 2.5); }
    g.stroke();
  }

  drawTerrain(terr, opts = {}) {
    this.buildTerrainLayer(terr);
    const g = this.g;
    g.drawImage(this.terrLayer, 0, 0, ARENA.W, ARENA.H);
    const tm = this.time;
    const hq = this.q !== 'low';
    // water ripples
    if (hq) {
      g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1.2; g.beginPath();
      for (let k = 0; k < this.waterCells.length; k += 4) {
        const [x, y] = this.waterCells[k];
        const ph = (tm * 1.3 + x * 0.05 + y * 0.03) % 3;
        if (ph > 1.6) continue;
        const ox = Math.sin(tm + y * 0.1) * 2;
        g.moveTo(x - 3 + ox, y); g.quadraticCurveTo(x + ox, y - 1.8, x + 3 + ox, y);
      }
      g.stroke();
      // lava bubbles + glow
      for (let k = 0; k < this.lavaCells.length; k += 3) {
        const [x, y] = this.lavaCells[k];
        const ph = (tm * 0.9 + (x * 13 + y * 7) % 10 * 0.31) % 2.2;
        if (ph < 0.7) { g.fillStyle = 'rgba(255,214,102,' + (0.8 - ph) + ')'; g.beginPath(); g.arc(x + Math.sin(x) * 2, y, 1 + ph * 2.5, 0, 6.28); g.fill(); }
      }
    }
    // trees (sway; burning)
    const burn = terr.burn;
    for (const [x, y, idx] of this.trees) {
      if (terr.t[idx] !== T.TREE) continue;
      const sway = hq ? Math.sin(tm * 1.6 + x * 0.07 + y * 0.05) * 0.9 : 0;
      const burning = burn[idx] > 0;
      g.fillStyle = '#7a5230'; g.fillRect(x - 1, y, 2, 4);
      g.fillStyle = burning ? '#a85a2a' : ((idx % 3) ? '#5aa35a' : '#4b934f');
      g.strokeStyle = '#2f6b35'; g.lineWidth = 1.4;
      g.beginPath(); g.arc(x + sway, y - 1, 5.6, 0, 6.28); g.fill(); g.stroke();
      if (burning) {
        g.fillStyle = 'rgba(255,140,30,' + (0.5 + 0.3 * Math.sin(tm * 20 + idx)) + ')';
        g.beginPath(); g.arc(x + sway, y - 3, 4, 0, 6.28); g.fill();
        if (Math.random() < 0.3) this.particle(x + (Math.random() - 0.5) * 6, y - 4, (Math.random() - 0.5) * 8, -18 - Math.random() * 14, 0.7, 2, '#ff9b2f', -4, 1);
      }
    }
    // mines
    for (const m of terr.mines) {
      const visible = m.revealed || opts.showMines === -2 || opts.showMines === m.team;
      if (!visible) continue;
      const a = m.revealed ? 1 : opts.faint ? 0.25 : 0.7;
      g.globalAlpha = a;
      g.fillStyle = '#555b66'; g.strokeStyle = INK; g.lineWidth = 1.4;
      g.beginPath(); g.arc(m.x, m.y, 4, 0, 6.28); g.fill(); g.stroke();
      g.fillStyle = m.triggered ? (Math.floor(tm * 16) % 2 ? '#ff2d2d' : '#fff') : TEAM[m.team].main;
      g.beginPath(); g.arc(m.x, m.y, 1.6, 0, 6.28); g.fill();
      g.globalAlpha = 1;
    }
  }

  drawFlag(x, y, team, mode, extra = {}) {
    const g = this.g, col = TEAM[team];
    const tm = this.time + team * 1.7;
    if (mode !== 'carried') {
      g.fillStyle = hexA(col.main, 0.15); g.strokeStyle = col.main; g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, 10, 0, 6.28); g.fill(); g.stroke();
    }
    const px = x, py = mode === 'carried' ? y - 14 : y;
    g.strokeStyle = INK; g.lineWidth = 2.2; g.beginPath(); g.moveTo(px, py); g.lineTo(px, py - 22); g.stroke();
    g.fillStyle = col.main; g.beginPath(); g.moveTo(px, py - 22);
    const fw = 16, fh = 10;
    for (let k = 0; k <= 8; k++) { const fx = px + fw * k / 8; g.lineTo(fx, py - 22 + Math.sin(tm * 6 + k * 0.8) * 1.6 * k / 8); }
    for (let k = 8; k >= 0; k--) { const fx = px + fw * k / 8; g.lineTo(fx, py - 22 + fh + Math.sin(tm * 6 + k * 0.8) * 1.6 * k / 8); }
    g.closePath(); g.fill(); g.strokeStyle = INK; g.lineWidth = 1.6; g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(px + 7, py - 17 + Math.sin(tm * 6 + 3.5) * 0.8, 2.2, 0, 6.28); g.fill();
    if (mode === 'dropped' && extra.frac !== undefined) {
      g.strokeStyle = col.main; g.lineWidth = 2.5; g.beginPath(); g.arc(x, y, 14, -Math.PI / 2, -Math.PI / 2 + 6.283 * extra.frac); g.stroke();
    }
  }

  // ---------- units ----------
  drawUnitSprite(type, team, x, y, frame, flip, scale = 1, alpha = 1, rot = 0) {
    const g = this.g, spr = getSprite(type, team, frame, flip);
    const size = 22 * scale;
    if (alpha !== 1) g.globalAlpha = alpha;
    if (rot) { g.save(); g.translate(x, y - size * 0.35); g.rotate(rot); g.drawImage(spr, -size / 2, -size * 0.55, size, size); g.restore(); }
    else g.drawImage(spr, x - size / 2, y - size * 0.92, size, size);
    if (alpha !== 1) g.globalAlpha = 1;
  }

  drawBattle(sim, alpha, opts = {}) {
    const g = this.g, U = sim.units, tm = this.time;
    this.background();
    this.drawTerrain(sim.terrain, { showMines: sim.rules.minesVisible ? -2 : -1 });
    // zones
    if (sim.rules.stances && opts.stanceVisible !== false) {
      for (let team = 0; team < 2; team++) {
        const st = sim.stance[team].stance, f = sim.flags[team];
        if (st === ST.DEFENCE) { g.save(); g.setLineDash([6, 6]); g.strokeStyle = hexA(TEAM[team].main, 0.45); g.lineWidth = 2; g.beginPath(); g.arc(f.baseX, f.baseY, STANCE.defence.zone, 0, 6.28); g.stroke(); g.restore(); }
        if (st === ST.REGROUP) {
          const pulse = 0.12 + 0.05 * Math.sin(tm * 4);
          g.fillStyle = 'rgba(64,190,110,' + pulse + ')'; g.strokeStyle = 'rgba(52,168,92,0.7)'; g.lineWidth = 2.5;
          g.beginPath(); g.arc(f.x, f.y, STANCE.regroup.zone, 0, 6.28); g.fill(); g.stroke();
        }
      }
    }
    // corpses
    g.lineWidth = 1.6;
    for (const c of this.corpses) {
      g.strokeStyle = hexA(TEAM[c.team].main, 0.35);
      g.beginPath(); g.moveTo(c.x - 3, c.y - 3); g.lineTo(c.x + 3, c.y + 3); g.moveTo(c.x + 3, c.y - 3); g.lineTo(c.x - 3, c.y + 3); g.stroke();
    }
    // flags at base/dropped
    for (const f of sim.flags) if (f.state !== 'carried') this.drawFlag(f.x, f.y, f.team, f.state, { frac: f.state === 'dropped' ? f.dropT / (sim.rules.flagDrop || FLAG.dropReturn) : undefined });
    // stance auras & escort rings (ground layer)
    const auras = sim.rules.stances && opts.stanceVisible !== false && this.q !== 'low';
    const n = U.count;
    const order = this._order || (this._order = []);
    order.length = 0;
    for (let i = 0; i < n; i++) if (U.alive[i]) order.push(i);
    order.sort((a, b) => U.y[a] - U.y[b]);
    const ix = this._ix || (this._ix = new Float32Array(0));
    for (const i of order) {
      const x = U.px[i] + (U.x[i] - U.px[i]) * alpha, y = U.py[i] + (U.y[i] - U.py[i]) * alpha;
      const col = TEAM[U.team[i]].main;
      if (auras) {
        const st = U.stance[i];
        if (st === ST.ATTACK) {
          g.strokeStyle = hexA(col, 0.28); g.lineWidth = 1.6; const fx = U.fx[i], fy = U.fy[i];
          g.beginPath(); g.moveTo(x - fx * 6 - fy * 4, y + 2 - fy * 6 + fx * 4 * 0.5); g.lineTo(x - fx * 2, y + 2 - fy * 2); g.lineTo(x - fx * 6 + fy * 4, y + 2 - fy * 6 - fx * 4 * 0.5); g.stroke();
        } else if (st === ST.DEFENCE) {
          g.fillStyle = hexA(col, 0.14); g.beginPath(); g.moveTo(x - 6, y - 1); g.lineTo(x + 6, y - 1); g.lineTo(x + 5, y + 3); g.lineTo(x, y + 6); g.lineTo(x - 5, y + 3); g.closePath(); g.fill();
        } else if (st === ST.HOLD) {
          g.strokeStyle = hexA(col, 0.32); g.lineWidth = 1.4; g.strokeRect(x - 4.5, y - 1, 9, 5);
        } else if (st === ST.REGROUP) {
          const pz = 0.25 + 0.2 * Math.sin(tm * 6 + i);
          g.strokeStyle = 'rgba(40,180,90,' + pz + ')'; g.lineWidth = 1.6;
          g.beginPath(); g.moveTo(x - 3, y + 3); g.lineTo(x + 3, y + 3); g.moveTo(x, y); g.lineTo(x, y + 6); g.stroke();
        }
      }
      if (U.obj[i] === OBJ.ESCORT) { g.strokeStyle = hexA(col, 0.6); g.lineWidth = 1; g.beginPath(); g.ellipse(x, y + 1, 7, 3, 0, 0, 6.28); g.stroke(); }
    }
    // carrier route + trail
    for (const f of sim.flags) {
      if (f.state !== 'carried') continue;
      const c = f.carrier, ct = U.team[c];
      const x = U.x[c], y = U.y[c];
      g.save(); g.setLineDash([4, 6]); g.strokeStyle = hexA(TEAM[ct].main, 0.7); g.lineWidth = 1.6;
      g.beginPath(); g.moveTo(x, y); g.lineTo(ct === 0 ? 630 : 650, y); g.stroke(); g.restore();
      if (Math.random() < 0.7) this.particle(x, y - 6, 0, 0, 0.6, 3.5, hexA(TEAM[ct].main, 0.6), 0, 2);
    }
    // projectiles: shadows first
    for (const p of sim.projectiles) {
      const f = Math.min(1, p.t / p.dur);
      const x = p.x0 + (p.x1 - p.x0) * f, y = p.y0 + 6 + (p.y1 - p.y0) * f;
      if (p.kind === 'grenade') { g.fillStyle = 'rgba(0,0,0,0.15)'; g.beginPath(); g.ellipse(x, y, 3, 1.4, 0, 0, 6.28); g.fill(); }
    }
    // units
    const showHB = opts.healthBars !== false && prefs.healthBars;
    for (const i of order) {
      const x = U.px[i] + (U.x[i] - U.px[i]) * alpha, y = U.py[i] + (U.y[i] - U.py[i]) * alpha;
      const ty = U.type[i], team = U.team[i];
      const sp = Math.hypot(U.vx[i], U.vy[i]);
      let frame;
      if (U.atkAnim[i] > 0 || (ty === 4 && U.firing[i])) frame = 6 + ((U.atkAnim[i] > 0.1 || U.firing[i]) ? 0 : 1);
      else if (sp > 8) {
        const sq = U.squad[i] >= 0 ? sim.squads[U.squad[i]] : null;
        const phase = sq ? sq.phase + tm * 2.2 : tm * (sp * 0.05) + U.id[i] * 0.37;
        frame = 2 + (Math.floor(phase * 4) & 3);
      } else frame = (Math.floor(tm * 1.6 + U.id[i] * 0.3) & 1);
      const flip = U.fx[i] < 0;
      let scale = ty === 2 ? 1.08 : ty === 3 ? 0.95 : 1;
      let yy = y;
      if (U.vaultT[i] > 0) yy -= Math.sin((U.vaultT[i] / 0.35) * Math.PI) * 10;
      if (U.obj[i] === OBJ.FLEE) yy += 1;
      // burning glow
      if (U.burnT[i] > 0) { g.fillStyle = 'rgba(255,140,30,0.35)'; g.beginPath(); g.arc(x, yy - 8, 9, 0, 6.28); g.fill(); if (Math.random() < 0.25) this.particle(x + (Math.random() - 0.5) * 6, yy - 10, (Math.random() - 0.5) * 6, -20, 0.5, 1.6, '#ff8a1f', -6, 1); }
      if (U.carrying[i]) { g.fillStyle = hexA(TEAM[team].main, 0.25 + 0.15 * Math.sin(tm * 8)); g.beginPath(); g.arc(x, yy - 8, 11, 0, 6.28); g.fill(); }
      this.drawUnitSprite(ty, team, x, yy, frame, flip, scale);
      if (U.hitFlash[i] > 0) { g.fillStyle = 'rgba(255,255,255,0.55)'; g.beginPath(); g.arc(x, yy - 9, 7, 0, 6.28); g.fill(); }
      // centurion & standard
      if (U.squad[i] >= 0) {
        const sq = sim.squads[U.squad[i]];
        if (sq && sq.leader === i) {
          g.fillStyle = '#d7263d'; g.beginPath(); g.ellipse(x + (flip ? 1 : -1), yy - 23, 4, 4.5, 0, 0, 6.28); g.fill(); g.strokeStyle = INK; g.lineWidth = 1; g.stroke();
          if (sq.standard) {
            const bx = x + (flip ? 6 : -6);
            g.strokeStyle = '#7a5230'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(bx, yy - 2); g.lineTo(bx, yy - 30); g.stroke();
            g.fillStyle = TEAM[team].main; g.fillRect(bx - 4, yy - 30, 8, 6); g.fillStyle = '#e9c46a'; g.fillRect(bx - 1, yy - 28, 2, 2);
          }
        }
      }
      if (U.carrying[i]) this.drawFlag(x, yy - 8, 1 - team, 'carried');
      if (U.obj[i] === OBJ.FLEE) { g.fillStyle = '#6ec6ff'; g.beginPath(); g.moveTo(x + 6, yy - 20); g.quadraticCurveTo(x + 9, yy - 15, x + 6, yy - 14); g.quadraticCurveTo(x + 3, yy - 15, x + 6, yy - 20); g.fill(); if (Math.random() < 0.08) this.particle(x, yy, -U.vx[i] * 0.1, -2, 0.4, 2.2, 'rgba(160,140,120,0.4)', 0, 2); }
      if (U.staggerT[i] > 0) { g.fillStyle = '#ffcc00'; for (let s = 0; s < 3; s++) { const a = tm * 8 + s * 2.1; g.fillRect(x + Math.cos(a) * 5 - 1, yy - 22 + Math.sin(a) * 1.5, 2, 2); } }
      if (showHB && U.hp[i] < U.maxHp[i] - 0.5) {
        const f = Math.max(0, U.hp[i] / U.maxHp[i]);
        g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x - 6, yy - 25, 12, 2.4);
        g.fillStyle = f > 0.5 ? '#41c06d' : f > 0.25 ? '#f2b400' : '#e5483d'; g.fillRect(x - 6, yy - 25, 12 * f, 2.4);
      }
      // flame stream
      if (ty === 4 && U.firing[i] && this.q !== 'low') {
        const ax = U.aimX[i], ay = U.aimY[i];
        for (let s = 0; s < 2; s++) {
          const spd = 90 + Math.random() * 60, ang = Math.atan2(ay, ax) + (Math.random() - 0.5) * 0.7;
          this.particle(x + ax * 10, yy - 8 + ay * 10, Math.cos(ang) * spd, Math.sin(ang) * spd, 0.5, 3 + Math.random() * 2, Math.random() < 0.5 ? '#ffb02e' : '#ff6a1a', 0, 3);
        }
      }
      // dust and splash
      if (sp > 60 && Math.random() < 0.04 && this.q === 'high') this.particle(x, y, -U.vx[i] * 0.1, -3, 0.4, 2.5, 'rgba(170,160,150,0.35)', 0, 2);
      if (U.inWater[i] && sp > 10 && Math.random() < 0.06) this.fx.push({ k: 'ripple', x, y, t: 0, d: 0.6 });
    }
    // dying units (spin + fade)
    for (let k = this.dying.length - 1; k >= 0; k--) {
      const d = this.dying[k];
      const f = d.t / 0.5;
      this.drawUnitSprite(d.type, d.team, d.x, d.y, 0, d.flip, 1 - f * 0.3, 1 - f, f * 2.5 * (d.flip ? -1 : 1));
    }
    // projectiles
    for (const p of sim.projectiles) {
      const f = Math.min(1, p.t / p.dur);
      const x = p.x0 + (p.x1 - p.x0) * f, y = p.y0 + (p.y1 - p.y0) * f;
      const H = p.kind === 'grenade' ? 45 : 26;
      const hgt = 4 * H * f * (1 - f);
      if (p.kind === 'grenade') { g.fillStyle = '#3d4a2a'; g.strokeStyle = INK; g.lineWidth = 1; g.beginPath(); g.arc(x, y - hgt, 2.4, 0, 6.28); g.fill(); g.stroke(); }
      else {
        const f2 = Math.max(0, f - 0.06), x2 = p.x0 + (p.x1 - p.x0) * f2, y2 = p.y0 + (p.y1 - p.y0) * f2 - 4 * H * f2 * (1 - f2);
        g.strokeStyle = 'rgba(90,70,40,0.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x2 - (x - x2) * 2, y2 - (y - hgt - y2) * 2); g.lineTo(x, y - hgt); g.stroke();
        g.strokeStyle = '#5a4630'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(x2, y2); g.lineTo(x, y - hgt); g.stroke();
      }
    }
    this.drawFx();
  }

  drawFx() {
    const g = this.g;
    for (const e of this.fx) {
      const f = e.t / e.d;
      switch (e.k) {
        case 'tracer': g.strokeStyle = e.col; g.globalAlpha = 1 - f; g.lineWidth = e.w; g.beginPath(); g.moveTo(e.x1, e.y1); g.lineTo(e.x2, e.y2); g.stroke(); g.globalAlpha = 1; break;
        case 'hitmark': g.strokeStyle = 'rgba(255,40,40,' + (1 - f) + ')'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(e.x - 4, e.y - 4); g.lineTo(e.x + 4, e.y + 4); g.moveTo(e.x + 4, e.y - 4); g.lineTo(e.x - 4, e.y + 4); g.stroke(); break;
        case 'ring': g.strokeStyle = e.col.replace('A', String(1 - f)); g.lineWidth = e.w * (1 - f) + 0.5; g.beginPath(); g.arc(e.x, e.y, e.r * (0.25 + 0.75 * f), 0, 6.28); g.stroke(); break;
        case 'flash': g.fillStyle = 'rgba(255,220,120,' + (0.7 * (1 - f)) + ')'; g.beginPath(); g.arc(e.x, e.y, e.r * (0.5 + f * 0.5), 0, 6.28); g.fill(); break;
        case 'slash': g.strokeStyle = 'rgba(255,255,255,' + (1 - f) + ')'; g.lineWidth = 2.4; g.beginPath(); g.arc(e.x, e.y, 7, e.a - 1 + f, e.a + f); g.stroke(); g.strokeStyle = 'rgba(28,29,34,' + (0.5 * (1 - f)) + ')'; g.lineWidth = 1; g.stroke(); break;
        case 'ripple': g.strokeStyle = 'rgba(90,170,230,' + (0.8 * (1 - f)) + ')'; g.lineWidth = 1; g.beginPath(); g.ellipse(e.x, e.y + 1, 3 + f * 9, 1.5 + f * 4, 0, 0, 6.28); g.stroke(); break;
        case 'poof': g.fillStyle = 'rgba(200,200,205,' + (0.7 * (1 - f)) + ')'; for (let s = 0; s < 5; s++) { const a = s * 1.25; g.beginPath(); g.arc(e.x + Math.cos(a) * f * 8, e.y - 6 + Math.sin(a) * f * 6, 3.5 * (1 - f) + 1, 0, 6.28); g.fill(); } break;
        case 'text': g.font = '800 ' + (e.size || 9) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.fillStyle = e.col; g.globalAlpha = 1 - f; g.fillText(e.text, e.x, e.y - f * 14); g.globalAlpha = 1; break;
        case 'beep': g.strokeStyle = 'rgba(255,30,30,' + (1 - f) + ')'; g.lineWidth = 2; g.beginPath(); g.arc(e.x, e.y, 6 + f * 12, 0, 6.28); g.stroke(); break;
        case 'vault': g.strokeStyle = 'rgba(28,29,34,' + (0.4 * (1 - f)) + ')'; g.setLineDash([2, 3]); g.lineWidth = 1; g.beginPath(); g.moveTo(e.x, e.y); g.quadraticCurveTo((e.x + e.x2) / 2, (e.y + e.y2) / 2 - 16, e.x2, e.y2); g.stroke(); g.setLineDash([]); break;
      }
    }
    // particles
    const P = this.p;
    for (let i = 0; i < P.n; i++) {
      const f = P.life[i] / P.max[i];
      g.globalAlpha = Math.max(0, 1 - f);
      g.fillStyle = P.col[i];
      const s = P.size[i] * (P.kind[i] === 3 ? (0.6 + f) : 1);
      if (P.kind[i] === 4) g.fillRect(P.x[i] - s / 2, P.y[i] - s / 2, s, s);
      else { g.beginPath(); g.arc(P.x[i], P.y[i], s, 0, 6.28); g.fill(); }
    }
    g.globalAlpha = 1;
  }

  particle(x, y, vx, vy, life, size, col, grav = 0, kind = 0) {
    const P = this.p;
    const cap = this.q === 'low' ? 600 : this.q === 'medium' ? 2000 : MAXP;
    const dens = prefs.particles ?? 1;
    if (P.n >= cap || (dens < 1 && Math.random() > dens)) return;
    const i = P.n++;
    P.x[i] = x; P.y[i] = y; P.vx[i] = vx; P.vy[i] = vy; P.life[i] = 0; P.max[i] = life; P.size[i] = size; P.col[i] = col; P.g[i] = grav; P.kind[i] = kind;
  }

  update(dt) {
    const P = this.p;
    for (let i = 0; i < P.n; i++) {
      P.life[i] += dt;
      if (P.life[i] >= P.max[i]) {
        const j = --P.n;
        P.x[i] = P.x[j]; P.y[i] = P.y[j]; P.vx[i] = P.vx[j]; P.vy[i] = P.vy[j]; P.life[i] = P.life[j]; P.max[i] = P.max[j]; P.size[i] = P.size[j]; P.col[i] = P.col[j]; P.g[i] = P.g[j]; P.kind[i] = P.kind[j];
        i--; continue;
      }
      P.vy[i] += P.g[i] * dt * 10;
      P.vx[i] *= 1 - dt * 1.5; P.vy[i] *= 1 - dt * 1.5;
      P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt;
    }
    for (let k = this.fx.length - 1; k >= 0; k--) { const e = this.fx[k]; e.t += dt; if (e.t >= e.d) { this.fx[k] = this.fx[this.fx.length - 1]; this.fx.pop(); } }
    for (let k = this.dying.length - 1; k >= 0; k--) {
      const d = this.dying[k]; d.t += dt;
      if (d.t >= 0.5) {
        this.dying.splice(k, 1);
        if (d.lava) this.fx.push({ k: 'poof', x: d.x, y: d.y, t: 0, d: 0.5 });
        else { this.corpses.push({ x: d.x, y: d.y - 2, team: d.team }); if (this.corpses.length > 260) this.corpses.shift(); }
      }
    }
  }

  // Turn simulation events into visual effects. Returns nothing; audio handles its own copy.
  consume(ev) {
    switch (ev.t) {
      case 'shot': {
        if (ev.k === 'sniper') {
          this.fx.push({ k: 'tracer', x1: ev.x1, y1: ev.y1, x2: ev.x2, y2: ev.y2, col: 'rgba(255,60,60,0.9)', w: 1.6, t: 0, d: 0.28 });
          this.fx.push({ k: 'tracer', x1: ev.x1, y1: ev.y1, x2: ev.x2, y2: ev.y2, col: '#ffffff', w: 0.6, t: 0, d: 0.18 });
          if (ev.hit) this.fx.push({ k: 'hitmark', x: ev.x2, y: ev.y2, t: 0, d: 0.35 });
        } else this.fx.push({ k: 'tracer', x1: ev.x1, y1: ev.y1, x2: ev.x2, y2: ev.y2, col: ev.k === 'pistol' ? 'rgba(90,90,90,0.7)' : 'rgba(230,170,40,0.85)', w: 0.9, t: 0, d: 0.08 });
        break;
      }
      case 'slash': this.fx.push({ k: 'slash', x: ev.x, y: ev.y, a: Math.random() * 6, t: 0, d: 0.16 }); break;
      case 'explode': {
        this.fx.push({ k: 'flash', x: ev.x, y: ev.y, r: ev.r * 0.6, t: 0, d: 0.18 });
        this.fx.push({ k: 'ring', x: ev.x, y: ev.y, r: ev.r, col: 'rgba(28,29,34,A)', w: 3, t: 0, d: 0.4 });
        const nP = this.q === 'low' ? 6 : ev.small ? 10 : 22;
        for (let s = 0; s < nP; s++) {
          const a = Math.random() * 6.28, sp = 40 + Math.random() * 120;
          this.particle(ev.x, ev.y, Math.cos(a) * sp, Math.sin(a) * sp - 30, 0.5 + Math.random() * 0.4, 1.4 + Math.random() * 1.6, Math.random() < 0.5 ? '#5a5f6b' : '#8a6d4a', 9, 4);
          if (s % 2) this.particle(ev.x, ev.y, Math.cos(a) * sp * 0.4, Math.sin(a) * sp * 0.4, 0.6, 4 + Math.random() * 3, 'rgba(200,200,205,0.6)', -1, 3);
        }
        this.shake = Math.min(14, this.shake + (ev.small ? 3 : ev.mine ? 7 : 5));
        break;
      }
      case 'death': this.dying.push({ x: ev.x, y: ev.y, type: ev.type, team: ev.team, flip: ev.fx < 0, t: 0, lava: ev.lava }); break;
      case 'dmg': this.fx.push({ k: 'text', x: ev.x + (Math.random() - 0.5) * 6, y: ev.y, text: String(ev.v), col: '#e5483d', size: 8, t: 0, d: 0.7 }); break;
      case 'dodge': this.fx.push({ k: 'text', x: ev.x, y: ev.y - 14, text: 'dodge', col: '#6b6f7a', size: 7, t: 0, d: 0.6 }); break;
      case 'block': this.particle(ev.x, ev.y - 8, (Math.random() - 0.5) * 30, -20, 0.25, 1.4, '#ffe08a', 4, 4); break;
      case 'heal': this.particle(ev.x + (Math.random() - 0.5) * 8, ev.y - 10, 0, -18, 0.8, 2, '#3fd17c', 0, 4); break;
      case 'mineClick': this.fx.push({ k: 'beep', x: ev.x, y: ev.y, t: 0, d: 0.3 }); break;
      case 'steam': for (let s = 0; s < 4; s++) this.particle(ev.x, ev.y - 8, (Math.random() - 0.5) * 20, -20, 0.6, 3, 'rgba(230,240,250,0.8)', -2, 3); break;
      case 'arrowMiss': this.particle(ev.x, ev.y, 0, 0, 0.6, 1.2, '#7a5230', 0, 4); break;
      case 'vault': this.fx.push({ k: 'vault', x: ev.x, y: ev.y, x2: ev.x2, y2: ev.y2, t: 0, d: 0.5 }); break;
      case 'treeDown': this.fx.push({ k: 'poof', x: ev.x, y: ev.y, t: 0, d: 0.6 }); break;
      case 'flagPickup': case 'flagReturn': this.fx.push({ k: 'ring', x: ev.x, y: ev.y, r: 30, col: 'rgba(255,200,40,A)', w: 3, t: 0, d: 0.6 }); break;
      case 'capture': for (let s = 0; s < 40; s++) { const a = Math.random() * 6.28, sp = 60 + Math.random() * 140; this.particle(ev.x, ev.y, Math.cos(a) * sp, Math.sin(a) * sp, 1.2, 2.5, ['#ffd23f', '#2f6fe4', '#e2463b', '#41c06d'][s % 4], 6, 4); } break;
    }
  }

  // ---------- build view ----------
  drawBuild(session, opts) {
    const g = this.g, tm = this.time;
    this.background();
    this.drawTerrain(session.terrain, { showMines: opts.active });
    for (let p = 0; p < 2; p++) {
      if (opts.hide && opts.hide[p]) continue;
      const P = session.p[p];
      if (P.flag) this.drawFlag(P.flag.x, P.flag.y, p, 'base');
      const sel = new Set(P.selection);
      for (let k = 0; k < P.units.length; k++) {
        const u = P.units[k];
        const tid = TYPE_IDX[u.type];
        const pop = u.born ? Math.min(1, (tm - u.born) / 0.25) : 1;
        if (!u.born) u.born = tm;
        const sc = pop < 1 ? 0.6 + 0.6 * Math.sin(pop * Math.PI * 0.75) : 1;
        this.drawUnitSprite(tid, p, u.x, u.y, (Math.floor(tm * 1.5 + k * 0.37) & 1), p === 1, sc);
        if (sel.has(k)) { g.strokeStyle = '#ffb400'; g.lineWidth = 1.5; g.beginPath(); g.arc(u.x, u.y - 8, 9, 0, 6.28); g.stroke(); }
      }
      // previews & selection rectangle
      const s = P.stroke;
      if (s && s.preview) {
        g.globalAlpha = 0.4;
        for (const [x, y] of s.preview) this.drawUnitSprite(TYPE_IDX[P.tool.type], p, x, y, 0, p === 1, 0.9);
        g.globalAlpha = 1;
      }
      if (s && s.kind === 'rect') { g.save(); g.setLineDash([5, 4]); g.strokeStyle = '#ffb400'; g.lineWidth = 1.5; g.strokeRect(s.sx, s.sy, s.x - s.sx, s.y - s.sy); g.restore(); }
      const bb = session.selectionBox(p);
      if (bb && p === opts.active) { g.save(); g.setLineDash([3, 3]); g.strokeStyle = '#ffb400'; g.lineWidth = 1; g.strokeRect(bb.x0 - 10, bb.y0 - 20, bb.x1 - bb.x0 + 20, bb.y1 - bb.y0 + 26); g.restore(); }
    }
    // hidden halves are blanked on the canvas too (the DOM curtain sits on top)
    if (opts.hide) for (let p = 0; p < 2; p++) if (opts.hide[p]) { g.fillStyle = '#fff'; g.fillRect(p === 0 ? 0 : 640, 0, 640, ARENA.H); }
    // seal warning glow
    if (opts.sealed) { g.strokeStyle = 'rgba(229,72,61,' + (0.4 + 0.3 * Math.sin(tm * 6)) + ')'; g.lineWidth = 4; const f = session.p[opts.active].flag; if (f) { g.beginPath(); g.arc(f.x, f.y, 26, 0, 6.28); g.stroke(); } }
    // brush cursors (finger-follow rings / mouse cursor)
    for (const c of opts.cursors || []) {
      const P = session.p[c.owner];
      const tool = P.tool;
      const r = tool.kind === 'terrain' ? P.brush : tool.kind === 'unit' ? (P.mode === 'scatter' ? P.brush : 7) : tool.kind === 'flag' ? 12 : 6;
      const shake = c.bad ? Math.sin(tm * 60) * 3 : 0;
      const x = c.x + shake, y = c.y;
      g.strokeStyle = c.bad ? '#e5483d' : TEAM[c.owner].main; g.lineWidth = 2;
      g.fillStyle = c.bad ? 'rgba(229,72,61,0.12)' : hexA(TEAM[c.owner].main, 0.08);
      g.beginPath(); g.arc(x, y, r, 0, 6.28); g.fill(); g.stroke();
      if (!c.bad) {
        g.globalAlpha = 0.45;
        if (tool.kind === 'unit') this.drawUnitSprite(TYPE_IDX[tool.type], c.owner, x, y + 8, 0, c.owner === 1, 0.9);
        if (tool.kind === 'flag') this.drawFlag(x, y + 6, c.owner, 'base');
        g.globalAlpha = 1;
      } else {
        g.strokeStyle = '#e5483d'; g.lineWidth = 2.4; g.beginPath(); g.moveTo(x - 5, y - 5); g.lineTo(x + 5, y + 5); g.moveTo(x + 5, y - 5); g.lineTo(x - 5, y + 5); g.stroke();
      }
      if (c.touch && c.fy !== undefined) { g.strokeStyle = 'rgba(28,29,34,0.25)'; g.lineWidth = 1; g.beginPath(); g.moveTo(c.fx, c.fy); g.lineTo(x, y + r); g.stroke(); g.fillStyle = 'rgba(28,29,34,0.15)'; g.beginPath(); g.arc(c.fx, c.fy, 3, 0, 6.28); g.fill(); }
    }
    this.drawFx();
  }
}

export const TYPE_IDX = { gunner: 0, sniper: 1, roman: 2, ninja: 3, flame: 4, grenadier: 5, archer: 6 };

export function hexA(hex, a) {
  if (hex.startsWith('rgba')) return hex;
  const n = parseInt(hex.slice(1), 16);
  return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')';
}
