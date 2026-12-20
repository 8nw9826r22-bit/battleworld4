// DOM helpers, screens and docks. Event handling uses 'click' so the no-zoom double-tap guard can re-dispatch taps.
import { TYPES, UNITS, PRESETS, DEFAULT_RULES, STANCE, HARD_CAP, COMBAT } from './balance.js';
import { drawIcon, drawUnit, TEAM, getSprite } from './sprites.js';
import { prefs, savePrefs, clearAllStoredData } from './settings.js';
import { audio } from './audio.js';
import { DRAW_MODES, TERRAIN_TOOLS } from './build.js';

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
export function btn(label, onclick, cls = 'btn') { return h('button', { class: cls, onclick: e => { audio.play('click'); onclick(e); } }, label); }
export function chips(options, value, onChange) {
  const wrap = h('div', { class: 'chips' });
  const render = v => { wrap.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.v === String(v))); };
  for (const [label, v] of options) wrap.append(h('button', { class: 'chip', 'data-v': String(v), onclick: () => { audio.play('click'); onChange(v); render(v); } }, label));
  render(value);
  wrap.set = render;
  return wrap;
}
export function toggle(label, value, onChange) {
  const sw = h('button', { class: 'sw' + (value ? ' on' : ''), 'aria-label': label });
  sw.addEventListener('click', () => { audio.play('click'); const on = !sw.classList.contains('on'); sw.classList.toggle('on', on); onChange(on); });
  return h('div', { class: 'toggle' }, h('span', {}, label), sw);
}
export function field(label, ...kids) { return h('div', { class: 'field' }, h('span', {}, label), ...kids); }
export function stepper(values, value, fmt, onChange) {
  let idx = Math.max(0, values.indexOf(value)); if (values.indexOf(value) < 0) { idx = values.findIndex(v => v >= value); if (idx < 0) idx = values.length - 1; }
  const out = h('b', {}, fmt(values[idx]));
  const set = k => { idx = Math.max(0, Math.min(values.length - 1, k)); out.textContent = fmt(values[idx]); onChange(values[idx]); };
  const el = h('div', { class: 'stepper' }, btn('−', () => set(idx - 1), ''), out, btn('+', () => set(idx + 1), ''));
  el.setValue = v => { const k = values.indexOf(v); idx = k >= 0 ? k : idx; out.textContent = fmt(values[idx]); };
  return el;
}
export function unitIcon(type, team, size = 30) {
  const c = h('canvas', { style: `width:${size}px;height:${size}px` });
  requestAnimationFrame(() => drawIcon(c, type, team));
  return c;
}

export class Screens {
  constructor(root) { this.root = root; this.cur = null; }
  show(el, cls = 'glass') {
    this.clear();
    const s = h('div', { class: 'screen ' + cls }, el);
    this.root.append(s); this.cur = s;
    return s;
  }
  clear() { if (this.cur) { const c = this.cur; c.classList.add('out'); setTimeout(() => c.remove(), 240); this.cur = null; } }
}

