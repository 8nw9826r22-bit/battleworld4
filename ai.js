// Unit AI: team objective coordinator (quotas), per-unit think (objective, fleeing, targeting) and per-tick act
// (combat + movement desire). Personality behaviours switch off with sim.personalities = false (baseline AI).
import { SIM, UNITS, PRIORITY, STANCE, FLEE, ESCORT, PERSONALITY, COMBAT, ARENA, FLAG, FORMATION, MOVE_STYLE, TYPES, TERRAIN } from './balance.js';
import { OBJ, ST, UDEF } from './units.js';
import { TY, fireGunner, fireSniper, meleeHit, sidearmHit, throwGrenade, shootArrow, flameTick } from './combat.js';
import { stanceParams } from './stances.js';
import { squadOf } from './formations.js';
import { T } from './terrain.js';

const buf = new Int32Array(8192);
const buf2 = new Int32Array(8192);
const dirOut = [0, 0];
const thr = [0, 0];
const RANGED = [true, true, false, false, false, true, true];
const isRanged = t => RANGED[t];

function hash(i) { let h = (i * 2654435761) >>> 0; h ^= h >>> 13; return (h % 1000) / 1000; }
function threatOf(U, j) { return UDEF[U.type[j]].cost * Math.max(0, U.hp[j]) / U.maxHp[j]; }
export function unitStanceParams(sim, i) {
  if (!sim.rules.stances) return { ...STANCE.attack, p1Quota: STANCE.off.p1Quota, speed: 1, dmgTaken: 1, fleeMult: 1 };
  const s = sim.units.stance[i];
  return s === ST.DEFENCE ? STANCE.defence : s === ST.REGROUP ? STANCE.regroup : s === ST.HOLD ? STANCE.hold : STANCE.attack;
}

// ======================= TEAM COORDINATOR =======================
export function coordinate(sim, team) {
  const U = sim.units, list = sim.teamList[team], N = list.length;
  if (!N) return;
  const now = sim.time;
  const P = stanceParams(sim, team);
  const teamStance = sim.rules.stances ? sim.stance[team].stance : ST.ATTACK;
  const own = sim.flags[team], ef = sim.flags[1 - team];
  const commit = now + SIM.MIN_COMMIT;
  if (sim.noFlags) { for (const i of list) U.assign[i] = 0; return; }
  // expire / invalidate
  for (const i of list) {
    if (U.carrying[i] || U.obj[i] === OBJ.FLEE) { U.assign[i] = 0; continue; }
    if (U.assign[i] && U.assignT[i] < now) U.assign[i] = 0;
  }
  // ---------- ESCORT (objective 2) ----------
  const weCarry = ef.state === 'carried' && ef.carrier >= 0 && U.team[ef.carrier] === team;
  if (weCarry && sim.rules.escorts && sim.personalitiesEscort) {
    const c = ef.carrier, cx = U.x[c], cy = U.y[c];
    const n = sim.grid.query(U, cx, cy, ESCORT.radius, buf, team);
    const near = [];
    for (let k = 0; k < n; k++) {
      const j = buf[k];
      if (j === c || U.obj[j] === OBJ.FLEE || U.carrying[j]) continue;
      if (U.type[j] === TY.SNIPER || U.type[j] === TY.GRENADIER) continue;
      near.push(j);
    }
    const cap = Math.min(ESCORT.max, Math.max(near.length ? 1 : 0, Math.ceil(ESCORT.frac * near.length)));
    near.sort((a, b) => ((U.x[a] - cx) ** 2 + (U.y[a] - cy) ** 2) - ((U.x[b] - cx) ** 2 + (U.y[b] - cy) ** 2));
    const slots = [];
    const melee = near.filter(j => U.type[j] === TY.ROMAN || U.type[j] === TY.NINJA);
    const ranged = near.filter(j => U.type[j] === TY.GUNNER || U.type[j] === TY.ARCHER);
    const used = new Set();
    const take = (arr, k, offs) => { for (const j of arr) { if (slots.length >= cap || k <= 0) break; if (used.has(j)) continue; used.add(j); slots.push([j, offs[offs.length - k]]); k--; } };
    take(melee, 2, [[2, 20], [2, -20]]);
    take(ranged, 3, [[-24, 14], [-26, 0], [-24, -14]]);
    take(near.filter(j => U.type[j] === TY.NINJA || U.type[j] === TY.GUNNER), 1, [[30, 0]]);
    take(near, cap, Array.from({ length: cap }, (_, q) => [-10 - 8 * q, q % 2 ? 22 : -22]));
    for (const [j, o] of slots) {
      if (U.assign[j] !== OBJ.ESCORT) { U.everEscort[j] = 1; sim.stats.team[team].escortByType[UDEF[U.type[j]].name ? Object.keys(UNITS)[U.type[j]] : 'gunner']++; }
      U.assign[j] = OBJ.ESCORT; U.assignT[j] = commit; U.escortOf[j] = c; U.escortDX[j] = o[0]; U.escortDY[j] = o[1];
    }
    for (const i of list) if (U.assign[i] === OBJ.ESCORT && !used.has(i)) U.assign[i] = 0;
  } else {
    for (const i of list) if (U.assign[i] === OBJ.ESCORT) U.assign[i] = 0;
  }

  // ---------- DEFEND / RECOVER (objective 1) ----------
  const carried = own.state === 'carried', dropped = own.state === 'dropped';
  let nDef = 0, fx = own.x, fy = own.y, counterRaid = 0;
  if (carried || dropped) {
    let quota = teamStance === ST.REGROUP ? 1 : (P.p1QuotaFlag ?? P.p1Quota ?? 0.5);
    if (!sim.rules.stances) quota = 0.5;
    if (carried) {
      fx = U.x[own.carrier]; fy = U.y[own.carrier];
      // counter-raid evaluation: our race vs their race
      if (sim.personalities && teamStance !== ST.REGROUP && ef.state !== 'carried') {
        const c = own.carrier, cspd = UDEF[U.type[c]].speed * sim.carrierSlow;
        const theirDist = U.team[c] === 0 ? U.x[c] - ARENA.HALF : ARENA.HALF - U.x[c];
        const tTheirs = Math.max(0, theirDist) / Math.max(1, cspd);
        let tOurs = Infinity;
        for (const i of list) {
          if (U.type[i] !== TY.NINJA && U.type[i] !== TY.GUNNER) continue;
          if (U.assign[i] === OBJ.DEFEND && !(sim.counterRaid && sim.counterRaid[team])) { /* hunters still count as potential raiders */ }
          const sp = UDEF[U.type[i]].speed;
          const toFlag = Math.hypot(U.x[i] - ef.x, U.y[i] - ef.y);
          const back = Math.abs(ef.x - ARENA.HALF) + 10;
          tOurs = Math.min(tOurs, toFlag / sp + back / (sp * sim.carrierSlow));
        }
        const nd = sim.grid.query(U, ef.x, ef.y, 150, buf2, 1 - team);
        // hysteresis: once committed, keep counter-raiding while the race is still close
        sim.counterRaid = sim.counterRaid || [false, false];
        const margin = sim.counterRaid[team] ? 1.3 : 1.0;
        sim.counterRaid[team] = tOurs < tTheirs * margin && nd <= 2;
        if (sim.counterRaid[team]) counterRaid = Math.ceil(STANCE.counterRaidQuota * N);
      }
    }
    nDef = Math.ceil(quota * N);
    if (counterRaid) nDef = Math.max(1, nDef - counterRaid);
  } else if (teamStance !== ST.REGROUP) {
    const rad = P.p1Radius || 120;
    const intr = sim.grid.query(U, own.x, own.y, rad, buf2, 1 - team);
    if (intr > 0) nDef = Math.min(Math.ceil((P.p1Quota ?? 0.25) * N), intr * 2 + 1);
  }
  assignNearest(sim, list, OBJ.DEFEND, nDef, fx, fy, commit, j => U.assign[j] !== OBJ.ESCORT && !U.carrying[j] && U.obj[j] !== OBJ.FLEE);

  // ---------- RAID (objective 2) ----------
  let nRaid = 0;
  const canRaid = ef.state !== 'carried' || U.team[ef.carrier] !== team;
  if (canRaid && sim.alive[team] > 0) {
    if (counterRaid) nRaid = counterRaid;
    else if (carried) nRaid = 0; // own flag stolen and the race is not favourable: recovery first
    else if (P.p2 && teamStance === ST.ATTACK) {
      const reach = sim.fields[team].enemyFlag.distAt(own.baseX, own.baseY) < Infinity;
      if (reach) {
        const nd = sim.grid.query(U, ef.x, ef.y, 150, buf2, 1 - team);
        let defT = 0; for (let k = 0; k < nd; k++) defT += threatOf(U, buf2[k]);
        let ourT = 0; for (const i of list) ourT += threatOf(U, i);
        const share = P.p2Quota * Math.max(0.2, Math.min(1, 1.25 - defT / (ourT * 0.4 + 1)));
        nRaid = Math.ceil(share * N);
      }
    }
  }
  const bonus = [60, -9999, 30, 260, 0, -9999, 15];
  assignBest(sim, list, OBJ.RAID, nRaid, commit, j => {
    if (U.assign[j] === OBJ.ESCORT || U.assign[j] === OBJ.DEFEND || U.carrying[j] || U.obj[j] === OBJ.FLEE) return Infinity;
    if (U.squad[j] >= 0 && sim.squads[U.squad[j]].state !== 'broken') return Infinity;
    const b = bonus[U.type[j]]; if (b < -1000) return Infinity;
    return Math.hypot(U.x[j] - ef.x, U.y[j] - ef.y) - (sim.personalities ? b : 0);
  });
}

