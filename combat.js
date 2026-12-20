// Attacks, projectiles, damage pipeline, explosions, deaths. Pure logic (no DOM).
import { SIM, COMBAT, UNITS, TERRAIN, STANCE } from './balance.js';
import { UDEF, ST } from './units.js';
import { T } from './terrain.js';

export const TY = { GUNNER: 0, SNIPER: 1, ROMAN: 2, NINJA: 3, FLAME: 4, GRENADIER: 5, ARCHER: 6 };
const TYPE_NAMES = ['gunner', 'sniper', 'roman', 'ninja', 'flame', 'grenadier', 'archer'];
const buf = new Int32Array(4096);

function stanceDamageMult(sim, j) {
  if (!sim.rules.stances) return 1;
  const s = sim.units.stance[j];
  return s === ST.ATTACK ? COMBAT.attackStanceDamageTaken : s === ST.DEFENCE ? COMBAT.defenceStanceDamageTaken : 1;
}

// kind: bullet | sniper | arrow | melee | flame | burn | explosion | lava | mine | tree
export function damage(sim, j, amount, kind, src, fromX, fromY) {
  const U = sim.units;
  if (!U.alive[j] || amount <= 0) return 0;
  const tj = U.type[j];
  // Ninja dodge (ranged only, not while carrying)
  if (tj === TY.NINJA && !U.carrying[j] && (kind === 'bullet' || kind === 'arrow' || kind === 'sniper')) {
    if (sim.rng.next() < UNITS.ninja.dodge) { sim.emit({ t: 'dodge', x: U.x[j], y: U.y[j] }); return 0; }
  }
  // Roman scutum: front arc vs bullets and arrows only
  if (tj === TY.ROMAN && (kind === 'bullet' || kind === 'arrow')) {
    const dx = fromX - U.x[j], dy = fromY - U.y[j], d = Math.hypot(dx, dy) || 1;
    const dot = (dx * U.fx[j] + dy * U.fy[j]) / d;
    if (dot > Math.cos(UNITS.roman.shieldArc / 2)) {
      let block = kind === 'arrow' ? UNITS.roman.shieldArrow : UNITS.roman.shield;
      if (U.stance[j] === ST.DEFENCE && sim.rules.stances && shieldWall(sim, j)) block += COMBAT.shieldWallBonus;
      amount *= (1 - block);
      if (sim.emitFx && sim.rng.next() < 0.3) sim.emit({ t: 'block', x: U.x[j] + U.fx[j] * 5, y: U.y[j] + U.fy[j] * 5 });
    }
  }
  amount *= stanceDamageMult(sim, j);
  if (src >= 0 && U.team[src] === U.team[j]) sim.ffDamage = (sim.ffDamage || 0) + amount;
  U.hp[j] -= amount;
  U.hitFlash[j] = 0.12;
  U.lastDmgT[j] = sim.time;
  sim.lastDamageTime = sim.time;
  if (src >= 0 && U.team[src] !== U.team[j]) { U.lastHit[j] = src; U.lastHitT[j] = sim.time; }
  if (sim.emitFx && sim.showDmg && amount >= 1) sim.emit({ t: 'dmg', x: U.x[j], y: U.y[j] - 10, v: Math.round(amount) });
  if (U.hp[j] <= 0) kill(sim, j, src, kind);
  return amount;
}

function shieldWall(sim, j) {
  const U = sim.units;
  const n = sim.grid.query(U, U.x[j], U.y[j], 15, buf, U.team[j]);
  let c = 0;
  for (let k = 0; k < n; k++) if (buf[k] !== j && U.type[buf[k]] === TY.ROMAN) c++;
  return c >= 1;
}