// ---------------- Settings (preferences only) ----------------
export function settingsPanel(onClose, opts = {}) {
  const p = h('div', { class: 'panel wide' });
  const set = (k, v) => { prefs[k] = v; savePrefs(); audio.apply(); opts.onChange && opts.onChange(k, v); };
  const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: prefs.volume });
  vol.addEventListener('input', () => set('volume', +vol.value));
  p.append(
    h('h2', {}, 'Settings'),
    h('p', { style: 'color:var(--muted)' }, 'Only these preferences are stored on this device (under 1 KB). Match rules, armies and results are never stored.'),
    h('div', { class: 'cols' },
      h('div', {},
        h('h3', {}, 'Audio'),
        field('Master volume', vol),
        toggle('Music', prefs.music, v => { set('music', v); audio.music(v); }),
        toggle('Sound effects', prefs.sfx, v => set('sfx', v)),
        toggle('Haptics (vibration)', prefs.haptics, v => set('haptics', v)),
        h('h3', {}, 'Display'),
        field('UI size', chips([['S', 0.85], ['M', 1], ['L', 1.15], ['XL', 1.3]], prefs.uiScale, v => set('uiScale', v))),
        field('Quality', chips([['Auto', 'auto'], ['Low', 'low'], ['Medium', 'medium'], ['High', 'high']], prefs.quality, v => set('quality', v))),
        field('Particle density', chips([['Few', 0.35], ['Some', 0.65], ['Full', 1]], prefs.particles, v => set('particles', v))),
      ),
      h('div', {},
        h('h3', {}, 'Accessibility'),
        toggle('Colour-blind safe palette', prefs.colorBlind, v => set('colorBlind', v)),
        toggle('High-contrast unit outlines', prefs.contrast, v => set('contrast', v)),
        toggle('Reduced motion', prefs.reducedMotion, v => set('reducedMotion', v)),
        toggle('Screen shake', prefs.shake, v => set('shake', v)),
        toggle('Health bars on damaged units', prefs.healthBars, v => set('healthBars', v)),
        h('h3', {}, 'Data'),
        btn('Clear all stored data', async e => {
          await clearAllStoredData();
          e.target.textContent = 'Cleared ✓ (preferences reset, offline cache removed)';
          opts.onChange && opts.onChange('*');
        }, 'btn small'),
        h('p', { style: 'font-size:12px;color:var(--muted)' }, 'Wipes localStorage, the offline app cache and the service worker. The game reloads them next time you open it online.'),
      )),
    h('div', { class: 'btns' }, opts.extra || null, btn('Done', onClose, 'btn primary')),
  );
  return p;
}

// ---------------- Match setup (rules chosen FIRST) ----------------
const LIMIT_STEPS = [0, 1, 2, 3, 5, 8, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200, 250, 300, 400, 500, 750, 1000, -1];
const TERR_STEPS = [0, 50, 100, 200, 300, 500, 700, 900, 1200, 1600, 2400, -1];
const MINE_STEPS = [0, 2, 4, 6, 8, 12, 16, 24, 32, 50, -1];
export const fmtLim = v => v < 0 ? '∞' : String(v);

