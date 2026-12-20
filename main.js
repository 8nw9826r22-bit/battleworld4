// App controller: menu -> setup -> sequential hidden build -> START -> battle -> results.
import { ARENA, DEFAULT_RULES, TYPES, UNITS, SIM, STANCE, PACE } from './balance.js';
import { loadPrefs, prefs, savePrefs, haptic } from './settings.js';
import { installNoZoom } from './nozoom.js';
import { PointerRouter } from './input.js';
import { Renderer } from './render.js';
import { setPalette, setContrast, TEAM } from './sprites.js';
import { audio, eventSound } from './audio.js';
import { BuildSession } from './build.js';
import { Sim } from './sim.js';
import { requestStance } from './stances.js';
import { ST } from './units.js';
import { h, btn, chips, toggle, Screens, settingsPanel, setupPanel, rulesSummary, unitGuide, stanceGuide, howToPanel, stopGuideAnims, confetti } from './ui.js';
import { buildDock, battleDock, waitingDock, KEYS, STYLES } from './docks.js';
import { RNG } from './rng.js';
import { Terrain, T } from './terrain.js';

const $ = id => document.getElementById(id);
const clone = o => JSON.parse(JSON.stringify(o));
const TEAMNAME = ['Blue', 'Red'];

class Game {
  constructor() {
    loadPrefs();
    installNoZoom(document);
    setPalette(prefs.colorBlind); setContrast(prefs.contrast);
    this.cv = $('cv');
    this.renderer = new Renderer(this.cv);
    this.renderer.setQuality(prefs.quality);
    this.screens = new Screens($('screens'));
    this.dock = [$('dockL'), $('dockR')];
    this.state = 'menu';
    this.rules = clone(DEFAULT_RULES);
    this.session = null; this.sim = null; this.demo = null;
    this.paused = false; this.speed = 1; this.slowmo = 1;
    this.cursors = new Map(); this.hover = null;
    this.feedbackT = [0, 0];
    this.frameEMA = 16; this.slowFrames = 0; this.fastFrames = 0;
    this.lastHud = 0;
    this.router = new PointerRouter(this.cv, {
      toLogical: (x, y) => this.renderer.toLogical(x, y),
      clamp: () => this.state === 'build',
      ownerFilter: owner => this.state === 'build' ? owner === this.active && !this.paused : false,
      canPickUp: (owner, x, y) => this.state === 'build' && this.session && !!this.session.itemAt(owner, x, this.placeY(y, 'touch')) && this.session.p[owner].tool.kind !== 'terrain',
      onEvent: ev => this.onInput(ev),
      onHover: (x, y) => { this.hover = { x, y }; },
    });
    this.cv.addEventListener('pointerleave', () => { this.hover = null; });
    window.addEventListener('resize', () => this.onResize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.onResize(), 200));
    document.addEventListener('visibilitychange', () => { if (document.hidden) { this.autoPause(); this.router.reset(); } else this.requestWakeLock(); });
    window.addEventListener('blur', () => this.router.reset());
    window.addEventListener('keydown', e => this.onKey(e));
    const firstGesture = () => { audio.init(); audio.music(prefs.music && (this.state === 'menu' || this.state === 'battle')); if (matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches) this.fullscreen(true); };
    window.addEventListener('pointerdown', firstGesture, { once: true, capture: true });
    window.addEventListener('keydown', firstGesture, { once: true, capture: true });
    this.onResize();
    this.last = performance.now();
    requestAnimationFrame(t => this.frame(t));
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
    const q = new URLSearchParams(location.search);
    if (q.has('inputlab')) import('./inputlab.js').then(m => m.startInputLab(this));
    else if (q.has('balance')) import('./balance-page.js').then(m => m.startBalancePage(this));
    else this.menu();
  }

  // ---------------- layout ----------------
  onResize() {
    const portrait = innerHeight > innerWidth;
    $('rotate').classList.toggle('hidden', !portrait);
    if (portrait) this.autoPause();
    const wasCompact = document.body.classList.contains('compact');
    document.body.classList.toggle('compact', this.forceCompact || innerHeight < 430 || innerWidth < 760);
    if (wasCompact !== document.body.classList.contains('compact') && this.bdock && this.state === 'build') this.bdock.rerender();
    requestAnimationFrame(() => { this.renderer.resize(); this.positionCurtains(); });
  }
  toggleCompact() { this.forceCompact = !this.forceCompact; this.onResize(); }
  positionCurtains() {
    const a = this.renderer.arenaRect();
    const L = $('curtainL'), R = $('curtainR');
    L.style.left = '0px'; L.style.width = (a.x + a.w / 2) + 'px';
    R.style.right = '0px'; R.style.width = (this.renderer.w - a.x - a.w / 2) + 'px';
  }
  openDocks(open) { this.dock.forEach(d => d.classList.toggle('open', open)); setTimeout(() => this.onResize(), 320); }
  async fullscreen(auto = false) {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape').catch(() => {});
    } catch (e) { /* not allowed: ignore */ }
  }
  async requestWakeLock() {
    if (!('wakeLock' in navigator) || !(this.state === 'battle' || this.state === 'build' || this.state === 'ready')) return;
    try { this.wake = await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ }
  }
  releaseWakeLock() { try { this.wake && this.wake.release(); } catch (e) { /* ignore */ } this.wake = null; }

  // ---------------- menu & screens ----------------
  menu() {
    this.state = 'menu'; this.paused = false;
    this.cleanupMatch();
    this.openDocks(false);
    stopGuideAnims();
    this.startDemo();
    audio.music(prefs.music);
    let taps = 0;
    const dev = h('div', { class: 'dev' },
      h('a', { href: '?inputlab=1' }, 'Input Lab'), h('a', { href: '?balance=1' }, 'Balance simulator'), h('a', { href: 'input.html' }, 'Input tests'));
    const title = h('h1', { class: 'title', onclick: () => { if (++taps >= 5) dev.classList.add('show'); } }, h('span', { class: 'b' }, 'BATTLE'), ' ', h('span', { class: 'r' }, 'DRAW'), h('small', {}, 'FLAG WARS'));
    const el = h('div', { class: 'menu' },
      h('div', {}, title, h('p', { style: 'max-width:300px;color:var(--muted);font-weight:700' }, 'Two players, one screen. Draw your army, plant your flag, then command the battle with live stances. Steal the enemy flag to win.'), dev),
      h('div', { class: 'menu-col' },
        btn('▶  PLAY', () => this.setup(), 'btn primary'),
        btn('🎲 Random Test Battle', () => this.randomPanel(), 'btn blue'),
        Object.assign(btn(this.seenHowTo ? 'How to Play' : '✨ New? How to Play', () => { this.seenHowTo = true; this.showPanel(howToPanel(() => this.menu(), () => this.practice())); }), { style: this.seenHowTo ? '' : 'animation:pulse 1s infinite alternate;border-color:#ffd23f' }),
        btn('Unit Guide', () => this.showPanel(unitGuide(() => this.menu()))),
        btn('Stance Guide', () => this.showPanel(stanceGuide(() => this.menu()))),
        btn('Settings', () => this.showPanel(settingsPanel(() => this.menu(), { onChange: k => this.prefsChanged(k) }))),
        btn('⛶ Fullscreen', () => this.fullscreen()),
      ));
    this.screens.show(el, 'glass');
  }
  showPanel(p) { this.screens.show(p, 'glass'); }
  prefsChanged(k) {
    setPalette(prefs.colorBlind); setContrast(prefs.contrast);
    this.renderer.setQuality(prefs.quality); this.renderer.resize();
    audio.apply();
    if (k === '*') { setPalette(false); }
  }
  startDemo() {
    const t = new Terrain();
    t.paintCircle(520, 200, 18, T.TREE); t.paintCircle(760, 520, 18, T.TREE); t.paintCircle(640, 360, 26, T.WATER);
    const mk = (team) => {
      const units = []; const dir = team === 0 ? 1 : -1;
      const add = (type, n, x, y) => { for (let k = 0; k < n; k++) units.push({ type, x: x + (k % 4) * 12 * -dir, y: y + Math.floor(k / 4) * 13, stroke: team * 10 + TYPES.indexOf(type) }); };
      add('roman', 12, 640 - dir * 220, 300); add('gunner', 8, 640 - dir * 290, 230); add('archer', 6, 640 - dir * 330, 420);
      add('ninja', 4, 640 - dir * 260, 480); add('grenadier', 2, 640 - dir * 360, 340); add('flame', 2, 640 - dir * 240, 400); add('sniper', 2, 640 - dir * 400, 300);
      return { units, flag: { x: team === 0 ? 90 : 1190, y: 360 }, stance: 'attack' };
    };
    this.demo = new Sim({ terrain: t, armies: [mk(0), mk(1)], rules: { ...clone(DEFAULT_RULES), battleTimer: 120, onTimeout: 'points' }, seed: (Math.random() * 1e6) | 0, pace: PACE });
    this.demoAcc = 0;
  }

  setup(keep = false) {
    this.state = 'setup';
    stopGuideAnims();
    if (!keep) this.rules = clone(this.lastRules || DEFAULT_RULES);
    this.screens.show(setupPanel(this.rules, (reset) => reset ? this.setup(true) : this.rulesCard(), () => this.menu()), 'glass');
  }
  rulesCard() {
    this.state = 'rules';
    const acc = [false, false];
    let first = this.rules.firstBuilder;
    const accBtns = [0, 1].map(p => btn(`${TEAMNAME[p]}: Accept ✓`, e => {
      acc[p] = !acc[p]; e.target.classList.toggle('on', acc[p]); e.target.textContent = acc[p] ? `${TEAMNAME[p]} accepted ✓` : `${TEAMNAME[p]}: Accept ✓`;
      if (acc[0] && acc[1]) go();
    }, 'btn ' + (p ? 'red' : 'blue')));
    const coin = h('div', { style: 'font-size:40px;text-align:center;height:50px' });
    const go = () => {
      accBtns.forEach(b => b.disabled = true);
      this.rules.firstBuilder = first;
      this.lastRules = clone(this.rules);
      if (first === 'coin') {
        let k = 0; const r = Math.random() < 0.5 ? 0 : 1;
        const iv = setInterval(() => { coin.textContent = k % 2 ? '🔵' : '🔴'; coin.style.transform = `rotateY(${k * 90}deg)`; audio.play('click'); if (++k > 12) { clearInterval(iv); coin.textContent = r ? '🔴 Red builds first' : '🔵 Blue builds first'; coin.style.fontSize = '22px'; setTimeout(() => this.startMatch(r), 900); } }, 110);
      } else this.startMatch(first === 'red' ? 1 : 0);
    };
    this.screens.show(h('div', { class: 'panel wide' },
      h('h2', {}, 'Rules card'), rulesSummary(this.rules),
      h('div', { class: 'field' }, h('span', {}, 'Who builds first?'), chips([['Blue', 'blue'], ['Red', 'red'], ['Coin flip', 'coin']], first, v => { first = v; })),
      coin,
      h('div', { class: 'accept-row' }, accBtns[0], btn('Change', () => this.setup(true)), accBtns[1])), 'glass');
  }

  // ---------------- build phase ----------------
  startMatch(firstPlayer, practice = false) {
    this.cleanupMatch();
    this.demo = null;
    this.isPractice = practice; this.isRandom = false;
    this.firstPlayer = firstPlayer;
    this.session = new BuildSession(this.rules);
    this.order = [firstPlayer, 1 - firstPlayer];
    this.turn = 0;
    audio.music(false);
    this.openDocks(true);
    this.setCurtain(0, null); this.setCurtain(1, null);
    if (practice) this.preparePracticeEnemy();
    this.nextTurn();
  }
  practice() {
    this.rules = clone(DEFAULT_RULES);
    Object.assign(this.rules, { hidden: false, buildTimer: 0, battleTimer: 120 });
    this.startMatch(0, true);
    this.toast('Practice: draw with your finger, tap LOCK IN, then use the stance pad!');
  }
  preparePracticeEnemy() {
    const S = this.session;
    S.p[1].flag = { x: 1170, y: 360 };
    let id = 9000;
    const add = (type, n, x, y) => { for (let k = 0; k < n; k++) S.p[1].units.push({ type, x: x + (k % 5) * 13, y: y + Math.floor(k / 5) * 13, stroke: id }); id++; };
    add('roman', 15, 880, 300); add('gunner', 10, 950, 220); add('archer', 8, 960, 440); add('ninja', 4, 900, 520);
    S.p[1].locked = true;
  }
  nextTurn() {
    const p = this.order[this.turn];
    this.active = -1;
    this.state = 'handoff';
    const other = 1 - p;
    waitingDock(this, p, '…'); waitingDock(this, other, this.session.p[other].locked ? 'Locked in ✓' : 'Waiting');
    if (this.session.p[p].locked) { this.turn++; if (this.turn < 2) return this.nextTurn(); return this.readyToStart(); }
    if (!this.rules.hidden || this.isPractice) return this.beginTurn(p);
    // curtains on both halves during the handoff
    this.setCurtain(0, this.session.p[0].locked ? 'Locked in' : 'Waiting'); this.setCurtain(1, this.session.p[1].locked ? 'Locked in' : 'Waiting');
    const ready = btn("I'm ready", () => this.beginTurn(p), 'btn primary ' + (p ? 'red' : 'blue'));
    const card = h('div', { class: 'handoff p' + p, style: 'width:100%' },
      h('h1', {}, `${TEAMNAME[p].toUpperCase()}'S TURN`),
      h('div', { class: 'eye' }, `${TEAMNAME[other]}, look away! 🙈`),
      h('div', { class: 'field', style: 'align-items:center;margin-bottom:14px' }, h('span', {}, 'Your play style at the start of the battle'),
        chips(STYLES.map(([k, ico, l]) => [ico + ' ' + l, k]), this.session.p[p].stance, v => { this.session.p[p].stance = v; })),
      h('div', { class: 'handoff-row', style: p === 0 ? '' : 'flex-direction:row-reverse' }, ready, h('div', { style: 'color:var(--muted);font-weight:700;font-size:13px;max-width:50%' }, this.rules.buildTimer ? `You have ${this.rules.buildTimer}s. ` : '', 'Place your flag, draw terrain and units, then LOCK IN. You can still change your play style in the dock.')));
    this.screens.show(card, 'solid');
  }
  beginTurn(p) {
    this.screens.clear();
    this.state = 'build'; this.active = p;
    this.requestWakeLock();
    const other = 1 - p;
    this.setCurtain(p, null);
    if (this.rules.hidden && !this.isPractice) this.setCurtain(other, this.session.p[other].locked ? 'Locked in' : 'Waiting');
    else this.setCurtain(other, null);
    this.bdock = buildDock(this, p);
    waitingDock(this, other, this.session.p[other].locked ? 'Locked in ✓' : 'Waiting for ' + TEAMNAME[p]);
    this.dock[other].classList.add('dim'); this.dock[p].classList.remove('dim');
    this.buildTimeLeft = this.rules.buildTimer || 0;
    this.lastSessVer = -1;
    if (!this.session.p[p].flag) this.session.p[p].tool = { kind: 'flag' }, this.bdock.setTab('units'), this.toast(`${TEAMNAME[p]}: place your flag first 🚩`);
  }
  lockIn(p, auto = false) {
    const S = this.session;
    if (this.state !== 'build' || this.active !== p) return;
    if (auto) { if (!S.p[p].flag) S.autoFlag(p); if (!S.canLock(p)) S.carvePath(p); }
    if (!S.canLock(p)) { this.feedback(p, 'bad'); return; }
    S.p[p].locked = true; S.p[p].stroke = null; S.p[p].selection = [];
    audio.play('lock'); haptic(20);
    this.dock[p].classList.remove('dim');
    if (this.rules.hidden && !this.isPractice) this.setCurtain(p, 'Locked in');
    this.turn++;
    if (this.turn < 2) this.nextTurn(); else this.readyToStart();
  }
  readyToStart() {
    this.state = 'ready'; this.active = -1;
    this.screens.clear();
    waitingDock(this, 0, 'Locked in ✓'); waitingDock(this, 1, 'Locked in ✓');
    this.dock.forEach(d => d.classList.remove('dim'));
    if (this.rules.hidden && !this.isPractice) { this.setCurtain(0, 'Locked in'); this.setCurtain(1, 'Locked in'); }
    const wrap = $('startWrap'), b = $('startBtn'), fill = b.querySelector('.fill');
    wrap.classList.remove('hidden');
    let t0 = 0, raf = 0;
    const tick = () => { const f = Math.min(1, (performance.now() - t0) / 1000); fill.style.height = (f * 100) + '%'; if (f >= 1) { stop(); wrap.classList.add('hidden'); this.countdown(); return; } raf = requestAnimationFrame(tick); };
    const stop = () => { cancelAnimationFrame(raf); fill.style.height = '0%'; b.onpointerup = b.onpointercancel = b.onpointerleave = null; };
    b.onpointerdown = e => { e.preventDefault(); audio.init(); t0 = performance.now(); haptic(10); raf = requestAnimationFrame(tick); b.onpointerup = b.onpointercancel = b.onpointerleave = stop; };
  }
  countdown() {
    this.state = 'countdown';
    $('startWrap').classList.add('hidden');
    const cd = $('countdown');
    cd.classList.remove('hidden');
    // dramatic reveal
    for (const id of ['curtainL', 'curtainR']) { const c = $(id); if (!c.classList.contains('hidden')) { c.classList.add('lift'); setTimeout(() => { c.classList.add('hidden'); c.classList.remove('lift'); }, 950); } }
    const seq = ['3', '2', '1', 'FIGHT!'];
    let k = 0;
    const step = () => {
      cd.innerHTML = '';
      const s = h('span', { class: k === 3 ? 'fight' : '' }, seq[k]);
      cd.append(s);
      audio.play(k === 3 ? 'fight' : 'count'); haptic(k === 3 ? 40 : 10);
      if (k === 3) { this.startBattle(); setTimeout(() => cd.classList.add('hidden'), 800); return; }
      k++; setTimeout(step, 750);
    };
    step();
  }

  // ---------------- battle ----------------
  startBattle() {
    const S = this.session;
    for (const p of [0, 1]) if (!S.p[p].flag) S.autoFlag(p);
    this.sim = new Sim({ terrain: S.terrain, armies: S.armies(), rules: this.rules, seed: (Math.random() * 1e9) | 0, pace: PACE });
    this.sim.showDmg = this.rules.dmgNumbers;
    this.remainingForReinf = [0, 1].map(p => Object.fromEntries(TYPES.map(t => [t, S.remaining(p, t)])));
    this.state = 'battle'; this.paused = false; this.speed = this.rules.speed || 1; this.slowmo = 1; this.acc = 0;
    this.renderer.corpses = []; this.renderer.dying = []; this.renderer.fx = []; this.renderer.camTarget = null;
    this.pads = [battleDock(this, 0), battleDock(this, 1)];
    this.dock.forEach(d => d.classList.remove('dim'));
    this.buildHud();
    audio.music(prefs.music);
    this.requestWakeLock();
  }
  buildHud() {
    const hud = $('hud');
    hud.innerHTML = '';
    hud.classList.remove('hidden');
    this.hudEls = {
      fb: h('span', { class: 'flagst b' }), fr: h('span', { class: 'flagst r' }),
      bar: h('i', { style: 'width:50%' }), timer: h('span', {}),
      speed: h('button', { onclick: () => { this.speed = this.speed === 1 ? 2 : this.speed === 2 ? 4 : 1; this.hudEls.speed.textContent = this.speed + '×'; audio.play('click'); } }, (this.speed || 1) + '×'),
      pause: h('button', { onclick: () => this.pause() }, 'II'),
    };
    const E = this.hudEls;
    hud.append(h('div', { class: 'pill' }, E.fb, h('div', { class: 'armybar' }, E.bar), E.fr), h('div', { class: 'pill' }, E.timer), E.speed, E.pause);
  }
  updateHud() {
    const sim = this.sim, E = this.hudEls; if (!sim || !E) return;
    const fs = f => f.state === 'base' ? '🚩 safe' : f.state === 'dropped' ? '⚠ dropped ' + Math.ceil(f.dropT / sim.pace) + 's' : '🏃 stolen!';
    E.fb.textContent = fs(sim.flags[0]) + ' ' + sim.alive[0];
    E.fr.textContent = sim.alive[1] + ' ' + fs(sim.flags[1]);
    const v0 = sim.armyValue(0), v1 = sim.armyValue(1);
    E.bar.style.width = (v0 + v1 > 0 ? v0 / (v0 + v1) * 100 : 50) + '%';
    const bt = this.rules.battleTimer;
    const t = bt ? Math.max(0, bt - sim.time / sim.pace) : sim.time / sim.pace; // real seconds
    E.timer.textContent = (sim.suddenDeath ? '☠ ' : bt ? '⏱ ' : '') + Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
    this.pads.forEach(pd => pd.update(sim));
  }
  stanceTap(p, s, el) {
    if (!this.sim || this.state !== 'battle' || this.paused) return;
    const r = requestStance(this.sim, p, s);
    if (r === 'ok') { haptic(15); this.sim.stance[p].changes; }
    else if (r === 'same') { /* no cooldown used */ }
    else {
      el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
      audio.play('denied'); haptic([30, 40, 30]);
      if (r === 'dimmed') this.toast('Your flag is being carried — hunt the carrier!');
    }
    this.updateHud();
  }
  reinforce(p) {
    if (!this.sim) return;
    if (!this.sim.reinforce(p, this.remainingForReinf[p])) { audio.play('denied'); haptic(30); }
  }
  pause() {
    if (this.state !== 'battle' || this.paused || !this.sim || this.sim.over) return;
    this.paused = true;
    const fsel = { who: -1, ok: [false, false] };
    const forfeitBox = h('div', {});
    const renderForfeit = () => {
      forfeitBox.innerHTML = '';
      if (fsel.who < 0) forfeitBox.append(h('div', { class: 'btns' }, btn('Blue forfeits…', () => { fsel.who = 0; renderForfeit(); }, 'btn small'), btn('Red forfeits…', () => { fsel.who = 1; renderForfeit(); }, 'btn small')));
      else forfeitBox.append(h('p', {}, `${TEAMNAME[fsel.who]} forfeits. Both players must confirm:`), h('div', { class: 'accept-row' },
        ...[0, 1].map(p => btn(fsel.ok[p] ? `${TEAMNAME[p]} confirmed ✓` : `${TEAMNAME[p]}: confirm`, () => { fsel.ok[p] = true; if (fsel.ok[0] && fsel.ok[1]) { this.resume(); this.sim.forfeit(fsel.who); } else renderForfeit(); }, 'btn ' + (p ? 'red' : 'blue'))),
        btn('Cancel', () => { fsel.who = -1; fsel.ok = [false, false]; renderForfeit(); })));
    };
    renderForfeit();
    const keys = h('p', { style: 'font-size:12px;color:var(--muted)' }, `Keyboard — Blue: Attack/Defence/Regroup/Hold = A/S/D/G. Red: J/K/L/'. Space/Esc: pause.`);
    this.screens.show(h('div', { class: 'panel', style: 'width:min(560px,100%)' }, h('h2', {}, 'Paused'),
      h('div', { class: 'btns' }, btn('Resume', () => this.resume(), 'btn primary'), btn('Restart', () => { this.paused = false; this.rematch(false); }), btn('Settings', () => this.showPanel(settingsPanel(() => { this.paused = false; this.pause(); }, { onChange: k => this.prefsChanged(k) }))), btn('Quit to menu', () => this.menu())),
      h('h3', {}, 'Forfeit'), forfeitBox, keys), 'glass');
  }
  resume() { this.paused = false; this.screens.clear(); this.last = performance.now(); }
  autoPause() {
    if (this.state === 'battle' && !this.paused && this.sim && !this.sim.over) this.pause();
  }

  // ---------------- input ----------------
  placeY(y, ptype) { return ptype === 'touch' ? y - 24 / Math.max(0.3, this.renderer.s) : y; }
  onInput(ev) {
    if (this.state !== 'build' || !this.session) return;
    const S = this.session, p = ev.owner;
    if (ev.type === 'denied') { if (this.state === 'build') this.feedback(this.active, 'bad'); return; }
    const ptr = this.router.ptrs.get(ev.id);
    const isTouch = ev.pointerType === 'touch' || (ptr && ptr.type === 'touch');
    const y = this.placeY(ev.y, isTouch ? 'touch' : 'mouse');
    let r = null;
    switch (ev.type) {
      case 'down': this.cursors.set(ev.id, { owner: p, x: ev.x, y, fx: ev.x, fy: ev.y, touch: isTouch, bad: false }); break;
      case 'strokeStart': r = S.begin(p, ev.x, y); this.cursorAt(ev.id, p, ev.x, ev.y, y, r, isTouch); if (r.ok !== false) audio.play('pop'); break;
      case 'strokeMove': { const before = S.p[p].units.length; r = S.extend(p, ev.x, y); if (S.p[p].units.length > before) audio.play('pop'); this.cursorAt(ev.id, p, ev.x, ev.y, y, r, isTouch); break; }
      case 'strokeEnd': r = S.end(p, ev.x, y, ev.cancelled); this.cursors.delete(ev.id); if (S.p[p].tool.kind === 'unit' && ['block', 'column', 'ring'].includes(S.p[p].mode)) audio.play('pop'); break;
      case 'tap': r = S.tap(p, ev.x, y); this.cursors.delete(ev.id); if (r.ok) audio.play('pop'); break;
      case 'longPress': if (S.pickUp(p, ev.x, y)) { haptic(15); audio.play('click'); } break;
      case 'dragMove': S.dragTo(p, ev.x, y); this.cursorAt(ev.id, p, ev.x, ev.y, y, { ok: true }, isTouch); break;
      case 'dragEnd': r = S.drop(p); this.cursors.delete(ev.id); break;
      case 'twoFingerTap': if (S.undo(p)) { this.feedback(p, 'undo'); this.toast('Undo'); } break;
      case 'cancel': this.cursors.delete(ev.id); break;
    }
    if (r && r.ok === false && r.reason && r.reason !== 'crowded') this.feedback(p, 'bad', r.reason);
    if (this.bdock) this.bdock.refresh();
  }
  cursorAt(id, owner, fx, fy, y, r, touch) {
    const c = this.cursors.get(id) || {};
    Object.assign(c, { owner, x: fx, y, fx, fy, touch, bad: r && r.ok === false && r.reason && r.reason !== 'crowded' });
    if (c.bad) c.badT = performance.now();
    this.cursors.set(id, c);
  }
  feedback(p, kind, reason) {
    const now = performance.now();
    if (kind === 'bad') {
      if (now - this.feedbackT[p] < 250) return;
      this.feedbackT[p] = now; haptic(25); audio.play('denied');
      const msg = { enemy: "Can't place on the enemy half", terrain: "Can't place there", flag: 'Too close to the flag', centre: 'Flag must be 40+ from the centre line', limit: 'Limit reached', locked: 'Locked in' }[reason];
      if (msg) this.toast(msg, 'bad' + reason);
    } else if (kind === 'undo' || kind === 'redo') { audio.play('click'); if (this.bdock) this.bdock.refresh(); }
  }
  onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'escape' || k === ' ') { if (this.state === 'battle') { e.preventDefault(); this.paused ? this.resume() : this.pause(); } return; }
    for (const p of [0, 1]) {
      const K = KEYS[p];
      if (this.state === 'battle' && this.sim) {
        const si = K.stances.indexOf(k);
        if (si >= 0) { e.preventDefault(); this.stanceTap(p, si, this.pads[p].btns[si]); return; }
      }
      if (this.state === 'build' && this.active === p && this.session) {
        const S = this.session, P = S.p[p];
        const ui = K.units.indexOf(k); if (ui >= 0) { P.tool = { kind: 'unit', type: TYPES[ui] }; this.bdock.setTab('units'); return; }
        const ti = K.terrain.indexOf(k); if (ti >= 0) { P.tool = { kind: 'terrain', name: ['wall', 'water', 'lava', 'mine', 'tree'][ti] }; this.bdock.setTab('terrain'); return; }
        if (k === K.undo) { S.undo(p); this.bdock.refresh(); return; }
        if (k === K.redo) { S.redo(p); this.bdock.refresh(); return; }
        if (k === K.flag) { P.tool = { kind: 'flag' }; this.bdock.setTab('units'); return; }
      }
    }
  }

  // ---------------- curtains, toasts, banners ----------------
  setCurtain(p, text) {
    const c = $(p === 0 ? 'curtainL' : 'curtainR');
    if (!text) { c.classList.add('hidden'); return; }
    c.classList.remove('hidden', 'lift');
    c.querySelector('.curtain-text').textContent = (p === 0 ? 'Blue: ' : 'Red: ') + text;
  }
  toast(text, key) {
    const now = performance.now();
    this.toastKeys = this.toastKeys || {};
    if (key && this.toastKeys[key] && now - this.toastKeys[key] < 1500) return;
    if (key) this.toastKeys[key] = now;
    const box = $('toasts');
    while (box.children.length > 3) box.firstChild.remove();
    const t = h('div', { class: 'toast' }, text);
    box.append(t); setTimeout(() => t.remove(), 2700);
  }
  banner(text, color) {
    const b = $('banner');
    b.textContent = text; b.style.color = color || 'var(--ink)';
    b.classList.remove('hidden', 'show'); void b.offsetWidth; b.classList.add('show');
    clearTimeout(this.bannerT); this.bannerT = setTimeout(() => b.classList.add('hidden'), 1700);
  }

  // ---------------- results ----------------
  showResult() {
    const sim = this.sim;
    this.state = 'result';
    this.releaseWakeLock();
    $('hud').classList.add('hidden');
    const w = sim.winner;
    const reasons = { flag: 'captured the enemy flag!', 'flag-tie': 'won a simultaneous capture on army value', elimination: 'eliminated the enemy army', 'timeout-points': 'had more army points at timeout', 'timeout-draw': '', forfeit: 'won by forfeit', mutual: '', empty: '', cap: '' };
    const head = w < 0 ? h('h1', {}, 'DRAW') : h('h1', { style: 'color:' + TEAM[w].main }, `${TEAMNAME[w].toUpperCase()} WINS!`);
    const why = w < 0 ? ({ mutual: 'Both armies were wiped out.', 'timeout-draw': 'Time ran out.', empty: 'No armies were placed.' }[sim.reason] || 'Even match.') : `${TEAMNAME[w]} ${reasons[sim.reason] || ''}`;
    const st = sim.stats;
    const row = (k, a, b) => h('div', { class: 'kv' }, h('span', {}, k), h('span', {}, h('b', { class: 'b', style: 'color:var(--blue)' }, String(a)), ' · ', h('b', { style: 'color:var(--red)' }, String(b))));
    const T0 = st.team[0], T1 = st.team[1];
    const topType = t => { let best = null, n = 0; for (const k of TYPES) if (st.team[t].killsByType[k] > n) { n = st.team[t].killsByType[k]; best = k; } return best ? `${UNITS[best].name} (${n})` : '—'; };
    const mostFled = t => { let best = null, n = 0; for (const k of TYPES) if (st.team[t].fledByType[k] > n) { n = st.team[t].fledByType[k]; best = k; } return best ? UNITS[best].name.split(' ')[0] : '—'; };
    const realT = sim.time / sim.pace;
    const mins = Math.floor(realT / 60), secs = Math.floor(realT % 60);
    const killsByTypeRows = TYPES.filter(k => T0.placedByType[k] + T1.placedByType[k] > 0).map(k => row(`${UNITS[k].name}: kills / deaths`, `${T0.killsByType[k]}/${T0.deathsByType[k]}`, `${T1.killsByType[k]}/${T1.deathsByType[k]}`));
    const top = st.topKiller ? `${TEAMNAME[st.topKiller.team]} ${UNITS[st.topKiller.type].name} — ${st.topKiller.kills} kills` : '—';
    const panel = h('div', { class: 'panel wide result' }, head, h('p', { style: 'font-weight:800' }, why),
      this.isRandom && this.randomComps ? h('p', { style: 'font-size:13px' }, [0, 1].map(p => `${TEAMNAME[p]} (${this.session ? this.session.p[p].stance : ''}): ` + Object.entries(this.randomComps[p]).map(([t, n]) => `${n} ${UNITS[t].name.split(' ')[0]}`).join(', ')).join('   vs   ')) : null,
      h('div', { class: 'statgrid' },
        h('div', {},
          h('div', { class: 'h' }, 'Battle'),
          h('div', { class: 'kv' }, h('span', {}, 'Battle time'), h('b', {}, `${mins}:${String(secs).padStart(2, '0')}`)),
          h('div', { class: 'kv' }, h('span', {}, 'Top killer'), h('b', {}, top)),
          row('Units placed', T0.placed, T1.placed), row('Units lost', T0.lost, T1.lost), row('Total kills', T0.kills, T1.kills),
          row('Most kills by type', topType(0), topType(1)),
          row('Kills by landmines', T0.mineKills, T1.mineKills), row('Kills by lava / fire', T0.fireKills, T1.fireKills),
          h('div', { class: 'kv' }, h('span', {}, 'Environment kills'), h('b', {}, String(st.environmentKills))),
        ),
        h('div', {},
          h('div', { class: 'h' }, 'Flags & stances (Blue · Red)'),
          row('Flag pickups', T0.flagPickups, T1.flagPickups), row('Flag returns', T0.flagReturns, T1.flagReturns), row('Flag captures', T0.flagCaptures, T1.flagCaptures),
          row('Stance changes', T0.stanceChanges, T1.stanceChanges), row('HP healed by Regroup', Math.round(T0.healed), Math.round(T1.healed)),
          row('Most-fled type', mostFled(0), mostFled(1)),
          ...killsByTypeRows,
        )),
      h('div', { class: 'btns' },
        btn(this.isRandom ? '🎲 Run another random battle' : 'Rematch', () => this.rematch(false), 'btn primary'), this.isRandom ? null : btn('Rematch, swapped build order', () => this.rematch(true)),
        btn('Change rules', () => { this.cleanupMatch(); this.setup(true); }), btn('Main menu', () => this.menu())));
    const s = this.screens.show(panel, 'glass');
    if (w >= 0) { confetti(s, [TEAM[w].main, '#ffd23f', '#41c06d', '#fff']); audio.play('win'); }
  }
  rematch(swap) {
    this.rules = clone(this.lastRules || this.rules);
    const first = swap ? 1 - this.firstPlayer : this.firstPlayer;
    this.screens.clear();
    if (this.isRandom) return this.randomTest(this.randomCfg);
    if (this.isPractice) return this.practice();
    this.startMatch(first);
  }

  // ---------------- random test battles ----------------
  randomPanel() {
    stopGuideAnims();
    const cfg = this.randomCfg || (this.randomCfg = { n: 40, mode: 'mix', terrain: true, style: 'attack' });
    this.screens.show(h('div', { class: 'panel', style: 'width:min(640px,100%)' },
      h('h2', {}, '🎲 Random Test Battle'),
      h('p', { style: 'color:var(--muted)' }, 'Both sides get the same number of units, but different, randomly picked characters and positions. Press Run, watch, then read the per-type kills and deaths on the results screen to spot what needs fixing. Rematch rolls a new random battle with the same settings.'),
      h('div', { class: 'field' }, h('span', {}, 'Units per side'), chips([[10, 10], [25, 25], [40, 40], [80, 80], [150, 150], [300, 300]], cfg.n, v => { cfg.n = v; })),
      h('div', { class: 'field' }, h('span', {}, 'Characters'), chips([['Random mix', 'mix'], ['One random type each', 'single']], cfg.mode, v => { cfg.mode = v; })),
      h('div', { class: 'field' }, h('span', {}, 'Starting play style'), chips([['Random', 'random'], ...STYLES.map(([k, ico, l]) => [ico + ' ' + l, k])], cfg.style, v => { cfg.style = v; })),
      toggle('Random terrain', cfg.terrain, v => { cfg.terrain = v; }),
      h('div', { class: 'btns' }, btn('Back', () => this.menu()), btn('▶ Run', () => this.randomTest(cfg), 'btn primary'))), 'glass');
  }
  randomTest(cfg) {
    const rng = new RNG((Math.random() * 1e9) | 0);
    const rules = clone(this.lastRules || DEFAULT_RULES);
    Object.assign(rules, { hidden: false, buildTimer: 0 });
    this.rules = rules;
    this.cleanupMatch();
    this.demo = null;
    this.isRandom = true; this.isPractice = true; this.randomCfg = cfg;
    const S = this.session = new BuildSession(rules);
    this.order = [0, 1]; this.turn = 2; this.firstPlayer = 0;
    // pick two DIFFERENT compositions with the same unit count
    const pickComp = () => {
      if (cfg.mode === 'single') return { [TYPES[rng.int(TYPES.length)]]: cfg.n };
      const k = 2 + rng.int(4), types = [...TYPES].sort(() => rng.next() - 0.5).slice(0, k);
      const w = types.map(() => 0.3 + rng.next()), sw = w.reduce((a, b) => a + b, 0);
      const comp = {}; let left = cfg.n;
      types.forEach((t, q) => { const c = q === types.length - 1 ? left : Math.max(1, Math.round(cfg.n * w[q] / sw)); comp[t] = Math.min(left, c); left -= comp[t]; });
      for (const t in comp) if (!comp[t]) delete comp[t];
      return comp;
    };
    const comps = [pickComp(), null];
    for (let tries = 0; tries < 30; tries++) { comps[1] = pickComp(); if (JSON.stringify(Object.keys(comps[1]).sort()) !== JSON.stringify(Object.keys(comps[0]).sort())) break; }
    // terrain: a few random blobs per half (kept away from the flags)
    for (const p of [0, 1]) {
      const fy = 120 + rng.next() * 480;
      S.p[p].flag = { x: p === 0 ? 90 + rng.next() * 60 : 1190 - rng.next() * 60, y: fy };
      if (cfg.terrain) {
        const kinds = [T.WALL, T.TREE, T.TREE, T.WATER, T.LAVA];
        for (let q = 0; q < 6; q++) {
          const x = p === 0 ? 220 + rng.next() * 380 : 680 + rng.next() * 380, y = 30 + rng.next() * 660;
          S.terrain.paintCircle(x, y, 12 + rng.next() * 18, kinds[rng.int(kinds.length)], p);
        }
        S.terrain.paintCircle(S.p[p].flag.x, S.p[p].flag.y, 30, T.EMPTY, p);
        if (S.isSealed(p)) S.carvePath(p);
      }
      // place each type as a random group (block / line / scatter)
      let stroke = 1 + p * 1000;
      for (const [t, n] of Object.entries(comps[p])) {
        let placed = 0, guard = 0;
        const cx = p === 0 ? 170 + rng.next() * 380 : 730 + rng.next() * 380, cy = 60 + rng.next() * 600;
        const cols = Math.max(2, Math.ceil(Math.sqrt(n * 1.6))), sp = 13;
        while (placed < n && guard++ < n * 20) {
          const k = placed + Math.floor(guard / (n + 1)) * n;
          let x = cx + ((k % cols) - cols / 2) * sp + rng.range(-2, 2), y = cy + (Math.floor(k / cols) - n / cols / 2) * sp + rng.range(-2, 2);
          if (guard > n * 3) { x = cx + rng.range(-150, 150); y = cy + rng.range(-150, 150); }
          y = Math.max(8, Math.min(712, y));
          if (!S.addUnit(p, t, x, y, stroke, 7)) placed++;
        }
        stroke++;
      }
      S.p[p].stance = cfg.style === 'random' ? STYLES[rng.int(STYLES.length)][0] : cfg.style;
      S.p[p].locked = true;
    }
    this.randomComps = [0, 1].map(p => { const c = {}; for (const u of S.p[p].units) c[u.type] = (c[u.type] || 0) + 1; return c; });
    this.openDocks(true);
    waitingDock(this, 0, 'Random'); waitingDock(this, 1, 'Random');
    this.screens.clear();
    const desc = p => Object.entries(this.randomComps[p]).map(([t, n]) => `${n} ${UNITS[t].name.split(' ')[0]}`).join(', ');
    this.toast(`Blue (${S.p[0].stance}): ${desc(0)}`); this.toast(`Red (${S.p[1].stance}): ${desc(1)}`);
    this.state = 'ready';
    this.countdown();
  }
  cleanupMatch() {
    this.sim = null; this.session = null; this.bdock = null; this.pads = null;
    $('hud').classList.add('hidden'); $('startWrap').classList.add('hidden'); $('countdown').classList.add('hidden');
    this.setCurtain(0, null); this.setCurtain(1, null);
    this.cursors.clear();
    this.renderer.camTarget = null; this.renderer.corpses = []; this.renderer.dying = []; this.renderer.fx = []; this.renderer.p.n = 0;
    this.releaseWakeLock();
    this.dock.forEach(d => { d.innerHTML = ''; d.classList.remove('dim'); });
  }

  // ---------------- main loop ----------------
  frame(t) {
    let dt = Math.min(0.1, (t - this.last) / 1000);
    this.last = t;
    this.frameEMA = this.frameEMA * 0.95 + dt * 1000 * 0.05;
    this.perf(dt);
    const R = this.renderer;
    if (this.customFrame) { this.customFrame(dt); requestAnimationFrame(tt => this.frame(tt)); return; }
    const blocked = !$('rotate').classList.contains('hidden');
    if (this.state === 'battle' && this.sim) {
      const sim = this.sim;
      if (!this.paused && !blocked) {
        this.acc += dt * this.speed * this.slowmo * PACE;
        let steps = 0;
        while (this.acc >= SIM.DT && steps < 10) { sim.step(); this.acc -= SIM.DT; steps++; this.handleEvents(sim); if (sim.over) break; }
        if (steps >= 10) this.acc = 0;
      }
      const gdt = this.paused ? 0 : dt * this.slowmo * this.speed * PACE;
      R.begin(this.paused ? 0 : dt, gdt);
      R.update(gdt);
      R.drawBattle(sim, Math.min(1, this.acc / SIM.DT), { stanceVisible: this.rules.stanceVisible, healthBars: true });
      if (t - this.lastHud > 100) { this.lastHud = t; this.updateHud(); }
    } else if (this.session && (this.state === 'build' || this.state === 'handoff' || this.state === 'ready' || this.state === 'countdown')) {
      // build timer
      if (this.state === 'build' && this.buildTimeLeft > 0 && !blocked && !document.hidden) {
        this.buildTimeLeft -= dt;
        const tl = Math.max(0, this.buildTimeLeft);
        if (this.bdock) { this.bdock.timer.textContent = '⏱ ' + Math.ceil(tl) + 's'; this.bdock.timer.classList.toggle('warn', tl < 10); }
        if (this.buildTimeLeft <= 0) { this.toast(`${TEAMNAME[this.active]}: time's up! Auto lock-in.`); this.lockIn(this.active, true); }
      } else if (this.state === 'build' && this.bdock && !this.rules.buildTimer) this.bdock.timer.textContent = '';
      if (this.state === 'build' && this.bdock && this.session.version !== this.lastSessVer) { this.lastSessVer = this.session.version; this.bdock.refresh(); }
      R.begin(dt); R.update(dt);
      const hide = [false, false];
      if (this.rules.hidden && !this.isPractice && this.state !== 'countdown') for (const p of [0, 1]) hide[p] = this.state !== 'build' || p !== this.active;
      if (this.state === 'countdown' || !this.rules.hidden || this.isPractice) { hide[0] = hide[1] = false; }
      const cursors = [];
      for (const c of this.cursors.values()) { cursors.push({ ...c, bad: c.bad && performance.now() - (c.badT || 0) < 400 }); }
      if (this.hover && this.state === 'build' && this.router.activeCount() === 0) {
        const owner = this.hover.x < ARENA.HALF ? 0 : 1;
        if (owner === this.active) cursors.push({ owner, x: this.hover.x, y: this.hover.y, fx: this.hover.x, fy: this.hover.y, touch: false, bad: false });
        else cursors.push({ owner: this.active, x: this.hover.x, y: this.hover.y, fx: this.hover.x, fy: this.hover.y, touch: false, bad: true });
      }
      R.drawBuild(this.session, { active: this.state === 'build' ? this.active : -1, hide, cursors, sealed: this.state === 'build' && this.session.isSealedCached(this.active) });
    } else if (this.demo) {
      this.demoAcc += dt * PACE;
      while (this.demoAcc >= SIM.DT) { this.demo.step(); this.demoAcc -= SIM.DT; for (const ev of this.demo.events) R.consume(ev); this.demo.events.length = 0; }
      if (this.demo.over) { this.demoOverT = (this.demoOverT || 0) + dt; if (this.demoOverT > 2) { this.demoOverT = 0; this.startDemo(); } }
      R.begin(dt, dt * PACE); R.update(dt * PACE);
      R.drawBattle(this.demo, Math.min(1, this.demoAcc / SIM.DT), { stanceVisible: true });
    } else { R.begin(dt); R.background(); }
    requestAnimationFrame(tt => this.frame(tt));
  }
  perf(dt) {
    if (prefs.quality !== 'auto') { this.renderer.autoLow = false; return; }
    if (this.frameEMA > 24) { this.slowFrames += dt; this.fastFrames = 0; } else if (this.frameEMA < 14) { this.fastFrames += dt; this.slowFrames = 0; }
    if (!this.renderer.autoLow && this.slowFrames > 2) { this.renderer.autoLow = true; this.renderer.resize(); if (this.state === 'battle') this.toast('Performance mode on'); }
    if (this.renderer.autoLow && this.fastFrames > 6) { this.renderer.autoLow = false; this.renderer.resize(); }
  }
  handleEvents(sim) {
    const R = this.renderer;
    for (const ev of sim.events) {
      R.consume(ev); eventSound(ev);
      switch (ev.t) {
        case 'toast': this.toast(ev.text, ev.key); break;
        case 'banner': this.banner(ev.text); break;
        case 'stance': {
          const names = { attack: 'ATTACK!', defence: 'DEFENCE!', regroup: 'REGROUP!', hold: 'HOLD THE LINE!' };
          if (this.rules.stanceVisible) this.banner(`${TEAMNAME[ev.team]} ${ev.auto && ev.name === 'attack' ? 'regroup over → ATTACK' : names[ev.name]}`, TEAM[ev.team].main);
          else this.banner(`${TEAMNAME[ev.team]} issued a command`, TEAM[ev.team].main);
          if (ev.name === 'regroup') this.toast(`${TEAMNAME[ev.team]} regroups!`);
          // command ripple from the flag
          const f = sim.flags[ev.team];
          R.fx.push({ k: 'ring', x: f.x, y: f.y, r: 520, col: TEAM[ev.team].main.startsWith('#') ? hexToRgbaA(TEAM[ev.team].main) : 'rgba(0,0,0,A)', w: 3, t: 0, d: 1.1 });
          break;
        }
        case 'flagPickup': haptic(40); break;
        case 'mineClick': haptic(25); break;
        case 'capture':
          haptic([60, 40, 120]);
          this.banner(`${TEAMNAME[ev.team].toUpperCase()} CAPTURES THE FLAG!`, TEAM[ev.team].main);
          // slow-motion kill-cam
          this.slowmo = 0.3; R.camTarget = { x: ev.x, y: ev.y, z: 1.8 };
          setTimeout(() => { this.slowmo = 1; R.camTarget = null; }, 1700);
          break;
        case 'end':
          this.endT = setTimeout(() => this.showResult(), ev.reason === 'flag' ? 2300 : 1300);
          break;
      }
      if (ev.t === 'explode' && !ev.small && !ev.mine) { this.boomCount = (this.boomCount || 0) + 1; clearTimeout(this.boomT); this.boomT = setTimeout(() => { if (this.boomCount >= 4) this.toast('Grenade barrage!', 'barrage'); this.boomCount = 0; }, 900); }
    }
    sim.events.length = 0;
  }
}
function hexToRgbaA(hex) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},A)`; }

window.game = new Game();
