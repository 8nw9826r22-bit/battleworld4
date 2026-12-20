// Group flow-field pathfinding on a coarse nav grid (16-unit cells, 80 x 45).
import { ARENA, NAV, TERRAIN } from './balance.js';
import { T } from './terrain.js';

const SQ2 = Math.SQRT2;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];
const DC = [1, 1, 1, 1, SQ2, SQ2, SQ2, SQ2];

export class NavGrid {
  constructor() {
    this.cs = NAV.CELL;
    this.w = Math.ceil(ARENA.W / this.cs);
    this.h = Math.ceil(ARENA.H / this.cs);
    this.n = this.w * this.h;
    this.blocked = new Uint8Array(this.n);
    this.cost = new Float32Array(this.n);
    this.lava = new Uint8Array(this.n);
    this.clear = new Uint8Array(this.n); // clearance in cells (distance to nearest blocked)
    this.density = new Float32Array(this.n);
    this.version = -1;
  }
  build(terrain) {
    const r = this.cs / terrain.cs; // 2 terrain cells per nav cell
    for (let cy = 0; cy < this.h; cy++) for (let cx = 0; cx < this.w; cx++) {
      let solid = 0, water = 0, lava = 0, tree = 0, tot = 0;
      for (let sy = 0; sy < r; sy++) for (let sx = 0; sx < r; sx++) {
        const v = terrain.cellType(cx * r + sx, cy * r + sy); tot++;
        if (v === T.WALL) solid++; else if (v === T.TREE) tree++; else if (v === T.WATER) water++; else if (v === T.LAVA) lava++;
      }
      const i = cy * this.w + cx;
      this.blocked[i] = solid >= 2 ? 1 : 0;
      this.lava[i] = lava > 0 ? 1 : 0;
      this.cost[i] = 1 + (water / tot) * (TERRAIN.costWater - 1) + (tree / tot) * (TERRAIN.costTree - 1) + (lava / tot) * (TERRAIN.costLava - 1);
    }
    // arena border cells stay walkable; compute clearance via multi-source BFS from blocked cells and borders
    const q = new Int32Array(this.n); let qh = 0, qt = 0;
    this.clear.fill(255);
    for (let i = 0; i < this.n; i++) if (this.blocked[i]) { this.clear[i] = 0; q[qt++] = i; }
    while (qh < qt) {
      const i = q[qh++], cx = i % this.w, cy = (i / this.w) | 0, d = this.clear[i] + 1;
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (nx < 0 || ny < 0 || nx >= this.w || ny >= this.h) continue;
        const j = ny * this.w + nx;
        if (this.clear[j] > d) { this.clear[j] = d; q[qt++] = j; }
      }
    }
    this.version = terrain.navVersion;
  }
  cellOf(x, y) {
    let cx = Math.floor(x / this.cs), cy = Math.floor(y / this.cs);
    cx = cx < 0 ? 0 : cx >= this.w ? this.w - 1 : cx;
    cy = cy < 0 ? 0 : cy >= this.h ? this.h - 1 : cy;
    return cy * this.w + cx;
  }
  isBlockedAt(x, y) { return this.blocked[this.cellOf(x, y)] === 1; }
  // Straight walkable line on the nav grid (no blocked cells, optional lava avoidance)
  lineWalkable(x1, y1, x2, y2, avoidLava = true) {
    const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(d / 7));
    for (let s = 1; s <= steps; s++) {
      const f = s / steps, c = this.cellOf(x1 + dx * f, y1 + dy * f);
      if (this.blocked[c] || (avoidLava && this.lava[c])) return false;
    }
    return true;
  }
  // nearest non-blocked cell centre to a point (spiral search)
  nearestOpen(x, y) {
    const c = this.cellOf(x, y);
    if (!this.blocked[c]) return c;
    const cx = c % this.w, cy = (c / this.w) | 0;
    for (let r = 1; r < 12; r++) for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) {
      if (Math.abs(ox) !== r && Math.abs(oy) !== r) continue;
      const nx = cx + ox, ny = cy + oy;
      if (nx < 0 || ny < 0 || nx >= this.w || ny >= this.h) continue;
      const j = ny * this.w + nx;
      if (!this.blocked[j]) return j;
    }
    return c;
  }
  // Flood fill: can a path get from (x,y) to any cell satisfying target(cx,cy)?
  reachable(x, y, target) {
    const start = this.nearestOpen(x, y);
    const seen = new Uint8Array(this.n), q = new Int32Array(this.n);
    let qh = 0, qt = 0; q[qt++] = start; seen[start] = 1;
    while (qh < qt) {
      const i = q[qh++], cx = i % this.w, cy = (i / this.w) | 0;
      if (target(cx, cy)) return true;
      for (let k = 0; k < 4; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (nx < 0 || ny < 0 || nx >= this.w || ny >= this.h) continue;
        const j = ny * this.w + nx;
        if (seen[j] || this.blocked[j]) continue;
        seen[j] = 1; q[qt++] = j;
      }
    }
    return false;
  }
}

