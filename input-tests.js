// Automated input-system tests: synthetic PointerEvents against the real PointerRouter, build model and stance gate.
import { PointerRouter, INPUT_CFG } from './input.js';
import { installNoZoom, zoomGuard } from './nozoom.js';
import { BuildSession } from './build.js';
import { buildDock } from './docks.js';
import { DEFAULT_RULES } from './balance.js';
import { Sim } from './sim.js';
import { Terrain } from './terrain.js';
import { requestStance } from './stances.js';
import { ST } from './units.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const surface = document.getElementById('surface');
const results = [];
let events = [];
let canPick = false;
installNoZoom(document);
const router = new PointerRouter(surface, {
  toLogical: (x, y) => { const r = surface.getBoundingClientRect(); return { x: x - r.left, y: y - r.top }; },
  clamp: () => true,
  canPickUp: () => canPick,
  onEvent: ev => events.push(ev),
});

function pe(type, id, x, y, extra = {}) {
  const r = surface.getBoundingClientRect();
  const e = new PointerEvent(type, { pointerId: id, pointerType: extra.pointerType || 'touch', clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true, isPrimary: !!extra.primary, width: extra.w ?? 20, height: extra.h ?? 20, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
  surface.dispatchEvent(e);
  return e;
}
async function test(name, fn) {
  events = []; canPick = false;
  try { await fn(); results.push([name, true, '']); }
  catch (err) { results.push([name, false, err.message]); }
  router.reset(); events = [];
  await sleep(30);
}
function assert(c, msg) { if (!c) throw new Error(msg); }
const of = (type, owner) => events.filter(e => e.type === type && (owner === undefined || e.owner === owner));

await test('Touch is assigned to a player by start position', async () => {
  pe('pointerdown', 1, 100, 300); pe('pointerdown', 2, 1000, 300);
  const d = of('down');
  assert(d.length === 2 && d[0].owner === 0 && d[1].owner === 1, 'owners: ' + d.map(e => e.owner));
  pe('pointerup', 1, 100, 300); pe('pointerup', 2, 1000, 300);
});

await test('Owner stays locked and coordinates clamp to own half when crossing the centre line', async () => {
  pe('pointerdown', 3, 500, 300);
  for (let x = 500; x <= 1000; x += 50) pe('pointermove', 3, x, 300);
  const mv = of('strokeMove');
  assert(mv.length > 3, 'no stroke moves');
  assert(mv.every(e => e.owner === 0), 'owner changed');
  assert(Math.max(...mv.map(e => e.x)) < 640, 'not clamped: ' + Math.max(...mv.map(e => e.x)));
  pe('pointerup', 3, 1000, 300);
  assert(of('strokeEnd', 0).length === 1, 'no strokeEnd');
});

await test('Two players can draw at the same time', async () => {
  pe('pointerdown', 4, 200, 200); pe('pointerdown', 5, 1100, 200);
  for (let k = 1; k <= 5; k++) { pe('pointermove', 4, 200 + k * 10, 200); pe('pointermove', 5, 1100 - k * 10, 200); }
  assert(of('strokeStart', 0).length === 1 && of('strokeStart', 1).length === 1, 'both strokes should start');
  assert(of('strokeMove', 0).length >= 4 && of('strokeMove', 1).length >= 4, 'both should move');
  pe('pointerup', 4, 250, 200); pe('pointerup', 5, 1050, 200);
  assert(of('strokeEnd').length === 2, 'both should end');
});

await test("A second finger from the same player does not break the first stroke", async () => {
  pe('pointerdown', 6, 100, 100);
  for (let k = 1; k <= 3; k++) pe('pointermove', 6, 100 + k * 10, 100);
  await sleep(INPUT_CFG.twoFingerWindow + 20);
  pe('pointerdown', 7, 300, 400);
  for (let k = 1; k <= 3; k++) { pe('pointermove', 7, 300 + k * 15, 400); pe('pointermove', 6, 130 + k * 10, 100); }
  pe('pointerup', 7, 345, 400);
  pe('pointermove', 6, 180, 100);
  pe('pointerup', 6, 180, 100);
  assert(of('strokeStart', 0).length === 1, 'exactly one stroke expected, got ' + of('strokeStart', 0).length);
  assert(of('strokeMove', 0).every(e => e.id === 6), 'extra finger produced moves');
  assert(of('strokeEnd', 0).length === 1 && of('strokeEnd', 0)[0].id === 6, 'first stroke should end normally');
});

await test('pointercancel ends the stroke cleanly and frees the pointer', async () => {
  pe('pointerdown', 8, 100, 500);
  for (let k = 1; k <= 3; k++) pe('pointermove', 8, 100 + k * 10, 500);
  pe('pointercancel', 8, 130, 500);
  const end = of('strokeEnd');
  assert(end.length === 1 && end[0].cancelled === true, 'cancelled strokeEnd expected');
  assert(router.activeCount() === 0, 'pointer still tracked');
});

await test('Palm rejection ignores very large contacts', async () => {
  pe('pointerdown', 9, 200, 300, { w: 90, h: 90 });
  pe('pointermove', 9, 260, 300, { w: 90, h: 90 });
  pe('pointerup', 9, 260, 300, { w: 90, h: 90 });
  assert(events.length === 0, 'palm produced events: ' + events.map(e => e.type));
  assert(router.stats.palm >= 1, 'palm counter');
});

await test('Quick tap produces a tap (not a stroke)', async () => {
  pe('pointerdown', 10, 300, 300); pe('pointerup', 10, 301, 300);
  assert(of('tap', 0).length === 1 && of('strokeStart').length === 0, 'tap expected');
});

await test('Two-finger tap by one player = one undo gesture', async () => {
  pe('pointerdown', 11, 200, 300); await sleep(20); pe('pointerdown', 12, 260, 320);
  await sleep(40);
  pe('pointerup', 11, 200, 300); pe('pointerup', 12, 260, 320);
  assert(of('twoFingerTap', 0).length === 1, 'twoFingerTap count ' + of('twoFingerTap').length);
  assert(of('strokeStart').length === 0 && of('tap').length === 0, 'no strokes or taps');
});

await test('Long-press on an item picks it up and drags it', async () => {
  canPick = true;
  pe('pointerdown', 13, 200, 200);
  await sleep(INPUT_CFG.longPress + 60);
  pe('pointermove', 13, 240, 220); pe('pointerup', 13, 240, 220);
  assert(of('longPress').length === 1 && of('dragMove').length >= 1 && of('dragEnd').length === 1, 'long press flow: ' + events.map(e => e.type).join(','));
});

await test('Holding still (no item) commits a stroke after the hold delay', async () => {
  pe('pointerdown', 14, 300, 300); await sleep(INPUT_CFG.commitHold + 50);
  assert(of('strokeStart').length === 1, 'stroke should start by hold');
  pe('pointerup', 14, 300, 300);
});

await test('Build model: tap places, undo removes, redo restores; clamped to own half', async () => {
  const rules = JSON.parse(JSON.stringify(DEFAULT_RULES));
  const S = new BuildSession(rules);
  S.p[0].tool = { kind: 'unit', type: 'gunner' };
  assert(S.tap(0, 200, 300).ok, 'tap place');
  assert(S.p[0].units.length === 1, 'one unit');
  assert(S.undo(0) && S.p[0].units.length === 0, 'undo');
  assert(S.redo(0) && S.p[0].units.length === 1, 'redo');
  const bad = S.tap(0, 900, 300);
  assert(!bad.ok && bad.reason === 'enemy', 'enemy half rejected');
  assert(S.placeFlag(0, 620, 300).ok === false, 'flag within 40 of centre rejected');
  assert(S.placeFlag(0, 120, 300).ok === true, 'flag ok');
});

await test('Toolbar hit-testing: every target is at least 48px wide and hit-testable', async () => {
  const S = new BuildSession(JSON.parse(JSON.stringify(DEFAULT_RULES)));
  const fake = { dock: [document.getElementById('tdock0'), document.getElementById('tdock1')], session: S, lockIn() {}, feedback() {}, toggleCompact() {} };
  const docks = [buildDock(fake, 0), buildDock(fake, 1)];
  await sleep(350);
  let bad = [];
  for (const tab of ['units', 'terrain', 'more']) {
    docks.forEach(d => d.setTab(tab));
    await sleep(50);
    for (const el of document.querySelectorAll('#dockHost button')) {
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      if (r.width < 47.5 || r.height < 39.5) bad.push(`${el.textContent.trim()} ${Math.round(r.width)}x${Math.round(r.height)}`);
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!(hit === el || el.contains(hit))) bad.push(`${el.textContent.trim()} not hit-testable`);
    }
  }
  window.scrollTo(0, 0);
  assert(bad.length === 0, bad.slice(0, 6).join('; '));
});

await test('Stance cooldown refuses early taps; same-stance tap does not consume cooldown', async () => {
  const rules = { ...JSON.parse(JSON.stringify(DEFAULT_RULES)), cooldown: 10 };
  const sim = new Sim({ terrain: new Terrain(), armies: [{ units: [{ type: 'gunner', x: 100, y: 100 }], flag: { x: 60, y: 360 }, stance: 'attack' }, { units: [{ type: 'gunner', x: 1100, y: 100 }], flag: { x: 1220, y: 360 }, stance: 'attack' }], rules, seed: 1, headless: true });
  assert(requestStance(sim, 0, ST.DEFENCE) === 'cooldown', 'cooldown should start at battle start');
  for (let k = 0; k < 301; k++) sim.step();
  assert(requestStance(sim, 0, ST.ATTACK) === 'same', 'same stance');
  assert(requestStance(sim, 0, ST.DEFENCE) === 'ok', 'should be allowed after 10s');
  assert(requestStance(sim, 0, ST.REGROUP) === 'cooldown', 'second tap refused');
  assert(Math.abs(sim.stance[0].cooldown - 10) < 0.01, 'cooldown restarted');
});

await test('No pinch / double-tap / ctrl-wheel / key zoom reaches the page', async () => {
  const ev = (e) => { document.body.dispatchEvent(e); return e.defaultPrevented; };
  const g = new Event('gesturestart', { cancelable: true, bubbles: true });
  assert(ev(g), 'gesturestart not prevented');
  assert(ev(new WheelEvent('wheel', { ctrlKey: true, deltaY: -50, cancelable: true, bubbles: true })), 'ctrl+wheel not prevented');
  assert(ev(new MouseEvent('dblclick', { cancelable: true, bubbles: true })), 'dblclick not prevented');
  assert(ev(new KeyboardEvent('keydown', { key: '=', ctrlKey: true, cancelable: true, bubbles: true })), 'ctrl+= not prevented');
  let touchOk = 'skipped';
  try {
    const t1 = new Touch({ identifier: 1, target: surface, clientX: 10, clientY: 10 }), t2 = new Touch({ identifier: 2, target: surface, clientX: 50, clientY: 50 });
    const ts = new TouchEvent('touchstart', { touches: [t1, t2], cancelable: true, bubbles: true });
    surface.dispatchEvent(ts); assert(ts.defaultPrevented, 'two-finger touchstart not prevented');
    const e1 = new TouchEvent('touchend', { cancelable: true, bubbles: true, changedTouches: [t1] }); document.body.dispatchEvent(e1);
    const e2 = new TouchEvent('touchend', { cancelable: true, bubbles: true, changedTouches: [t1] }); document.body.dispatchEvent(e2);
    assert(e2.defaultPrevented, 'second quick touchend (double-tap) not prevented');
    touchOk = 'ok';
  } catch (e) { if (e.message.includes('not prevented')) throw e; }
  const meta = document.querySelector('meta[name=viewport]').content;
  assert(meta.includes('user-scalable=no') && meta.includes('maximum-scale=1'), 'viewport meta');
  assert(getComputedStyle(surface).touchAction === 'none', 'touch-action none on surface');
  results.push(['  (touch-event part: ' + touchOk + ')', true, '']);
});

// ---- report ----
const pass = results.filter(r => r[1]).length;
const rep = document.getElementById('report');
rep.innerHTML = `<b>${pass}/${results.length} passed</b><br>` + results.map(([n, ok, m]) => `<div class="${ok ? 'pass' : 'fail'}">${ok ? '✓' : '✗'} ${n}${m ? ' — ' + m : ''}</div>`).join('');
window.__results = { pass, total: results.length, results };