function assignNearest(sim, list, kind, n, fx, fy, commit, ok) {
  const U = sim.units;
  assignBest(sim, list, kind, n, commit, j => ok(j) ? Math.hypot(U.x[j] - fx, U.y[j] - fy) : Infinity);
}
function assignBest(sim, list, kind, n, commit, score) {
  const U = sim.units;
  if (n <= 0) { for (const i of list) if (U.assign[i] === kind) U.assign[i] = 0; return; }
  const cand = [];
  for (const i of list) {
    const s = score(i);
    if (s === Infinity) { if (U.assign[i] === kind) U.assign[i] = 0; continue; }
    cand.push([U.assign[i] === kind ? s - 60 : s, i]); // hysteresis bonus for current holders
  }
  cand.sort((a, b) => a[0] - b[0]);
  for (let k = 0; k < cand.length; k++) {
    const i = cand[k][1];
    if (k < n) { U.assign[i] = kind; U.assignT[i] = commit; }
    else if (U.assign[i] === kind) U.assign[i] = 0;
  }
}

// ======================= PER-UNIT THINK =======================
export function think(sim, i) {
  const U = sim.units, team = U.team[i], ty = U.type[i], def = UDEF[ty];
  const x = U.x[i], y = U.y[i];
  const own = sim.flags[team];
  const pers = sim.personalities;
  // ---------- local power ratio ----------
  let close3 = 0, nearestE = -1, nd2 = 1e12, allyN = 0, ax = 0, ay = 0;
  const n = sim.grid.queryNear(U, x, y, FLEE.radius, buf, 40);
  for (let k = 0; k < n; k++) {
    const j = buf[k];
    const dx = U.x[j] - x, dy = U.y[j] - y, d2 = dx * dx + dy * dy;
    if (U.team[j] !== team) {
      if (d2 < 1600) close3++;
      if (d2 < nd2) { nd2 = d2; nearestE = j; }
    } else if (j !== i && U.obj[j] !== OBJ.FLEE) { allyN++; ax += U.x[j]; ay += U.y[j]; }
  }
  sim.grid.threatAround(x, y, FLEE.radius, team, thr);
  const allyT = thr[0], enemyT = thr[1];
  const lpr = enemyT / Math.max(1, allyT);
  U.lpr[i] = lpr;
  U.desperate[i] = (lpr >= PERSONALITY.flame.desperateLPR || close3 >= PERSONALITY.flame.desperateCount) ? 1 : 0;
  const SP = unitStanceParams(sim, i);

  // ---------- fleeing (self-preservation) ----------
  const sq = squadOf(sim, i);
  if (U.carrying[i]) { U.obj[i] = OBJ.CARRY; }
  else {
    const canFlee = sim.rules.fleeing && sim.fleeEnabled && !sim.suddenDeath && sim.alive[team] > FLEE.lastUnits;
    let fleeing = U.obj[i] === OBJ.FLEE;
    const th = def.flee * (SP.fleeMult || 1);
    if (sq && sq.state !== 'broken' && U.squad[i] >= 0 && sq.leader !== i) {
      // Romans flee only as a squad block: copy the centurion
      const L = sq.leader;
      if (U.obj[L] === OBJ.FLEE && canFlee) { if (!fleeing) { U.fleeT[i] = 0; } fleeing = true; U.goalX[i] = U.goalX[L]; U.goalY[i] = U.goalY[L]; }
      else fleeing = false;
    } else if (canFlee) {
      if (fleeing) {
        U.fleeT[i] += SIM.THINK;
        const cornered = isCornered(sim, i, nearestE);
        if (lpr < th * FLEE.release || U.fleeT[i] > FLEE.maxEpisode || cornered) { fleeing = false; U.lprHigh[i] = -3; }
      } else if (U.lprHigh[i] < 0) U.lprHigh[i] = Math.min(0, U.lprHigh[i] + SIM.THINK);
      else if (lpr >= th) {
        U.lprHigh[i] += SIM.THINK;
        if (U.lprHigh[i] >= FLEE.sustain && !isCornered(sim, i, nearestE)) {
          fleeing = true; U.fleeT[i] = 0; U.lprHigh[i] = 0;
          if (!U.everFled[i]) { U.everFled[i] = 1; sim.stats.team[team].fledByType[Object.keys(UNITS)[ty]]++; }
          sim.fleeEvents++;
        }
      } else U.lprHigh[i] = Math.max(0, U.lprHigh[i] - SIM.THINK);
    } else fleeing = false;
    if (fleeing) {
      U.obj[i] = OBJ.FLEE; U.assign[i] = 0;
      if (!(sq && sq.leader !== i && U.squad[i] >= 0)) {
        // run toward a friendly cluster (3+) away from the threat, else toward the own flag zone
        let gx = own.x, gy = own.y;
        if (allyN >= 3) { const cx = ax / allyN, cy = ay / allyN; if (nearestE < 0 || (cx - U.x[nearestE]) ** 2 + (cy - U.y[nearestE]) ** 2 > nd2) { gx = cx; gy = cy; } }
        if (Math.hypot(gx - x, gy - y) < 30 && nearestE >= 0) { gx = x + (x - U.x[nearestE]); gy = y + (y - U.y[nearestE]); }
        U.goalX[i] = clampX(gx); U.goalY[i] = clampY(gy);
      }
    } else {
      // objective
      if (U.assign[i] && U.assignT[i] >= sim.time) U.obj[i] = U.assign[i];
      else {
        U.assign[i] = 0;
        const s = sim.rules.stances ? U.stance[i] : ST.ATTACK;
        U.obj[i] = s === ST.REGROUP ? OBJ.REGROUP : s === ST.DEFENCE ? OBJ.HOLD : s === ST.HOLD ? OBJ.ANCHOR : OBJ.ADVANCE;
      }
    }
  }
  const obj = U.obj[i];

  // ---------- target selection ----------
  let radius;
  switch (obj) {
    case OBJ.CARRY: radius = 0; break;
    case OBJ.RAID: radius = isRanged(ty) ? Math.min(def.range, 160) : 55; break;
    case OBJ.ESCORT: radius = Math.max(def.range, 60); break;
    case OBJ.REGROUP: radius = 140; break;
    case OBJ.FLEE: radius = isRanged(ty) ? def.range : 0; break;
    case OBJ.HOLD: radius = Math.max(def.range + 30, (SP.zone || 160) + (SP.leash || 120)); break;
    case OBJ.ANCHOR: radius = Math.max(def.range + 10, 90); break;
    case OBJ.DEFEND: radius = Math.max(def.range + 40, 260); break;
    default: radius = Math.max(def.range + 50, SP.p3Radius || 140, 200);
  }
  const prevT = U.target[i];
  U.target[i] = radius > 0 ? pickTarget(sim, i, radius) : -1;
  if (U.target[i] !== prevT && ty === TY.FLAME) U.waitT[i] = 0;
  // HOLD / REGROUP leash: ignore targets outside the zone (ranged may still shoot from slot)
  if (U.target[i] >= 0 && (obj === OBJ.HOLD || obj === OBJ.REGROUP)) {
    const j = U.target[i];
    const zr = obj === OBJ.REGROUP ? STANCE.regroup.zone : (SP.zone + SP.leash);
    const dz = Math.hypot(U.x[j] - own.x, U.y[j] - own.y);
    if (dz > zr && !(isRanged(ty) && Math.hypot(U.x[j] - x, U.y[j] - y) <= def.range)) U.target[i] = -1;
  }
  // HOLD (anchor) leash: melee only steps out a short way from its post
  if (U.target[i] >= 0 && obj === OBJ.ANCHOR) {
    const j = U.target[i];
    const da = Math.hypot(U.x[j] - U.anchorX[i], U.y[j] - U.anchorY[i]);
    if (da > STANCE.hold.leash + def.range && !(isRanged(ty) && Math.hypot(U.x[j] - x, U.y[j] - y) <= def.range)) U.target[i] = -1;
  }
  // ---------- goals & caches ----------
  const forceField = computeGoal(sim, i, obj, SP);
  U.direct[i] = !forceField && sim.nav.lineWalkable(x, y, U.goalX[i], U.goalY[i], !U.carrying[i]) ? 1 : 0;
  if (!U.direct[i] && ty === TY.NINJA && pers && U.vaultCd[i] <= 0 && !U.carrying[i] && thinWallBetween(sim, x, y, U.goalX[i], U.goalY[i])) U.direct[i] = 2;
  const tj = U.target[i];
  if (tj >= 0) {
    if (def.kind === 'sniper') U.los[i] = sim.terrain.losWall(x, y, U.x[tj], U.y[tj]) ? 1 : 0;
    else if (def.kind === 'bullet') U.los[i] = sim.terrain.losBullet(x, y, U.x[tj], U.y[tj]) ? 1 : 0;
    else if (def.kind === 'arrow') U.los[i] = sim.terrain.losArrow(x, y, U.x[tj], U.y[tj]) ? 1 : 0;
    else if (def.kind === 'flame') U.los[i] = sim.terrain.losFlame(x, y, U.x[tj], U.y[tj]) ? 1 : 0;
    else U.los[i] = 1;
    if (ty === TY.GRENADIER) chooseGrenadeAim(sim, i);
  }
  // regroup healing eligibility (no enemy within 100)
  U.healOK[i] = nd2 > STANCE.regroup.healEnemyBlock ** 2 ? 1 : 0;
  // ninja hit-and-run below 50% HP
  if (ty === TY.NINJA && pers && U.hp[i] < U.maxHp[i] * UNITS.ninja.disengageHp && U.waitT[i] <= 0 && U.target[i] >= 0) { U.disengT[i] = UNITS.ninja.disengageTime; U.waitT[i] = 6; }
}

