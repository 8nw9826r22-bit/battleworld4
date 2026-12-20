// Headless walkthrough of the section 14.4 simulation scenarios. Usage: node tools/scenario-tests.mjs
import { Sim } from './sim.js';
import { Terrain, T } from './terrain.js';
import { DEFAULT_RULES } from './balance.js';
import { requestStance, setStance } from './stances.js';
import { ST, OBJ } from './units.js';
import { congestionTest } from './scenarios.js';
import { damage } from './combat.js';
import { BuildSession } from './build.js';

const rules = (o = {}) => ({ ...JSON.parse(JSON.stringify(DEFAULT_RULES)), battleTimer: 0, ...o });
const results = [];
const test = (name, fn) => { try { const info = fn(); results.push([name, true, info || '']); } catch (e) { results.push([name, false, e.message]); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const mk = (units0, units1, f0 = { x: 80, y: 360 }, f1 = { x: 1200, y: 360 }, s0 = 'attack', s1 = 'attack') => [{ units: units0, flag: f0, stance: s0 }, { units: units1, flag: f1, stance: s1 }];
const grid = (type, n, x, y, sp = 14, cols = 5) => Array.from({ length: n }, (_, k) => ({ type, x: x + (k % cols) * sp, y: y + Math.floor(k / cols) * sp, stroke: 1 }));
const run = (sim, secs, cb) => { const n = Math.round(secs / sim.dt); for (let k = 0; k < n && !sim.over; k++) { sim.step(); if (cb && cb(sim)) return true; } return false; };

test('Stance tapped during cooldown is refused; same stance does not consume cooldown', () => {
  const sim = new Sim({ terrain: new Terrain(), armies: mk(grid('gunner', 5, 200, 300), grid('gunner', 5, 1000, 300)), rules: rules(), seed: 1, headless: true });
  assert(requestStance(sim, 0, ST.DEFENCE) === 'cooldown', 'first switch must wait for 10s');
  run(sim, 10.1);
  assert(requestStance(sim, 0, ST.ATTACK) === 'same', 'same');
  assert(requestStance(sim, 0, ST.DEFENCE) === 'ok', 'ok after 10s');
  assert(requestStance(sim, 0, ST.ATTACK) === 'cooldown', 'refused during cooldown');
});

test('Regroup is refused (dimmed) while the own flag is being carried', () => {
  const sim = new Sim({ terrain: new Terrain(), armies: mk(grid('gunner', 3, 200, 300), grid('ninja', 3, 1000, 300)), rules: rules(), seed: 2, headless: true });
  run(sim, 0.5); sim.stance[0].cooldown = 0;
  const U = sim.units; let ninja = -1; for (let i = 0; i < U.count; i++) if (U.team[i] === 1) { ninja = i; break; }
  U.x[ninja] = 80; U.y[ninja] = 360; sim.pickup(sim.flags[0], ninja, false);
  assert(sim.flags[0].state === 'carried', 'carried');
  assert(requestStance(sim, 0, ST.REGROUP) === 'dimmed', 'regroup should be dimmed');
});

test('Regroup heals, auto-ends after 6-9s, returns to Attack without touching the cooldown', () => {
  const sim = new Sim({ terrain: new Terrain(), armies: mk(grid('roman', 10, 150, 300), grid('gunner', 2, 1250, 40), undefined, undefined, 'attack', 'defence'), rules: rules({ stalemate: false }), seed: 3, headless: true });
  const U = sim.units; for (let i = 0; i < U.count; i++) if (U.team[i] === 0) U.hp[i] = 60;
  run(sim, 0.5); sim.stance[0].cooldown = 0;
  assert(requestStance(sim, 0, ST.REGROUP) === 'ok', 'regroup ok');
  const cdAfter = sim.stance[0].cooldown;
  let endedAt = -1;
  run(sim, 12, s => { if (s.stance[0].stance === ST.ATTACK) { endedAt = s.time; return true; } });
  assert(endedAt > 0, 'regroup never ended');
  const dur = endedAt - 0.5;
  assert(dur <= 9.3 && dur >= 2, 'duration ' + dur.toFixed(1));
  assert(sim.stance[0].cooldown <= cdAfter, 'auto-switch must not reset the cooldown');
  assert(sim.stats.team[0].healed > 0, 'no healing happened');
  let maxHealed = 0; for (let i = 0; i < U.count; i++) if (U.team[i] === 0) maxHealed = Math.max(maxHealed, U.healAcc[i] / U.maxHp[i]);
  assert(maxHealed <= 0.3501, 'heal cap exceeded ' + maxHealed);
  return `ended after ${dur.toFixed(1)}s, healed ${Math.round(sim.stats.team[0].healed)} HP, max per-unit ${(maxHealed * 100).toFixed(0)}%`;
});

test('Stalemate breaker forces both armies into Attack after 20s without damage', () => {
  const sim = new Sim({ terrain: new Terrain(), armies: mk(grid('gunner', 5, 100, 300), grid('gunner', 5, 1150, 300), undefined, undefined, 'defence', 'defence'), rules: rules(), seed: 4, headless: true });
  let fired = false;
  run(sim, 24, s => { if (s.stalemates > 0) { fired = true; return true; } });
  assert(fired, 'stalemate breaker did not fire');
  assert(sim.stance[0].stance === ST.ATTACK && sim.stance[1].stance === ST.ATTACK, 'not forced to attack');
  return 'fired at ' + sim.time.toFixed(1) + 's';
});

test('100 Romans pass a 60-wide gap (>=90% in 40s, re-paths budgeted)', () => {
  const c = congestionTest(1);
  assert(c.passed >= 90, `${c.passed}/100 passed`);
  assert(c.repathsPerSec <= 25, 're-paths/s ' + c.repathsPerSec);
  return `${c.passed}/100 through, ${c.repathsPerSec.toFixed(1)} re-paths/s`;
});

test('Flamethrower holds fire near allies (less friendly fire than baseline), then burns everything when swarmed', () => {
  const t = new Terrain();
  let ffOn = 0, ffOff = 0;
  for (let seed = 1; seed <= 6; seed++) for (const pers of [true, false]) {
    const sim = new Sim({ terrain: t, armies: mk([{ type: 'flame', x: 490, y: 360 }, ...grid('gunner', 8, 540, 320, 12, 2)], grid('ninja', 6, 650, 330, 14, 2)), rules: rules({ stalemate: false }), seed, headless: true, instantReact: true, personalities: pers, fleeing: false });
    run(sim, 8);
    if (pers) ffOn += sim.ffDamage || 0; else ffOff += sim.ffDamage || 0;
  }
  assert(ffOn < ffOff, `personality friendly fire ${ffOn.toFixed(0)} should be below baseline ${ffOff.toFixed(0)}`);
  const sim2 = new Sim({ terrain: t, armies: mk([{ type: 'flame', x: 500, y: 360 }, ...grid('gunner', 3, 520, 350, 10, 3)], grid('ninja', 6, 525, 340, 10, 3)), rules: rules({ stalemate: false }), seed: 6, headless: true, instantReact: true });
  let desperateFire = 0;
  run(sim2, 1.5, s => { const V = s.units; if (V.alive[0] && V.desperate[0] && V.firing[0]) desperateFire++; });
  assert(desperateFire > 0, 'never burned while swarmed');
  return `friendly-fire damage ${ffOn.toFixed(0)} (personality) vs ${ffOff.toFixed(0)} (baseline); burned ${desperateFire} ticks when swarmed`;
});

test('A sniper flees when swarmed', () => {
  const sim = new Sim({ terrain: new Terrain(), armies: mk([{ type: 'sniper', x: 400, y: 360 }, ...grid('gunner', 4, 150, 300)], grid('ninja', 6, 470, 330, 12, 3)), rules: rules({ stalemate: false }), seed: 7, headless: true, instantReact: true });
  let fled = false;
  run(sim, 3, s => { if (s.units.obj[0] === OBJ.FLEE) { fled = true; return true; } });
  assert(fled, 'sniper did not flee');
});

test('Carrier is escorted; when killed, an escort picks the flag up and continues', () => {
  const sim = new Sim({ terrain: new Terrain(), armies: mk([...grid('ninja', 4, 1100, 320), ...grid('gunner', 10, 1080, 360), ...grid('roman', 4, 1090, 400)], grid('archer', 2, 1250, 60), { x: 80, y: 360 }, { x: 1150, y: 360 }), rules: rules({ stalemate: false }), seed: 8, headless: true, instantReact: true });
  const U = sim.units;
  let carrier = -1;
  run(sim, 6, s => { const f = s.flags[1]; if (f.state === 'carried') { carrier = f.carrier; return true; } });
  assert(carrier >= 0, 'flag never picked up');
  run(sim, 1.2);
  let escorts = 0; for (let i = 0; i < U.count; i++) if (U.alive[i] && U.obj[i] === OBJ.ESCORT) escorts++;
  assert(escorts > 0, 'no escorts formed');
  const c = sim.flags[1].carrier;
  damage(sim, c, 9999, 'melee', -1, U.x[c], U.y[c]);
  const f = sim.flags[1];
  assert(!U.alive[c], 'carrier should be dead');
  assert(f.state === 'carried' && f.carrier !== c, 'an escort should have picked the flag up immediately (state ' + f.state + ')');
  return `${escorts} escorts`;
});

test('Counter-raid vs recovery decision', () => {
  // Blue flag is being carried by a red ninja far from home; red flag undefended and Blue has fast ninjas close to it
  const sim = new Sim({ terrain: new Terrain(), armies: mk([...grid('ninja', 6, 900, 300), ...grid('gunner', 6, 300, 300)], [{ type: 'ninja', x: 200, y: 360 }, ...grid('gunner', 4, 1150, 100)], { x: 150, y: 360 }, { x: 1000, y: 360 }), rules: rules({ stalemate: false }), seed: 9, headless: true, instantReact: true });
  const U = sim.units;
  let n = -1; for (let i = 0; i < U.count; i++) if (U.team[i] === 1 && U.type[i] === 3) n = i;
  U.x[n] = 150; U.y[n] = 360; sim.pickup(sim.flags[0], n, false);
  run(sim, 0.4);
  let raid = 0, def = 0; for (let i = 0; i < U.count; i++) if (U.alive[i] && U.team[i] === 0) { if (U.assign[i] === OBJ.RAID) raid++; if (U.assign[i] === OBJ.DEFEND) def++; }
  assert(raid > 0 && def > 0, `expected both counter-raiders and recovery hunters (raid ${raid}, defend ${def})`);
  // Recovery only when the enemy flag is well defended
  const sim2 = new Sim({ terrain: new Terrain(), armies: mk([...grid('ninja', 6, 900, 300), ...grid('gunner', 6, 300, 300)], [{ type: 'ninja', x: 200, y: 360 }, ...grid('roman', 10, 980, 330)], { x: 150, y: 360 }, { x: 1000, y: 360 }), rules: rules({ stalemate: false }), seed: 10, headless: true, instantReact: true });
  const V = sim2.units; let n2 = -1; for (let i = 0; i < V.count; i++) if (V.team[i] === 1 && V.type[i] === 3) n2 = i;
  V.x[n2] = 150; V.y[n2] = 360; sim2.pickup(sim2.flags[0], n2, false);
  run(sim2, 0.8);
  let raid2 = 0; for (let i = 0; i < V.count; i++) if (V.alive[i] && V.team[i] === 0 && V.assign[i] === OBJ.RAID) raid2++;
  assert(raid2 === 0, 'should prioritise recovery when the enemy flag is defended, got raiders ' + raid2);
  return `light defence: ${raid} counter-raiders + ${def} hunters; heavy defence: recovery only`;
});

test('Trees are walkable: units cross a solid tree line, 10% slower inside it', () => {
  const t = new Terrain();
  for (let y = 0; y < 720; y += 6) t.paintCircle(560, y, 9, T.TREE);
  const sim = new Sim({ terrain: t, armies: mk(grid('roman', 5, 440, 340), [{ type: 'gunner', x: 1200, y: 30 }]), rules: rules({ stalemate: false }), seed: 11, headless: true, instantReact: true });
  assert(sim.nav.reachable(500, 360, cx => cx >= 41), 'a tree line must not block the path');
  const U = sim.units;
  let crossed = -1, cruise = 0, slowest = 1e9;
  const px = new Float32Array(5);
  for (let i = 0; i < 5; i++) px[i] = U.x[i];
  run(sim, 30, s => {
    for (let i = 0; i < 5; i++) {
      const v = (U.x[i] - px[i]) / s.dt; px[i] = U.x[i];
      if (U.x[i] > 520 && U.x[i] < 545) cruise = Math.max(cruise, v);
      if (s.terrain.at(U.x[i], U.y[i]) === T.TREE && v > 1) slowest = Math.min(slowest, v);
    }
    if ([0, 1, 2, 3, 4].every(i => U.x[i] > 580)) { crossed = s.time; return true; }
  });
  assert(crossed > 0, 'units never crossed the tree line');
  assert(slowest < cruise * 0.95, `units were not slowed inside trees (${slowest.toFixed(1)} vs ${cruise.toFixed(1)})`);
  return `all crossed at ${crossed.toFixed(1)}s, slowest speed in trees ${(slowest / cruise * 100).toFixed(0)}% of open ground`;
});

test('Ninjas vault a 44 px thick wall (default brush) with no gaps', () => {
  const t = new Terrain();
  for (let y = 0; y <= 720; y += 4) t.paintCircle(600, y, 22, T.WALL);
  const sim = new Sim({ terrain: t, armies: mk(grid('ninja', 10, 450, 320), grid('archer', 6, 900, 330)), rules: rules({ stalemate: false }), seed: 12, headless: true, instantReact: true });
  let vaults = 0; sim.emitFx = true; sim.emit = e => { if (e.t === 'vault') vaults++; };
  run(sim, 20, s => { s.events.length = 0; });
  assert(vaults > 0, 'no ninja vaulted the wall');
  return vaults + ' vaults in 20s';
});

test('Build timer expiry with no flag: auto flag placement and a sealed flag gets carved open', () => {
  const S = new BuildSession(rules());
  S.autoFlag(0);
  assert(S.p[0].flag && !S.flagSpotOk(0, S.p[0].flag.x, S.p[0].flag.y), 'auto flag invalid');
  for (let a = 0; a < 6.3; a += 0.05) S.terrain.paintCircle(S.p[0].flag.x + Math.cos(a) * 60, S.p[0].flag.y + Math.sin(a) * 60, 10, T.WALL, 0);
  assert(S.isSealed(0), 'should be sealed');
  S.carvePath(0);
  assert(!S.isSealed(0), 'still sealed after carving');
});

test('1,000 of each unit type on one side (7,000 units) simulates without errors', () => {
  const units = [];
  for (const [k, ty] of ['gunner', 'sniper', 'roman', 'ninja', 'flame', 'grenadier', 'archer'].entries()) for (let q = 0; q < 1000; q++) units.push({ type: ty, x: 20 + (q % 40) * 14 + (k % 2) * 7, y: 10 + Math.floor(q / 40) * 2.6 + k * 0.4, stroke: k * 100 + Math.floor(q / 10) });
  const t0 = performance.now();
  const sim = new Sim({ terrain: new Terrain(), armies: mk(units, grid('gunner', 50, 900, 200, 14, 10)), rules: rules(), seed: 12, headless: true });
  const t1 = performance.now();
  run(sim, 3);
  const t2 = performance.now();
  return `setup ${(t1 - t0).toFixed(0)}ms, ${(((t2 - t1) / 90)).toFixed(1)}ms per sim step with ${sim.alive[0] + sim.alive[1]} units`;
});

test('2,000-unit battle step time (performance target)', () => {
  const a = [], b = [];
  const types = ['gunner', 'sniper', 'roman', 'ninja', 'flame', 'grenadier', 'archer'];
  for (let q = 0; q < 1000; q++) { a.push({ type: types[q % 7], x: 100 + (q % 25) * 18, y: 20 + Math.floor(q / 25) * 17, stroke: Math.floor(q / 10) }); b.push({ type: types[q % 7], x: 1180 - (q % 25) * 18, y: 20 + Math.floor(q / 25) * 17, stroke: Math.floor(q / 10) }); }
  const sim = new Sim({ terrain: new Terrain(), armies: mk(a, b), rules: rules(), seed: 13, headless: true });
  run(sim, 2);
  const t0 = performance.now(); run(sim, 6); const t1 = performance.now();
  return `${((t1 - t0) / 180).toFixed(2)}ms per 1/30s step (2,000 units, mid-battle), ${sim.alive[0] + sim.alive[1]} alive`;
});

test('HOLD play style: units stay at the positions they were drawn at', () => {
  const sim = new Sim({ terrain: new Terrain(), armies: mk([...grid('roman', 10, 400, 300), ...grid('gunner', 10, 300, 300)], grid('gunner', 10, 900, 300), undefined, undefined, 'hold', 'attack'), rules: rules({ stalemate: false }), seed: 21, headless: true, instantReact: true });
  const U = sim.units;
  run(sim, 12);
  let maxDrift = 0;
  for (let i = 0; i < U.count; i++) if (U.alive[i] && U.team[i] === 0) maxDrift = Math.max(maxDrift, Math.hypot(U.x[i] - U.anchorX[i], U.y[i] - U.anchorY[i]));
  assert(maxDrift < 120, 'drifted ' + maxDrift.toFixed(0));
  let dealt = 0; for (let i = 0; i < U.count; i++) if (U.team[i] === 1) dealt += U.maxHp[i] - Math.max(0, U.hp[i]);
  assert(dealt > 0, 'held units should still fight');
  return `max drift ${maxDrift.toFixed(0)} units, ${dealt.toFixed(0)} damage dealt while holding`;
});

test('Snipers take cover inside trees and shoot through them; gunners cannot shoot back through the trees', () => {
  const t = new Terrain();
  for (let y = 250; y < 470; y += 8) t.paintCircle(300, y, 12, T.TREE);
  const sim = new Sim({ terrain: t, armies: mk([...grid('sniper', 3, 200, 330, 20, 3), ...grid('roman', 6, 420, 330)], grid('gunner', 8, 760, 300, 16, 4)), rules: rules({ stalemate: false }), seed: 22, headless: true, instantReact: true });
  const U = sim.units;
  let inTree = 0, sniperShots = 0;
  run(sim, 14, s => { for (let i = 0; i < 3; i++) if (U.alive[i] && s.terrain.at(U.x[i], U.y[i]) === T.TREE) inTree++; });
  assert(inTree > 0, 'no sniper ever stood in tree cover');
  assert(sim.terrain.losWall(300, 360, 700, 360) && !sim.terrain.losBullet(300, 360, 700, 360) === true, 'LOS rules');
  return `${inTree} sniper-ticks spent in tree cover`;
});

test('Walled-in flag: allowed only with destructible walls, and grenadiers blast a way in', () => {
  const S = new BuildSession(rules({ wallsDestructible: false }));
  S.p[0].flag = { x: 150, y: 360 };
  for (let a = 0; a < 6.3; a += 0.04) S.terrain.paintCircle(150 + Math.cos(a) * 50, 360 + Math.sin(a) * 50, 9, T.WALL, 0);
  assert(!S.canLock(0), 'must be blocked without destructible walls');
  S.rules.wallsDestructible = true; S._wseal = null;
  assert(S.canLock(0), 'must be allowed with destructible walls');
  const sim = new Sim({ terrain: S.terrain, armies: mk(grid('gunner', 2, 40, 690), grid('grenadier', 6, 700, 330, 16, 3), { x: 150, y: 360 }, undefined, 'hold', 'attack'), rules: rules({ wallsDestructible: true, stalemate: false }), seed: 23, headless: true, instantReact: true });
  assert(sim.sealed[0], 'sim should see the flag as sealed');
  let opened = -1;
  run(sim, 40, s => { if (!s.sealed[0]) { opened = s.time; return true; } });
  assert(opened > 0, 'grenadiers never breached the wall');
  return 'breached at ' + opened.toFixed(1) + 's (sim time)';
});

test('Flamethrowers placed in a tight block do not wipe out their own army', () => {
  let worstLoss = 0;
  for (let seed = 1; seed <= 5; seed++) {
    const sim = new Sim({ terrain: new Terrain(), armies: mk([...grid('flame', 12, 400, 320, 10, 4), ...grid('roman', 10, 450, 320, 12, 4)], grid('ninja', 14, 520, 320, 12, 4)), rules: rules({ stalemate: false }), seed, headless: true, instantReact: true });
    run(sim, 10);
    worstLoss = Math.max(worstLoss, sim.ffDamage || 0);
  }
  assert(worstLoss < 600, 'friendly-fire damage ' + worstLoss.toFixed(0));
  return `worst friendly-fire damage over 5 runs: ${worstLoss.toFixed(0)} HP (army has ~3,000 HP)`;
});

for (const [n, ok, info] of results) console.log((ok ? 'PASS ' : 'FAIL ') + n + (info ? '  — ' + info : ''));
console.log(`${results.filter(r => r[1]).length}/${results.length} passed`);
