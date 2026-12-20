// Uniform spatial hash grid rebuilt each tick with a counting sort (no allocations).
import { ARENA } from './balance.js';

export class SpatialHash {
  constructor(cap, cell = 32) {
    this.cell = cell;
    this.w = Math.ceil(ARENA.W / cell) + 1;
    this.h = Math.ceil(ARENA.H / cell) + 1;
    this.start = new Int32Array(this.w * this.h + 1);
    this.items = new Int32Array(cap);
    this.cellOf = new Int32Array(cap);
    this.fill = new Int32Array(this.w * this.h);
    this.threat = [new Float32Array(this.w * this.h), new Float32Array(this.w * this.h)];
    // ring offsets sorted by distance, for nearest-first queries
    this.rings = [];
    const R = Math.max(this.w, this.h);
    for (let oy = -R; oy <= R; oy++) for (let ox = -R; ox <= R; ox++) this.rings.push([ox, oy, Math.max(Math.abs(ox), Math.abs(oy))]);
    this.rings.sort((a, b) => a[2] - b[2] || (a[0] * a[0] + a[1] * a[1]) - (b[0] * b[0] + b[1] * b[1]));
    this.rox = Int16Array.from(this.rings.map(r => r[0])); this.roy = Int16Array.from(this.rings.map(r => r[1])); this.rr = Int16Array.from(this.rings.map(r => r[2]));
    this.rings = null;
  }
  cellIndex(x, y) {
    let cx = (x / this.cell) | 0, cy = (y / this.cell) | 0;
    if (cx < 0) cx = 0; else if (cx >= this.w) cx = this.w - 1;
    if (cy < 0) cy = 0; else if (cy >= this.h) cy = this.h - 1;
    return cy * this.w + cx;
  }
  rebuild(units) {
    const st = this.start, n = units.count;
    st.fill(0);
    for (let i = 0; i < n; i++) {
      if (!units.alive[i]) { this.cellOf[i] = -1; continue; }
      const c = this.cellIndex(units.x[i], units.y[i]);
      this.cellOf[i] = c; st[c + 1]++;
    }
    for (let c = 1; c < st.length; c++) st[c] += st[c - 1];
    const fill = this.fill; fill.set(st.subarray(0, st.length - 1));
    for (let i = 0; i < n; i++) {
      const c = this.cellOf[i];
      if (c < 0) continue;
      this.items[fill[c]++] = i;
    }
  }
  // Per-cell threat sums (cost x hp fraction) per team, for O(cells) local power ratios
  accumulateThreat(units, costOf) {
    const T0 = this.threat[0], T1 = this.threat[1];
    T0.fill(0); T1.fill(0);
    for (let i = 0; i < units.count; i++) {
      const c = this.cellOf[i]; if (c < 0) continue;
      const v = costOf[units.type[i]] * Math.max(0, units.hp[i]) / units.maxHp[i];
      if (units.team[i]) T1[c] += v; else T0[c] += v;
    }
  }
  threatAround(x, y, r, team, out) {
    const cs = this.cell;
    let x0 = ((x - r) / cs) | 0, x1 = ((x + r) / cs) | 0, y0 = ((y - r) / cs) | 0, y1 = ((y + r) / cs) | 0;
    if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0; if (x1 >= this.w) x1 = this.w - 1; if (y1 >= this.h) y1 = this.h - 1;
    const A = this.threat[team], E = this.threat[1 - team], r2 = (r + cs * 0.5) ** 2;
    let a = 0, e = 0;
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const dx = (cx + 0.5) * cs - x, dy = (cy + 0.5) * cs - y;
      if (dx * dx + dy * dy > r2) continue;
      const c = cy * this.w + cx; a += A[c]; e += E[c];
    }
    out[0] = a; out[1] = e;
  }
  // Nearest-first query: scans cell rings outward and stops once 'cap' units have been found (after finishing that ring)
  queryNear(units, x, y, r, out, cap, team = -1, notTeam = -1) {
    const cs = this.cell, cx0 = (x / cs) | 0, cy0 = (y / cs) | 0, maxRing = Math.ceil(r / cs) + 1;
    const r2 = r * r, ux = units.x, uy = units.y, ut = units.team, ua = units.alive;
    let n = 0, ringDone = -1;
    const RX = this.rox, RY = this.roy, RR = this.rr, NR = RR.length;
    for (let q = 0; q < NR; q++) {
      const ring = RR[q];
      if (ring > maxRing) break;
      if (ring !== ringDone && n >= cap) break;
      ringDone = ring;
      const cx = cx0 + RX[q], cy = cy0 + RY[q];
      if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) continue;
      const c = cy * this.w + cx, a = this.start[c], b = this.start[c + 1];
      for (let k = a; k < b; k++) {
        const j = this.items[k];
        if (!ua[j]) continue;
        if (team >= 0 && ut[j] !== team) continue;
        if (notTeam >= 0 && ut[j] === notTeam) continue;
        const dx = ux[j] - x, dy = uy[j] - y;
        if (dx * dx + dy * dy <= r2 && n < out.length) out[n++] = j;
      }
    }
    return n;
  }
  // Collect unit indices within radius r of (x,y) into out (Int32Array). Returns count. Optional team filter (-1 = any).
  query(units, x, y, r, out, team = -1, notTeam = -1) {
    const cs = this.cell;
    let x0 = ((x - r) / cs) | 0, x1 = ((x + r) / cs) | 0, y0 = ((y - r) / cs) | 0, y1 = ((y + r) / cs) | 0;
    if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0; if (x1 >= this.w) x1 = this.w - 1; if (y1 >= this.h) y1 = this.h - 1;
    const r2 = r * r, ux = units.x, uy = units.y, ut = units.team, ua = units.alive;
    let n = 0;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const c = cy * this.w + cx, a = this.start[c], b = this.start[c + 1];
        for (let k = a; k < b; k++) {
          const j = this.items[k];
          if (!ua[j]) continue;
          if (team >= 0 && ut[j] !== team) continue;
          if (notTeam >= 0 && ut[j] === notTeam) continue;
          const dx = ux[j] - x, dy = uy[j] - y;
          if (dx * dx + dy * dy <= r2) { if (n < out.length) out[n++] = j; }
        }
      }
    }
    return n;
  }
}