export function kill(sim, j, src, kind) {
  const U = sim.units;
  if (!U.alive[j]) return;
  U.alive[j] = 0; U.hp[j] = 0;
  const team = U.team[j], type = U.type[j];
  // Kill credit: direct source, or last attacker within the credit window, or igniter for burns
  let killer = -1;
  if (src >= 0 && U.team[src] !== team) killer = src;
  else if ((kind === 'burn') && U.burnSrc[j] >= 0 && U.team[U.burnSrc[j]] !== team) killer = U.burnSrc[j];
  if (killer < 0 && U.lastHit[j] >= 0 && sim.time - U.lastHitT[j] <= SIM.KILL_CREDIT_WINDOW) killer = U.lastHit[j];
  let killerTeam = -1, killerType = null;
  if (kind === 'mine') killerTeam = 1 - team;
  if (killer >= 0) {
    killerTeam = U.team[killer]; killerType = TYPE_NAMES[U.type[killer]];
    U.kills[killer]++;
    sim.stats.noteKiller(U.id[killer], killerType, killerTeam, U.kills[killer]);
    if (UDEF[U.type[killer]].kind === 'melee' || U.type[killer] === TY.NINJA) {
      if (U.type[killer] === TY.NINJA) U.disengT[killer] = sim.personalities ? UNITS.ninja.disengageTime : 0;
    }
  }
  const cause = kind === 'mine' ? 'mine' : (kind === 'burn' || kind === 'flame' || kind === 'tree') ? 'fire' : kind === 'lava' ? 'lava' : 'combat';
  sim.stats.death(team, TYPE_NAMES[type], killerTeam, killerType, cause);
  sim.alive[team]--;
  if (U.carrying[j]) sim.dropFlag(j);
  sim.emit({ t: 'death', i: j, x: U.x[j], y: U.y[j], type, team, lava: U.inLava[j] === 1, fx: U.fx[j] });
  // Flamethrower fuel tank explodes on death
  if (type === TY.FLAME) {
    explode(sim, U.x[j], U.y[j], UNITS.flame.deathRadius, UNITS.flame.deathBlast, -1, team, 'explosion', true, 20, UNITS.flame.deathBlastAllies);
    sim.emit({ t: 'explode', x: U.x[j], y: U.y[j], r: UNITS.flame.deathRadius, small: true });
  }
}

// Area damage with linear falloff to 50% at the edge, knockback, optional friendly fire
export function explode(sim, x, y, r, dmg, src, srcTeam, kind, ff, knock, allyMult = 1) {
  const U = sim.units;
  const n = sim.grid.query(U, x, y, r, buf);
  const friendly = ff && sim.rules.friendlyFire;
  for (let k = 0; k < n; k++) {
    const j = buf[k];
    if (!U.alive[j]) continue;
    if (U.team[j] === srcTeam && !friendly) continue;
    const dx = U.x[j] - x, dy = U.y[j] - y, d = Math.hypot(dx, dy);
    const amt = dmg * (1 - 0.5 * Math.min(1, d / r)) * (U.team[j] === srcTeam ? allyMult : 1);
    if (knock) {
      const kk = knock * (1 - d / r) / (UDEF[U.type[j]].hp > 150 ? 1.6 : 1);
      U.kbx[j] += (dx / (d || 1)) * kk; U.kby[j] += (dy / (d || 1)) * kk;
      U.staggerT[j] = Math.max(U.staggerT[j], 0.2);
    }
    damage(sim, j, amt, kind, src, x, y);
  }
  // Optional destructible walls
  if (sim.rules.wallsDestructible && kind === 'explosion' && src >= 0) {
    sim.terrain.destroyWalls(x, y, 16);
  }
}

// ---------- projectiles (arrows & grenades) ----------
export function spawnProjectile(sim, kind, src, x0, y0, x1, y1, dur, target, hit) {
  const p = sim.projPool.pop() || {};
  p.kind = kind; p.src = src; p.team = sim.units.team[src]; p.x0 = x0; p.y0 = y0; p.x1 = x1; p.y1 = y1;
  p.t = 0; p.dur = dur; p.target = target; p.hit = hit; p.dead = false;
  sim.projectiles.push(p);
}

export function updateProjectiles(sim, dt) {
  const U = sim.units, P = sim.projectiles;
  for (let k = P.length - 1; k >= 0; k--) {
    const p = P[k];
    p.t += dt;
    if (p.kind === 'arrow' && p.target >= 0 && U.alive[p.target]) { p.x1 = U.x[p.target]; p.y1 = U.y[p.target]; }
    if (p.t >= p.dur) {
      if (p.kind === 'arrow') {
        if (p.hit && p.target >= 0 && U.alive[p.target]) {
          damage(sim, p.target, UNITS.archer.dmg, 'arrow', p.src, p.x0, p.y0);
        } else sim.emit({ t: 'arrowMiss', x: p.x1, y: p.y1 });
      } else if (p.kind === 'grenade') {
        const ff = true;
        explode(sim, p.x1, p.y1, UNITS.grenadier.aoe, UNITS.grenadier.dmg, p.src, p.team, 'explosion', ff, UNITS.grenadier.knockback);
        sim.emit({ t: 'explode', x: p.x1, y: p.y1, r: UNITS.grenadier.aoe });
        // grenades set nothing on fire but shake trees: no ignition by design
      }
      P[k] = P[P.length - 1]; P.pop(); sim.projPool.push(p);
    }
  }
}

// ---------- attack helpers ----------
function accuracy(sim, i, d, def) {
  const U = sim.units;
  let a = def.accuracy - def.accFalloff * (d / def.range);
  if (def.closePenalty && d < def.closeRange) a -= def.closePenalty * (1 - Math.max(0, d - def.minRange) / (def.closeRange - def.minRange));
  if (sim.rules.stances && U.stance[i] === ST.DEFENCE && Math.hypot(U.vx[i], U.vy[i]) < 6) a += COMBAT.defenceStationaryAccuracy;
  return Math.max(0.15, Math.min(0.99, a));
}

