// Standardised balance scenarios (section 7.1) and a headless match runner. Shared by Node and ?balance=1.
import { ARENA, UNITS, TYPES, DEFAULT_RULES } from './balance.js';
import { Terrain, T } from './terrain.js';
import { Sim } from './sim.js';
import { RNG } from './rng.js';

export const PAIR_BUDGET = 66;
export const SCENARIOS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
export const SCEN_NAMES = {
  S1: 'Open Field, Long Range', S2: 'Open Field, Mid Range', S3: 'Close Contact', S4: 'Cover-Heavy',
  S5: 'Chokepoint', S6: 'Hazard Crossing', S7: 'Flag Skirmish', S8: 'Mixed vs Mono, Open', S9: 'Mixed vs Mono, Terrain',
};

export function testRules(over = {}) {
  return { ...DEFAULT_RULES, battleTimer: 90, onTimeout: 'points', stalemate: true, hidden: false, ...over };
}

// Place n units as a block whose front edge is at frontX, facing dir (+1 right / -1 left)
function block(type, n, frontX, cy, dir, rng, out, stroke, spacing = 18) {
  const rows = Math.max(1, Math.ceil(Math.sqrt(n / 2)));
  const cols = Math.ceil(n / rows);
  for (let k = 0; k < n; k++) {
    const r = k % rows, c = Math.floor(k / rows);
    out.push({ type, x: frontX - dir * r * spacing + rng.range(-4, 4), y: cy + (c - (cols - 1) / 2) * spacing + rng.range(-4, 4), stroke });
  }
}

export function countFor(type, budget = PAIR_BUDGET) { return Math.max(1, Math.round(budget / UNITS[type].cost)); }

function coverTerrain(rng) {
  const t = new Terrain();
  // ~30% of the central battle area covered by scattered walls and trees, mirrored for fairness
  for (let k = 0; k < 26; k++) {
    const x = rng.range(420, 640), y = rng.range(80, 640), r = rng.range(10, 22);
    const type = rng.next() < 0.5 ? T.WALL : T.TREE;
    t.paintCircle(x, y, r, type); t.paintCircle(1280 - x, y, r, type);
  }
  return t;
}
function chokeTerrain() {
  const t = new Terrain();
  for (let y = 0; y < 720; y += 6) if (Math.abs(y - 360) > 34) t.paintCircle(640, y, 9, T.WALL);
  return t;
}
function hazardTerrain(rng) {
  const t = new Terrain();
  for (let y = 0; y < 720; y += 12) t.paintCircle(640 + Math.sin(y / 60) * 14, y, 34, T.WATER);
  for (let k = 0; k < 7; k++) { const y = 60 + k * 100 + rng.range(-20, 20); t.paintCircle(640, y, 26, T.LAVA); }
  return t;
}

// Build a pair scenario: typeA (team 0) vs typeB (team 1)
export function pairScenario(scn, typeA, typeB, seed) {
  const rng = new RNG(seed * 7 + 13);
  const gap0 = { S1: 300, S2: 140, S3: 25, S4: 260, S5: 600, S6: 260 }[scn];
  const gap = scn === 'S3' ? gap0 + rng.range(-5, 5) : gap0 * rng.range(0.88, 1.12);
  let terrain = new Terrain();
  if (scn === 'S4') terrain = coverTerrain(rng);
  if (scn === 'S5') terrain = chokeTerrain();
  if (scn === 'S6') terrain = hazardTerrain(rng);
  const cy = 360 + rng.range(-60, 60);
  const off = scn === 'S3' ? 0 : rng.range(-40, 40);
  const units0 = [], units1 = [];
  block(typeA, countFor(typeA), 640 - gap / 2, cy + off, 1, rng, units0, 1);
  block(typeB, countFor(typeB), 640 + gap / 2, cy - off, -1, rng, units1, 2);
  return {
    terrain,
    armies: [
      { units: units0, flag: { x: 40, y: 360 }, stance: 'attack' },
      { units: units1, flag: { x: 1240, y: 360 }, stance: 'attack' },
    ],
  };
}

