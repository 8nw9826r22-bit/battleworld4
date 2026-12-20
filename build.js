// Build phase model: placements, terrain painting, flag, draw modes, selection, undo/redo, validation.
// Nothing here is persisted; it lives only for the current match.
import { ARENA, UNITS, TYPES, HARD_CAP } from './balance.js';
import { Terrain, T, TERRAIN_NAMES } from './terrain.js';
import { NavGrid } from './pathing.js';
import { RNG } from './rng.js';

export const DRAW_MODES = ['scatter', 'line', 'block', 'column', 'ring'];
export const TERRAIN_TOOLS = ['wall', 'water', 'lava', 'mine', 'tree', 'eraser'];

export class BuildSession {
  constructor(rules) {
    this.rules = rules;
    this.terrain = new Terrain();
    this.rng = new RNG((Math.random() * 1e9) | 0);
    this.p = [0, 1].map(() => ({
      units: [], flag: null, stance: 'attack', history: [], future: [], locked: false,
      tool: { kind: 'unit', type: this.firstAllowedType() }, brush: 22, density: 0.5, mode: 'scatter', symmetry: false,
      selection: [], stroke: null, preview: null, strokeSeq: 1 + (Math.random() * 1000 | 0),
    }));
    this.version = 0;
  }
  firstAllowedType() { for (const t of TYPES) if (this.limitFor(0, t) !== 0) return t; return 'gunner'; }
  // ---------- limits ----------
  limitFor(p, type) {
    const r = this.rules;
    if (r.limitMode === 'points') return HARD_CAP;
    const v = r.limits[type];
    return v < 0 ? HARD_CAP : Math.min(HARD_CAP, v);
  }
  pointsBudget(p) { return Math.round(this.rules.pointsBudget * (this.rules.handicapPlayer === p ? this.rules.handicap : 1)); }
  pointsUsed(p) { let s = 0; for (const u of this.p[p].units) s += UNITS[u.type].cost; return s; }
  countType(p, type) { let n = 0; for (const u of this.p[p].units) if (u.type === type) n++; return n; }
  remaining(p, type) {
    const lim = this.limitFor(p, type);
    let rem = lim - this.countType(p, type);
    if (this.rules.limitMode === 'points') rem = Math.min(rem, Math.floor((this.pointsBudget(p) - this.pointsUsed(p)) / UNITS[type].cost));
    return Math.max(0, rem);
  }
  unlimited(type) { return this.rules.limitMode !== 'points' && this.rules.limits[type] < 0; }
  terrainLimit(kind) { if (!this.rules.terrainOn) return 0; const v = this.rules.terrainLimits[kind]; return v < 0 ? Infinity : v; }
  terrainUsed(p, kind) {
    if (kind === 'mine') return this.terrain.mines.filter(m => m.team === p).length;
    return this.terrain.count(TERRAIN_NAMES[kind], p);
  }
  terrainRemaining(p, kind) { return Math.max(0, this.terrainLimit(kind) - this.terrainUsed(p, kind)); }

  // ---------- history ----------
  snapshot(p) {
    const P = this.p[p];
    P.history.push({ units: P.units.map(u => ({ ...u })), flag: P.flag ? { ...P.flag } : null, terr: this.terrain.snapshotHalf(p) });
    if (P.history.length > 40) P.history.shift();
    P.future.length = 0;
  }
  restore(p, s) {
    const P = this.p[p];
    P.units = s.units.map(u => ({ ...u })); P.flag = s.flag ? { ...s.flag } : null;
    this.terrain.restoreHalf(p, s.terr); P.selection = [];
    this.version++;
  }
  current(p) { const P = this.p[p]; return { units: P.units.map(u => ({ ...u })), flag: P.flag ? { ...P.flag } : null, terr: this.terrain.snapshotHalf(p) }; }
  undo(p) { const P = this.p[p]; if (!P.history.length || P.locked) return false; P.future.push(this.current(p)); this.restore(p, P.history.pop()); return true; }
  redo(p) { const P = this.p[p]; if (!P.future.length || P.locked) return false; P.history.push(this.current(p)); this.restore(p, P.future.pop()); return true; }
  clearHalf(p) { if (this.p[p].locked) return; this.snapshot(p); this.p[p].units = []; this.p[p].flag = null; this.terrain.clearHalf(p); this.p[p].selection = []; this.version++; }

