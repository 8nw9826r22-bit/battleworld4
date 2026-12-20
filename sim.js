// Battle simulation: fixed timestep, DOM-free (runs in the browser and headless in Node for balance tests).
import { ARENA, SIM, UNITS, TERRAIN, FLAG, STANCE, SUDDEN_DEATH, REINFORCE, TYPES, FORMATION, PERSONALITY, HARD_CAP } from './balance.js';
import { RNG } from './rng.js';
import { Units, OBJ, ST, UDEF, TYPE_ID, STANCE_FROM_NAME } from './units.js';
import { SpatialHash } from './spatial.js';
import { NavGrid, FlowField } from './pathing.js';
import { T } from './terrain.js';
import { Stats } from './stats.js';
import { makeStanceState, updateStances, setStance } from './stances.js';
import { damage, kill, explode, updateProjectiles, applyTerrainAndStatus, TY } from './combat.js';
import { coordinate, think, act } from './ai.js';
import { buildSquads, updateSquads } from './formations.js';

const qbuf = new Int32Array(8192);
const COSTS = TYPES.map(t => UNITS[t].cost);
const RADII = TYPES.map(t => UNITS[t].radius);
const SPACING = [17, 60, 0, 0, 40, 50, 14];

export class Sim {
  /**
   * opts: { terrain: Terrain, armies: [{units:[{type,x,y,stroke}], flag:{x,y}, stance:'attack'|'defence'}, ...x2],
   *         rules, seed, headless, personalities(bool, default rules.personalities) }
   */
  constructor(opts) {
    this.rules = opts.rules;
    this.headless = !!opts.headless;
    this.emitFx = !this.headless;
    this.showDmg = !!this.rules.dmgNumbers;
    this.rng = new RNG(opts.seed ?? 12345);
    this.terrain = opts.terrain.clone();
    this.dt = SIM.DT;
    this.time = 0; this.tick = 0;
    this.events = [];
    this.personalities = opts.personalities ?? this.rules.personalities;
    this.fleeEnabled = opts.fleeing ?? true;
    this.personalitiesEscort = opts.escorts ?? true;
    this.instantReact = !!opts.instantReact;
    this.noFlags = !!opts.noFlags;
    this.pace = opts.pace ?? 1; // sim seconds per real second (stance cooldown & battle timer are real seconds)
    this.stats = new Stats();
    this.over = false; this.winner = -1; this.reason = '';
    this.suddenDeath = false; this.speedMul = 1; this.carrierSlow = this.rules.carrierSlow ?? FLAG.carrierSlow;
    this.lastDamageTime = 0; this.stalemates = 0;
    this.fleeEvents = 0; this.repaths = 0; this.fieldSteers = 0; this.grenadesThrown = 0;
    this.burning = [];
    this.projectiles = []; this.projPool = [];
    this.reinforceCd = [0, 0];
    let total = 0;
    for (const a of opts.armies) total += a.units.length;
    const cap = total + (this.rules.reinforcements ? 400 : 0) + 8;
    this.units = new Units(cap);
    this.dvx = new Float32Array(cap); this.dvy = new Float32Array(cap);
    this.tgtCount = new Uint16Array(cap);
    this.grid = new SpatialHash(cap, 32);
    this.alive = [0, 0]; this.initial = [0, 0];
    this.placedTypes = [{}, {}];
    const U = this.units;
    for (let team = 0; team < 2; team++) {
      for (const u of opts.armies[team].units) {
        const i = U.spawn(TYPE_ID[u.type], team, u.x, u.y, u.stroke ?? -1);
        if (i < 0) continue;
        U.side[i] = (i * 7 + (u.stroke ?? 0)) % 2;
        this.alive[team]++; this.stats.placed(team, u.type);
        this.placedTypes[team][u.type] = (this.placedTypes[team][u.type] || 0) + 1;
      }
      this.initial[team] = this.alive[team];
    }
    // flags
    this.flags = [0, 1].map(team => {
      const f = opts.armies[team].flag;
      return { team, baseX: f.x, baseY: f.y, x: f.x, y: f.y, state: 'base', carrier: -1, dropT: 0, wave: Math.random() * 6 };
    });
    // stances
    const s0 = opts.armies.map(a => STANCE_FROM_NAME[a.stance] ?? ST.ATTACK);
    this.stance = [makeStanceState(s0[0], this.rules, this.pace), makeStanceState(s0[1], this.rules, this.pace)];
    for (let t = 0; t < 2; t++) if (s0[t] === ST.REGROUP) { this.stance[t].regroupStart = 0; this.stance[t].arriveT = -1; }
    for (let i = 0; i < U.count; i++) { U.stance[i] = U.pendingStance[i] = this.rules.stances ? s0[U.team[i]] : ST.ATTACK; }
    // navigation
    this.nav = new NavGrid();
    this.nav.build(this.terrain);
    this.minePenalty = [new Float32Array(this.nav.n), new Float32Array(this.nav.n)];
    this.mineVersion = -1;
    this.fields = [0, 1].map(() => ({}));
    for (let t = 0; t < 2; t++) for (const k of ['enemyFlag', 'ownFlag', 'home', 'enemies']) this.fields[t][k] = new FlowField(this.nav);
    this.fieldList = [];
    for (let t = 0; t < 2; t++) for (const k of ['enemyFlag', 'ownFlag', 'home', 'enemies']) this.fieldList.push([t, k]);
    this.fieldCursor = 0; this.fieldsDirty = true;
    this.teamList = [[], []];
    this.densityT = 0; this.coordT = 0;
    this.rebuildLists();
    this.grid.rebuild(U);
    this.front = [null, null]; this.sealed = [false, false]; this.treeCells = []; this.breach = [[], []];
    this.updateTerrainInfo(); this.updateFront();
    this.updateMinePenalty();
    for (const [t, k] of this.fieldList) this.computeField(t, k);
    this.fieldsDirty = false;
    buildSquads(this);
    for (let t = 0; t < 2; t++) coordinate(this, t);
  }