function clampX(x) { return Math.max(8, Math.min(ARENA.W - 8, x)); }
function clampY(y) { return Math.max(8, Math.min(ARENA.H - 8, y)); }

function isCornered(sim, i, e) {
  const U = sim.units;
  if (e < 0) return false;
  const dx = U.x[i] - U.x[e], dy = U.y[i] - U.y[e], d = Math.hypot(dx, dy) || 1;
  const px = U.x[i] + dx / d * 26, py = U.y[i] + dy / d * 26;
  if (px < 4 || py < 4 || px > ARENA.W - 4 || py > ARENA.H - 4) return true;
  return sim.nav.isBlockedAt(px, py);
}

function thinWallBetween(sim, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy);
  if (d > 260) return false;
  const steps = Math.ceil(d / 4);
  let runs = 0, inWall = false, len = 0;
  for (let s = 1; s < steps; s++) {
    const f = s / steps, solid = sim.terrain.isSolid(x1 + dx * f, y1 + dy * f);
    if (solid) { if (!inWall) { runs++; inWall = true; len = 0; } len += d / steps; if (len > UNITS.ninja.vaultWall) return false; }
    else inWall = false;
  }
  return runs === 1;
}

function pickTarget(sim, i, radius) {
  const U = sim.units, team = U.team[i], ty = U.type[i], pr = PRIORITY[Object.keys(UNITS)[ty]], pers = sim.personalities;
  const n = sim.grid.queryNear(U, U.x[i], U.y[i], radius, buf, 48, -1, team);
  if (!n) return -1;
  let b1 = -1, s1 = 1e12, b2 = -1, s2 = 1e12;
  for (let k = 0; k < n; k++) {
    const j = buf[k];
    const d = Math.hypot(U.x[j] - U.x[i], U.y[j] - U.y[i]);
    let s = d;
    if (U.carrying[j]) s -= pr.carrier || 100;
    if (pers) {
      const tj = U.type[j];
      if (ty === TY.SNIPER) { if (tj === TY.FLAME || tj === TY.GRENADIER) s -= pr.flame; s -= U.hp[j] * pr.hpWeight; }
      else if (ty === TY.NINJA) { if (isRanged(tj)) s -= pr.ranged; }
      else if (ty === TY.ARCHER) { if (tj === TY.GRENADIER || tj === TY.SNIPER) s -= pr.grenadier; }
      if ((ty === TY.GUNNER || ty === TY.ARCHER) && sim.tgtCount[j] >= 1 && sim.tgtCount[j] <= COMBAT.gunnerFocusCap) s -= pr.focusAlly;
      if (ty === TY.GUNNER && sim.tgtCount[j] > 4) s += 40;
      if (ty === TY.ROMAN || ty === TY.NINJA || ty === TY.FLAME) s += sim.tgtCount[j] * 12; // spread melee targets
    }
    if (s < s1) { b2 = b1; s2 = s1; b1 = j; s1 = s; } else if (s < s2) { b2 = j; s2 = s; }
  }
  // line-of-sight preference for direct-fire units
  const kind = UDEF[ty].kind;
  const los = kind === 'sniper' ? (a, b, c, d) => sim.terrain.losWall(a, b, c, d) : (a, b, c, d) => sim.terrain.losBullet(a, b, c, d);
  if ((kind === 'bullet' || kind === 'sniper') && b1 >= 0 && b2 >= 0 && !los(U.x[i], U.y[i], U.x[b1], U.y[b1]) && los(U.x[i], U.y[i], U.x[b2], U.y[b2])) return b2;
  return b1;
}

