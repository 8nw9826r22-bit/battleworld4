// Per-player side docks: full build toolbar (touch-first, 48px+ targets) and the battle stance pad.
import { TYPES, UNITS, STANCE, REINFORCE } from './balance.js';
import { h, unitIcon } from './ui.js';
import { audio } from './audio.js';
import { haptic } from './settings.js';
import { DRAW_MODES, TERRAIN_TOOLS } from './build.js';
import { drawIcon } from './sprites.js';
import { ST } from './units.js';

const TERRAIN_ICONS = { wall: '🧱', water: '💧', lava: '🌋', mine: '💣', tree: '🌲', eraser: '🧽' };
export const STYLES = [['attack', '⚔', 'Attack'], ['defence', '🛡', 'Defence'], ['regroup', '✚', 'Regroup'], ['hold', '⚓', 'Hold']];
const SHORT = { gunner: 'Gunner', sniper: 'Sniper', roman: 'Roman', ninja: 'Ninja', flame: 'Flamer', grenadier: 'Grenade', archer: 'Archer' };
// compact counter text that always fits the badge: 7, 60, 999, 1k, 1.2k, ∞
export function fmtCount(n) { if (n === Infinity) return '∞'; if (n < 1000) return String(n); return (n / 1000).toFixed(n % 1000 && n < 10000 ? 1 : 0).replace('.0', '') + 'k'; }
const MODE_ICONS = { scatter: '∴', line: '⁄', block: '▦', column: '▥', ring: '◯' };
export const KEYS = {
  0: { units: ['q', 'w', 'e', 'r', 't', 'y', 'u'], terrain: ['1', '2', '3', '4', '5'], undo: 'z', redo: 'x', flag: 'f', stances: ['a', 's', 'd', 'g'] },
  1: { units: ['i', 'o', 'p', '[', ']', '\\', ';'], terrain: ['6', '7', '8', '9', '0'], undo: 'n', redo: 'm', flag: 'h', stances: ['j', 'k', 'l', "'"] },
};

function tbtn(label, ico, onclick, extra = {}) {
  const b = h('button', { class: 'tool', title: extra.title || label, onclick: e => { audio.play('click'); onclick(e); } });
  if (ico) b.append(typeof ico === 'string' ? h('span', { class: 'ico' }, ico) : ico);
  b.append(h('span', { class: 'lbl' }, label));
  if (extra.long) attachLongPress(b, extra.long);
  return b;
}
function withTool(b, k) { b.dataset.tool = k; return b; }
function attachLongPress(el, fn) {
  let t = 0, fired = false;
  el.addEventListener('pointerdown', e => { fired = false; t = setTimeout(() => { fired = true; haptic(15); fn(e); }, 480); });
  const clear = () => clearTimeout(t);
  el.addEventListener('pointerup', clear); el.addEventListener('pointercancel', clear); el.addEventListener('pointerleave', clear);
  el.addEventListener('click', e => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); fired = false; } }, true);
}