export function runPair(scn, typeA, typeB, seed, simOpts = {}) {
  const s = pairScenario(scn, typeA, typeB, seed);
  const sim = new Sim({ terrain: s.terrain, armies: s.armies, rules: testRules(simOpts.rules), seed, headless: true, noFlags: true, instantReact: true, ...simOpts });
  const maxTicks = Math.ceil(90 / sim.dt) + 10;
  for (let k = 0; k < maxTicks && !sim.over; k++) sim.step();
  if (!sim.over) sim.end(-1, 'cap');
  return sim.winner;
}

// Mixed army of roughly equal points (used by S7, S8, S9)
export const MIXED = { gunner: 4, sniper: 1, roman: 4, ninja: 2, flame: 1, grenadier: 1, archer: 2 };
export function mixedUnits(team, rng, budget) {
  const out = []; const dir = team === 0 ? 1 : -1;
  const front = 640 - dir * 150;
  let pts = 0, k = 0;
  const plan = [];
  for (const [t, n] of Object.entries(MIXED)) for (let q = 0; q < n; q++) plan.push(t);
  while (pts < budget) { const t = plan[k++ % plan.length]; plan.length; pts += UNITS[t].cost; out.push(t); }
  const res = [];
  // melee front, ranged behind, artillery at the back
  const order = { roman: 0, ninja: 0, flame: 1, gunner: 2, archer: 2, grenadier: 3, sniper: 3 };
  const byRow = [[], [], [], []];
  for (const t of out) byRow[order[t]].push(t);
  byRow.forEach((row, r) => row.forEach((t, c) => res.push({ type: t, x: front - dir * r * 22 + rng.range(-2, 2), y: 360 + (c - (row.length - 1) / 2) * 15 + rng.range(-2, 2), stroke: 10 + r })));
  return res;
}
export function monoUnits(team, type, rng, budget) {
  const res = []; const dir = team === 0 ? 1 : -1;
  block(type, Math.round(budget / UNITS[type].cost), 640 - dir * 150, 360, dir, rng, res, 20);
  return res;
}

export function runMixedVsMono(scn, monoType, seed, mixedTeam) {
  const rng = new RNG(seed * 31 + 5);
  const budget = 240;
  const terrain = scn === 'S9' ? coverTerrain(rng) : new Terrain();
  const mixed = mixedUnits(mixedTeam, rng, budget), mono = monoUnits(1 - mixedTeam, monoType, rng, budget);
  const armies = [null, null];
  armies[mixedTeam] = { units: mixed, flag: { x: mixedTeam ? 1240 : 40, y: 360 }, stance: 'attack' };
  armies[1 - mixedTeam] = { units: mono, flag: { x: mixedTeam ? 40 : 1240, y: 360 }, stance: 'attack' };
  const sim = new Sim({ terrain, armies, rules: testRules(), seed, headless: true, noFlags: true, instantReact: true });
  const maxTicks = Math.ceil(90 / sim.dt) + 10;
  for (let k = 0; k < maxTicks && !sim.over; k++) sim.step();
  if (!sim.over) sim.end(-1, 'cap');
  return sim.winner === mixedTeam ? 1 : sim.winner === -1 ? 0.5 : 0;
}

// ---------- S7 flag skirmish with scripted stance policies ----------
import { requestStance } from './stances.js';
import { ST } from './units.js';
export const POLICIES = {
  'Always Attack': () => null,
  'Always Defence': (sim, team) => ST.DEFENCE,
  'Attack→Regroup@low': (sim, team) => {
    // regroup when the army is hurt (<55% HP) and has a moment of separation from the enemy
    const U = sim.units;
    let hp = 0, mx = 0, cx = 0, cy = 0, ex = 0, ey = 0, n = 0, m = 0;
    for (const i of sim.teamList[team]) { hp += U.hp[i]; mx += U.maxHp[i]; cx += U.x[i]; cy += U.y[i]; n++; }
    for (const i of sim.teamList[1 - team]) { ex += U.x[i]; ey += U.y[i]; m++; }
    if (!n || !m) return ST.ATTACK;
    const sep = Math.hypot(cx / n - ex / m, cy / n - ey / m);
    if (sim.stance[team].stance === ST.ATTACK && hp / mx < 0.55 && sep > 160) return ST.REGROUP;
    return sim.stance[team].stance === ST.REGROUP ? null : ST.ATTACK;
  },
  'Reactive 10s': (sim, team) => {
    const t = Math.floor(sim.time / 10);
    const mine = sim.armyValue(team), theirs = sim.armyValue(1 - team);
    if (sim.flags[team].state !== 'base') return ST.ATTACK;
    return t % 2 === 0 ? (mine >= theirs ? ST.ATTACK : ST.DEFENCE) : ST.ATTACK;
  },
  Random: (sim, team, rng) => [ST.ATTACK, ST.DEFENCE, ST.REGROUP][rng.int(3)],
};