function chooseGrenadeAim(sim, i) {
  const U = sim.units, def = UNITS.grenadier, team = U.team[i];
  const tj = U.target[i];
  U.aimX[i] = U.x[tj]; U.aimY[i] = U.y[tj];
  U.sidearm[i] = 0;
  if (!sim.personalities) { U.waitT[i] = 1; return; }
  const n = sim.grid.queryNear(U, U.x[i], U.y[i], def.range, buf, 40, -1, team);
  let best = -1, bestScore = -1;
  const lim = Math.min(n, 14);
  for (let k = 0; k < lim; k++) {
    const j = buf[(k * 7919) % n];
    const d = Math.hypot(U.x[j] - U.x[i], U.y[j] - U.y[i]);
    if (d < def.minRange) continue;
    const m = sim.grid.query(U, U.x[j], U.y[j], def.aoe * 0.8, buf2);
    let en = 0, al = 0;
    for (let q = 0; q < m; q++) { if (U.team[buf2[q]] === team) al++; else en++; }
    const hv = U.carrying[j] || UDEF[U.type[j]].cost >= 13 || U.hp[j] >= 150;
    if (al > 0 && !U.desperate[i]) continue;
    if (en < def.clusterMin && !hv && !U.desperate[i]) continue;
    const sc = en + (hv ? 2 : 0);
    if (sc > bestScore) { bestScore = sc; best = j; }
  }
  if (best >= 0) {
    // spread aimpoints between grenadiers so volleys cover an area
    const off = ((i % 3) - 1) * PERSONALITY.grenadier.aimSpread * 0.5;
    const dx = U.x[best] - U.x[i], dy = U.y[best] - U.y[i], d = Math.hypot(dx, dy) || 1;
    U.aimX[i] = U.x[best] - dy / d * off; U.aimY[i] = U.y[best] + dx / d * off;
    U.waitT[i] = 1; // "good target available"
  } else U.waitT[i] = 0; // no good target: hold the throw
}

// Defence slot around the own flag (melee in front, ranged behind, snipers/grenadiers at the back)
function defenceSlot(sim, i, out) {
  const U = sim.units, team = U.team[i], f = sim.flags[team], ty = U.type[i];
  const ex = team === 0 ? 1 : -1; // enemy direction
  const h = hash(i) * 2 - 1, h2 = hash(i + 7777);
  let r, ang, back = false;
  switch (ty) {
    case TY.ROMAN: r = 105 + h2 * 22; ang = h * 1.0; break;
    case TY.NINJA: r = 125 + h2 * 20; ang = (h < 0 ? -1 : 1) * (1.2 + 0.25 * Math.sin(sim.time * 0.4 + i)); break;
    case TY.FLAME: r = 90 + h2 * 15; ang = h * 0.9; break;
    case TY.GUNNER: case TY.ARCHER: r = 65 + h2 * 20; ang = h * 1.4; break;
    default: r = 22 + h2 * 25; ang = h * 1.2; back = true;
  }
  let dx = Math.cos(ang) * ex, dy = Math.sin(ang);
  if (back) dx = -dx;
  let x = f.baseX + dx * r, y = f.baseY + dy * r;
  x = team === 0 ? Math.min(x, ARENA.HALF - 8) : Math.max(x, ARENA.HALF + 8);
  out[0] = clampX(x); out[1] = clampY(y);
}