  // ---------- validation ----------
  onOwnHalf(p, x, margin = 4) { return p === 0 ? x < ARENA.HALF - margin && x > margin : x > ARENA.HALF + margin && x < ARENA.W - margin; }
  unitSpotOk(p, x, y, ignore = null) {
    if (!this.onOwnHalf(p, x) || y < 4 || y > ARENA.H - 4) return 'enemy';
    const v = this.terrain.at(x, y);
    if (v === T.WALL || v === T.LAVA) return 'terrain';
    const f = this.p[p].flag;
    if (f && (f.x - x) ** 2 + (f.y - y) ** 2 < 13 * 13) return 'flag';
    return null;
  }
  flagSpotOk(p, x, y) {
    if (p === 0 ? x > ARENA.HALF - ARENA.FLAG_CENTER_MARGIN : x < ARENA.HALF + ARENA.FLAG_CENTER_MARGIN) return 'centre';
    if (x < 12 || x > ARENA.W - 12 || y < 12 || y > ARENA.H - 12) return 'edge';
    for (const [dx, dy] of [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]]) {
      const v = this.terrain.at(x + dx, y + dy);
      if (v === T.WALL || v === T.TREE || v === T.WATER || v === T.LAVA) return 'terrain';
    }
    return null;
  }
  terrainSpotOk(p, x, y, r) {
    const f = this.p[p].flag;
    if (f && (f.x - x) ** 2 + (f.y - y) ** 2 < 12 * 12) return 'flag'; // only the flag base itself must stay clear
    if (!this.onOwnHalf(p, x, -r)) return 'enemy';
    return null;
  }
  isSealed(p, wallsPassable = false) {
    const f = this.p[p].flag; if (!f) return false;
    let terr = this.terrain;
    if (wallsPassable) { terr = this.terrain.clone(); for (let k = 0; k < terr.t.length; k++) if (terr.t[k] === T.WALL) terr.t[k] = T.EMPTY; }
    const nav = new NavGrid(); nav.build(terr);
    const target = p === 0 ? (cx => cx === nav.w / 2 - 1) : (cx => cx === nav.w / 2);
    return !nav.reachable(f.x, f.y, (cx) => target(cx));
  }
  isSealedCached(p) {
    const f = this.p[p].flag; if (!f) return false;
    const key = this.terrain.navVersion + ':' + f.x.toFixed(1) + ',' + f.y.toFixed(1);
    this._seal = this._seal || [{}, {}];
    if (this._seal[p].key !== key) this._seal[p] = { key, v: this.isSealed(p) };
    return this._seal[p].v;
  }
  // A flag fully enclosed by WALLS is allowed when grenades can destroy walls (attackers can blast a way in)
  wallSealOk(p) {
    if (!this.rules.wallsDestructible) return false;
    const f = this.p[p].flag; if (!f) return false;
    const key = this.terrain.navVersion + ':' + f.x.toFixed(1) + ',' + f.y.toFixed(1);
    this._wseal = this._wseal || [{}, {}];
    if (this._wseal[p].key !== key) this._wseal[p] = { key, v: !this.isSealed(p, true) };
    return this._wseal[p].v;
  }
  canLock(p) { return !!this.p[p].flag && (!this.isSealedCached(p) || this.wallSealOk(p)); }
  // open a path from the flag to the centre line (used when the build timer expires on a sealed flag)
  carvePath(p) {
    const f = this.p[p].flag; if (!f) return;
    const tx = p === 0 ? ARENA.HALF - 4 : ARENA.HALF + 4;
    const d = Math.abs(tx - f.x);
    for (let s = 0; s <= d; s += 6) this.terrain.paintCircle(f.x + (tx - f.x) * s / d, f.y, 18, T.EMPTY, p);
    this.version++;
  }
  autoFlag(p) {
    if (this.p[p].flag) return;
    const bx = p === 0 ? 110 : ARENA.W - 110;
    for (let r = 0; r < 400; r += 12) for (let a = 0; a < 6.28; a += 0.5) {
      const x = bx + Math.cos(a) * r * (p === 0 ? 1 : -1) * 0.6, y = 360 + Math.sin(a) * r;
      if (!this.flagSpotOk(p, x, y)) { this.p[p].flag = { x, y }; this.version++; return; }
    }
    this.terrain.paintCircle(bx, 360, 20, T.EMPTY, p);
    this.p[p].flag = { x: bx, y: 360 };
  }

  // ---------- placement ----------
  spacing(p) { return 26 - 17 * this.p[p].density; }
  tooClose(p, x, y, sp) { for (const u of this.p[p].units) if ((u.x - x) ** 2 + (u.y - y) ** 2 < sp * sp) return true; return false; }
  addUnit(p, type, x, y, stroke, minSp = 7) {
    if (this.remaining(p, type) <= 0) return 'limit';
    const bad = this.unitSpotOk(p, x, y);
    if (bad) return bad;
    if (this.tooClose(p, x, y, minSp)) return 'crowded';
    this.p[p].units.push({ type, x, y, stroke });
    return null;
  }
  mirrorY(y) { return ARENA.H - y; }

  // Begin a stroke for the current tool. Returns {ok, reason}
  begin(p, x, y) {
    const P = this.p[p];
    if (P.locked) return { ok: false, reason: 'locked' };
    const tool = P.tool;
    if (tool.kind === 'select') {
      const bb = this.selectionBox(p);
      if (bb && x >= bb.x0 - 8 && x <= bb.x1 + 8 && y >= bb.y0 - 8 && y <= bb.y1 + 8) {
        this.snapshot(p);
        P.stroke = { kind: 'moveSel', sx: x, sy: y, lx: x, ly: y, orig: P.selection.map(k => ({ ...P.units[k] })) };
      } else P.stroke = { kind: 'rect', sx: x, sy: y, x, y };
      return { ok: true };
    }
    this.snapshot(p);
    P.stroke = { kind: tool.kind, sx: x, sy: y, x, y, lx: x, ly: y, acc: 0, id: P.strokeSeq++, placed: 0, fails: [] };
    if (tool.kind === 'flag') return this.placeFlag(p, x, y);
    return this.extend(p, x, y, true);
  }
  extend(p, x, y, first = false) {
    const P = this.p[p], s = P.stroke;
    if (!s) return { ok: false };
    const tool = P.tool;
    if (s.kind === 'rect') { s.x = x; s.y = y; return { ok: true }; }
    if (s.kind === 'moveSel') {
      const dx = x - s.sx, dy = y - s.sy;
      P.selection.forEach((k, n) => { P.units[k].x = s.orig[n].x + dx; P.units[k].y = s.orig[n].y + dy; });
      this.version++;
      return { ok: true };
    }
    if (s.kind === 'flag') return this.placeFlag(p, x, y);
    const dist = Math.hypot(x - s.lx, y - s.ly);
    s.x = x; s.y = y;
    let reason = null;
    if (tool.kind === 'unit') {
      const mode = P.mode, sp = this.spacing(p);
      if (mode === 'block' || mode === 'column' || mode === 'ring') { s.preview = this.shapePoints(p, s.sx, s.sy, x, y, mode); this.version++; return { ok: true, preview: true }; }
      if (mode === 'line') {
        s.acc += dist;
        if (first) reason = this.tryPlace(p, tool.type, x, y, s.id, sp * 0.8);
        while (s.acc >= sp) {
          const f = (dist - (s.acc - sp)) / (dist || 1);
          const px = s.lx + (x - s.lx) * f, py = s.ly + (y - s.ly) * f;
          reason = this.tryPlace(p, tool.type, px, py, s.id, sp * 0.8) || reason;
          s.acc -= sp;
        }
      } else { // scatter
        s.acc += dist;
        const step = Math.max(6, P.brush * 0.5);
        if (first || s.acc >= step) {
          s.acc = 0;
          const tries = Math.max(1, Math.ceil((P.brush / sp) ** 2 * 0.9));
          for (let k = 0; k < tries; k++) {
            const a = this.rng.next() * 6.283, r = Math.sqrt(this.rng.next()) * P.brush;
            reason = this.tryPlace(p, tool.type, x + Math.cos(a) * r, y + Math.sin(a) * r, s.id, sp) || reason;
          }
        }
      }
    } else if (tool.kind === 'terrain') {
      const step = Math.max(4, P.brush * 0.35);
      s.acc += dist;
      if (first || s.acc >= step) {
        const n = first ? 1 : Math.ceil(s.acc / step);
        for (let k = 1; k <= n; k++) {
          const px = first ? x : s.lx + (x - s.lx) * k / n, py = first ? y : s.ly + (y - s.ly) * k / n;
          reason = this.stampTerrain(p, tool.name, px, py) || reason;
          if (P.symmetry) this.stampTerrain(p, tool.name, px, this.mirrorY(py));
          // edge snap: a stroke near the top or bottom edge also fills right up to that edge
          const snap = P.brush + 10;
          if (tool.name === 'mine') { /* mines are single points: no snap */ }
          else if (py > ARENA.H - snap) { this.stampTerrain(p, tool.name, px, ARENA.H); if (P.symmetry) this.stampTerrain(p, tool.name, px, 0); }
          else if (py < snap) { this.stampTerrain(p, tool.name, px, 0); if (P.symmetry) this.stampTerrain(p, tool.name, px, ARENA.H); }
        }
        s.acc = 0;
      }
    }
    s.lx = x; s.ly = y;
    this.version++;
    return { ok: !reason, reason };
  }
  tryPlace(p, type, x, y, stroke, sp) {
    const r = this.addUnit(p, type, x, y, stroke, sp);
    if (!r) { this.p[p].stroke && this.p[p].stroke.placed++; }
    if (this.p[p].symmetry) this.addUnit(p, type, x, this.mirrorY(y), stroke + 100000, sp);
    return r === 'crowded' ? null : r;
  }
  stampTerrain(p, name, x, y) {
    const P = this.p[p];
    if (name === 'eraser') {
      const r = P.brush;
      if (!this.onOwnHalf(p, x, -r)) return 'enemy';
      this.terrain.paintCircle(x, y, r, T.EMPTY, p);
      this.terrain.removeMinesInCircle(x, y, r, p);
      const before = P.units.length;
      P.units = P.units.filter(u => (u.x - x) ** 2 + (u.y - y) ** 2 > r * r);
      if (P.units.length !== before) P.selection = [];
      return null;
    }
    if (name === 'mine') {
      if (this.terrainRemaining(p, 'mine') <= 0) return 'limit';
      const bad = this.unitSpotOk(p, x, y); if (bad) return bad;
      this.terrain.addMine(x, y, p);
      return null;
    }
    const rem = this.terrainRemaining(p, name);
    if (rem <= 0) return 'limit';
    const bad = this.terrainSpotOk(p, x, y, P.brush);
    if (bad === 'flag') return bad;
    this.terrain.paintCircle(x, y, P.brush, TERRAIN_NAMES[name], p, rem);
    if (P.flag) this.terrain.paintCircle(P.flag.x, P.flag.y, 11, T.EMPTY, p);
    // terrain over units: remove units that are now inside solid terrain or lava
    const t = TERRAIN_NAMES[name];
    if (t === T.WALL || t === T.LAVA) {
      P.units = P.units.filter(u => { const v = this.terrain.at(u.x, u.y); return !(v === T.WALL || v === T.LAVA); });
      P.selection = [];
    }
    return null;
  }
  shapePoints(p, x0, y0, x1, y1, mode) {
    const sp = Math.max(9, this.spacing(p) * 0.75), pts = [];
    if (mode === 'block') {
      const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
      for (let y = ay; y <= by + 0.1; y += sp) for (let x = ax; x <= bx + 0.1; x += sp) pts.push([x, y]);
    } else if (mode === 'column') {
      const dx = x1 - x0, dy = y1 - y0, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
      for (let t = 0; t <= d + 0.1; t += sp) for (let w = -1; w <= 1; w++) pts.push([x0 + ux * t - uy * w * sp, y0 + uy * t + ux * w * sp]);
    } else if (mode === 'ring') {
      const r = Math.hypot(x1 - x0, y1 - y0);
      const n = Math.max(1, Math.floor(2 * Math.PI * r / sp));
      for (let k = 0; k < n; k++) pts.push([x0 + Math.cos(k / n * 6.283) * r, y0 + Math.sin(k / n * 6.283) * r]);
    }
    return pts.slice(0, 1200);
  }
  placeFlag(p, x, y) {
    const bad = this.flagSpotOk(p, x, y);
    if (bad) return { ok: false, reason: bad };
    this.p[p].flag = { x, y };
    this.p[p].units = this.p[p].units.filter(u => (u.x - x) ** 2 + (u.y - y) ** 2 >= 13 * 13);
    this.version++;
    return { ok: true };
  }
  end(p, x, y, cancelled = false) {
    const P = this.p[p], s = P.stroke;
    if (!s) return { ok: false };
    let res = { ok: true };
    if (s.kind === 'rect') {
      const ax = Math.min(s.sx, x), bx = Math.max(s.sx, x), ay = Math.min(s.sy, y), by = Math.max(s.sy, y);
      P.selection = [];
      P.units.forEach((u, k) => { if (u.x >= ax && u.x <= bx && u.y >= ay && u.y <= by) P.selection.push(k); });
    } else if (s.kind === 'moveSel') {
      // validate moved units; revert those in invalid spots
      let bad = 0;
      P.selection.forEach((k, n) => { const u = P.units[k]; if (this.unitSpotOk(p, u.x, u.y)) { u.x = s.orig[n].x; u.y = s.orig[n].y; bad++; } });
      if (bad) res = { ok: false, reason: 'enemy' };
    } else if (s.kind === 'unit' && s.preview && !cancelled) {
      const type = P.tool.type;
      let placed = 0, lastBad = null;
      for (const [px, py] of s.preview) {
        const r = this.addUnit(p, type, px, py, s.id, 5);
        if (!r) placed++; else if (r !== 'crowded') lastBad = r;
        if (P.symmetry) this.addUnit(p, type, px, this.mirrorY(py), s.id + 100000, 5);
      }
      if (!placed && lastBad) res = { ok: false, reason: lastBad };
    }
    // a stroke that changed nothing should not leave an undo entry
    if (s.kind !== 'rect') {
      const last = P.history[P.history.length - 1];
      if (last && last.units.length === P.units.length && JSON.stringify(last.units) === JSON.stringify(P.units) && JSON.stringify(last.flag) === JSON.stringify(P.flag) && sameTerr(last.terr, this.terrain.snapshotHalf(p))) P.history.pop();
    }
    P.stroke = null; this.version++;
    return res;
  }
  tap(p, x, y) {
    const P = this.p[p];
    if (P.locked) return { ok: false, reason: 'locked' };
    if (P.tool.kind === 'select') { P.selection = []; this.version++; return { ok: true }; }
    if (P.tool.kind === 'unit') {
      this.snapshot(p);
      const r = this.addUnit(p, P.tool.type, x, y, P.strokeSeq++, 6);
      if (P.symmetry && !r) this.addUnit(p, P.tool.type, x, this.mirrorY(y), P.strokeSeq - 1 + 100000, 6);
      if (r) P.history.pop();
      this.version++;
      return { ok: !r, reason: r, placed: !r };
    }
    const b = this.begin(p, x, y);
    const e = this.end(p, x, y);
    return b.ok === false ? b : e;
  }
  deleteSelection(p) {
    const P = this.p[p];
    if (!P.selection.length) return;
    this.snapshot(p);
    const del = new Set(P.selection);
    P.units = P.units.filter((u, k) => !del.has(k));
    P.selection = []; this.version++;
  }
  selectionBox(p) {
    const P = this.p[p];
    if (!P.selection.length) return null;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const k of P.selection) { const u = P.units[k]; if (!u) continue; x0 = Math.min(x0, u.x); y0 = Math.min(y0, u.y); x1 = Math.max(x1, u.x); y1 = Math.max(y1, u.y); }
    return { x0, y0, x1, y1 };
  }
  // long-press pickup support (flag or a single unit)
  itemAt(p, x, y) {
    const P = this.p[p];
    if (P.flag && (P.flag.x - x) ** 2 + (P.flag.y - y) ** 2 < 18 * 18) return { kind: 'flag' };
    let best = -1, bd = 11 * 11;
    P.units.forEach((u, k) => { const d = (u.x - x) ** 2 + (u.y - y) ** 2; if (d < bd) { bd = d; best = k; } });
    return best >= 0 ? { kind: 'unit', k: best } : null;
  }
  pickUp(p, x, y) {
    const it = this.itemAt(p, x, y);
    if (!it) return null;
    this.snapshot(p);
    const P = this.p[p];
    P.drag = it.kind === 'flag' ? { kind: 'flag', ox: P.flag.x, oy: P.flag.y } : { kind: 'unit', k: it.k, ox: P.units[it.k].x, oy: P.units[it.k].y };
    return it;
  }
  dragTo(p, x, y) {
    const P = this.p[p], d = P.drag; if (!d) return;
    if (d.kind === 'flag') { P.flag = { x, y }; } else { P.units[d.k].x = x; P.units[d.k].y = y; }
    this.version++;
  }
  drop(p) {
    const P = this.p[p], d = P.drag; if (!d) return { ok: true };
    let ok = true;
    if (d.kind === 'flag') { if (this.flagSpotOk(p, P.flag.x, P.flag.y)) { P.flag = { x: d.ox, y: d.oy }; ok = false; } else this.placeFlag(p, P.flag.x, P.flag.y); }
    else { const u = P.units[d.k]; if (this.unitSpotOk(p, u.x, u.y)) { u.x = d.ox; u.y = d.oy; ok = false; } }
    P.drag = null; this.version++;
    return { ok, reason: ok ? null : 'invalid' };
  }

  // ---------- templates (static presets, nothing saved) ----------
  applyTemplate(p, name) {
    if (this.p[p].locked) return;
    this.snapshot(p);
    const mx = x => p === 0 ? x : ARENA.W - x;
    const tl = this.terrain;
    const lim = k => this.terrainRemaining(p, k);
    if (name === 'Open Field') { tl.clearHalf(p); this.p[p].units = this.p[p].units.filter(() => true); }
    if (name === 'Chokepoint' && lim('wall') > 0) {
      for (let y = 0; y < ARENA.H; y += 8) if (Math.abs(y - 360) > 40) tl.paintCircle(mx(450), y, 10, T.WALL, p, lim('wall'));
    }
    if (name === 'Lava Moat' && lim('lava') > 0) {
      for (let y = 0; y < ARENA.H; y += 8) if (Math.abs(y - 200) > 34 && Math.abs(y - 520) > 34) tl.paintCircle(mx(500), y, 14, T.LAVA, p, lim('lava'));
    }
    if (name === 'Forest' && lim('tree') > 0) {
      const r = new RNG(77 + p);
      for (let k = 0; k < 18; k++) tl.paintCircle(mx(r.range(260, 580)), r.range(40, 680), r.range(10, 20), T.TREE, p, lim('tree'));
    }
    const P = this.p[p];
    P.units = P.units.filter(u => { const v = tl.at(u.x, u.y); return !(v === T.WALL || v === T.LAVA); });
    if (P.flag && this.flagSpotOk(p, P.flag.x, P.flag.y)) tl.paintCircle(P.flag.x, P.flag.y, 18, T.EMPTY, p);
    this.version++;
  }

  armies() {
    return [0, 1].map(p => ({ units: this.p[p].units.map(u => ({ ...u })), flag: { ...this.p[p].flag }, stance: this.p[p].stance }));
  }
}

function sameTerr(a, b) {
  if (a.mines.length !== b.mines.length) return false;
  const x = a.cells, y = b.cells;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}