export function buildDock(game, p) {
  const S = game.session, P = S.p[p], dockEl = game.dock[p];
  const K = KEYS[p];
  dockEl.innerHTML = '';
  const inner = h('div', { class: 'dock-inner' });
  const title = h('div', { class: 'dock-title' }, p === 0 ? 'BLUE' : 'RED');
  const timer = h('div', { class: 'timer-big' });
  const tabs = h('div', { class: 'tabs' });
  const scroll = h('div', { class: 'scroll' });
  const warn = h('div', { class: 'warnbox', style: 'display:none' });
  const lock = h('button', { class: 'lock-btn', onclick: () => game.lockIn(p) }, 'LOCK IN');
  const undoRow = h('div', { class: 'row' },
    tbtn('Undo', '↶', () => { if (S.undo(p)) game.feedback(p, 'undo'); }, { title: `Undo (${K.undo.toUpperCase()})` }),
    tbtn('Redo', '↷', () => { if (S.redo(p)) game.feedback(p, 'redo'); }, { title: `Redo (${K.redo.toUpperCase()})` }));
  let tab = 'units';
  const tabDefs = [['units', 'Units'], ['terrain', 'Terrain'], ['more', 'More']];
  for (const [k, l] of tabDefs) tabs.append(h('button', { class: 'tab', 'data-k': k, onclick: () => { tab = k; audio.play('click'); render(); } }, h('span', { class: 'tab-lbl' }, l), h('span', { class: 'tab-ico', style: 'display:none' }, l[0])));
  const brushPopover = (e) => {
    document.querySelectorAll('.popover').forEach(x => x.remove());
    const r = e.target.closest('.tool').getBoundingClientRect();
    const pop = h('div', { class: 'popover', style: `top:${Math.min(innerHeight - 160, r.top)}px;${p === 0 ? 'left:' + (r.right + 6) : 'left:' + (r.left - 206)}px` },
      sliderEl('Brush size', 6, 60, P.brush, v => { P.brush = v; }), sliderEl('Density', 0, 1, P.density, v => { P.density = v; }, 0.05),
      h('button', { class: 'btn small', onclick: () => pop.remove() }, 'OK'));
    document.body.append(pop);
    setTimeout(() => document.addEventListener('pointerdown', function off(ev) { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('pointerdown', off); } }), 50);
  };
  function sliderEl(label, min, max, val, on, step = 1) {
    const inp = h('input', { type: 'range', min, max, step, value: val });
    const out = h('span', {}, label + ': ' + (step < 1 ? Math.round(val * 100) + '%' : val));
    inp.addEventListener('input', () => { const v = +inp.value; on(v); out.textContent = label + ': ' + (step < 1 ? Math.round(v * 100) + '%' : v); });
    return h('div', { class: 'slider-wrap' }, out, inp);
  }
  function render() {
    tabs.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.k === tab));
    scroll.innerHTML = '';
    const compact = document.body.classList.contains('compact');
    if (compact) {
      // compact rail: every tool in one scrolling column (no tabs)
      for (const k of ['units', 'terrain', 'more']) { scroll.append(h('div', { class: 'slider-wrap', style: 'text-align:center' }, k === 'units' ? 'Units' : k === 'terrain' ? 'Terrain' : 'More')); section(k); }
      scroll.append(tbtn('Redo', '↷', () => { if (S.redo(p)) game.feedback(p, 'redo'); }));
      refresh();
      return;
    }
    section(tab);
    refresh();
  }
  function section(tab) {
    if (tab === 'units') {
      const g = h('div', { class: 'grid' });
      const fl = tbtn('Flag', '🚩', () => { P.tool = { kind: 'flag' }; refresh(); }, { title: `Flag (${K.flag.toUpperCase()})` });
      fl.dataset.tool = 'flag'; g.append(fl);
      TYPES.forEach((t, k) => {
        const b = tbtn(SHORT[t], unitIcon(t, p, 30), () => { P.tool = { kind: 'unit', type: t }; refresh(); }, { title: `${UNITS[t].name} (${K.units[k].toUpperCase()})`, long: brushPopover });
        b.dataset.tool = 'unit:' + t;
        b.append(h('span', { class: 'cnt' }));
        g.append(b);
      });
      scroll.append(g, h('div', { class: 'slider-wrap' }, 'Draw mode'));
      const seg = h('div', { class: 'seg' });
      for (const m of DRAW_MODES) { const b = tbtn(m[0].toUpperCase() + m.slice(1), MODE_ICONS[m], () => { P.mode = m; refresh(); }); b.dataset.mode = m; seg.append(b); }
      scroll.append(seg);
    } else if (tab === 'terrain') {
      const g = h('div', { class: 'grid' });
      TERRAIN_TOOLS.forEach((t, k) => {
        const b = tbtn(t[0].toUpperCase() + t.slice(1), TERRAIN_ICONS[t], () => { P.tool = t === 'eraser' ? { kind: 'terrain', name: 'eraser' } : { kind: 'terrain', name: t }; refresh(); }, { title: t + (K.terrain[k] ? ` (${K.terrain[k]})` : ''), long: brushPopover });
        b.dataset.tool = 'terrain:' + t;
        if (t !== 'eraser') b.append(h('span', { class: 'cnt' }));
        g.append(b);
      });
      scroll.append(g, sliderEl('Brush', 6, 60, P.brush, v => { P.brush = v; }));
      if (!S.rules.terrainOn) scroll.append(h('div', { class: 'warnbox' }, 'Terrain is off this match (eraser still works on units).'));
    } else {
      scroll.append(
        sliderEl('Brush', 6, 60, P.brush, v => { P.brush = v; }),
        sliderEl('Density', 0, 1, P.density, v => { P.density = v; }, 0.05),
        h('div', { class: 'slider-wrap' }, 'Starting play style'),
        h('div', { class: 'grid' }, STYLES.map(([k, ico, l]) => { const b = tbtn(l, ico, () => { P.stance = k; refresh(); }); b.dataset.style = k; return b; })),
        h('div', { class: 'grid', style: 'margin-top:6px' },
          withTool(tbtn('Select', '⬚', () => { P.tool = { kind: 'select' }; refresh(); }), 'select'),
          tbtn('Delete sel.', '✖', () => { S.deleteSelection(p); refresh(); }),
          Object.assign(tbtn('Mirror', '⇅', () => { P.symmetry = !P.symmetry; refresh(); }), { id: 'sym-' + p }),
          tbtn('Clear half', '🗑', () => { S.clearHalf(p); refresh(); }),
        ),
        h('div', { class: 'slider-wrap' }, 'Map templates'),
        h('div', { class: 'grid' }, ['Chokepoint', 'Lava Moat', 'Forest', 'Open Field'].map(n => tbtn(n, null, () => { S.applyTemplate(p, n); audio.play('pop'); refresh(); }))),
        tbtn(document.body.classList.contains('compact') ? 'Expand' : 'Collapse', document.body.classList.contains('compact') ? '⇥' : '⇤', () => game.toggleCompact()),
      );
    }
  }
  function refresh() {
    const t = P.tool;
    const key = t.kind === 'unit' ? 'unit:' + t.type : t.kind === 'terrain' ? 'terrain:' + t.name : t.kind;
    scroll.querySelectorAll('.tool[data-tool]').forEach(b => {
      const was = b.classList.contains('sel');
      const on = b.dataset.tool === key;
      b.classList.toggle('sel', on);
      if (on && !was) { b.classList.remove('sel'); void b.offsetWidth; b.classList.add('sel'); }
      const [kind, name] = b.dataset.tool.split(':');
      const cnt = b.querySelector('.cnt');
      if (kind === 'unit') {
        const rem = S.remaining(p, name), lim = S.limitFor(p, name);
        if (cnt) { cnt.textContent = S.unlimited(name) ? '∞' : fmtCount(rem); cnt.title = S.unlimited(name) ? `${S.countType(p, name)} placed, no limit` : `${rem} left of ${lim}`; }
        b.classList.toggle('off', lim === 0 || (rem === 0 && S.countType(p, name) === 0 && S.rules.limitMode !== 'points' && lim === 0));
      } else if (kind === 'terrain' && name !== 'eraser') {
        const lim = S.terrainLimit(name);
        if (cnt) cnt.textContent = lim === Infinity ? '∞' : fmtCount(Math.max(0, Math.round(S.terrainRemaining(p, name))));
        b.classList.toggle('off', lim === 0);
      }
    });
    scroll.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('sel', b.dataset.mode === P.mode));
    const sy = scroll.querySelector('#sym-' + p);
    scroll.querySelectorAll('[data-style]').forEach(b => b.classList.toggle('sel', b.dataset.style === P.stance));
    const st = STYLES.find(s => s[0] === P.stance) || STYLES[0];
    styleBtn.querySelector('.ico').textContent = st[1]; styleBtn.querySelector('.lbl').textContent = 'Style: ' + st[2];
    if (sy) sy.classList.toggle('sel', P.symmetry);
    const sealedAny = S.isSealedCached ? S.isSealedCached(p) : false;
    const wallOk = sealedAny && S.wallSealOk(p);
    const sealed = sealedAny && !wallOk;
    warn.style.background = ''; warn.style.color = '';
    if (!P.flag) { warn.style.display = ''; warn.textContent = 'Place your flag 🚩'; }
    else if (sealed) { warn.style.display = ''; warn.textContent = S.rules.wallsDestructible ? 'Flag sealed! Only WALLS may enclose it (grenades can breach walls).' : 'Flag sealed in! Open a gap (or enable destructible walls in the rules).'; }
    else if (wallOk) { warn.style.display = ''; warn.style.background = '#eef6ff'; warn.style.color = 'var(--ink)'; warn.textContent = '🧱 Flag walled in. Enemy grenadiers can blast through.'; }
    else if (S.rules.limitMode === 'points') { warn.style.display = ''; warn.style.background = '#f2f3f7'; warn.style.color = 'var(--ink)'; warn.textContent = (S.pointsBudget(p) - S.pointsUsed(p)) + ' pts left'; }
    else warn.style.display = 'none';
    lock.disabled = !P.flag || sealed || P.locked;
  }
  const styleBtn = tbtn('Style: Attack', '⚔', () => { const k = STYLES.findIndex(s => s[0] === P.stance); P.stance = STYLES[(k + 1) % STYLES.length][0]; refresh(); }, { title: 'Starting play style (tap to change)' });
  styleBtn.classList.add('style-btn');
  inner.append(title, timer, tabs, scroll, undoRow, warn, styleBtn, lock);
  dockEl.append(inner);
  render();
  return { refresh, timer, setTab: k => { tab = k; render(); }, lock, rerender: render };
}