function computeGoal(sim, i, obj, SP) {
  const U = sim.units, team = U.team[i], own = sim.flags[team], ef = sim.flags[1 - team];
  const tj = U.target[i];
  switch (obj) {
    case OBJ.CARRY: U.field[i] = 2; U.goalX[i] = team === 0 ? 40 : ARENA.W - 40; U.goalY[i] = U.y[i]; return;
    case OBJ.FLEE: U.field[i] = 1; return;
    case OBJ.RAID: U.field[i] = 0; U.goalX[i] = ef.x; U.goalY[i] = ef.y; return;
    case OBJ.ESCORT: {
      const c = U.escortOf[i];
      if (c >= 0 && U.alive[c]) { U.field[i] = 255; U.goalX[i] = U.x[c]; U.goalY[i] = U.y[c]; }
      return;
    }
    case OBJ.DEFEND: {
      U.field[i] = 1;
      if (own.state === 'carried' && own.carrier >= 0 && U.alive[own.carrier]) {
        const c = own.carrier;
        if (U.type[i] === TY.ROMAN && sim.personalities) {
          // blocking line near the centre-line crossing
          const side = U.team[c] === 0 ? 1 : -1;
          U.goalX[i] = ARENA.HALF + side * 26; U.goalY[i] = clampY(U.y[c] + (hash(i) - 0.5) * 90);
        } else {
          const sp = UDEF[U.type[i]].speed;
          const d = Math.hypot(U.x[c] - U.x[i], U.y[c] - U.y[i]);
          const tp = Math.min(3, d / sp);
          U.goalX[i] = clampX(U.x[c] + U.vx[c] * tp); U.goalY[i] = clampY(U.y[c] + U.vy[c] * tp);
        }
      } else if (own.state === 'dropped') { U.goalX[i] = own.x; U.goalY[i] = own.y; }
      else if (tj >= 0) { U.goalX[i] = U.x[tj]; U.goalY[i] = U.y[tj]; }
      else { U.goalX[i] = own.x; U.goalY[i] = own.y; }
      return;
    }
    case OBJ.REGROUP: {
      const h = hash(i) * 6.283, r = 25 + hash(i + 3) * 70;
      U.field[i] = 1; U.goalX[i] = clampX(own.x + Math.cos(h) * r); U.goalY[i] = clampY(own.y + Math.sin(h) * r);
      return;
    }
    case OBJ.HOLD: { defenceSlot(sim, i, dirOut); U.field[i] = 1; U.goalX[i] = dirOut[0]; U.goalY[i] = dirOut[1]; return; }
    case OBJ.ANCHOR: { U.field[i] = 255; U.goalX[i] = U.anchorX[i]; U.goalY[i] = U.anchorY[i]; return; }
    default: {
      if (tj >= 0) { U.field[i] = 3; U.goalX[i] = U.x[tj]; U.goalY[i] = U.y[tj]; }
      else if (sim.alive[1 - team] > 0) {
        // pursue the nearest enemy in sight; beyond sight follow the shared "toward enemies" flow field
        U.field[i] = 3;
        const n = sim.grid.queryNear(U, U.x[i], U.y[i], SIM.SIGHT, buf2, 8, -1, team);
        let best = -1, bd = 1e12;
        for (let k = 0; k < n; k++) { const j = buf2[k]; const d = (U.x[j] - U.x[i]) ** 2 + (U.y[j] - U.y[i]) ** 2; if (d < bd) { bd = d; best = j; } }
        if (best >= 0) { U.goalX[i] = U.x[best]; U.goalY[i] = U.y[best]; }
        else { U.goalX[i] = ef.x; U.goalY[i] = ef.y; return true; }
      }
      else { U.field[i] = 0; U.goalX[i] = ef.x; U.goalY[i] = ef.y; }
    }
  }
  return false;
}