export function fireGunner(sim, i, j, rateMul, accMod = 0) {
  const U = sim.units, def = UNITS.gunner;
  const d = Math.hypot(U.x[j] - U.x[i], U.y[j] - U.y[i]);
  const hit = sim.rng.next() < accuracy(sim, i, d, def) + accMod;
  U.atkAnim[i] = 0.12;
  if (hit) damage(sim, j, def.dmg, 'bullet', i, U.x[i], U.y[i]);
  if (sim.emitFx) {
    const ox = hit ? 0 : sim.rng.range(-14, 14), oy = hit ? 0 : sim.rng.range(-14, 14);
    sim.emit({ t: 'shot', k: 'bullet', x1: U.x[i] + U.fx[i] * 6, y1: U.y[i] + U.fy[i] * 6 - 4, x2: U.x[j] + ox, y2: U.y[j] + oy - 3, team: U.team[i] });
  }
  U.burst[i]--;
  if (U.burst[i] <= 0) { U.burst[i] = def.burst; U.atkT[i] = def.reload / rateMul; }
  else U.atkT[i] = def.shotInterval / rateMul;
}

export function fireSniper(sim, i, j, rateMul) {
  const U = sim.units, def = UNITS.sniper;
  const x0 = U.x[i], y0 = U.y[i];
  const d = Math.hypot(U.x[j] - x0, U.y[j] - y0);
  const hit = sim.rng.next() < accuracy(sim, i, d, def);
  U.atkAnim[i] = 0.25; U.atkT[i] = def.interval / rateMul;
  let ex = U.x[j], ey = U.y[j];
  if (hit) {
    damage(sim, j, def.dmg, 'sniper', i, x0, y0);
    if (U.alive[j]) U.staggerT[j] = Math.max(U.staggerT[j], SIM.STAGGER_HEAVY * (U.maxHp[j] >= 150 ? 0.5 : 1));
    // pierce 1: the next enemy just behind the target on the same line
    const dx = (U.x[j] - x0) / (d || 1), dy = (U.y[j] - y0) / (d || 1);
    const n = sim.grid.query(U, U.x[j] + dx * 30, U.y[j] + dy * 30, 32, buf, -1, U.team[i]);
    let best = -1, bd = 1e9;
    for (let k = 0; k < n; k++) {
      const q = buf[k]; if (q === j) continue;
      const qx = U.x[q] - U.x[j], qy = U.y[q] - U.y[j], along = qx * dx + qy * dy;
      if (along <= 0 || along > 60) continue;
      const perp = Math.abs(qx * dy - qy * dx);
      if (perp < 6 && along < bd) { bd = along; best = q; }
    }
    if (best >= 0) { damage(sim, best, def.dmg * 0.6, 'sniper', i, x0, y0); ex = U.x[best]; ey = U.y[best]; }
  } else { ex += sim.rng.range(-20, 20); ey += sim.rng.range(-20, 20); }
  sim.emit({ t: 'shot', k: 'sniper', x1: x0 + U.fx[i] * 8, y1: y0 + U.fy[i] * 8 - 3, x2: ex, y2: ey - 3, team: U.team[i], hit });
}

export function meleeHit(sim, i, j, rateMul) {
  const U = sim.units, def = UDEF[U.type[i]];
  let dmg = def.dmg;
  // rear arc bonus
  const dx = U.x[i] - U.x[j], dy = U.y[i] - U.y[j], d = Math.hypot(dx, dy) || 1;
  const dot = (dx * U.fx[j] + dy * U.fy[j]) / d;
  if (dot < -Math.cos(SIM.REAR_ARC / 2)) dmg *= 1 + SIM.REAR_BONUS;
  U.atkAnim[i] = 0.2; U.atkT[i] = def.interval / rateMul;
  damage(sim, j, dmg, 'melee', i, U.x[i], U.y[i]);
  if (sim.emitFx) sim.emit({ t: 'slash', x: (U.x[i] + U.x[j]) / 2, y: (U.y[i] + U.y[j]) / 2 - 4, type: U.type[i] });
}

export function sidearmHit(sim, i, j, rateMul) {
  const U = sim.units, def = UDEF[U.type[i]];
  const dps = def.kind === 'sniper' ? def.dmg / def.interval : def.dmg / def.interval;
  const dmg = dps * SIM.SIDEARM_DPS_FRAC * 0.6;
  U.atkAnim[i] = 0.1; U.atkT[i] = 0.6 / rateMul;
  damage(sim, j, dmg, 'bullet', i, U.x[i], U.y[i]);
  if (sim.emitFx) sim.emit({ t: 'shot', k: 'pistol', x1: U.x[i], y1: U.y[i] - 3, x2: U.x[j], y2: U.y[j] - 3, team: U.team[i] });
}