export function setupPanel(rules, onNext, onBack) {
  const R = rules;
  let customBuild, customBattle;
  const p = h('div', { class: 'panel wide' });
  const limitBox = h('div', { class: 'limits' });
  const steppers = {};
  for (const t of TYPES) {
    steppers[t] = stepper(LIMIT_STEPS, R.limits[t], fmtLim, v => { R.limits[t] = v; });
    limitBox.append(h('div', { class: 'limit' }, unitIcon(t, 0, 28), h('span', {}, UNITS[t].name.split(' ')[0]), steppers[t]));
  }
  const presetChips = chips(Object.keys(PRESETS).map(k => [k, k]), '', k => { Object.assign(R.limits, PRESETS[k]); for (const t of TYPES) steppers[t].setValue(R.limits[t]); R.limitMode = 'perType'; modeChips.set('perType'); refreshMode(); });
  const pointsBox = h('div', {},
    field('Points budget (unit costs: ' + TYPES.map(t => UNITS[t].name.split(' ')[0] + ' ' + UNITS[t].cost).join(', ') + ')',
      stepper([200, 400, 600, 800, 1000, 1500, 2000, 3000, 5000, 8000, 12000], R.pointsBudget, v => v + ' pts', v => { R.pointsBudget = v; })),
  );
  const handicapBox = field('Handicap (budget multiplier for one player, points mode)',
    h('div', { class: 'row' },
      chips([['Blue', 0], ['Red', 1]], R.handicapPlayer, v => { R.handicapPlayer = v; }),
      chips([['×0.75', 0.75], ['×0.9', 0.9], ['×1', 1], ['×1.1', 1.1], ['×1.25', 1.25]], R.handicap, v => { R.handicap = v; })));
  const refreshMode = () => {
    limitBox.style.display = R.limitMode === 'perType' ? '' : 'none';
    pointsBox.style.display = handicapBox.style.display = R.limitMode === 'points' ? '' : 'none';
  };
  const modeChips = chips([['Per-type limits', 'perType'], ['Total points budget', 'points']], R.limitMode, v => { R.limitMode = v; refreshMode(); });
  refreshMode();
  const terrBox = h('div', { class: 'limits' });
  for (const k of ['wall', 'water', 'lava', 'tree', 'mine']) {
    terrBox.append(h('div', { class: 'limit' }, h('span', {}, k[0].toUpperCase() + k.slice(1) + (k === 'mine' ? 's' : ' cells')),
      stepper(k === 'mine' ? MINE_STEPS : TERR_STEPS, R.terrainLimits[k], fmtLim, v => { R.terrainLimits[k] = v; })));
  }
  const timerOpts = (list) => list.map(v => [v ? (v >= 60 && v % 60 === 0 ? v / 60 + ' min' : v + 's') : 'Off', v]);
  p.append(
    h('h2', {}, 'Match rules'),
    h('p', { style: 'color:var(--muted)' }, 'Chosen fresh for this battle. Nothing here is saved.'),
    h('div', { class: 'cols' },
      h('div', {},
        h('h3', {}, 'Timers'),
        field('Build timer (per turn)', chips(timerOpts([0, 30, 60, 90, 120, 300]), R.buildTimer, v => { R.buildTimer = v; customBuild.setValue(v); })),
        field('Custom build time', customBuild = stepper([0, 15, 20, 30, 45, 60, 75, 90, 120, 180, 240, 300, 420, 600], R.buildTimer, v => v ? v + 's' : 'Off', v => { R.buildTimer = v; })),
        field('Battle timer', chips(timerOpts([0, 60, 90, 120, 300]), R.battleTimer, v => { R.battleTimer = v; customBattle.setValue(v); })),
        field('Custom battle time', customBattle = stepper([0, 30, 45, 60, 90, 120, 150, 180, 240, 300, 420, 600, 900], R.battleTimer, v => v ? v + 's' : 'Off', v => { R.battleTimer = v; })),
        field('On timeout', chips([['Draw', 'draw'], ['Sudden Death', 'sudden'], ['Most army points', 'points']], R.onTimeout, v => { R.onTimeout = v; })),
        h('h3', {}, 'Stances'),
        toggle('Stance system (Attack / Defence / Regroup)', R.stances, v => { R.stances = v; }),
        field('Stance cooldown', stepper([5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20], R.cooldown, v => v + 's', v => { R.cooldown = v; })),
        field('Regroup heal strength', chips([['Weak', 0.5], ['Normal', 1], ['Strong', 1.5]], R.regroupHeal, v => { R.regroupHeal = v; })),
        toggle('Enemy stance visible', R.stanceVisible, v => { R.stanceVisible = v; }),
        toggle('Stalemate breaker', R.stalemate, v => { R.stalemate = v; }),
        h('h3', {}, 'Unit AI'),
        toggle('Personalities (off = plain baseline AI)', R.personalities, v => { R.personalities = v; }),
        toggle('Fleeing when outnumbered', R.fleeing, v => { R.fleeing = v; }),
        toggle('Flag-carrier escorts', R.escorts, v => { R.escorts = v; }),
      ),
      h('div', {},
        h('h3', {}, 'Army limits'),
        field('Limit mode', modeChips),
        field('Presets', presetChips),
        limitBox, pointsBox, handicapBox,
        h('p', { style: 'font-size:12px;color:var(--muted)' }, 'Hard cap: ' + HARD_CAP + ' of each type per player, for performance. ∞ = unlimited (up to the cap).'),
        h('h3', {}, 'Terrain'),
        toggle('Terrain drawing allowed', R.terrainOn, v => { R.terrainOn = v; }),
        terrBox,
        h('h3', {}, 'Gameplay'),
        toggle('Hidden setup (curtains & look-away handoffs)', R.hidden, v => { R.hidden = v; }),
        toggle('Friendly fire (explosions & flames)', R.friendlyFire, v => { R.friendlyFire = v; }),
        toggle('Damage numbers', R.dmgNumbers, v => { R.dmgNumbers = v; }),
        toggle('Mines visible to the enemy', R.minesVisible, v => { R.minesVisible = v; }),
        toggle('Walls destructible by grenades', R.wallsDestructible, v => { R.wallsDestructible = v; }),
        toggle('Reinforcements (cooldown 20s)', R.reinforcements, v => { R.reinforcements = v; }),
        field('Dropped flag returns after', chips([['4s', 4], ['8s', 8], ['12s', 12]], R.flagDrop, v => { R.flagDrop = v; })),
        field('Flag carrier slowdown', chips([['None', 1], ['10%', 0.9], ['20%', 0.8], ['30%', 0.7]], R.carrierSlow, v => { R.carrierSlow = v; })),
        field('Starting game speed', chips([['1×', 1], ['2×', 2], ['4×', 4]], R.speed, v => { R.speed = v; })),
      )),
    h('div', { class: 'btns' }, btn('Back', onBack), btn('Defaults', () => { Object.assign(R, JSON.parse(JSON.stringify(DEFAULT_RULES))); onNext(true); }), btn('Next: Rules card →', () => onNext(false), 'btn primary')),
  );
  return p;
}