// ======================= PER-TICK ACT =======================
export function act(sim, i, dt) {
  const U = sim.units, ty = U.type[i], def = UDEF[ty], team = U.team[i];
  const pers = sim.personalities;
  if (U.atkT[i] > 0) U.atkT[i] -= dt;
  if (U.disengT[i] > 0) U.disengT[i] -= dt;
  if (U.relocT[i] > 0) U.relocT[i] -= dt;
  if (U.waitT[i] > 0 && ty === TY.NINJA) U.waitT[i] -= dt;
  if (U.flameT[i] > 0) { U.flameT[i] -= dt; if (U.flameT[i] <= 0) U.firing[i] = 0; }
  U.kiting[i] = 0; U.retreating[i] = 0;
  if (U.staggerT[i] > 0) { U.staggerT[i] -= dt; setDesired(sim, i, 0, 0); return; }
  const obj = U.obj[i];
  const SP = unitStanceParams(sim, i);
  let spd = def.speed * (SP.speed || 1) * sim.speedMul;
  if (ty === TY.NINJA && pers) spd *= 1 + MOVE_STYLE.ninja.dash * Math.sin(sim.time * 4.5 + i * 1.7); // darting bursts
  if (U.inWater[i]) spd *= TERRAIN.waterSpeed; else if (U.inLava[i]) spd *= TERRAIN.lavaSpeed; else if (sim.terrain.at(U.x[i], U.y[i]) === T.TREE) spd *= TERRAIN.treeSpeed;
  if (U.carrying[i]) spd *= sim.carrierSlow;
  const sq = pers ? squadOf(sim, i) : null;
  if (sq && sq.state !== 'broken' && U.squad[i] >= 0) spd *= UNITS.roman.formationSpeed;
  let rateMul = U.inWater[i] ? 0.85 : 1;

  // ----- carrier: always runs home, no attacks -----
  if (obj === OBJ.CARRY) { moveToGoal(sim, i, spd, true); return; }

  // ----- fleeing -----
  if (obj === OBJ.FLEE) {
    U.retreating[i] = 1;
    let gx = U.goalX[i], gy = U.goalY[i];
    if (ty === TY.NINJA && pers) { // ninjas circle away
      const dx = gx - U.x[i], dy = gy - U.y[i], d = Math.hypot(dx, dy) || 1;
      gx += -dy / d * 30 * (U.side[i] ? 1 : -1); gy += dx / d * 30 * (U.side[i] ? 1 : -1);
    }
    U.goalX[i] = gx; U.goalY[i] = gy;
    moveToGoal(sim, i, spd * 1.05, false);
    const j = U.target[i];
    if (j >= 0 && U.alive[j] && isRanged(ty) && ty !== TY.GRENADIER && U.atkT[i] <= 0 && U.los[i]) {
      const d = Math.hypot(U.x[j] - U.x[i], U.y[j] - U.y[i]);
      if (d <= def.range && d >= (def.minRange || 0)) fire(sim, i, j, rateMul * COMBAT.fleeFireRate);
    }
    return;
  }

  // ----- regroup: retreat without fighting until inside the recovery zone -----
  if (obj === OBJ.REGROUP) {
    const own = sim.flags[team];
    const inZone = (U.x[i] - own.x) ** 2 + (U.y[i] - own.y) ** 2 < STANCE.regroup.zone ** 2;
    if (!inZone) { U.retreating[i] = 1; U.target[i] = -1; moveToGoal(sim, i, spd, false); return; }
    // inside: heal handled by sim; fight back against intruders at full power
    const j = U.target[i];
    if (j >= 0 && U.alive[j]) { engage(sim, i, j, spd, rateMul, obj); return; }
    moveToGoal(sim, i, spd * 0.6, false);
    return;
  }

  // ----- escort: hold ring slot, never faster than the carrier -----
  if (obj === OBJ.ESCORT) {
    const c = U.escortOf[i];
    if (c < 0 || !U.alive[c] || !U.carrying[c]) { U.assign[i] = 0; U.obj[i] = OBJ.ADVANCE; setDesired(sim, i, 0, 0); return; }
    let hx = U.vx[c], hy = U.vy[c], hl = Math.hypot(hx, hy);
    if (hl < 1) { hx = team === 0 ? -1 : 1; hy = 0; hl = 1; }
    hx /= hl; hy /= hl;
    const sx = U.x[c] + hx * U.escortDX[i] - hy * U.escortDY[i];
    const sy = U.y[c] + hy * U.escortDX[i] + hx * U.escortDY[i];
    const j = U.target[i];
    if (j >= 0 && U.alive[j]) {
      const d = Math.hypot(U.x[j] - U.x[i], U.y[j] - U.y[i]);
      if (isRanged(ty) || ty === TY.FLAME) { if (d <= def.range && U.los[i] && U.atkT[i] <= 0) fire(sim, i, j, rateMul); }
      else if (d <= def.range + def.radius + UDEF[U.type[j]].radius + 2) { if (U.atkT[i] <= 0) meleeHit(sim, i, j, rateMul); faceTo(U, i, U.x[j], U.y[j]); setDesired(sim, i, 0, 0); return; }
      else if (Math.hypot(U.x[j] - U.x[c], U.y[j] - U.y[c]) < 60) { U.goalX[i] = U.x[j]; U.goalY[i] = U.y[j]; steerDirect(sim, i, spd); return; }
    }
    const ds = Math.hypot(sx - U.x[i], sy - U.y[i]);
    const cspd = Math.hypot(U.vx[c], U.vy[c]);
    const cap = ds > 40 ? spd : Math.min(spd, Math.max(cspd * 1.0, 20));
    U.goalX[i] = sx; U.goalY[i] = sy;
    if (ds < 4) setDesired(sim, i, U.vx[c], U.vy[c]); else steerDirect(sim, i, cap);
    return;
  }

  // ----- squad member in formation (not loose) -----
  if (sq && sq.state !== 'broken' && U.squad[i] >= 0 && sq.leader !== i && !U.loose[i]) {
    const j = U.target[i];
    if (j >= 0 && U.alive[j] && Math.hypot(U.x[j] - U.x[i], U.y[j] - U.y[i]) <= def.range + def.radius + UDEF[U.type[j]].radius + 2) {
      if (U.atkT[i] <= 0) meleeHit(sim, i, j, rateMul);
    }
    U.goalX[i] = U.slotX[i]; U.goalY[i] = U.slotY[i];
    const ds = Math.hypot(U.slotX[i] - U.x[i], U.slotY[i] - U.y[i]);
    const L = sq.leader;
    if (ds < 2.5) setDesired(sim, i, U.vx[L], U.vy[L]);
    else if (ds > 60 && !sim.nav.lineWalkable(U.x[i], U.y[i], U.slotX[i], U.slotY[i])) { U.field[i] = 3; moveToGoal(sim, i, spd * 1.3, false); }
    else steerDirect(sim, i, Math.min(spd * 1.35, Math.max(ds * 3, Math.hypot(U.vx[L], U.vy[L]) + 4)));
    // shields face the squad heading (toward the threat)
    U.fx[i] = sq.hx; U.fy[i] = sq.hy;
    return;
  }

  // ----- general combat -----
  const j = U.target[i];
  if (j >= 0 && U.alive[j]) {
    // HOLD: do not chase beyond the leash; ranged hold their slot and shoot
    if (obj === OBJ.HOLD) {
      const own = sim.flags[team];
      const dz = Math.hypot(U.x[j] - own.x, U.y[j] - own.y);
      if (dz > SP.zone + SP.leash) {
        const d = Math.hypot(U.x[j] - U.x[i], U.y[j] - U.y[i]);
        if ((isRanged(ty)) && d <= def.range && U.los[i] && d >= (def.minRange || 0)) { if (U.atkT[i] <= 0) fire(sim, i, j, rateMul); faceTo(U, i, U.x[j], U.y[j]); }
        computeHoldGoalMove(sim, i, spd);
        return;
      }
    }
    if (obj === OBJ.ANCHOR) {
      const da = Math.hypot(U.x[j] - U.anchorX[i], U.y[j] - U.anchorY[i]);
      const d = Math.hypot(U.x[j] - U.x[i], U.y[j] - U.y[i]);
      if (isRanged(ty) || da > STANCE.hold.leash + def.range) {
        // shoot from the post; never chase
        if (isRanged(ty) && d <= def.range && U.los[i] && d >= (def.minRange || 0)) { if (U.atkT[i] <= 0) fire(sim, i, j, rateMul); faceTo(U, i, U.x[j], U.y[j]); }
        else if (ty === TY.FLAME && d <= UNITS.flame.range * 0.92 && U.los[i]) { engage(sim, i, j, 0, rateMul, obj); return; }
        if (isRanged(ty) && d < (def.minRange || 0) && d <= 27) { if (U.atkT[i] <= 0) sidearmHit(sim, i, j, rateMul); }
        computeHoldGoalMove(sim, i, spd);
        return;
      }
    }
    if (obj === OBJ.RAID && !isRanged(ty)) {
      const d = Math.hypot(U.x[j] - U.x[i], U.y[j] - U.y[i]);
      if (d > 45) { moveToGoal(sim, i, spd, true); return; }
    }
    engage(sim, i, j, spd, rateMul, obj);
    return;
  }
  // no target: move to the goal
  if (obj === OBJ.HOLD || obj === OBJ.ANCHOR) { computeHoldGoalMove(sim, i, spd); return; }
  if (obj === OBJ.ADVANCE && pers && styleIdle(sim, i, spd)) return;
  moveToGoal(sim, i, spd, true);
}

