// Live stance commands: cooldown, regroup lifecycle, stalemate breaker. Pure logic (no DOM).
import { STANCE, SIM } from './balance.js';
import { ST, STANCE_NAMES } from './units.js';

export function makeStanceState(start, rules, pace = 1) {
  return {
    stance: start, cooldown: rules.stances ? rules.cooldown * pace : 0, changes: 0,
    regroupStart: -1, arriveT: -1, lastRegroupEnd: -999, regroupMult: 1, forced: false,
  };
}

export function stanceParams(sim, team) {
  if (!sim.rules.stances) return { ...STANCE.attack, p1Quota: STANCE.off.p1Quota, speed: 1, dmgTaken: 1, fleeMult: 1 };
  const s = sim.stance[team].stance;
  return s === ST.DEFENCE ? STANCE.defence : s === ST.REGROUP ? STANCE.regroup : s === ST.HOLD ? STANCE.hold : STANCE.attack;
}

// Returns 'ok' | 'cooldown' | 'same' | 'disabled' | 'dimmed' | 'locked'
export function requestStance(sim, team, s) {
  if (!sim.rules.stances) return 'disabled';
  if (sim.over) return 'locked';
  if (sim.suddenDeath) return 'locked';
  const st = sim.stance[team];
  if (st.stance === s) return 'same';
  if (st.cooldown > 0) return 'cooldown';
  if (s === ST.REGROUP && sim.flags[team].state === 'carried') return 'dimmed';
  setStance(sim, team, s, false);
  st.cooldown = sim.rules.cooldown * (sim.pace || 1); // cooldown is in real seconds
  st.changes++;
  sim.stats.team[team].stanceChanges++;
  return 'ok';
}

export function setStance(sim, team, s, auto) {
  const st = sim.stance[team];
  const prev = st.stance;
  if (prev === ST.REGROUP && s !== ST.REGROUP) st.lastRegroupEnd = sim.time;
  st.stance = s;
  if (s === ST.REGROUP) {
    st.regroupStart = sim.time; st.arriveT = -1;
    st.regroupMult = (sim.time - st.lastRegroupEnd < STANCE.regroup.backToBackWindow) ? STANCE.regroup.backToBackMult : 1;
  }
  // Reaction delay ripples outward from the flag
  const U = sim.units, f = sim.flags[team];
  for (let i = 0; i < U.count; i++) {
    if (!U.alive[i] || U.team[i] !== team) continue;
    const d = Math.hypot(U.x[i] - f.baseX, U.y[i] - f.baseY);
    let delay = SIM.REACTION_MIN + (SIM.REACTION_MAX - SIM.REACTION_MIN) * Math.min(1, d / SIM.REACTION_DIST_SCALE);
    delay *= sim.rng.range(0.7, 1.15);
    if (U.type[i] === 2) delay += 0.4; // Romans react slowly
    if (s === ST.REGROUP) U.healAcc[i] = 0;
    U.pendingStance[i] = s;
    U.reactT[i] = sim.headless && sim.instantReact ? 0 : delay;
  }
  sim.emit({ t: 'stance', team, stance: s, auto, name: STANCE_NAMES[s] });
}

export function updateStances(sim, dt) {
  if (!sim.rules.stances) return;
  for (let team = 0; team < 2; team++) {
    const st = sim.stance[team];
    if (st.cooldown > 0) st.cooldown = Math.max(0, st.cooldown - dt);
    if (st.stance === ST.REGROUP) {
      // count arrivals in recovery zone
      const U = sim.units, f = sim.flags[team], R = STANCE.regroup.zone;
      let n = 0, inZ = 0;
      for (const i of sim.teamList[team]) {
        n++;
        if ((U.x[i] - f.x) ** 2 + (U.y[i] - f.y) ** 2 < R * R) inZ++;
      }
      if (st.arriveT < 0 && (n === 0 || inZ / n >= STANCE.regroup.arriveFrac)) st.arriveT = sim.time;
      const t = sim.time - st.regroupStart;
      if ((st.arriveT >= 0 && sim.time - st.arriveT >= STANCE.regroup.holdAfterArrive) || t >= STANCE.regroup.maxDuration) {
        setStance(sim, team, ST.ATTACK, true); // auto-switch: does not touch the cooldown
      }
    }
  }
  // Stalemate breaker
  if (sim.rules.stalemate && sim.time - sim.lastDamageTime > STANCE.stalemate) {
    sim.lastDamageTime = sim.time;
    for (let team = 0; team < 2; team++) if (sim.stance[team].stance !== ST.ATTACK) setStance(sim, team, ST.ATTACK, true);
    sim.emit({ t: 'banner', text: 'Stalemate! Both armies advance!' });
    sim.stalemates++;
  }
}
