// Roman squads (cohorts): templates, centurion, standard, march column, line, shield wall, loose fight.
import { FORMATION, UNITS, ARENA } from './balance.js';
import { OBJ } from './units.js';

const buf = new Int32Array(2048);

export function buildSquads(sim) {
  const U = sim.units;
  sim.squads = [];
  if (!sim.personalities) return;
  for (let team = 0; team < 2; team++) {
    const fwd = team === 0 ? 1 : -1;
    // group romans by stroke; strokeless ones by coarse proximity
    const groups = new Map();
    for (let i = 0; i < U.count; i++) {
      if (!U.alive[i] || U.team[i] !== team || U.type[i] !== 2) continue;
      const key = U.stroke[i] >= 0 ? 's' + U.stroke[i] : 'g' + Math.floor(U.x[i] / 120) + ',' + Math.floor(U.y[i] / 120);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(i);
    }
    // merge tiny groups with their nearest group
    const list = [...groups.values()];
    list.sort((a, b) => b.length - a.length);
    const merged = [];
    for (const g of list) {
      if (g.length >= 4 || merged.length === 0) { merged.push(g); continue; }
      const cx = g.reduce((s, i) => s + U.x[i], 0) / g.length, cy = g.reduce((s, i) => s + U.y[i], 0) / g.length;
      let best = null, bd = 1e9;
      for (const m of merged) {
        const mx = m.reduce((s, i) => s + U.x[i], 0) / m.length, my = m.reduce((s, i) => s + U.y[i], 0) / m.length;
        const d = Math.hypot(mx - cx, my - cy);
        if (d < bd) { bd = d; best = m; }
      }
      if (best && bd < 160 && best.length + g.length <= FORMATION.squadMax * 3) best.push(...g); else merged.push(g);
    }
    for (const g of merged) {
      if (g.length < 3) continue;
      // split into chunks of 8-12, keeping spatial order (sort along the side axis then forward axis)
      g.sort((a, b) => (U.y[a] - U.y[b]) || (U.x[a] - U.x[b]));
      const nSq = Math.max(1, Math.round(g.length / 10));
      const per = Math.ceil(g.length / nSq);
      for (let s = 0; s < nSq; s++) {
        const mem = g.slice(s * per, (s + 1) * per);
        if (mem.length < 3) { if (sim.squads.length && sim.squads[sim.squads.length - 1].team === team) addToSquad(sim, sim.squads[sim.squads.length - 1], mem); continue; }
        makeSquad(sim, team, mem, fwd);
      }
    }
  }
}

function makeSquad(sim, team, mem, fwd) {
  const U = sim.units;
  const cx = mem.reduce((s, i) => s + U.x[i], 0) / mem.length, cy = mem.reduce((s, i) => s + U.y[i], 0) / mem.length;
  const sq = { id: sim.squads.length, team, members: mem.slice(), orig: mem.length, leader: -1, state: 'form', hx: fwd, hy: 0, slots: new Map(), phase: sim.rng.next() * 6.28, standard: true };
  // template: local frame (forward along +x of the team's facing)
  let drawn = true;
  // detect scatter: if points are not organised, rebuild as a 3-deep block
  let minF = 1e9, maxF = -1e9, minS = 1e9, maxS = -1e9;
  for (const i of mem) { const f = (U.x[i] - cx) * fwd, s = (U.y[i] - cy); minF = Math.min(minF, f); maxF = Math.max(maxF, f); minS = Math.min(minS, s); maxS = Math.max(maxS, s); }
  if ((maxF - minF) * (maxS - minS) > mem.length * 900) drawn = false;
  const sp = FORMATION.spacing;
  if (drawn) {
    for (const i of mem) sq.slots.set(i, [(U.x[i] - cx) * fwd, U.y[i] - cy]);
  } else {
    const cols = Math.ceil(mem.length / 3);
    mem.forEach((i, k) => sq.slots.set(i, [-(Math.floor(k / cols)) * sp, ((k % cols) - (cols - 1) / 2) * sp]));
  }
  // centurion = front-centre member
  let best = -1, bs = -1e9;
  for (const i of mem) { const s = sq.slots.get(i); const sc = s[0] * 2 - Math.abs(s[1]); if (sc > bs) { bs = sc; best = i; } }
  sq.leader = best;
  for (const i of mem) U.squad[i] = sq.id;
  sim.squads.push(sq);
}

