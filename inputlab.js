// Input Lab (?inputlab=1): exercise the input system with no combat code involved.
import { PointerRouter } from './input.js';
import { BuildSession } from './build.js';
import { buildDock } from './docks.js';
import { DEFAULT_RULES, ARENA } from './balance.js';
import { zoomGuard } from './nozoom.js';
import { h, btn } from './ui.js';
import { audio } from './audio.js';
import { haptic } from './settings.js';
import { TEAM } from './sprites.js';

export function startInputLab(game) {
  game.state = 'inputlab';
  game.router.destroy();
  const rules = JSON.parse(JSON.stringify(DEFAULT_RULES));
  rules.limits = { gunner: -1, sniper: -1, roman: -1, ninja: -1, flame: -1, grenadier: -1, archer: -1 };
  const S = game.session = new BuildSession(rules);
  S.p[0].flag = { x: 100, y: 360 }; S.p[1].flag = { x: 1180, y: 360 };
  game.openDocks(true);
  const docks = [buildDock(game, 0), buildDock(game, 1)];
  docks.forEach(d => { d.lock.textContent = 'LOCK (lab)'; d.lock.onclick = () => { audio.play('lock'); }; });
  game.lockIn = () => {};
  const trails = new Map(); // id -> {owner, pts}
  const recorded = [];
  let replay = null, overlay = false;
  const log = [];
  const R = game.renderer;
  const router = new PointerRouter(game.cv, {
    toLogical: (x, y) => R.toLogical(x, y),
    clamp: () => true,
    canPickUp: (o, x, y) => !!S.itemAt(o, x, y),
    onEvent: ev => {
      log.unshift(`${ev.type} P${ev.owner + 1}${ev.id !== undefined ? ' #' + ev.id : ''} ${ev.x !== undefined ? '(' + ev.x.toFixed(0) + ',' + ev.y.toFixed(0) + ')' : ''}`); log.length = Math.min(log.length, 9);
      const p = ev.owner;
      if (ev.type === 'down') trails.set(ev.id, { owner: p, pts: [[ev.x, ev.y]] });
      if (ev.type === 'strokeStart') { S.begin(p, ev.x, ev.y); }
      if (ev.type === 'strokeMove') { S.extend(p, ev.x, ev.y); const t = trails.get(ev.id); if (t) t.pts.push([ev.x, ev.y]); }
      if (ev.type === 'strokeEnd') { S.end(p, ev.x, ev.y, ev.cancelled); const t = trails.get(ev.id); if (t) recorded.push(t); trails.delete(ev.id); }
      if (ev.type === 'tap') { S.tap(p, ev.x, ev.y); trails.delete(ev.id); audio.play('pop'); }
      if (ev.type === 'twoFingerTap') { S.undo(p); haptic(20); }
      if (ev.type === 'longPress') S.pickUp(p, ev.x, ev.y);
      if (ev.type === 'dragMove') S.dragTo(p, ev.x, ev.y);
      if (ev.type === 'dragEnd') S.drop(p);
      if (ev.type === 'cancel') trails.delete(ev.id);
      docks.forEach(d => d.refresh());
    },
  });
  game.labRouter = router;
  // ---- lab panel ----
  let cdUntil = 0, cdOk = 0, cdDenied = 0;
  const cdBtn = h('button', { class: 'stance', style: 'min-height:60px;width:150px' }, h('div', { class: 'sweep' }), h('span', { class: 's-ico' }, '⚔'), h('span', { class: 'lbl' }, 'Cooldown stub'));
  cdBtn.addEventListener('click', () => {
    const now = performance.now();
    if (now < cdUntil) { cdDenied++; cdBtn.classList.remove('shake'); void cdBtn.offsetWidth; cdBtn.classList.add('shake'); audio.play('denied'); haptic([30, 40, 30]); }
    else { cdOk++; cdUntil = now + 10000; audio.play('horn-attack'); }
  });
  const pad = h('div', { style: 'width:220px;height:120px;border:3px dashed #c9cdd6;border-radius:16px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:12px;font-weight:800;color:var(--muted);touch-action:manipulation' }, 'No-zoom test pad: double-tap, pinch, long-press, rapid taps here');
  let padTaps = 0; pad.addEventListener('pointerdown', () => { padTaps++; });
  const stats = h('pre', { class: 'out', style: 'max-height:150px;margin:0;font-size:10px' });
  const evlog = h('pre', { class: 'out', style: 'max-height:150px;margin:0;font-size:10px' });
  const hitLayer = h('div', { style: 'position:fixed;inset:0;pointer-events:none;z-index:60' });
  document.body.append(hitLayer);
  const drawHit = () => {
    hitLayer.innerHTML = '';
    if (!overlay) return;
    let small = 0;
    document.querySelectorAll('button, .chip, input[type=range]').forEach(b => {
      const r = b.getBoundingClientRect(); if (!r.width) return;
      const ok = r.width >= 47.5 && r.height >= 39.5 && (b.tagName !== 'BUTTON' || r.height >= 43.5 || b.classList.contains('tab'));
      const hitOk = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const good = ok && hitOk && (b === hitOk || b.contains(hitOk));
      if (!good) small++;
      hitLayer.append(h('div', { style: `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;outline:2px solid ${good ? 'rgba(49,181,106,.8)' : 'rgba(229,72,61,.9)'};font:700 9px system-ui;color:${good ? '#1f8a4c' : '#b8321d'}` }, `${Math.round(r.width)}×${Math.round(r.height)}`));
    });
    hitLayer.append(h('div', { style: 'position:fixed;bottom:4px;left:50%;transform:translateX(-50%);background:#fff;padding:4px 8px;border-radius:8px;font:800 12px system-ui' }, small ? `${small} targets below size / not hit-testable` : 'All targets ≥48px and hit-testable ✓'));
  };
  const panel = h('div', { class: 'panel', style: 'position:absolute;top:6px;left:50%;transform:translateX(-50%);width:min(560px,96%);padding:8px;max-height:96%;pointer-events:auto' },
    h('div', { class: 'row', style: 'justify-content:space-between' }, h('b', {}, 'INPUT LAB'),
      btn('Hit-test overlay', () => { overlay = !overlay; drawHit(); }, 'btn small'),
      btn('Replay strokes', () => { replay = { t: 0 }; }, 'btn small'),
      btn('Clear', () => { S.clearHalf(0); S.clearHalf(1); S.p[0].flag = { x: 100, y: 360 }; S.p[1].flag = { x: 1180, y: 360 }; recorded.length = 0; }, 'btn small'),
      btn('Menu', () => { location.href = location.pathname; }, 'btn small')),
    h('div', { class: 'row', style: 'align-items:flex-start;margin-top:6px' }, h('div', { style: 'flex:0 0 auto;display:flex;flex-direction:column;gap:6px' }, cdBtn, pad), stats, evlog),
    h('details', {}, h('summary', { style: 'font-weight:800;font-size:12px;min-height:30px' }, 'Manual device checklist'),
      h('ol', { style: 'font-size:12px' },
        ...['Both players draw with one finger each at the same time: both halves get units.', 'Drag a finger from your half across the centre line: units stay clamped to your half; the pointer keeps its owner.',
          'Put a second finger down while drawing: the first stroke continues.', 'Two-finger tap on your half: undo for that player only.', 'Long-press a placed unit or the flag, then drag it.',
          'Double-tap, pinch and long-press the test pad and the canvas: the page never zooms (scale stays 1.00).', 'Rapid taps on toolbar buttons: every tap registers, no zoom.',
          'Rest a palm on the screen: palm contacts are rejected (palm counter rises).', 'Tap the cooldown stub twice: the second tap is denied (shake + buzz + vibration on Android).',
          'Turn on the hit-test overlay: every target is green.', 'Rotate to portrait: the rotate blocker appears.'].map(t => h('li', {}, t)))));
  const wrap = h('div', { style: 'position:absolute;inset:0;pointer-events:none' }, panel);
  document.getElementById('screens').append(wrap);
  game.customFrame = (dt) => {
    R.begin(dt); R.update(dt);
    R.drawBuild(S, { active: -2, hide: [false, false], cursors: [] });
    const g = R.g;
    // recorded strokes replay
    if (replay) {
      replay.t += dt;
      const n = Math.floor(replay.t * 60);
      for (const r of recorded) { g.strokeStyle = TEAM[r.owner].main; g.lineWidth = 2; g.beginPath(); r.pts.slice(0, n).forEach(([x, y], k) => k ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); }
      if (n > Math.max(0, ...recorded.map(r => r.pts.length)) + 30) replay = null;
    }
    // live pointers
    for (const ptr of router.list()) {
      const t = trails.get(ptr.id);
      g.strokeStyle = TEAM[ptr.owner].main; g.lineWidth = 3;
      if (t) { g.beginPath(); t.pts.forEach(([x, y], k) => k ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); }
      g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(ptr.x, ptr.y, 16, 0, 6.28); g.fill(); g.stroke();
      g.fillStyle = '#1c1d22'; g.font = '800 10px system-ui'; g.textAlign = 'center';
      g.fillText(`#${ptr.id} P${ptr.owner + 1}`, ptr.x, ptr.y - 2);
      g.fillText(`${ptr.x.toFixed(0)},${ptr.y.toFixed(0)}`, ptr.x, ptr.y + 10);
      if (ptr.pair) g.fillText('2-finger', ptr.x, ptr.y + 28);
      if (ptr.extra) g.fillText('extra (ignored)', ptr.x, ptr.y + 28);
    }
    const st = router.stats, B = zoomGuard.blocked;
    const cdLeft = Math.max(0, (cdUntil - performance.now()) / 1000);
    cdBtn.querySelector('.sweep').style.background = cdLeft > 0 ? `conic-gradient(rgba(28,29,34,.22) ${cdLeft * 10}%, transparent 0)` : 'none';
    stats.textContent = `active pointers: ${router.activeCount()}\ndown ${st.down}  up ${st.up}  cancel(dropped) ${st.cancel}\npalm rejected ${st.palm}  edge rejected ${st.edge}\navg latency ${(st.latencySum / Math.max(1, st.latencyN)).toFixed(1)}ms  max ${st.maxLatency.toFixed(1)}ms\nviewport scale ${(window.visualViewport ? visualViewport.scale : 1).toFixed(2)}\nzoom blocked: gesture ${B.gesture} dbltap ${B.dbltap} dblclick ${B.dblclick}\n  ctrlwheel ${B.ctrlwheel} key ${B.keyzoom} multitouch ${B.multitouch}\npad taps ${padTaps}  cooldown ok ${cdOk} denied ${cdDenied}\nunits P1 ${S.p[0].units.length}  P2 ${S.p[1].units.length}`;
    evlog.textContent = log.join('\n');
    if (overlay && Math.random() < 0.05) drawHit();
  };
}