// Binary min-heap keyed by float
class Heap {
  constructor(cap) { this.k = new Float32Array(cap * 4); this.v = new Int32Array(cap * 4); this.n = 0; }
  clear() { this.n = 0; }
  push(key, val) {
    if (this.n >= this.k.length) { const k2 = new Float32Array(this.k.length * 2); k2.set(this.k); this.k = k2; const v2 = new Int32Array(this.v.length * 2); v2.set(this.v); this.v = v2; }
    let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (this.k[p] <= key) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; }
    this.k[i] = key; this.v[i] = val;
  }
  pop() {
    const top = this.v[0], key = this.k[--this.n], val = this.v[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1; if (c >= this.n) break;
      if (c + 1 < this.n && this.k[c + 1] < this.k[c]) c++;
      if (this.k[c] >= key) break;
      this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c;
    }
    this.k[i] = key; this.v[i] = val;
    return top;
  }
}
const sharedHeap = new Heap(4096);

export class FlowField {
  constructor(nav) {
    this.nav = nav;
    this.dist = new Float32Array(nav.n).fill(Infinity);
    this.valid = false;
    this.goalKey = '';
    this.age = 0;
    this.computes = 0;
  }
  // goals: array of [x, y]. opts: { density: weight, avoidLava: bool, penalty: Float32Array|null }
  compute(goals, opts = {}) {
    const nav = this.nav, dist = this.dist, w = nav.w, h = nav.h;
    const dens = opts.density ?? TERRAIN.costDensity;
    const lavaMul = opts.lavaMul ?? 1;
    dist.fill(Infinity);
    const heap = sharedHeap; heap.clear();
    for (const g of goals) {
      const c = nav.nearestOpen(g[0], g[1]);
      if (dist[c] > 0) { dist[c] = 0; heap.push(0, c); }
    }
    while (heap.n) {
      const i = heap.pop(), cx = i % w, cy = (i / w) | 0, di = dist[i];
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (nav.blocked[j]) continue;
        if (k >= 4 && (nav.blocked[cy * w + nx] || nav.blocked[ny * w + cx])) continue; // no corner cutting
        let c = nav.cost[j];
        if (lavaMul !== 1 && nav.lava[j]) c *= lavaMul;
        c += nav.density[j] * dens;
        if (opts.penalty) c += opts.penalty[j];
        const nd = di + DC[k] * c;
        if (nd < dist[j]) { dist[j] = nd; heap.push(nd, j); }
      }
    }
    this.valid = true; this.computes++;
    this.age = 0;
  }
  // Steering direction at a world position toward the goal. Writes into out [dx, dy]; returns false if unreachable.
  dir(x, y, out) {
    const nav = this.nav, w = nav.w, h = nav.h, dist = this.dist;
    const c = nav.cellOf(x, y), cx = c % w, cy = (c / w) | 0;
    let best = -1, bd = dist[c];
    if (nav.blocked[c]) bd = Infinity;
    for (let k = 0; k < 8; k++) {
      const nx = cx + DX[k], ny = cy + DY[k];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (nav.blocked[j]) continue;
      if (k >= 4 && (nav.blocked[cy * w + nx] || nav.blocked[ny * w + cx])) continue;
      if (dist[j] < bd) { bd = dist[j]; best = j; }
    }
    if (best < 0) { out[0] = 0; out[1] = 0; return dist[c] === 0; }
    // lookahead one more step for smoother lines
    const bx = best % w, by = (best / w) | 0;
    let tx = (bx + 0.5) * nav.cs, ty = (by + 0.5) * nav.cs;
    let best2 = -1, bd2 = dist[best];
    for (let k = 0; k < 8; k++) {
      const nx = bx + DX[k], ny = by + DY[k];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (nav.blocked[j]) continue;
      if (k >= 4 && (nav.blocked[by * w + nx] || nav.blocked[ny * w + bx])) continue;
      if (dist[j] < bd2) { bd2 = dist[j]; best2 = j; }
    }
    if (best2 >= 0 && nav.clear[best] >= 2) { tx = tx * 0.5 + ((best2 % w) + 0.5) * nav.cs * 0.5; ty = ty * 0.5 + (((best2 / w) | 0) + 0.5) * nav.cs * 0.5; }
    const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy) || 1;
    out[0] = dx / d; out[1] = dy / d;
    return true;
  }
  distAt(x, y) { return this.dist[this.nav.cellOf(x, y)]; }
}