export function rulesSummary(R) {
  const t = v => v ? (v % 60 === 0 && v >= 60 ? v / 60 + ' min' : v + 's') : 'Off';
  const lim = R.limitMode === 'points' ? `${R.pointsBudget} pts` + (R.handicap !== 1 ? ` (${R.handicapPlayer ? 'Red' : 'Blue'} ×${R.handicap})` : '') : TYPES.map(k => UNITS[k].name.split(' ')[0] + ' ' + fmtLim(R.limits[k])).join(' · ');
  const rows = [
    ['Build timer', t(R.buildTimer)], ['Battle timer', t(R.battleTimer) + (R.battleTimer ? ' → ' + { draw: 'Draw', sudden: 'Sudden Death', points: 'Most points' }[R.onTimeout] : '')],
    ['Armies', lim], ['Terrain', R.terrainOn ? 'Allowed' : 'Off'],
    ['Stances', R.stances ? `On, ${R.cooldown}s cooldown` : 'Off'], ['Enemy stance', R.stanceVisible ? 'Visible' : 'Hidden'],
    ['Hidden setup', R.hidden ? 'On' : 'Off'], ['Friendly fire', R.friendlyFire ? 'On' : 'Off'],
    ['AI', [R.personalities ? 'Personalities' : 'Baseline', R.fleeing ? 'Fleeing' : null, R.escorts ? 'Escorts' : null].filter(Boolean).join(', ')],
    ['Flag', `Return ${R.flagDrop}s, carrier ${Math.round((1 - R.carrierSlow) * 100)}% slower`],
    ['Stalemate breaker', R.stalemate ? 'On' : 'Off'], ['Reinforcements', R.reinforcements ? 'On' : 'Off'],
  ];
  return h('div', { class: 'rules-card' }, rows.map(([k, v]) => h('div', {}, h('b', {}, k + ': '), v)));
}

// ---------------- Guides ----------------
export function unitGuide(onClose) {
  const p = h('div', { class: 'panel wide' }, h('h2', {}, 'Unit Guide'), h('p', { style: 'color:var(--muted)' }, 'Every unit has a home turf where it shines and a bad turf where it struggles. No unit beats everything.'));
  const anims = [];
  for (const t of TYPES) {
    const u = UNITS[t];
    const c = h('canvas');
    anims.push([c, t]);
    const dps = u.kind === 'bullet' ? (u.dmg * u.burst / (u.shotInterval * (u.burst - 1) + u.reload)) : u.kind === 'flame' ? u.dps : u.dmg / u.interval;
    p.append(h('div', { class: 'unit-card' }, c, h('div', {},
      h('h3', { style: 'margin:0' }, u.name, h('span', { style: 'font-weight:700;color:var(--muted);font-size:12px' }, '  ' + u.role)),
      h('div', { class: 'stats' }, `HP ${u.hp} · Speed ${u.speed} · Range ${u.range}${u.minRange ? ' (min ' + u.minRange + ')' : ''} · ~${dps.toFixed(0)} DPS · Cost ${u.cost}`),
      h('p', { style: 'font-size:13px' }, u.personality),
      h('div', {}, u.strengths.map(s => h('span', { class: 'tag good' }, '▲ ' + s)), u.weaknesses.map(s => h('span', { class: 'tag bad' }, '▼ ' + s))),
    )));
  }
  p.append(h('div', { class: 'btns' }, btn('Back', onClose, 'btn primary')));
  startSpriteAnims(anims, 'guide');
  return p;
}

