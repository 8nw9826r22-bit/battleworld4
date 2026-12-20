// Headless balance suite: win-rate matrices, pass criteria (section 7.4). Runs in Node (tools/balance.mjs) and in ?balance=1.
import { TYPES } from './balance.js';
import { runPair, runMixedVsMono, runFlagMatch, congestionTest, POLICIES, SCENARIOS } from './scenarios.js';

const N = ['gunner', 'sniper', 'roman', 'ninja', 'flame', 'grenadier', 'archer'];
// Pair expectations (section 7.2). Value = expected win rate of the FIRST unit of the pair key.
const L = { strong: 0.70, mild: 0.58, even: 0.50 };
const E = (a, b, s1, s3, s4) => [a + '|' + b, { S1: s1, S3: s3, S4: s4 }];
// s = [favoured ('a'|'b'|null), level]
export const EXPECT = Object.fromEntries([
  E('gunner', 'sniper', ['b', 'strong'], ['a', 'strong'], [null, 'even']),
  E('gunner', 'roman', ['a', 'mild'], ['b', 'strong'], [null, 'even']),
  E('gunner', 'ninja', ['a', 'mild'], [null, 'even'], [null, 'even']),
  E('gunner', 'flame', ['a', 'strong'], ['b', 'strong'], ['b', 'mild']),
  E('gunner', 'grenadier', ['b', 'mild'], ['a', 'strong'], ['b', 'mild']),
  E('gunner', 'archer', [null, 'even'], ['a', 'mild'], ['b', 'mild']),
  E('sniper', 'roman', ['a', 'strong'], ['b', 'strong'], ['b', 'mild']),
  E('sniper', 'ninja', ['a', 'mild'], ['b', 'strong'], ['b', 'mild']),
  E('sniper', 'flame', ['a', 'strong'], ['b', 'strong'], ['a', 'mild']),
  E('sniper', 'grenadier', ['a', 'mild'], [null, 'even'], ['b', 'mild']),
  E('sniper', 'archer', ['a', 'mild'], ['b', 'mild'], ['b', 'mild']),
  E('roman', 'ninja', ['a', 'mild'], ['a', 'mild'], ['b', 'mild']),
  E('roman', 'flame', ['b', 'mild'], ['b', 'mild'], ['a', 'mild']),
  E('roman', 'grenadier', ['b', 'strong'], ['a', 'strong'], ['b', 'mild']),
  E('roman', 'archer', ['b', 'mild'], ['a', 'strong'], ['a', 'mild']),
  E('ninja', 'flame', ['b', 'mild'], [null, 'even'], ['a', 'mild']),
  E('ninja', 'grenadier', [null, 'even'], ['a', 'strong'], ['a', 'mild']),
  E('ninja', 'archer', [null, 'even'], ['a', 'mild'], [null, 'even']),
  E('flame', 'grenadier', ['b', 'strong'], ['a', 'strong'], [null, 'even']),
  E('flame', 'archer', ['b', 'strong'], ['a', 'strong'], ['a', 'mild']),
  E('grenadier', 'archer', ['b', 'mild'], ['b', 'mild'], ['a', 'mild']),
]);
export function expectedRate(a, b, scn) {
  const k = EXPECT[a + '|' + b]; if (!k || !k[scn]) return null;
  const [fav, lvl] = k[scn];
  const v = L[lvl];
  return fav === 'a' ? v : fav === 'b' ? 1 - v : 0.5;
}
export function band(a, b, scn) {
  const k = EXPECT[a + '|' + b]; if (!k || !k[scn]) return null;
  const [fav, lvl] = k[scn];
  const r = lvl === 'strong' ? [0.62, 0.78] : lvl === 'mild' ? [0.54, 0.62] : [0.46, 0.54];
  return fav === 'b' ? [1 - r[1], 1 - r[0]] : r;
}

export const PAIRS = [];
for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) PAIRS.push([N[i], N[j]]);

// Run one pair in one scenario: half the runs with A on the left, half with A on the right.
export function runPairCell(scn, a, b, runs, seed0 = 1, simOpts = {}) {
  let w = 0;
  for (let r = 0; r < runs; r++) {
    const seed = seed0 + r * 7919 + scn.charCodeAt(1) * 104729;
    if (r % 2 === 0) { const win = runPair(scn, a, b, seed, simOpts); w += win === 0 ? 1 : win === -1 ? 0.5 : 0; }
    else { const win = runPair(scn, b, a, seed, simOpts); w += win === 1 ? 1 : win === -1 ? 0.5 : 0; }
  }
  return w / runs;
}

export function matrixFromCells(cells) {
  // cells: { 'S1|a|b': rate }
  const M = {};
  for (const scn of SCENARIOS) {
    M[scn] = {};
    for (const a of N) { M[scn][a] = {}; for (const b of N) M[scn][a][b] = a === b ? 0.5 : null; }
    for (const [a, b] of PAIRS) { const v = cells[scn + '|' + a + '|' + b]; if (v !== undefined) { M[scn][a][b] = v; M[scn][b][a] = 1 - v; } }
  }
  return M;
}