// Movement style when a unit has nothing to shoot: grenadiers breach walled-in flags, snipers find tree cover,
// back-line units hang behind the front line instead of walking into the enemy.
function styleIdle(sim, i, spd) {
  const U = sim.units, ty = U.type[i], team = U.team[i], MS = MOVE_STYLE[TYPES[ty]];
  // breach: the enemy flag is walled in and walls can be destroyed
  if (ty === TY.GRENADIER && sim.breach && sim.breach[1 - team].length) {
    let best = null, bd = 1e12;
    for (const c of sim.breach[1 - team]) { const d = (c[0] - U.x[i]) ** 2 + (c[1] - U.y[i]) ** 2; if (d < bd) { bd = d; best = c; } }
    if (best) {
      const d = Math.sqrt(bd);
      if (d <= UNITS.grenadier.range && d >= UNITS.grenadier.minRange) {
        faceTo(U, i, best[0], best[1]); setDesired(sim, i, 0, 0);
        if (U.atkT[i] <= 0) throwGrenade(sim, i, best[0], best[1], 1);
        return true;
      }
      U.goalX[i] = best[0]; U.goalY[i] = best[1]; U.direct[i] = 0; U.field[i] = 0;
      moveToGoal(sim, i, spd, true);
      return true;
    }
  }
  if (!MS || !MS.hangBack || MS.hangBack <= 0 || sim.front[team] === null) return false;
  const prog = team === 0 ? U.x[i] : ARENA.W - U.x[i];
  const limit = sim.front[team] - MS.hangBack;
  // snipers: settle into tree cover behind the line
  if (ty === TY.SNIPER && sim.treeCells.length) {
    if (U.relocT[i] <= 0 && (U.waitT[i] <= 0 || sim.terrain.at(U.goalX[i], U.goalY[i]) !== T.TREE)) {
      let best = null, bd = MS.treeCover * MS.treeCover;
      for (const c of sim.treeCells) {
        const p = team === 0 ? c[0] : ARENA.W - c[0];
        if (p > limit + 20) continue;
        const d = (c[0] - U.x[i]) ** 2 + (c[1] - U.y[i]) ** 2;
        if (d < bd) { bd = d; best = c; }
      }
      if (best) { U.goalX[i] = best[0]; U.goalY[i] = best[1]; U.waitT[i] = 1; }
      else U.waitT[i] = 0;
    }
    if (U.waitT[i] > 0) {
      const d = Math.hypot(U.goalX[i] - U.x[i], U.goalY[i] - U.y[i]);
      if (d < 3) { setDesired(sim, i, 0, 0); return true; }
      steerDirect(sim, i, Math.min(spd, d * 3));
      return true;
    }
  }
  if (prog > limit) {
    // ahead of where this unit likes to be: ease back toward the line and wait for targets
    const back = team === 0 ? -1 : 1;
    setDesired(sim, i, prog > limit + 25 ? back * spd * 0.5 : 0, 0);
    U.fx[i] = -back; U.fy[i] *= 0.9; normFacing(U, i);
    return true;
  }
  return false;
}

function computeHoldGoalMove(sim, i, spd) {
  const U = sim.units;
  const d = Math.hypot(U.goalX[i] - U.x[i], U.goalY[i] - U.y[i]);
  if (d < 6) { setDesired(sim, i, 0, 0); const ex = U.team[i] === 0 ? 1 : -1; U.fx[i] += (ex - U.fx[i]) * 0.1; U.fy[i] *= 0.9; normFacing(U, i); return; }
  moveToGoal(sim, i, Math.min(spd, d * 2 + 10), false);
}

function engage(sim, i, j, spd, rateMul, obj) {
  const U = sim.units, ty = U.type[i], def = UDEF[ty], pers = sim.personalities;
  const dx = U.x[j] - U.x[i], dy = U.y[j] - U.y[i], d = Math.hypot(dx, dy) || 1;
  const reach = def.range + def.radius + UDEF[U.type[j]].radius;
  const attackStance = !sim.rules.stances || U.stance[i] === ST.ATTACK;
  switch (def.kind) {
    case 'melee': {
      if (ty === TY.NINJA && pers && U.disengT[i] > 0) {
        // hit-and-run: break off and circle back
        const s = U.side[i] ? 1 : -1;
        U.goalX[i] = clampX(U.x[i] - dx / d * 40 + -dy / d * 40 * s); U.goalY[i] = clampY(U.y[i] - dy / d * 40 + dx / d * 40 * s);
        steerDirect(sim, i, spd);
        return;
      }
      if (d <= reach + 1) {
        faceTo(U, i, U.x[j], U.y[j]);
        if (U.atkT[i] <= 0) meleeHit(sim, i, j, rateMul);
        // ninjas keep sliding toward the target's rear
        if (ty === TY.NINJA && pers) {
          const rx = U.x[j] - U.fx[j] * (reach - 2), ry = U.y[j] - U.fy[j] * (reach - 2);
          U.goalX[i] = rx; U.goalY[i] = ry; steerDirect(sim, i, spd * 0.35);
        } else setDesired(sim, i, dx / d * 4, dy / d * 4);
        return;
      }
      let gx = U.x[j], gy = U.y[j];
      if (ty === TY.NINJA && pers) {
        if (d < 120) { gx = U.x[j] - U.fx[j] * 16; gy = U.y[j] - U.fy[j] * 16; } // aim for the rear arc
        if (d > 45) { // curved, darting arc (pincer: alternate sides)
          const s = (U.side[i] ? 1 : -1) * UNITS.ninja.arcStrength * Math.min(1, d / 200);
          gx += -dy / d * d * s * 0.6; gy += dx / d * d * s * 0.6;
        }
      }
      U.goalX[i] = clampX(gx); U.goalY[i] = clampY(gy);
      if (U.direct[i] || d < 60) steerDirect(sim, i, spd); else moveToGoal(sim, i, spd, true);
      return;
    }
    case 'flame': {
      if (d <= def.range * 0.92 && U.los[i]) {
        faceTo(U, i, U.x[j], U.y[j]);
        const dirx = dx / d, diry = dy / d;
        if (pers && sim.rules.friendlyFire) {
          // careful torch: never hose a crowd of friends. Even when desperate, at most half the cone may be allies.
          const share = allyShareInCone(sim, i, dirx, diry);
          const tol = U.desperate[i] ? 0.5 : U.waitT[i] > UNITS.flame.waitMax ? 0.3 : UNITS.flame.allyConeTolerance;
          if (share > tol) {
            U.waitT[i] += sim.dt;
            // sidestep to find a clear lane
            const s = U.side[i] ? 1 : -1;
            U.goalX[i] = clampX(U.x[i] - diry * 30 * s); U.goalY[i] = clampY(U.y[i] + dirx * 30 * s);
            steerDirect(sim, i, spd * 0.7);
            return;
          }
        }
        U.waitT[i] = Math.max(0, U.waitT[i] - sim.dt);
        flameTick(sim, i, dirx, diry, sim.dt * rateMul);
        setDesired(sim, i, 0, 0);
        return;
      }
      U.goalX[i] = U.x[j]; U.goalY[i] = U.y[j];
      if (U.direct[i] || d < 60) steerDirect(sim, i, spd); else moveToGoal(sim, i, spd, true);
      return;
    }
    default: { // ranged: bullet, sniper, arrow, grenade
      const minR = def.minRange || 0;
      if (minR && d < minR) {
        if (d <= Math.max(reach, 25) + 2) { faceTo(U, i, U.x[j], U.y[j]); if (U.atkT[i] <= 0) sidearmHit(sim, i, j, rateMul); }
        // prefer to retreat to regain range
        retreatFrom(sim, i, U.x[j], U.y[j], spd * (d <= 25 ? 0.45 : 0.9));
        return;
      }
      if (ty === TY.SNIPER && pers && U.relocT[i] > 0) { retreatFrom(sim, i, U.x[j], U.y[j], spd); if (U.atkT[i] <= 0 && U.los[i] && d <= def.range) fire(sim, i, j, rateMul * 0.5); return; }
      const inRange = d <= def.range && (U.los[i] || def.kind === 'grenade');
      if (inRange) {
        faceTo(U, i, U.x[j], U.y[j]);
        // kite: not in Attack stance, within kite budget, not cornered
        const kd = def.kiteDist || 0;
        let kiting = false;
        if (kd && d < kd && !attackStance && obj !== OBJ.DEFEND) {
          const budget = UNITS.archer.kiteBudget;
          if (U.kiteFrac[i] < budget && !isCornered(sim, i, j)) kiting = true;
        }
        // run-and-gun: gunners keep pushing in while firing until they are well inside their range
        const MS = MOVE_STYLE.gunner;
        let accMod = 0;
        if (!kiting && ty === TY.GUNNER && pers && attackStance && obj === OBJ.ADVANCE && d > def.range * MS.runGun) {
          U.goalX[i] = U.x[j]; U.goalY[i] = U.y[j];
          if (U.direct[i]) steerDirect(sim, i, spd * MS.runGunSpeed); else moveToGoal(sim, i, spd * MS.runGunSpeed, true);
          accMod = MS.runGunAccuracy;
        } else if (kiting) { U.kiting[i] = 1; retreatFrom(sim, i, U.x[j], U.y[j], spd * 0.6); rateMul *= COMBAT.kiteFireRate; }
        else setDesired(sim, i, 0, 0);
        if (U.atkT[i] <= 0 && ty === TY.GUNNER) { fireGunner(sim, i, j, rateMul, accMod); return; }
        if (U.atkT[i] <= 0) {
          if (def.kind === 'grenade' && pers && U.waitT[i] <= 0 && !U.desperate[i] && U.spawnT[i] < 2.0 && sim.time - U.lastDmgT[i] > 1) { U.spawnT[i] += sim.dt; /* wait briefly for a worthwhile cluster */ }
          else { U.spawnT[i] = 0; fire(sim, i, j, rateMul); }
        }
        return;
      }
      // approach (direct-fire units also approach to regain line of sight)
      U.goalX[i] = U.x[j]; U.goalY[i] = U.y[j];
      if (U.direct[i]) steerDirect(sim, i, spd); else moveToGoal(sim, i, spd, true);
    }
  }
}

