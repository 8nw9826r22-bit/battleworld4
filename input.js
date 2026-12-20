// Multi-touch / mouse pointer router. Assigns each pointer to a player by where it STARTS (left half = P1,
// right half = P2) and keeps it locked. Emits high-level gestures per owner. Independent of any combat code.
import { ARENA } from './balance.js';

export const INPUT_CFG = {
  palmSize: 60,          // CSS px contact size above which a touch is treated as a palm
  edgeReject: 10,        // CSS px from the canvas side edges ignored while the same player is drawing
  commitMove: 6,         // CSS px of movement that commits a stroke
  commitHold: 140,       // ms held still that commits a stroke (when nothing to pick up)
  longPress: 420,        // ms held still on an item to pick it up
  twoFingerWindow: 260,  // ms between two fingers to count as a two-finger gesture
  twoFingerTapMax: 380,  // ms the two-finger gesture may last to count as a tap
};

export class PointerRouter {
  /**
   * el: element receiving pointer events (the canvas)
   * opts: {
   *   toLogical(clientX, clientY) -> {x, y}   map to arena units
   *   clamp: () => bool                       clamp coordinates to the owner's half (build phase)
   *   canPickUp(owner, x, y) -> bool          is there an item under the finger to long-press?
   *   ownerFilter(owner) -> bool              may this owner interact right now?
   *   onEvent(ev)                             { type, owner, id, x, y, ... }
   * }
   */
  constructor(el, opts) {
    this.el = el; this.o = opts;
    this.ptrs = new Map();
    this.stats = { down: 0, up: 0, cancel: 0, palm: 0, edge: 0, ignored: 0, events: 0, latencySum: 0, latencyN: 0, maxLatency: 0 };
    this.byOwner = [new Set(), new Set()];
    this.gesture = [null, null]; // two-finger candidates per owner
    this._down = e => this.down(e); this._move = e => this.move(e); this._up = e => this.up(e, false); this._cancel = e => this.up(e, true);
    el.addEventListener('pointerdown', this._down, { passive: false });
    el.addEventListener('pointermove', this._move, { passive: false });
    el.addEventListener('pointerup', this._up, { passive: false });
    el.addEventListener('pointercancel', this._cancel, { passive: false });
    el.addEventListener('lostpointercapture', e => { if (this.ptrs.has(e.pointerId)) this.up(e, true); });
    // block touch defaults on the game surface
    const block = e => e.preventDefault();
    el.addEventListener('touchstart', block, { passive: false });
    el.addEventListener('touchmove', block, { passive: false });
  }
  destroy() {
    this.el.removeEventListener('pointerdown', this._down); this.el.removeEventListener('pointermove', this._move);
    this.el.removeEventListener('pointerup', this._up); this.el.removeEventListener('pointercancel', this._cancel);
  }
  lat(e) {
    if (!e.timeStamp) return;
    const l = performance.now() - e.timeStamp;
    if (l >= 0 && l < 1000) { this.stats.latencySum += l; this.stats.latencyN++; this.stats.maxLatency = Math.max(this.stats.maxLatency, l); }
  }
  emit(ev) { this.stats.events++; this.o.onEvent && this.o.onEvent(ev); }
  logical(e, owner) {
    const p = this.o.toLogical(e.clientX, e.clientY);
    if (owner !== undefined && this.o.clamp && this.o.clamp()) {
      if (owner === 0) p.x = Math.min(p.x, ARENA.HALF - 1); else p.x = Math.max(p.x, ARENA.HALF + 1);
    }
    p.x = Math.max(0, Math.min(ARENA.W, p.x)); p.y = Math.max(0, Math.min(ARENA.H, p.y));
    return p;
  }
  down(e) {
    if (e.cancelable) e.preventDefault();
    this.lat(e);
    this.stats.down++;
    // palm rejection
    if (e.pointerType === 'touch' && ((e.width || 0) > INPUT_CFG.palmSize || (e.height || 0) > INPUT_CFG.palmSize)) { this.stats.palm++; return; }
    if (e.pointerType === 'mouse' && e.button !== 0) { this.stats.ignored++; return; }
    const p = this.logical(e);
    const owner = p.x < ARENA.HALF ? 0 : 1;
    if (this.o.ownerFilter && !this.o.ownerFilter(owner)) { this.stats.ignored++; this.emit({ type: 'denied', owner, x: p.x, y: p.y }); return; }
    // edge rejection: accidental touches right next to the toolbar edge while that player is drawing
    const r = this.el.getBoundingClientRect();
    const nearEdge = e.clientX - r.left < INPUT_CFG.edgeReject || r.right - e.clientX < INPUT_CFG.edgeReject;
    const drawing = [...this.byOwner[owner]].some(id => this.ptrs.get(id)?.committed);
    if (nearEdge && drawing) { this.stats.edge++; return; }
    try { this.el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or unsupported */ }
    const now = performance.now();
    const ptr = { id: e.pointerId, owner, x: p.x, y: p.y, sx: e.clientX, sy: e.clientY, t0: now, committed: false, drag: false, pair: false, type: e.pointerType, timer: 0, extra: false };
    this.ptrs.set(e.pointerId, ptr);
    // a second finger from the same player
    const others = [...this.byOwner[owner]].map(id => this.ptrs.get(id)).filter(Boolean);
    this.byOwner[owner].add(e.pointerId);
    if (others.length) {
      const first = others.find(o => !o.extra);
      if (first && !first.committed && !first.drag && now - first.t0 < INPUT_CFG.twoFingerWindow) {
        // two-finger gesture candidate: neither becomes a stroke
        clearTimeout(first.timer);
        first.pair = true; ptr.pair = true;
        this.gesture[owner] = { t0: first.t0, ids: [first.id, ptr.id], moved: false, done: false };
      } else ptr.extra = true; // ignored extra finger; does not break the first
      return;
    }
    this.emit({ type: 'down', owner, id: ptr.id, x: p.x, y: p.y, pointerType: e.pointerType });
    const pick = this.o.canPickUp ? this.o.canPickUp(owner, p.x, p.y) : false;
    ptr.pick = pick;
    ptr.timer = setTimeout(() => {
      if (!this.ptrs.has(ptr.id) || ptr.committed || ptr.pair || ptr.drag) return;
      if (pick) { ptr.drag = true; this.emit({ type: 'longPress', owner, id: ptr.id, x: ptr.x, y: ptr.y }); }
      else { ptr.committed = true; this.emit({ type: 'strokeStart', owner, id: ptr.id, x: ptr.x, y: ptr.y }); }
    }, pick ? INPUT_CFG.longPress : INPUT_CFG.commitHold);
  }
  move(e) {
    const ptr = this.ptrs.get(e.pointerId);
    if (!ptr) { if (this.o.onHover && e.pointerType === 'mouse') { const p = this.logical(e); this.o.onHover(p.x, p.y); } return; }
    if (e.cancelable) e.preventDefault();
    this.lat(e);
    const p = this.logical(e, ptr.owner);
    ptr.x = p.x; ptr.y = p.y;
    if (ptr.extra) return;
    const movedPx = Math.hypot(e.clientX - ptr.sx, e.clientY - ptr.sy);
    if (ptr.pair) { if (movedPx > 14) { const g = this.gesture[ptr.owner]; if (g) g.moved = true; } return; }
    if (ptr.drag) { this.emit({ type: 'dragMove', owner: ptr.owner, id: ptr.id, x: p.x, y: p.y }); return; }
    if (!ptr.committed && movedPx >= INPUT_CFG.commitMove) {
      clearTimeout(ptr.timer);
      ptr.committed = true;
      const s = this.o.toLogical(ptr.sx, ptr.sy);
      if (this.o.clamp && this.o.clamp()) s.x = ptr.owner === 0 ? Math.min(s.x, ARENA.HALF - 1) : Math.max(s.x, ARENA.HALF + 1);
      this.emit({ type: 'strokeStart', owner: ptr.owner, id: ptr.id, x: s.x, y: s.y });
    }
    if (ptr.committed) this.emit({ type: 'strokeMove', owner: ptr.owner, id: ptr.id, x: p.x, y: p.y });
  }
  up(e, cancelled) {
    const ptr = this.ptrs.get(e.pointerId);
    if (!ptr) return;
    if (e.cancelable) e.preventDefault();
    clearTimeout(ptr.timer);
    this.ptrs.delete(e.pointerId);
    this.byOwner[ptr.owner].delete(e.pointerId);
    if (cancelled) this.stats.cancel++; else this.stats.up++;
    const owner = ptr.owner;
    if (ptr.extra) return;
    if (ptr.pair) {
      const g = this.gesture[owner];
      if (g && !g.done && !g.moved && !cancelled && performance.now() - g.t0 <= INPUT_CFG.twoFingerTapMax) {
        g.done = true; this.emit({ type: 'twoFingerTap', owner, x: ptr.x, y: ptr.y });
      }
      if (g && g.ids.every(id => !this.ptrs.has(id))) this.gesture[owner] = null;
      return;
    }
    if (ptr.drag) { this.emit({ type: 'dragEnd', owner, id: ptr.id, x: ptr.x, y: ptr.y, cancelled }); return; }
    if (ptr.committed) { this.emit({ type: 'strokeEnd', owner, id: ptr.id, x: ptr.x, y: ptr.y, cancelled }); return; }
    if (cancelled) { this.emit({ type: 'cancel', owner, id: ptr.id }); return; }
    this.emit({ type: 'tap', owner, id: ptr.id, x: ptr.x, y: ptr.y });
  }
  activeCount() { return this.ptrs.size; }
  list() { return [...this.ptrs.values()]; }
  // release everything (e.g. on blur / visibility change)
  reset() {
    for (const ptr of [...this.ptrs.values()]) this.up({ pointerId: ptr.id, cancelable: false }, true);
  }
}