let animRAF = 0;
export function stopGuideAnims() { cancelAnimationFrame(animRAF); }
function startSpriteAnims(list, mode) {
  cancelAnimationFrame(animRAF);
  const t0 = performance.now();
  const frame = () => {
    const tm = (performance.now() - t0) / 1000;
    for (const [c, t, extra] of list) {
      if (!c.isConnected) continue;
      const dpr = Math.min(2, devicePixelRatio || 1);
      const w = c.clientWidth || 110, hh = c.clientHeight || 90;
      if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr); }
      const g = c.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
      const ti = TYPES.indexOf(t);
      // walk across, then attack
      const cyc = tm % 4;
      const walking = cyc < 2.4;
      const x = walking ? 10 + (cyc / 2.4) * (w - 60) : w - 50;
      const frameIdx = walking ? 2 + (Math.floor(tm * 8) & 3) : 6 + (Math.floor(tm * 4) & 1);
      g.drawImage(getSprite(ti, 0, frameIdx, false), x, hh - 62, 50, 50);
      g.drawImage(getSprite(ti, 1, (Math.floor(tm * 2) & 1), true), w - 34, hh - 62, 50, 50);
    }
    animRAF = requestAnimationFrame(frame);
  };
  frame();
}

export function stanceGuide(onClose) {
  const card = (name, ico, col, lines, draw) => {
    const c = h('canvas', { style: 'width:100%;height:120px;background:#fbfbfd;border-radius:12px' });
    draws.push([c, draw]);
    return h('div', { class: 'unit-card', style: 'grid-template-columns:1fr' }, h('h3', { style: 'margin:0;color:' + col }, ico + ' ' + name), c, ...lines.map(l => h('p', { style: 'font-size:13px' }, l)));
  };
  const draws = [];
  const p = h('div', { class: 'panel wide' }, h('h2', {}, 'Stance Guide'),
    h('p', {}, `Each player has three live commands during battle. You can change stance once every ${STANCE.cooldown}s (shared cooldown, configurable). Orders ripple out from your flag, so units react with a short delay.`),
    h('div', { class: 'cols' },
      card('ATTACK', '⚔', 'var(--blue)', [`Push toward the enemy flag and the nearest enemies; up to ${Math.round(STANCE.attack.p2Quota * 100)}% of the army raids the flag when the way looks open. +${Math.round((STANCE.attack.speed - 1) * 100)}% speed, ranged units hold ground at the edge of their range (no kiting back).`, `Trade-off: +${Math.round((COMBAT.attackStanceDamageTaken - 1) * 100)}% damage taken and loose spacing. Vulnerable to grenades and flames when funnelled.`], 'attack'),
      card('DEFENCE', '🛡', '#1f8a4c', [`Fall back to a zone around your flag: melee in front, ranged behind, artillery at the back. −${Math.round((1 - COMBAT.defenceStanceDamageTaken) * 100)}% damage taken, +${Math.round(COMBAT.defenceStationaryAccuracy * 100)}% accuracy when still. Roman shield walls (+${Math.round(COMBAT.shieldWallBonus * 100)}% block).`, `Trade-off: −${Math.round((1 - STANCE.defence.speed) * 100)}% speed and NO raiders, so you cannot capture. Passive Defence loses stalemates and timeouts.`], 'defence'),
      card('REGROUP', '✚', '#2aa65c', [`Everyone rushes home (+${Math.round((STANCE.regroup.speed - 1) * 100)}% speed) to a green recovery zone and heals ${Math.round(STANCE.regroup.healRate * 100)}% max HP/s, up to ${Math.round(STANCE.regroup.healCap * 100)}% per regroup (half as much if within ${STANCE.regroup.backToBackWindow}s of the last one). No healing within ${STANCE.regroup.healEnemyBlock} of an enemy or for ${STANCE.regroup.healPauseAfterHit}s after a hit.`, `Trade-off: retreating units do not fire back, the enemy gets free ground, and it auto-ends ${STANCE.regroup.holdAfterArrive}s after most units arrive (${STANCE.regroup.maxDuration}s max), returning to Attack. Disabled while your flag is being carried.`], 'regroup'),
      card('HOLD', '⚓', '#6b4fd6', [`Every unit holds the spot where you drew it. Ranged units fire from their post; melee steps out at most ${STANCE.hold.leash} units to strike, then returns. Braver than usual (flee threshold ×${STANCE.hold.fleeMult}) and ${Math.round((1 - STANCE.hold.dmgTaken) * 100)}% damage reduction.`, 'Trade-off: no raiders and no pursuit. Your drawn layout is your plan, so terrain and placement matter most. The stalemate breaker still forces Attack if nobody fights.'], 'hold'),
    ),
    h('p', { style: 'font-size:13px;color:var(--muted)' }, 'Fleeing is different: individual units run automatically when badly outnumbered (sweat-drop icon). Regroup is a deliberate whole-army command.'),
    h('div', { class: 'btns' }, btn('Back', onClose, 'btn primary')));
  cancelAnimationFrame(animRAF);
  const t0 = performance.now();
  const frame = () => {
    const tm = (performance.now() - t0) / 1000;
    for (const [c, kind] of draws) {
      if (!c.isConnected) continue;
      const dpr = Math.min(2, devicePixelRatio || 1), w = c.clientWidth || 260, hh = 120;
      if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = hh * dpr; }
      const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
      // flag on the left
      g.fillStyle = TEAM[0].main; g.fillRect(16, 40, 12, 8); g.fillStyle = '#1c1d22'; g.fillRect(15, 40, 2, 28);
      for (let k = 0; k < 6; k++) {
        let x, y = 30 + (k % 3) * 25 + (k > 2 ? 10 : 0);
        const ph = (tm * 0.4 + k * 0.1) % 1;
        if (kind === 'attack') x = 40 + ph * (w - 80);
        else if (kind === 'hold') x = 70 + k * 28;
        else if (kind === 'defence') x = 60 + (k > 2 ? 0 : 26) + Math.sin(tm * 2 + k) * 1.5;
        else x = w - 40 - ((tm * 0.5 + k * 0.05) % 1) * (w - 110);
        if (kind === 'regroup') { g.fillStyle = 'rgba(64,190,110,0.15)'; g.beginPath(); g.arc(28, 60, 55, 0, 6.28); g.fill(); }
        if (kind === 'defence') { g.strokeStyle = 'rgba(31,138,76,0.4)'; g.setLineDash([5, 5]); g.beginPath(); g.arc(28, 60, 80, -1.2, 1.2); g.stroke(); g.setLineDash([]); }
        const ti = kind === 'defence' ? (k > 2 ? 0 : 2) : [0, 2, 3, 6, 0, 2][k];
        const flip = kind === 'regroup';
        g.drawImage(getSprite(ti, 0, (kind === 'defence' || kind === 'hold') ? (Math.floor(tm * 2) & 1) : 2 + (Math.floor(tm * 8 + k) & 3), flip), x - 18, y - 18, 36, 36);
        if (kind === 'attack') { g.strokeStyle = 'rgba(47,111,228,0.4)'; g.lineWidth = 2; g.beginPath(); g.moveTo(x - 14, y + 10); g.lineTo(x - 8, y + 14); g.lineTo(x - 14, y + 18); g.stroke(); }
        if (kind === 'regroup') { g.fillStyle = '#3fd17c'; g.font = '800 12px system-ui'; g.fillText('+', x + 8, y - 12 - (tm * 10 % 6)); }
      }
    }
    animRAF = requestAnimationFrame(frame);
  };
  frame();
  return p;
}