  emit(e) { if (this.emitFx || e.t === 'end') this.events.push(e); }

  rebuildLists() {
    const U = this.units, L0 = this.teamList[0], L1 = this.teamList[1];
    L0.length = 0; L1.length = 0;
    for (let i = 0; i < U.count; i++) if (U.alive[i]) (U.team[i] ? L1 : L0).push(i);
  }

  updateMinePenalty() {
    const nav = this.nav;
    for (let t = 0; t < 2; t++) this.minePenalty[t].fill(0);
    for (const m of this.terrain.mines) {
      if (m.triggered) continue;
      const c = nav.cellOf(m.x, m.y), cx = c % nav.w, cy = (c / nav.w) | 0;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        const nx = cx + ox, ny = cy + oy;
        if (nx < 0 || ny < 0 || nx >= nav.w || ny >= nav.h) continue;
        this.minePenalty[m.team][ny * nav.w + nx] += ox === 0 && oy === 0 ? 12 : 5;
      }
    }
    this.mineVersion = this.terrain.version;
  }

  computeField(team, key) {
    const F = this.fields[team][key], U = this.units;
    const opts = { penalty: this.minePenalty[team] };
    let goals;
    if (key === 'enemyFlag') { const f = this.flags[1 - team]; goals = [[f.x, f.y]]; }
    else if (key === 'ownFlag') { const f = this.flags[team]; goals = [[f.x, f.y]]; }
    else if (key === 'home') {
      goals = []; const cx = team === 0 ? ARENA.HALF - 24 : ARENA.HALF + 24;
      for (let y = 8; y < ARENA.H; y += 16) goals.push([cx, y]);
      opts.lavaMul = 0.4; // carriers in a hurry accept lava more readily
    } else {
      goals = []; const L = this.teamList[1 - team];
      const stride = Math.max(1, Math.floor(L.length / 400));
      for (let k = 0; k < L.length; k += stride) goals.push([U.x[L[k]], U.y[L[k]]]);
      if (!goals.length) { const f = this.flags[1 - team]; goals.push([f.x, f.y]); }
    }
    F.compute(goals, opts);
    F.goalX = goals[0][0]; F.goalY = goals[0][1];
  }

  updateFields(dt) {
    for (const [t, k] of this.fieldList) this.fields[t][k].age += dt;
    if (this.terrain.navVersion !== this.nav.version) { this.nav.build(this.terrain); this.fieldsDirty = true; this.updateTerrainInfo(); }
    if (this.terrain.version !== this.mineVersion) this.updateMinePenalty();
    let budget = this.fieldsDirty ? 8 : 2;
    const n = this.fieldList.length;
    for (let s = 0; s < n && budget > 0; s++) {
      const [t, k] = this.fieldList[this.fieldCursor];
      this.fieldCursor = (this.fieldCursor + 1) % n;
      const F = this.fields[t][k];
      let need = this.fieldsDirty;
      if (k === 'enemies') need = need || F.age > 0.6;
      else if (k === 'home') need = need || F.age > 2.0;
      else {
        const f = k === 'enemyFlag' ? this.flags[1 - t] : this.flags[t];
        need = need || F.age > 1.2 || Math.hypot(f.x - F.goalX, f.y - F.goalY) > 12;
      }
      if (need) { this.computeField(t, k); budget--; }
    }
    if (this.fieldsDirty && budget > 0) this.fieldsDirty = false;
  }

  // Tree cover spots (snipers) and breach points on walled-in flags (grenadiers). Recomputed when obstacles change.
  updateTerrainInfo() {
    const t = this.terrain, cs = t.cs;
    this.treeCells = [];
    for (let cy = 0; cy < t.h; cy++) for (let cx = 0; cx < t.w; cx++) if (t.t[cy * t.w + cx] === T.TREE && ((cx + cy) & 1) === 0) this.treeCells.push([(cx + 0.5) * cs, (cy + 0.5) * cs]);
    this.breach = [[], []];
    for (let team = 0; team < 2; team++) {
      const f = this.flags[team];
      const mid = this.nav.w / 2;
      const open = this.nav.reachable(f.baseX, f.baseY, cx => cx === mid - 1 || cx === mid);
      this.sealed[team] = !open;
      if (open || !this.rules.wallsDestructible) continue;
      for (let cy = 0; cy < t.h; cy += 2) for (let cx = 0; cx < t.w; cx += 2) {
        if (t.t[cy * t.w + cx] !== T.WALL) continue;
        const x = (cx + 0.5) * cs, y = (cy + 0.5) * cs;
        if ((x - f.baseX) ** 2 + (y - f.baseY) ** 2 < 150 * 150) this.breach[team].push([x, y]);
      }
    }
  }
  updateFront() {
    // 80th-percentile progress toward the enemy of the units that lead the line (not hang-back types)
    const U = this.units;
    for (let team = 0; team < 2; team++) {
      const arr = [];
      for (const i of this.teamList[team]) { const ty = U.type[i]; if (ty === 1 || ty === 5 || ty === 6) continue; arr.push(team === 0 ? U.x[i] : ARENA.W - U.x[i]); }
      if (!arr.length) { this.front[team] = null; continue; }
      arr.sort((a, b) => a - b);
      this.front[team] = arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.8))];
    }
  }

  updateDensity() {
    const U = this.units, nav = this.nav, D = nav.density;
    D.fill(0);
    for (let i = 0; i < U.count; i++) if (U.alive[i]) D[nav.cellOf(U.x[i], U.y[i])] += 1;
    for (let c = 0; c < D.length; c++) D[c] = Math.max(0, D[c] - 1.5);
  }

  // ======================= MAIN STEP =======================
  step() {
    if (this.over) return;
    const dt = this.dt, U = this.units;
    this.time += dt; this.tick++;
    this.rebuildLists();
    this.grid.rebuild(U);
    this.grid.accumulateThreat(U, COSTS);
    this.densityT -= dt;
    if (this.densityT <= 0) { this.densityT = 0.2; this.updateDensity(); this.updateFront(); }
    this.updateFields(dt);
    this.coordT -= dt;
    if (this.coordT <= 0) {
      this.coordT = SIM.COORD / 2;
      this.coordTeam = (this.coordTeam ?? 1) ^ 1;
      const team = this.coordTeam;
      this.tgtCount.fill(0);
      for (let i = 0; i < U.count; i++) if (U.alive[i] && U.target[i] >= 0) this.tgtCount[U.target[i]]++;
      coordinate(this, team);
    }
    updateStances(this, dt);
    if (this.personalities) updateSquads(this, dt);
    for (let t = 0; t < 2; t++) if (this.reinforceCd[t] > 0) this.reinforceCd[t] -= dt;

    // think + act
    for (let i = 0; i < U.count; i++) {
      if (!U.alive[i]) continue;
      if (U.reactT[i] > 0) { U.reactT[i] -= dt; if (U.reactT[i] <= 0) U.stance[i] = U.pendingStance[i]; }
      else if (U.stance[i] !== U.pendingStance[i]) U.stance[i] = U.pendingStance[i];
      U.thinkT[i] -= dt;
      if (U.thinkT[i] <= 0) { U.thinkT[i] += SIM.THINK; think(this, i); }
      act(this, i, dt);
      if (U.atkAnim[i] > 0) U.atkAnim[i] -= dt;
      if (U.hitFlash[i] > 0) U.hitFlash[i] -= dt;
      if (U.vaultCd[i] > 0) U.vaultCd[i] -= dt;
      if (U.vaultT[i] > 0) U.vaultT[i] -= dt;
      // kite budget (exponential average over ~8s)
      U.kiteFrac[i] = U.kiteFrac[i] * (1 - dt / 8) + (U.kiting[i] ? dt / 8 : 0);
    }
    this.integrate(dt);
    // terrain effects & statuses
    for (let i = 0; i < U.count; i++) if (U.alive[i]) applyTerrainAndStatus(this, i, dt);
    this.updateHealing(dt);
    updateProjectiles(this, dt);
    this.updateMines(dt);
    this.updateTrees(dt);
    this.updateFlags(dt);
    this.checkEnd();
  }

  integrate(dt) {
    const U = this.units, terr = this.terrain;
    const accel = Math.min(1, dt * 9);
    for (let i = 0; i < U.count; i++) {
      if (!U.alive[i]) continue;
      U.px[i] = U.x[i]; U.py[i] = U.y[i];
      let dvx = this.dvx[i], dvy = this.dvy[i];
      // head-on deadlock breaker / congestion side bias
      if (U.sideBias[i] !== 0 && (dvx || dvy)) {
        const b = U.sideBias[i], ox = dvx;
        dvx += -dvy * b; dvy += ox * b;
      }
      U.vx[i] += (dvx - U.vx[i]) * accel;
      U.vy[i] += (dvy - U.vy[i]) * accel;
      let mx = (U.vx[i] + U.kbx[i]) * dt, my = (U.vy[i] + U.kby[i]) * dt;
      U.kbx[i] *= 0.82; U.kby[i] *= 0.82;
      // personality spacing between same-type units (soft)
      const ty = U.type[i], r = RADII[ty];
      const spc = this.personalities ? SPACING[ty] : 0;
      const n = this.grid.queryNear(U, U.x[i], U.y[i], 14, qbuf, 16);
      let sx = 0, sy = 0;
      const sepS = U.sepScale[i], ti = U.team[i];
      for (let k = 0; k < n; k++) {
        const j = qbuf[k]; if (j === i) continue;
        let dx = U.x[i] - U.x[j], dy = U.y[i] - U.y[j];
        let d = Math.sqrt(dx * dx + dy * dy);
        if (d < 0.01) { dx = this.rng.next() - 0.5; dy = this.rng.next() - 0.5; d = Math.sqrt(dx * dx + dy * dy); }
        const minD = (r + RADII[U.type[j]] + SIM.SEP_GAP) * sepS;
        if (d < minD) {
          let push = (minD - d) * 0.5;
          // soft pass-through: allies moving in opposite directions may swap places
          if (ti === U.team[j]) {
            const dot = U.vx[i] * U.vx[j] + U.vy[i] * U.vy[j];
            if (dot < 0 && dot < -0.3 * Math.hypot(U.vx[i], U.vy[i]) * Math.hypot(U.vx[j], U.vy[j])) push *= 0.3;
            // carriers and fighters get priority: units without a target yield
            if (U.carrying[j] || (U.target[j] >= 0 && U.target[i] < 0)) push *= 1.4;
          }
          sx += dx / d * push; sy += dy / d * push;
        }
      }
      // personality spacing between same-type allies (soft, sampled)
      if (spc > 14 && (this.tick + i) % 3 === 0) {
        const m = this.grid.queryNear(U, U.x[i], U.y[i], spc, qbuf, 6, ti);
        for (let k = 0; k < m; k++) {
          const j = qbuf[k]; if (j === i || U.type[j] !== ty) continue;
          const dx = U.x[i] - U.x[j], dy = U.y[i] - U.y[j], d = Math.sqrt(dx * dx + dy * dy) || 1;
          if (d < spc) { const push = (spc - d) / spc * 0.6 * dt * 90; sx += dx / d * push; sy += dy / d * push; }
        }
      }
      const sl = Math.hypot(sx, sy), smax = 3.5;
      if (sl > smax) { sx *= smax / sl; sy *= smax / sl; }
      mx += sx; my += sy;
      // ninja vault over a thin wall
      if (U.direct[i] === 2 && U.vaultCd[i] <= 0 && !U.carrying[i] && (mx || my)) {
        const l = Math.hypot(mx, my) || 1, ux = mx / l, uy = my / l;
        if (terr.isSolid(U.x[i] + ux * 7, U.y[i] + uy * 7)) {
          for (let s = 10; s <= UNITS.ninja.vaultReach; s += 3) {
            const lx = U.x[i] + ux * s, ly = U.y[i] + uy * s;
            if (!terr.isSolid(lx, ly) && !this.nav.isBlockedAt(lx, ly)) {
              this.emit({ t: 'vault', x: U.x[i], y: U.y[i], x2: lx, y2: ly });
              U.x[i] = lx; U.y[i] = ly; mx = 0; my = 0;
              U.vaultCd[i] = UNITS.ninja.vaultCd; U.vaultT[i] = 0.35; U.direct[i] = 1;
              break;
            }
          }
        }
      }
      // terrain collision with sliding
      let nx = U.x[i] + mx, ny = U.y[i] + my;
      const cr = r * 0.8;
      const wo = ty === 1 && this.personalities; // snipers can creep into trees for cover
      if (this.solidCircle(nx, ny, cr, wo)) {
        if (!this.solidCircle(nx, U.y[i], cr, wo)) ny = U.y[i];
        else if (!this.solidCircle(U.x[i], ny, cr, wo)) nx = U.x[i];
        else { nx = U.x[i]; ny = U.y[i]; if (this.solidCircle(nx, ny, cr * 0.5, wo)) this.unstick(i); nx = U.x[i]; ny = U.y[i]; }
      }
      U.x[i] = nx < r ? r : nx > ARENA.W - r ? ARENA.W - r : nx;
      U.y[i] = ny < r ? r : ny > ARENA.H - r ? ARENA.H - r : ny;
      // facing follows motion unless attacking
      const sp = Math.hypot(U.vx[i], U.vy[i]);
      if (sp > 8 && U.atkAnim[i] <= 0 && U.target[i] < 0 && !(U.squad[i] >= 0 && !U.loose[i])) {
        U.fx[i] += (U.vx[i] / sp - U.fx[i]) * 0.2; U.fy[i] += (U.vy[i] / sp - U.fy[i]) * 0.2;
        const fl = Math.hypot(U.fx[i], U.fy[i]) || 1; U.fx[i] /= fl; U.fy[i] /= fl;
      }
      this.stuckCheck(i, dt, sp);
    }
  }

  solidCircle(x, y, r, wallsOnly = false) {
    const t = this.terrain;
    if (wallsOnly) return t.isWall(x, y) || t.isWall(x + r, y) || t.isWall(x - r, y) || t.isWall(x, y + r) || t.isWall(x, y - r);
    return t.isSolid(x, y) || t.isSolid(x + r, y) || t.isSolid(x - r, y) || t.isSolid(x, y + r) || t.isSolid(x, y - r);
  }
  unstick(i) {
    const U = this.units, c = this.nav.nearestOpen(U.x[i], U.y[i]);
    U.x[i] = ((c % this.nav.w) + 0.5) * this.nav.cs; U.y[i] = (((c / this.nav.w) | 0) + 0.5) * this.nav.cs;
  }

  // Stuck detector that recognises congestion
  stuckCheck(i, dt, sp) {
    const U = this.units;
    U.progT[i] += dt;
    if (U.progT[i] < 1) return;
    U.progT[i] = 0;
    const want = Math.hypot(this.dvx[i], this.dvy[i]);
    const dGoal = Math.hypot(U.goalX[i] - U.x[i], U.goalY[i] - U.y[i]);
    const progress = U.progD[i] - dGoal;
    U.progD[i] = dGoal;
    if (want < 10 || dGoal < 20) { U.stuckT[i] = 0; U.sepScale[i] = Math.min(1, U.sepScale[i] + 0.05); U.sideBias[i] *= 0.5; return; }
    if (progress > want * 0.25) { U.stuckT[i] = 0; U.sepScale[i] = Math.min(1, U.sepScale[i] + 0.05); U.sideBias[i] *= 0.5; return; }
    U.stuckT[i] += 1;
    // count slow neighbours: congestion vs. stuck alone
    const n = this.grid.query(U, U.x[i], U.y[i], 26, qbuf, U.team[i]);
    let slow = 0;
    for (let k = 0; k < n; k++) { const j = qbuf[k]; if (j !== i && Math.hypot(U.vx[j], U.vy[j]) < 12) slow++; }
    if (slow >= 3) {
      // congestion: queue, compress slightly, sidestep bias; do NOT re-path
      U.sepScale[i] = Math.max(0.72, U.sepScale[i] - 0.07);
      if (U.stuckT[i] >= 2) U.sideBias[i] = (this.rng.next() - 0.5) * 0.8;
    } else {
      // alone: nudge sideways, then re-path once (rate limited)
      const l = Math.hypot(this.dvx[i], this.dvy[i]) || 1;
      const s = this.rng.next() < 0.5 ? 1 : -1;
      U.kbx[i] += -this.dvy[i] / l * 40 * s; U.kby[i] += this.dvx[i] / l * 40 * s;
      if (U.stuckT[i] >= 2 && U.direct[i]) { U.direct[i] = 0; this.repaths++; }
      if (U.stuckT[i] >= 4) U.sideBias[i] = (this.rng.next() - 0.5) * 1.2;
    }
  }

  updateHealing(dt) {
    if (!this.rules.stances) return;
    const U = this.units, R = STANCE.regroup;
    for (let team = 0; team < 2; team++) {
      const st = this.stance[team];
      if (st.stance !== ST.REGROUP) continue;
      const f = this.flags[team], mult = st.regroupMult * (this.rules.regroupHeal ?? 1);
      for (const i of this.teamList[team]) {
        if (U.stance[i] !== ST.REGROUP || !U.alive[i]) continue;
        if ((U.x[i] - f.x) ** 2 + (U.y[i] - f.y) ** 2 > R.zone * R.zone) continue;
        if (this.time - U.lastDmgT[i] < R.healPauseAfterHit || !U.healOK[i]) continue;
        const cap = R.healCap * U.maxHp[i];
        if (U.healAcc[i] >= cap || U.hp[i] >= U.maxHp[i]) continue;
        const h = Math.min(R.healRate * U.maxHp[i] * dt * mult, cap - U.healAcc[i], U.maxHp[i] - U.hp[i]);
        U.hp[i] += h; U.healAcc[i] += h;
        this.stats.team[team].healed += h;
        if (this.emitFx && this.rng.next() < 0.04) this.emit({ t: 'heal', x: U.x[i], y: U.y[i] });
      }
    }
  }

  updateMines(dt) {
    const mines = this.terrain.mines, U = this.units;
    let changed = false;
    for (const m of mines) {
      if (m.triggered && m.fuse <= 0) continue;
      if (!m.armed) { if (this.time >= TERRAIN.mineArm) m.armed = true; else continue; }
      if (!m.triggered) {
        const n = this.grid.query(U, m.x, m.y, TERRAIN.mineTrigger, qbuf, 1 - m.team);
        if (n > 0) { m.triggered = true; m.revealed = true; m.fuse = 0.3; this.emit({ t: 'mineClick', x: m.x, y: m.y }); changed = true; }
      } else {
        m.fuse -= dt;
        if (m.fuse <= 0) {
          this.mineTeam = m.team;
          explodeMine(this, m);
          this.emit({ t: 'explode', x: m.x, y: m.y, r: TERRAIN.mineRadius, mine: true });
          this.emit({ t: 'toast', text: 'Mine field triggered!', key: 'mine' });
          for (const o of mines) if (!o.triggered && (o.x - m.x) ** 2 + (o.y - m.y) ** 2 < TERRAIN.mineChain ** 2) { o.triggered = true; o.revealed = true; o.fuse = 0.15; }
          changed = true;
        }
      }
    }
    if (changed) { this.terrain.mines = mines.filter(m => !(m.triggered && m.fuse <= 0)); this.terrain.version++; }
  }

  igniteAt(x, y, src) {
    const t = this.terrain;
    if (t.ignite(x, y)) {
      this.burning.push(t.idx(x, y));
      if (!this.forestToastT || this.time - this.forestToastT > 6) { this.forestToastT = this.time; this.emit({ t: 'toast', text: 'Forest fire!' }); }
    }
  }

  updateTrees(dt) {
    if (!this.burning.length) return;
    const t = this.terrain, U = this.units, cs = t.cs;
    const doDmg = this.tick % 5 === 0;
    const next = [];
    for (const c of this.burning) {
      if (t.t[c] !== T.TREE) continue;
      t.burn[c] -= dt;
      const cx = c % t.w, cy = (c / t.w) | 0, x = (cx + 0.5) * cs, y = (cy + 0.5) * cs;
      if (doDmg) {
        const n = this.grid.query(U, x, y, TERRAIN.treeBurnRadius, qbuf);
        for (let k = 0; k < n; k++) damage(this, qbuf[k], TERRAIN.treeBurnDps * dt * 5, 'tree', -1, x, y);
        // spread
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + ox, ny = cy + oy;
          if (nx < 0 || ny < 0 || nx >= t.w || ny >= t.h) continue;
          const j = ny * t.w + nx;
          if (t.t[j] === T.TREE && t.burn[j] <= 0 && this.rng.next() < TERRAIN.treeSpreadChance * dt * 5) { t.burn[j] = TERRAIN.treeBurnTime; next.push(j); }
        }
      }
      if (t.burn[c] <= 0) { t.t[c] = T.ASH; t.burn[c] = 0; t.version++; t.navVersion++; this.emit({ t: 'treeDown', x, y }); }
      else next.push(c);
    }
    this.burning = next;
  }

  // ---------- flags ----------
  dropFlag(i) {
    const U = this.units;
    for (const f of this.flags) {
      if (f.state !== 'carried' || f.carrier !== i) continue;
      U.carrying[i] = 0;
      f.state = 'dropped'; f.carrier = -1; f.x = U.x[i]; f.y = U.y[i]; f.dropT = this.rules.flagDrop ?? FLAG.dropReturn;
      this.emit({ t: 'flagDrop', team: f.team, x: f.x, y: f.y });
      this.emit({ t: 'toast', text: 'Carrier down!' });
      // nearest escort picks the flag up immediately
      let best = -1, bd = 70 * 70;
      for (let j = 0; j < U.count; j++) {
        if (!U.alive[j] || U.team[j] === f.team || U.obj[j] !== OBJ.ESCORT || U.escortOf[j] !== i) continue;
        const d = (U.x[j] - f.x) ** 2 + (U.y[j] - f.y) ** 2;
        if (d < bd) { bd = d; best = j; }
      }
      if (best >= 0) { U.x[best] = f.x + (U.x[best] - f.x) * 0.2; U.y[best] = f.y + (U.y[best] - f.y) * 0.2; this.pickup(f, best, true); }
    }
  }
  pickup(f, j, escort) {
    const U = this.units;
    f.state = 'carried'; f.carrier = j; U.carrying[j] = 1; U.obj[j] = OBJ.CARRY; U.assign[j] = 0;
    f.x = U.x[j]; f.y = U.y[j];
    this.stats.team[U.team[j]].flagPickups++;
    this.emit({ t: 'flagPickup', team: f.team, by: U.team[j], x: f.x, y: f.y, escort });
    this.emit({ t: 'toast', text: escort ? 'Escort grabs the flag!' : 'Flag stolen!' });
    for (const L of this.teamList) for (const i of L) if (U.team[i] === U.team[j]) U.thinkT[i] = Math.min(U.thinkT[i], 0.05);
  }
  updateFlags(dt) {
    if (this.noFlags) return;
    const U = this.units;
    const captures = [];
    for (const f of this.flags) {
      f.wave += dt;
      if (f.state === 'base' || f.state === 'dropped') {
        const n = this.grid.query(U, f.x, f.y, FLAG.pickupRadius + 2, qbuf);
        let enemy = -1, friend = -1;
        for (let k = 0; k < n; k++) {
          const j = qbuf[k];
          if (!U.alive[j]) continue;
          if (U.team[j] !== f.team) { if (enemy < 0 && U.obj[j] !== OBJ.FLEE) enemy = j; }
          else if (friend < 0) friend = j;
        }
        if (f.state === 'dropped') {
          if (friend >= 0) {
            f.state = 'base'; f.x = f.baseX; f.y = f.baseY;
            this.stats.team[f.team].flagReturns++;
            this.emit({ t: 'flagReturn', team: f.team, x: f.x, y: f.y }); this.emit({ t: 'toast', text: 'Flag returned!' });
            continue;
          }
          f.dropT -= dt;
          if (f.dropT <= 0) { f.state = 'base'; f.x = f.baseX; f.y = f.baseY; this.emit({ t: 'flagReturn', team: f.team, x: f.x, y: f.y, auto: true }); continue; }
        }
        if (enemy >= 0) this.pickup(f, enemy, false);
      } else if (f.state === 'carried') {
        const c = f.carrier;
        if (!U.alive[c]) { f.state = 'dropped'; f.dropT = this.rules.flagDrop ?? FLAG.dropReturn; f.carrier = -1; continue; }
        f.x = U.x[c]; f.y = U.y[c];
        const ct = U.team[c];
        if ((ct === 0 && U.x[c] < ARENA.HALF) || (ct === 1 && U.x[c] > ARENA.HALF)) captures.push([ct, f]);
      }
    }
    if (captures.length === 1) {
      const [ct, f] = captures[0];
      this.stats.team[ct].flagCaptures++;
      this.emit({ t: 'capture', team: ct, x: f.x, y: f.y });
      this.end(ct, 'flag');
    } else if (captures.length === 2) {
      const v0 = this.armyValue(0), v1 = this.armyValue(1);
      for (const [ct] of captures) this.stats.team[ct].flagCaptures++;
      this.end(v0 === v1 ? -1 : v0 > v1 ? 0 : 1, 'flag-tie');
    }
  }

  armyValue(team) {
    const U = this.units; let v = 0;
    for (const i of this.teamList[team]) if (U.alive[i]) v += UDEF[U.type[i]].cost * U.hp[i] / U.maxHp[i];
    return v;
  }

  checkEnd() {
    if (this.over) return;
    const a0 = this.alive[0], a1 = this.alive[1];
    if (this.initial[0] + this.initial[1] === 0) { this.end(-1, 'empty'); return; }
    const dead0 = a0 <= 0 && this.initial[0] > 0, dead1 = a1 <= 0 && this.initial[1] > 0;
    if (dead0 && dead1) { this.end(-1, 'mutual'); return; }
    if (dead0 && a1 > 0) { this.end(1, 'elimination'); return; }
    if (dead1 && a0 > 0) { this.end(0, 'elimination'); return; }
    if (a0 <= 0 && a1 <= 0) { this.end(-1, 'mutual'); return; }
    const bt = this.rules.battleTimer * this.pace;
    if (bt > 0 && this.time >= bt && !this.suddenDeath) {
      const mode = this.rules.onTimeout;
      if (mode === 'draw') { this.end(-1, 'timeout-draw'); return; }
      if (mode === 'points') {
        const v0 = this.armyValue(0), v1 = this.armyValue(1);
        this.end(Math.abs(v0 - v1) < 0.5 ? -1 : v0 > v1 ? 0 : 1, 'timeout-points'); return;
      }
      // sudden death
      this.suddenDeath = true; this.speedMul = SUDDEN_DEATH.speed; this.carrierSlow = SUDDEN_DEATH.carrierSlow;
      for (let t = 0; t < 2; t++) setStance(this, t, ST.ATTACK, true);
      this.emit({ t: 'banner', text: 'SUDDEN DEATH!' });
    }
    if (this.suddenDeath && bt > 0 && this.time >= bt + 120 * this.pace) {
      const v0 = this.armyValue(0), v1 = this.armyValue(1);
      this.end(Math.abs(v0 - v1) < 0.5 ? -1 : v0 > v1 ? 0 : 1, 'timeout-points');
    }
  }

  end(winner, reason) {
    if (this.over) return;
    this.over = true; this.winner = winner; this.reason = reason;
    this.emit({ t: 'end', winner, reason });
  }

  forfeit(team) { this.end(1 - team, 'forfeit'); }

  // Optional reinforcements: drop a small group of the team's most-placed type near its flag
  reinforce(team, remaining) {
    if (!this.rules.reinforcements || this.over || this.reinforceCd[team] > 0) return false;
    const pt = this.placedTypes[team];
    let type = null, best = -1;
    for (const k of Object.keys(pt)) if (pt[k] > best && (remaining[k] ?? 1) !== 0) { best = pt[k]; type = k; }
    if (!type) type = 'gunner';
    const f = this.flags[team], U = this.units;
    let n = 0;
    for (let k = 0; k < REINFORCE.count; k++) {
      if (remaining[type] === 0) break;
      const x = f.baseX + (team === 0 ? 1 : -1) * 30 + this.rng.range(-20, 20), y = f.baseY + this.rng.range(-40, 40);
      if (this.terrain.isSolid(x, y)) continue;
      const i = U.spawn(TYPE_ID[type], team, x, y, -1);
      if (i < 0) break;
      U.stance[i] = U.pendingStance[i] = this.rules.stances ? this.stance[team].stance : ST.ATTACK;
      U.side[i] = i % 2; this.alive[team]++; this.stats.placed(team, type);
      if (remaining[type] > 0) remaining[type]--;
      n++;
    }
    if (n) { this.reinforceCd[team] = REINFORCE.cooldown; this.emit({ t: 'toast', text: (team ? 'Red' : 'Blue') + ' reinforcements!' }); }
    return n > 0;
  }
}

function explodeMine(sim, m) {
  const U = sim.units;
  const n = sim.grid.query(U, m.x, m.y, TERRAIN.mineRadius, qbuf);
  const list = Array.from(qbuf.subarray(0, n));
  for (const j of list) {
    if (!U.alive[j]) continue;
    if (U.team[j] === m.team && !sim.rules.friendlyFire) continue;
    const dx = U.x[j] - m.x, dy = U.y[j] - m.y, d = Math.hypot(dx, dy) || 1;
    const amt = TERRAIN.mineDmg * (1 - 0.5 * Math.min(1, d / TERRAIN.mineRadius));
    U.kbx[j] += dx / d * TERRAIN.mineKnock * (1 - d / TERRAIN.mineRadius); U.kby[j] += dy / d * TERRAIN.mineKnock * (1 - d / TERRAIN.mineRadius);
    U.staggerT[j] = Math.max(U.staggerT[j], 0.3);
    if (U.team[j] !== m.team) { U.lastHit[j] = -1; }
    damage(sim, j, amt, U.team[j] === m.team ? 'explosion' : 'mine', -1, m.x, m.y);
  }
}