export function evaluate(M, extra = {}) {
  const out = { lines: [], pass: {} };
  const tol = 0.03;
  // (a) pair expectations
  let aFails = [], over85 = [];
  for (const scn of ['S1', 'S3', 'S4']) for (const [a, b] of PAIRS) {
    const v = M[scn][a][b]; if (v === null) continue;
    const bd = band(a, b, scn);
    if (v > 0.85 || v < 0.15) over85.push(`${scn} ${a} v ${b} ${(v * 100).toFixed(0)}%`);
    if (bd && (v < bd[0] - tol || v > bd[1] + tol)) aFails.push(`${scn} ${a} v ${b}: ${(v * 100).toFixed(0)}% (target ${(bd[0] * 100).toFixed(0)}-${(bd[1] * 100).toFixed(0)})`);
  }
  for (const scn of SCENARIOS) for (const [a, b] of PAIRS) { const v = M[scn][a][b]; if (v !== null && (v > 0.85 || v < 0.15) && !['S1', 'S3', 'S4'].includes(scn)) over85.push(`${scn} ${a} v ${b} ${(v * 100).toFixed(0)}%`); }
  out.pass.a = aFails.length === 0 && over85.length === 0;
  out.aFails = aFails; out.over85 = over85;
  // (b) overall average across S1-S6 within 45-55%
  const overall = {};
  for (const u of N) {
    let s = 0, n = 0;
    for (const scn of SCENARIOS) for (const o of N) if (o !== u && M[scn][u][o] !== null) { s += M[scn][u][o]; n++; }
    overall[u] = n ? s / n : null;
  }
  out.overall = overall;
  out.pass.b = N.every(u => overall[u] >= 0.45 && overall[u] <= 0.55);
  // (c) identity: top-2 in >=2 scenarios, bottom-2 in >=2 scenarios
  const top = Object.fromEntries(N.map(u => [u, 0])), bot = Object.fromEntries(N.map(u => [u, 0]));
  const perScn = {};
  for (const scn of SCENARIOS) {
    const avg = N.map(u => [u, N.filter(o => o !== u).reduce((s, o) => s + M[scn][u][o], 0) / (N.length - 1)]).sort((x, y) => y[1] - x[1]);
    perScn[scn] = avg;
    top[avg[0][0]]++; top[avg[1][0]]++; bot[avg[N.length - 1][0]]++; bot[avg[N.length - 2][0]]++;
  }
  out.perScn = perScn; out.top = top; out.bot = bot;
  out.pass.c = N.every(u => top[u] >= 2 && bot[u] >= 2);
  if (extra.mixed) out.pass.d = Object.values(extra.mixed).every(v => v >= 0.52);
  if (extra.policies) out.pass.e = extra.policies.every(r => r.rate <= 0.58 && r.rate >= 0.42);
  if (extra.neutral) out.pass.f = Object.values(extra.neutral).every(d => Math.abs(d) <= 0.04);
  if (extra.flag) out.pass.g = extra.flag.side >= 0.47 && extra.flag.side <= 0.53 && extra.flag.maxTypeShare <= 0.6;
  if (extra.congestion) out.pass.h = extra.congestion.passed >= 90 && extra.congestion.repathsPerSec <= 25;
  return out;
}

export function formatMatrix(M, scn) {
  const pad = (s, n) => (s + '        ').slice(0, n);
  let t = `${scn}  row beats column (%)\n` + pad('', 10) + N.map(u => pad(u.slice(0, 6), 7)).join('') + '\n';
  for (const a of N) t += pad(a, 10) + N.map(b => pad(a === b ? '  -' : String(Math.round(M[scn][a][b] * 100)).padStart(3), 7)).join('') + '\n';
  return t;
}

export function runExtras(runs = 40, log = () => {}) {
  const extra = {};
  // (d) mixed vs mono
  extra.mixed = {};
  for (const scn of ['S8', 'S9']) for (const t of N) {
    let s = 0; for (let r = 0; r < runs; r++) s += runMixedVsMono(scn, t, 1000 + r * 31, r % 2);
    extra.mixed[scn + ' mixed vs ' + t] = s / runs;
  }
  log('mixed done');
  // (e) stance policies
  const pols = Object.keys(POLICIES);
  extra.policies = [];
  for (let i = 0; i < pols.length; i++) for (let j = i + 1; j < pols.length; j++) {
    let s = 0;
    for (let r = 0; r < runs; r++) {
      const swap = r % 2 === 1;
      const res = runFlagMatch(5000 + r * 13, swap ? pols[j] : pols[i], swap ? pols[i] : pols[j]);
      const w = res.winner; const winA = swap ? w === 1 : w === 0;
      s += w === -1 ? 0.5 : winA ? 1 : 0;
    }
    extra.policies.push({ a: pols[i], b: pols[j], rate: s / runs });
  }
  log('policies done');
  // (g) flag fairness (identical armies, mirrored map): left vs right, captures by type
  let left = 0, n = 0; const capTypes = {};
  for (let r = 0; r < runs * 2; r++) {
    const res = runFlagMatch(9000 + r * 17, 'Always Attack', 'Always Attack');
    if (res.winner === 0) left += 1; else if (res.winner === -1) left += 0.5;
    n++;
    if (res.reason === 'flag') { const sim = res.sim; const c = sim.flags.find(f => f.state === 'carried'); if (c) { const t = N[sim.units.type[c.carrier]]; capTypes[t] = (capTypes[t] || 0) + 1; } }
  }
  const capTotal = Object.values(capTypes).reduce((a, b) => a + b, 0);
  extra.flag = { side: left / n, captures: capTypes, capTotal, maxTypeShare: capTotal ? Math.max(...Object.values(capTypes)) / capTotal : 0 };
  log('flag done');
  extra.congestion = congestionTest(1);
  return extra;
}
