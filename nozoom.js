// Hard no-zoom / no-browser-gesture protections (section 10). Returns a counter object for the Input Lab.
export const zoomGuard = { blocked: { gesture: 0, dbltap: 0, dblclick: 0, ctxmenu: 0, ctrlwheel: 0, keyzoom: 0, multitouch: 0, touchmove: 0 } };

function isScrollable(el) {
  while (el && el !== document.body) {
    if (el.classList && (el.classList.contains('scroll') || el.classList.contains('panel') || el.tagName === 'PRE')) return true;
    if (el.tagName === 'INPUT' && el.type === 'range') return true; // single-finger slider drag is allowed (cannot zoom)
    el = el.parentElement;
  }
  return false;
}

export function installNoZoom(root = document) {
  const B = zoomGuard.blocked;
  // iOS Safari pinch gestures
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
    root.addEventListener(ev, e => { e.preventDefault(); B.gesture++; }, { passive: false });
  }
  // Multi-touch on anything = potential pinch: always block. Single-finger move is blocked unless inside a scroll panel.
  root.addEventListener('touchstart', e => {
    if (e.touches && e.touches.length > 1) { e.preventDefault(); B.multitouch++; }
  }, { passive: false });
  root.addEventListener('touchmove', e => {
    if ((e.touches && e.touches.length > 1) || !isScrollable(e.target)) { e.preventDefault(); B.touchmove++; }
  }, { passive: false });
  // Double-tap-to-zoom: cancel a second touchend within 300ms (taps are handled by pointer events / click)
  let lastEnd = 0;
  root.addEventListener('touchend', e => {
    const now = performance.now();
    if (now - lastEnd < 300) {
      e.preventDefault(); B.dbltap++;
      // re-dispatch a click so fast taps on buttons still work
      const t = e.target;
      if (t && t.closest) {
        const btn = t.closest('button, .chip, .tool, .btn, .stance, a');
        if (btn && !btn.disabled) btn.click();
      }
    }
    lastEnd = now;
  }, { passive: false });
  root.addEventListener('dblclick', e => { e.preventDefault(); B.dblclick++; }, { passive: false });
  root.addEventListener('contextmenu', e => { e.preventDefault(); B.ctxmenu++; }, { passive: false });
  // Desktop pinch / ctrl+wheel zoom
  root.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); B.ctrlwheel++; } }, { passive: false });
  // Ctrl/Cmd +/-/0 keyboard zoom
  root.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '_', '0'].includes(e.key)) { e.preventDefault(); B.keyzoom++; }
  }, { passive: false });
  // Prevent iOS from keeping a zoom level after rotation
  if (typeof window !== 'undefined') window.addEventListener('orientationchange', () => { window.scrollTo(0, 0); });
  return zoomGuard;
}