function fire(sim, i, j, rateMul) {
  const U = sim.units, ty = U.type[i];
  switch (ty) {
    case TY.GUNNER: fireGunner(sim, i, j, rateMul); break;
    case TY.SNIPER: {
      fireSniper(sim, i, j, rateMul);
      if (sim.personalities) {
        const n = sim.grid.query(U, U.x[i], U.y[i], PERSONALITY.sniper.relocateDist, buf2, -1, U.team[i]);
        if (n > 0) U.relocT[i] = 1.4;
      }
      break;
    }
    case TY.ARCHER: shootArrow(sim, i, j, rateMul); break;
    case TY.GRENADIER: throwGrenade(sim, i, U.aimX[i] || U.x[j], U.aimY[i] || U.y[j], rateMul); break;
    case TY.FLAME: { const dx = U.x[j] - U.x[i], dy = U.y[j] - U.y[i], d = Math.hypot(dx, dy) || 1; if (d <= UNITS.flame.range) flameTick(sim, i, dx / d, dy / d, sim.dt * rateMul); break; }
    default: meleeHit(sim, i, j, rateMul);
  }
}

function allyShareInCone(sim, i, dirx, diry) {
  const U = sim.units, def = UNITS.flame;
  const n = sim.grid.query(U, U.x[i] + dirx * def.range * 0.5, U.y[i] + diry * def.range * 0.5, def.range * 0.6, buf2);
  const cosH = Math.cos(def.coneHalf * 1.1);
  let a = 0, e = 0;
  for (let k = 0; k < n; k++) {
    const j = buf2[k]; if (j === i) continue;
    const dx = U.x[j] - U.x[i], dy = U.y[j] - U.y[i], d = Math.hypot(dx, dy);
    if (d > def.range || d < 1 || (dx * dirx + dy * diry) / d < cosH) continue;
    if (U.team[j] === U.team[i]) a++; else e++;
  }
  return a + e === 0 ? 0 : a / (a + e);
}

// ---------- movement primitives ----------
function setDesired(sim, i, vx, vy) { sim.dvx[i] = vx; sim.dvy[i] = vy; }
function faceTo(U, i, x, y) {
  const dx = x - U.x[i], dy = y - U.y[i], d = Math.hypot(dx, dy);
  if (d > 0.1) { U.fx[i] = dx / d; U.fy[i] = dy / d; }
}
function normFacing(U, i) { const l = Math.hypot(U.fx[i], U.fy[i]) || 1; U.fx[i] /= l; U.fy[i] /= l; }
function steerDirect(sim, i, spd) {
  const U = sim.units;
  const dx = U.goalX[i] - U.x[i], dy = U.goalY[i] - U.y[i], d = Math.hypot(dx, dy);
  if (d < 1.5) { setDesired(sim, i, 0, 0); return; }
  const s = Math.min(spd, d * 4);
  setDesired(sim, i, dx / d * s, dy / d * s);
}
function retreatFrom(sim, i, ex, ey, spd) {
  const U = sim.units;
  let dx = U.x[i] - ex, dy = U.y[i] - ey; const d = Math.hypot(dx, dy) || 1;
  dx /= d; dy /= d;
  // prefer retreating toward the own flag side
  const own = sim.flags[U.team[i]];
  const fx = own.x - U.x[i], fy = own.y - U.y[i], fd = Math.hypot(fx, fy) || 1;
  dx = dx * 0.8 + fx / fd * 0.2; dy = dy * 0.8 + fy / fd * 0.2;
  const l = Math.hypot(dx, dy) || 1;
  setDesired(sim, i, dx / l * spd, dy / l * spd);
  U.kiting[i] = 1;
}
export function moveToGoal(sim, i, spd, useField) {
  const U = sim.units;
  const gx = U.goalX[i], gy = U.goalY[i];
  const dx = gx - U.x[i], dy = gy - U.y[i], d = Math.hypot(dx, dy);
  if (d < 2) { setDesired(sim, i, 0, 0); return; }
  if (U.direct[i] || d < 24) { const s = Math.min(spd, d * 4); setDesired(sim, i, dx / d * s, dy / d * s); return; }
  const fid = U.field[i];
  const F = fid < 4 ? sim.fields[U.team[i]][['enemyFlag', 'ownFlag', 'home', 'enemies'][fid]] : null;
  // goals that are not a field's own goal (defence slots, regroup slots) use the own-flag field until close
  if (F && F.valid && F.dir(U.x[i], U.y[i], dirOut) && (dirOut[0] || dirOut[1])) {
    if (fid === 1 && d < 70) { setDesired(sim, i, dx / d * spd, dy / d * spd); return; }
    setDesired(sim, i, dirOut[0] * spd, dirOut[1] * spd);
    sim.fieldSteers++;
  } else setDesired(sim, i, dx / d * spd, dy / d * spd);
}