export function howToPanel(onClose, onPractice) {
  const slides = [
    ['Rules first', 'Pick timers, unit limits, terrain and stance rules together. Both players tap Accept on the Rules card.', 'rules'],
    ['Build in secret', 'Players take turns. The other player looks away: their half is covered by a curtain. Drag a finger to paint units, tap to drop one. Pick a draw mode: Scatter, Line, Block, Column or Ring.', 'draw'],
    ['Plant your flag', 'Place your flag on your half (not within 40 of the centre line). Add walls, water, lava, mines and trees. Your flag must stay reachable or Lock In is blocked.', 'flag'],
    ['Lock in & start', 'Tap LOCK IN when done. When both players are locked in, hold START BATTLE for 1 second. Curtains lift and the fight begins.', 'start'],
    ['Command with stances', 'During battle, your only controls are ATTACK, DEFENCE and REGROUP on your side of the screen. One change every 10s, so timing beats spamming.', 'stance'],
    ['Steal the flag', 'Win by carrying the enemy flag back across the centre line into your half. You also win if you wipe out the enemy, or on the timeout rule.', 'capture'],
  ];
  let k = 0;
  const c = h('canvas', { style: 'width:100%;max-width:460px;height:190px;background:#fbfbfd;border-radius:14px;display:block;margin:6px auto' });
  const title = h('h3', {}), text = h('p', {});
  const dots = h('div', { class: 'dots' }, slides.map(() => h('i')));
  const render = () => { title.textContent = (k + 1) + '. ' + slides[k][0]; text.textContent = slides[k][1]; dots.querySelectorAll('i').forEach((d, j) => d.classList.toggle('on', j === k)); };
  render();
  const p = h('div', { class: 'panel', style: 'width:min(620px,100%)' },
    h('h2', {}, 'How to Play'), title, c, text, dots,
    h('div', { class: 'btns' }, btn('◀', () => { k = (k + slides.length - 1) % slides.length; render(); }), btn('▶', () => { k = (k + 1) % slides.length; render(); }),
      btn('Practice build', onPractice, 'btn blue'), btn('Done', onClose, 'btn primary')));
  cancelAnimationFrame(animRAF);
  const t0 = performance.now();
  const frame = () => {
    const tm = (performance.now() - t0) / 1000;
    if (c.isConnected) {
      const dpr = Math.min(2, devicePixelRatio || 1), w = c.clientWidth || 400, hh = 190;
      if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = hh * dpr; }
      const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
      g.setLineDash([6, 6]); g.strokeStyle = '#c9cdd6'; g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, hh); g.stroke(); g.setLineDash([]);
      const kind = slides[k][2];
      if (kind === 'draw' || kind === 'rules') {
        const n = Math.floor((tm % 3) / 3 * 10);
        for (let q = 0; q < n; q++) g.drawImage(getSprite(q % 2 ? 2 : 0, 0, Math.floor(tm * 2 + q) & 1, false), 30 + q * 16, 70 + Math.sin(q) * 14, 32, 32);
        const fx = 30 + n * 16, fy = 86;
        g.fillStyle = 'rgba(255,214,180,0.9)'; g.strokeStyle = '#1c1d22'; g.lineWidth = 2; g.beginPath(); g.ellipse(fx + 10, fy + 34, 9, 13, -0.4, 0, 6.28); g.fill(); g.stroke();
        g.strokeStyle = TEAM[0].main; g.beginPath(); g.arc(fx + 10, fy + 6, 14, 0, 6.28); g.stroke();
        g.fillStyle = '#f7d6d2'; g.fillRect(w / 2 + 2, 0, w / 2, hh);
        g.fillStyle = TEAM[1].main; g.font = '800 14px system-ui'; g.textAlign = 'center'; g.fillText(kind === 'rules' ? 'Accept ✓' : 'Waiting…', w * 0.75, hh / 2);
      } else if (kind === 'flag') {
        g.fillStyle = '#4a4f5c'; g.fillRect(140, 20, 14, 150);
        g.fillStyle = '#bfe4ff'; g.fillRect(170, 120, 60, 40);
        const fy = 95 + Math.sin(tm * 2) * 3;
        g.fillStyle = '#1c1d22'; g.fillRect(60, fy - 30, 2, 30); g.fillStyle = TEAM[0].main; g.fillRect(62, fy - 30, 16, 10);
        g.strokeStyle = TEAM[0].main; g.beginPath(); g.arc(61, fy, 10, 0, 6.28); g.stroke();
      } else if (kind === 'start') {
        const r = 40 + Math.sin(tm * 3) * 3;
        g.fillStyle = '#222'; g.beginPath(); g.arc(w / 2, hh / 2, r, 0, 6.28); g.fill();
        g.fillStyle = TEAM[0].main; g.beginPath(); g.moveTo(w / 2, hh / 2); g.arc(w / 2, hh / 2, r, -1.57, -1.57 + 6.28 * ((tm % 1.5) / 1.5)); g.fill();
        g.fillStyle = '#fff'; g.font = '900 12px system-ui'; g.textAlign = 'center'; g.fillText('HOLD', w / 2, hh / 2 + 4);
      } else if (kind === 'stance') {
        ['⚔', '🛡', '✚'].forEach((s, q) => { const on = q === Math.floor(tm / 1.5) % 3; g.fillStyle = on ? TEAM[0].main : '#fff'; g.strokeStyle = '#e3e6ee'; g.lineWidth = 3; g.beginPath(); g.roundRect ? g.roundRect(14, 14 + q * 56, 70, 48, 12) : g.rect(14, 14 + q * 56, 70, 48); g.fill(); g.stroke(); g.font = '22px system-ui'; g.textAlign = 'center'; g.fillStyle = on ? '#fff' : '#1c1d22'; g.fillText(s, 49, 46 + q * 56); });
        for (let q = 0; q < 6; q++) { const st = Math.floor(tm / 1.5) % 3; const x = st === 0 ? 120 + ((tm * 40 + q * 20) % 200) : st === 1 ? 130 + q * 6 : 250 - ((tm * 50 + q * 10) % 120); g.drawImage(getSprite(q % 3 === 0 ? 2 : 0, 0, 2 + (Math.floor(tm * 8 + q) & 3), st === 2), x, 50 + (q % 3) * 30, 30, 30); }
      } else {
        const ph = (tm % 4) / 4;
        const x = w * 0.85 - ph * w * 0.6;
        g.drawImage(getSprite(3, 0, 2 + (Math.floor(tm * 10) & 3), true), x - 16, 70, 34, 34);
        g.fillStyle = '#1c1d22'; g.fillRect(x, 50, 2, 22); g.fillStyle = TEAM[1].main; g.fillRect(x + 2, 50, 14, 9);
        if (x < w / 2) { g.fillStyle = '#ffd23f'; g.font = '900 22px system-ui'; g.textAlign = 'center'; g.fillText('CAPTURED!', w / 2, 40); }
      }
    }
    animRAF = requestAnimationFrame(frame);
  };
  frame();
  return p;
}

// ---------------- Confetti ----------------
export function confetti(container, colors) {
  const c = h('canvas', { class: 'confetti' });
  container.append(c);
  const dpr = Math.min(2, devicePixelRatio || 1);
  c.width = c.clientWidth * dpr || innerWidth * dpr; c.height = c.clientHeight * dpr || innerHeight * dpr;
  const g = c.getContext('2d');
  const P = Array.from({ length: prefs.reducedMotion ? 30 : 160 }, () => ({ x: Math.random() * c.width, y: -Math.random() * c.height * 0.5, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4, r: Math.random() * 6, col: colors[Math.floor(Math.random() * colors.length)], a: Math.random() * 6 }));
  let t = 0;
  const step = () => {
    t++;
    g.clearRect(0, 0, c.width, c.height);
    for (const p of P) { p.x += p.vx * dpr; p.y += p.vy * dpr; p.a += 0.1; g.save(); g.translate(p.x, p.y); g.rotate(p.a); g.fillStyle = p.col; g.fillRect(-4 * dpr, -2 * dpr, 8 * dpr, 4 * dpr); g.restore(); }
    if (t < 240 && c.isConnected) requestAnimationFrame(step); else c.remove();
  };
  step();
}
