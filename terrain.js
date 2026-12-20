// Terrain grid (8-unit cells, 160 x 90) plus landmines. Pure data, no DOM.
import { ARENA, TERRAIN } from './balance.js';

export const T = { EMPTY: 0, WALL: 1, WATER: 2, LAVA: 3, TREE: 4, ASH: 5 };
export const TERRAIN_NAMES = { wall: T.WALL, water: T.WATER, lava: T.LAVA, tree: T.TREE };

export class Terrain {
  constructor() {
    this.cs = TERRAIN.CELL;
    this.w = Math.ceil(ARENA.W / this.cs);
    this.h = Math.ceil(ARENA.H / this.cs);
    this.t = new Uint8Array(this.w * this.h);
    this.burn = new Float32Array(this.w * this.h); // >0 = tree burning (seconds left)
    this.mines = [];
    this.version = 0;      // bumps on any change (render cache + nav invalidation)
    this.navVersion = 0;   // bumps when obstacle layout changes
  }
  clone() {
    const c = new Terrain();
    c.t.set(this.t); c.burn.set(this.burn);
    c.mines = this.mines.map(m => ({ ...m }));
    return c;
  }
  idx(x, y) {
    const cx = Math.floor(x / this.cs), cy = Math.floor(y / this.cs);
    if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) return -1;
    return cy * this.w + cx;
  }
  at(x, y) { const i = this.idx(x, y); return i < 0 ? T.WALL : this.t[i]; }
  cellType(cx, cy) { if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) return T.WALL; return this.t[cy * this.w + cx]; }
  // Blocks movement: walls only. Trees are walkable (units slow down inside them, see TERRAIN.treeSpeed)
  isSolid(x, y) { return this.at(x, y) === T.WALL; }
  // Bullets and sniper shots: blocked by walls and trees
  losBullet(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy);
    const steps = Math.ceil(d / 5);
    for (let s = 1; s < steps; s++) {
      const f = s / steps, v = this.at(x1 + dx * f, y1 + dy * f);
      if (v === T.WALL || v === T.TREE) return false;
    }
    return true;
  }
  // Sniper rounds: punch through tree foliage, stopped only by walls
  losWall(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy);
    const steps = Math.ceil(d / 5);
    for (let s = 1; s < steps; s++) { const f = s / steps; if (this.at(x1 + dx * f, y1 + dy * f) === T.WALL) return false; }
    return true;
  }
  isWall(x, y) { return this.at(x, y) === T.WALL; }
  // Arrows: arc over walls, but tree canopy blocks them (checked over the middle of the flight)
  losArrow(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy);
    const steps = Math.ceil(d / 6);
    for (let s = 1; s < steps; s++) {
      const f = s / steps;
      if (f < 0.12 || f > 0.9) continue;
      if (this.at(x1 + dx * f, y1 + dy * f) === T.TREE) return false;
    }
    return true;
  }
  // Flames: blocked by walls (and trees catch fire instead of passing it)
  losFlame(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy);
    const steps = Math.ceil(d / 5);
    for (let s = 1; s < steps; s++) {
      const f = s / steps;
      if (this.at(x1 + dx * f, y1 + dy * f) === T.WALL) return false;
    }
    return true;
  }
  // Paint a circle of terrain. half: 0 = left, 1 = right, -1 = anywhere. Returns changed cell count.
  paintCircle(x, y, r, type, half = -1, budget = Infinity) {
    const cs = this.cs;
    const x0 = Math.max(0, Math.floor((x - r) / cs)), x1 = Math.min(this.w - 1, Math.floor((x + r) / cs));
    const y0 = Math.max(0, Math.floor((y - r) / cs)), y1 = Math.min(this.h - 1, Math.floor((y + r) / cs));
    let changed = 0, navChange = false;
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const px = (cx + 0.5) * cs, py = (cy + 0.5) * cs;
      if ((px - x) ** 2 + (py - y) ** 2 > r * r) continue;
      if (half === 0 && px >= ARENA.HALF) continue;
      if (half === 1 && px < ARENA.HALF) continue;
      const i = cy * this.w + cx;
      if (this.t[i] === type) continue;
      if (type !== T.EMPTY && changed >= budget) continue;
      const was = this.t[i];
      this.t[i] = type; this.burn[i] = 0; changed++;
      if (was === T.WALL || was === T.TREE || type === T.WALL || type === T.TREE || was === T.WATER || was === T.LAVA || type === T.WATER || type === T.LAVA) navChange = true;
    }
    if (changed) { this.version++; if (navChange) this.navVersion++; }
    return changed;
  }
  count(type, half) {
    let n = 0;
    const cxa = half === 1 ? this.w / 2 : 0, cxb = half === 0 ? this.w / 2 : this.w;
    for (let cy = 0; cy < this.h; cy++) for (let cx = cxa; cx < cxb; cx++) if (this.t[cy * this.w + cx] === type) n++;
    return n;
  }
  clearHalf(half) {
    const cxa = half === 1 ? this.w / 2 : 0, cxb = half === 0 ? this.w / 2 : this.w;
    for (let cy = 0; cy < this.h; cy++) for (let cx = cxa; cx < cxb; cx++) { this.t[cy * this.w + cx] = 0; this.burn[cy * this.w + cx] = 0; }
    this.mines = this.mines.filter(m => m.team !== half);
    this.version++; this.navVersion++;
  }
  snapshotHalf(half) {
    const hw = this.w / 2, out = new Uint8Array(hw * this.h), off = half === 1 ? hw : 0;
    for (let cy = 0; cy < this.h; cy++) for (let cx = 0; cx < hw; cx++) out[cy * hw + cx] = this.t[cy * this.w + cx + off];
    return { cells: out, mines: this.mines.filter(m => m.team === half).map(m => ({ ...m })) };
  }
  restoreHalf(half, snap) {
    const hw = this.w / 2, off = half === 1 ? hw : 0;
    for (let cy = 0; cy < this.h; cy++) for (let cx = 0; cx < hw; cx++) { this.t[cy * this.w + cx + off] = snap.cells[cy * hw + cx]; this.burn[cy * this.w + cx + off] = 0; }
    this.mines = this.mines.filter(m => m.team !== half).concat(snap.mines.map(m => ({ ...m })));
    this.version++; this.navVersion++;
  }
  addMine(x, y, team) {
    for (const m of this.mines) if ((m.x - x) ** 2 + (m.y - y) ** 2 < 18 * 18) return false;
    const v = this.at(x, y);
    if (v === T.WALL || v === T.TREE || v === T.LAVA) return false;
    this.mines.push({ x, y, team, armed: false, triggered: false, revealed: false, fuse: -1 });
    this.version++;
    return true;
  }
  removeMinesInCircle(x, y, r, team) {
    const n = this.mines.length;
    this.mines = this.mines.filter(m => m.team !== team || (m.x - x) ** 2 + (m.y - y) ** 2 > r * r);
    if (this.mines.length !== n) this.version++;
  }
  destroyWalls(x, y, r) {
    const cs = this.cs; let n = 0;
    for (let cy = Math.max(0, Math.floor((y - r) / cs)); cy <= Math.min(this.h - 1, Math.floor((y + r) / cs)); cy++)
      for (let cx = Math.max(0, Math.floor((x - r) / cs)); cx <= Math.min(this.w - 1, Math.floor((x + r) / cs)); cx++) {
        const i = cy * this.w + cx;
        if (this.t[i] === T.WALL && ((cx + 0.5) * cs - x) ** 2 + ((cy + 0.5) * cs - y) ** 2 <= r * r) { this.t[i] = T.EMPTY; n++; }
      }
    if (n) { this.version++; this.navVersion++; }
    return n;
  }
  // Ignite a tree cell at a logical position (returns true if a tree caught fire)
  ignite(x, y) {
    const i = this.idx(x, y);
    if (i >= 0 && this.t[i] === T.TREE && this.burn[i] <= 0) { this.burn[i] = TERRAIN.treeBurnTime; this.version++; return true; }
    return false;
  }
}