function addToSquad(sim, sq, mem) {
  const U = sim.units;
  const sp = FORMATION.spacing;
  let back = 0;
  for (const s of sq.slots.values()) back = Math.min(back, s[0]);
  mem.forEach((i, k) => { sq.slots.set(i, [back - sp, (k - (mem.length - 1) / 2) * sp]); U.squad[i] = sq.id; sq.members.push(i); sq.orig++; });
}

// Per tick: maintain leaders, state, heading and slot targets
export function updateSquads(sim, dt) {
  const U = sim.units;
  for (const sq of sim.squads) {
    if (sq.state === 'gone') continue;
    sq.members = sq.members.filter(i => U.alive[i] && U.squad[i] === sq.id);
    if (sq.members.length === 0) { sq.state = 'gone'; continue; }
    if (!U.alive[sq.leader] || U.squad[sq.leader] !== sq.id) {
      let best = -1, bs = -1e9;
      for (const i of sq.members) { const s = sq.slots.get(i); const sc = s[0] * 2 - Math.abs(s[1]); if (sc > bs) { bs = sc; best = i; } }
      sq.leader = best;
    }
    const L = sq.leader;
    // dissolve
    if (sq.state !== 'broken' && sq.members.length < Math.max(2, sq.orig * FORMATION.dissolveFrac)) {
      sq.state = 'broken'; sq.standard = false;
      for (const i of sq.members) U.squad[i] = -1;
      sim.emit({ t: 'toast', text: (sq.team === 0 ? 'Blue' : 'Red') + ' squad retreating!' });
      continue;
    }
    // heading: toward leader's target, else leader's motion, else toward enemy side
    let hx = sq.hx, hy = sq.hy;
    const tg = U.target[L];
    if (tg >= 0 && U.alive[tg]) { hx = U.x[tg] - U.x[L]; hy = U.y[tg] - U.y[L]; }
    else if (Math.hypot(U.vx[L], U.vy[L]) > 8) { hx = U.vx[L]; hy = U.vy[L]; }
    const hl = Math.hypot(hx, hy) || 1; hx /= hl; hy /= hl;
    const k = Math.min(1, dt * 2.5);
    sq.hx += (hx - sq.hx) * k; sq.hy += (hy - sq.hy) * k;
    const nl = Math.hypot(sq.hx, sq.hy) || 1; sq.hx /= nl; sq.hy /= nl;
    // passage width at the leader decides column vs line
    const clear = sim.nav.clear[sim.nav.cellOf(U.x[L], U.y[L])];
    const narrow = clear <= 2;
    sq.state = narrow ? 'column' : (tg >= 0 ? 'line' : 'march');
    const ls = sq.slots.get(L);
    // squad-level contact: when the centurion's target is close, the whole squad fights loose around its slots
    const squadLoose = tg >= 0 && U.alive[tg] && Math.hypot(U.x[tg] - U.x[L], U.y[tg] - U.y[L]) < FORMATION.squadContact;
    const fx = sq.hx, fy = sq.hy, sx = -fy, sy = fx;
    let ci = 0;
    for (const i of sq.members) {
      let ox, oy;
      if (narrow) {
        const width = clear <= 1 ? 1 : 2;
        const kk = ci++;
        ox = -Math.floor(kk / width) * FORMATION.spacing; oy = width === 1 ? 0 : ((kk % 2) - 0.5) * FORMATION.spacing;
      } else {
        const s = sq.slots.get(i);
        ox = s[0] - ls[0]; oy = s[1] - ls[1];
      }
      U.slotX[i] = U.x[L] + fx * ox + sx * oy;
      U.slotY[i] = U.y[L] + fy * ox + sy * oy;
      U.slotX[i] = Math.max(6, Math.min(ARENA.W - 6, U.slotX[i]));
      U.slotY[i] = Math.max(6, Math.min(ARENA.H - 6, U.slotY[i]));
      // loose fight on melee contact
      let loose = squadLoose ? 1 : 0;
      const t2 = U.target[i];
      if (t2 >= 0 && U.alive[t2] && Math.hypot(U.x[t2] - U.x[i], U.y[t2] - U.y[i]) < FORMATION.contactDist) loose = 1;
      if (U.obj[i] !== U.obj[L] && U.obj[i] !== OBJ.FLEE) loose = 1;
      U.loose[i] = loose;
    }
  }
}

export function squadOf(sim, i) {
  const s = sim.units.squad[i];
  return s >= 0 ? sim.squads[s] : null;
}