export function flagSkirmish(seed, swap = false) {
  const rng = new RNG(seed * 97 + 3);
  const terrain = new Terrain();
  // light symmetric terrain
  for (let k = 0; k < 6; k++) {
    const x = rng.range(300, 560), y = rng.range(80, 640), r = rng.range(12, 22), ty = rng.pick([T.WALL, T.TREE, T.WATER]);
    terrain.paintCircle(x, y, r, ty); terrain.paintCircle(1280 - x, y, r, ty);
  }
  const fy = rng.range(200, 520);
  const mk = team => {
    const units = mixedUnits(team, new RNG(seed * 5 + 1), 120).map(u => ({ ...u, x: team === 0 ? u.x - 250 : u.x + 250 }));
    return { units, flag: { x: team === 0 ? 120 : 1160, y: fy }, stance: 'attack' };
  };
  return { terrain, armies: [mk(0), mk(1)] };
}

export function runFlagMatch(seed, policyA, policyB, opts = {}) {
  const s = flagSkirmish(seed);
  const sim = new Sim({ terrain: s.terrain, armies: s.armies, rules: testRules({ battleTimer: 150, onTimeout: 'points', ...(opts.rules || {}) }), seed, headless: true, instantReact: false, ...opts.sim });
  const rng = new RNG(seed + 999);
  const pol = [POLICIES[policyA], POLICIES[policyB]];
  const maxTicks = Math.ceil(160 / sim.dt);
  for (let k = 0; k < maxTicks && !sim.over; k++) {
    if (k % 15 === 0 && sim.time > 0.5) for (let t = 0; t < 2; t++) { const want = pol[t](sim, t, rng); if (want !== null && want !== undefined) requestStance(sim, t, want); }
    sim.step();
  }
  if (!sim.over) sim.end(-1, 'cap');
  return { winner: sim.winner, reason: sim.reason, sim };
}

// Congestion test (h): 100 Romans through a 60-wide gap
export function congestionTest(seed = 1) {
  const terrain = new Terrain();
  for (let y = 0; y < 720; y += 6) if (Math.abs(y - 360) > 30) terrain.paintCircle(500, y, 8, T.WALL);
  const rng = new RNG(seed);
  const units = [];
  for (let k = 0; k < 100; k++) units.push({ type: 'roman', x: 200 + (k % 10) * 14 + rng.range(-2, 2), y: 290 + Math.floor(k / 10) * 14 + rng.range(-2, 2), stroke: 1 + Math.floor(k / 10) });
  const sim = new Sim({ terrain, armies: [{ units, flag: { x: 60, y: 360 }, stance: 'attack' }, { units: [], flag: { x: 1200, y: 360 }, stance: 'defence' }], rules: testRules({ battleTimer: 0, stalemate: false }), seed, headless: true, instantReact: true });
  // nobody on team 1: units advance toward the enemy flag. Stop flag capture from ending the test early.
  sim.noFlags = true;
  const U = sim.units;
  let passedAt40 = 0, repathsPerSec = 0;
  const ticks = Math.ceil(40 / sim.dt);
  for (let k = 0; k < ticks; k++) {
    // drive objective: everyone raids the enemy flag
    for (let i = 0; i < U.count; i++) if (U.alive[i]) { U.assign[i] = 2; U.assignT[i] = sim.time + 5; }
    sim.step();
  }
  for (let i = 0; i < U.count; i++) if (U.alive[i] && U.x[i] > 510) passedAt40++;
  repathsPerSec = sim.repaths / 40;
  return { passed: passedAt40, total: 100, repathsPerSec, time: 40 };
}