export function waitingDock(game, p, text) {
  const d = game.dock[p];
  d.innerHTML = '';
  d.append(h('div', { class: 'dock-inner' }, h('div', { class: 'dock-title' }, p === 0 ? 'BLUE' : 'RED'), h('div', { style: 'flex:1;display:flex;align-items:center;justify-content:center;text-align:center;font-weight:800;color:var(--muted);font-size:13px;padding:4px' }, text)));
}

export function battleDock(game, p) {
  const d = game.dock[p], K = KEYS[p];
  d.innerHTML = '';
  const pad = h('div', { class: 'stance-pad' });
  const defs = [[ST.ATTACK, '⚔', 'ATTACK'], [ST.DEFENCE, '🛡', 'DEFENCE'], [ST.REGROUP, '✚', 'REGROUP'], [ST.HOLD, '⚓', 'HOLD']];
  const btns = defs.map(([s, ico, lbl], k) => {
    const sweep = h('div', { class: 'sweep' });
    const b = h('button', { class: 'stance', title: `${lbl} (${K.stances[k].toUpperCase()})`, onclick: () => game.stanceTap(p, s, b) }, sweep, h('span', { class: 's-ico' }, ico), h('span', { class: 'lbl' }, lbl));
    b._sweep = sweep;
    pad.append(b);
    return b;
  });
  let reinf = null;
  if (game.sim.rules.reinforcements) {
    reinf = h('button', { class: 'tool', onclick: () => game.reinforce(p) }, h('span', { class: 'ico' }, '➕'), h('span', { class: 'lbl' }, 'Reinforce'));
    pad.append(reinf);
  }
  const mini = h('div', { class: 'mini-hud' });
  const counts = TYPES.map(t => { const n = h('b', {}, '0'); const c = h('canvas', { style: 'width:18px;height:18px' }); requestAnimationFrame(() => drawIcon(c, t, p)); mini.append(h('div', {}, c, n)); return n; });
  d.append(h('div', { class: 'dock-inner' }, h('div', { class: 'dock-title' }, p === 0 ? 'BLUE' : 'RED'), pad, mini));
  if (!game.sim.rules.stances) { btns.forEach(b => { b.disabled = true; b.classList.add('locked'); }); pad.prepend(h('div', { class: 'warnbox' }, 'Stances off')); }
  return {
    update(sim) {
      const st = sim.stance[p];
      const cd = sim.rules.stances ? st.cooldown / (sim.rules.cooldown * (sim.pace || 1)) : 0;
      btns.forEach((b, k) => {
        const s = defs[k][0];
        b.classList.toggle('active', st.stance === s);
        const locked = st.cooldown > 0 || sim.suddenDeath;
        b.classList.toggle('locked', locked);
        b.classList.toggle('dimmed', s === ST.REGROUP && sim.flags[p].state === 'carried');
        const pct = Math.max(0, Math.min(1, sim.suddenDeath ? 1 : cd)) * 100;
        b._sweep.style.background = pct > 0 ? `conic-gradient(rgba(28,29,34,.22) ${pct}%, transparent 0)` : 'none';
      });
      const byType = new Array(7).fill(0), U = sim.units;
      for (const i of sim.teamList[p]) if (U.alive[i]) byType[U.type[i]]++;
      counts.forEach((n, k) => { n.textContent = byType[k]; n.parentElement.style.opacity = byType[k] || sim.placedTypes[p][TYPES[k]] ? 1 : 0.3; });
      if (reinf) { const c = sim.reinforceCd[p]; reinf.classList.toggle('off', c > 0); reinf.querySelector('.lbl').textContent = c > 0 ? Math.ceil(c) + 's' : 'Reinforce'; }
    },
    btns,
  };
}