export function throwGrenade(sim, i, ax, ay, rateMul) {
  const U = sim.units, def = UNITS.grenadier;
  const d = Math.hypot(ax - U.x[i], ay - U.y[i]);
  // scatter grows with distance
  const sc = 4 + 14 * (d / def.range);
  const tx = ax + sim.rng.range(-sc, sc), ty = ay + sim.rng.range(-sc, sc);
  U.atkAnim[i] = 0.35; U.atkT[i] = def.interval / rateMul;
  spawnProjectile(sim, 'grenade', i, U.x[i], U.y[i] - 6, tx, ty, def.flight * (0.6 + 0.4 * d / def.range), -1, true);
  if (sim.emitFx) sim.emit({ t: 'throw', x: U.x[i], y: U.y[i] });
  sim.grenadesThrown++;
}

export function shootArrow(sim, i, j, rateMul) {
  const U = sim.units, def = UNITS.archer;
  const d = Math.hypot(U.x[j] - U.x[i], U.y[j] - U.y[i]);
  const hit = sim.rng.next() < accuracy(sim, i, d, def);
  U.atkAnim[i] = 0.3; U.atkT[i] = def.interval / rateMul;
  const ex = hit ? U.x[j] : U.x[j] + sim.rng.range(-22, 22), ey = hit ? U.y[j] : U.y[j] + sim.rng.range(-22, 22);
  spawnProjectile(sim, 'arrow', i, U.x[i], U.y[i] - 6, ex, ey, def.flight * (0.5 + 0.5 * d / def.range), hit ? j : -1, hit);
  if (sim.emitFx) sim.emit({ t: 'arrow' });
}

// Continuous flame cone. allyTolerance < 0 means "burn everything".
export function flameTick(sim, i, dirx, diry, dt) {
  const U = sim.units, def = UNITS.flame;
  const x = U.x[i], y = U.y[i];
  const n = sim.grid.query(U, x + dirx * def.range * 0.5, y + diry * def.range * 0.5, def.range * 0.62, buf);
  const cosH = Math.cos(def.coneHalf);
  const ff = sim.rules.friendlyFire;
  for (let k = 0; k < n; k++) {
    const j = buf[k];
    if (j === i || !U.alive[j]) continue;
    if (U.team[j] === U.team[i] && !ff) continue;
    const dx = U.x[j] - x, dy = U.y[j] - y, d = Math.hypot(dx, dy);
    if (d > def.range || d < 1) continue;
    if ((dx * dirx + dy * diry) / d < cosH) continue;
    if (!sim.terrain.losFlame(x, y, U.x[j], U.y[j])) continue;
    const ally = U.team[j] === U.team[i];
    damage(sim, j, def.dps * dt * (ally ? def.allyDamage : 1), 'flame', i, x, y);
    // allies are scorched but never set alight, so friendly fire cannot snowball through a whole army
    if (!ally && U.alive[j] && !U.inWater[j]) { U.burnT[j] = def.burnTime; U.burnSrc[j] = i; }
  }
  // ignite trees inside the cone (sample a few points)
  if (sim.tick % 6 === (i % 6)) {
    for (let s = 0; s < 3; s++) {
      const f = 0.35 + 0.3 * s;
      sim.igniteAt(x + dirx * def.range * f, y + diry * def.range * f, i);
    }
  }
  if (sim.emitFx && !U.firing[i]) sim.emit({ t: 'flame' });
  U.firing[i] = 1; U.flameT[i] = 0.15;
  U.aimX[i] = dirx; U.aimY[i] = diry;
}

export function applyTerrainAndStatus(sim, i, dt) {
  const U = sim.units, terr = sim.terrain;
  const v = terr.at(U.x[i], U.y[i]);
  U.inWater[i] = v === T.WATER ? 1 : 0;
  const wasLava = U.inLava[i];
  U.inLava[i] = v === T.LAVA ? 1 : 0;
  if (U.inWater[i]) { if (U.burnT[i] > 0 && sim.emitFx) sim.emit({ t: 'steam', x: U.x[i], y: U.y[i] }); U.burnT[i] = 0; }
  if (U.inLava[i]) {
    damage(sim, i, TERRAIN.lavaDps * dt, 'lava', -1, U.x[i], U.y[i]);
    if (!U.alive[i]) return;
    U.burnT[i] = TERRAIN.lavaBurnAfter;
    if (!wasLava) U.burnSrc[i] = -1;
  }
  if (U.burnT[i] > 0) {
    U.burnT[i] -= dt;
    damage(sim, i, UNITS.flame.burnDps * dt, 'burn', -1, U.x[i], U.y[i]);
  }
}
