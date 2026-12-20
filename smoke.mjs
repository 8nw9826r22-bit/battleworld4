// Quick smoke test of the headless simulation.
import { runPair, congestionTest, runFlagMatch } from './scenarios.js';
const t0 = performance.now();
const r = [];
for (let s = 1; s <= 6; s++) r.push(runPair('S1', 'sniper', 'roman', s));
console.log('S1 sniper v roman winners', r.join(','), ((performance.now() - t0) / 6).toFixed(1) + 'ms/run');
const t1 = performance.now();
const c = congestionTest(1);
console.log('congestion', c, (performance.now() - t1).toFixed(0) + 'ms');
const t2 = performance.now();
const f = runFlagMatch(3, 'Always Attack', 'Always Defence');
console.log('flag match', f.winner, f.reason, f.sim.time.toFixed(1) + 's', (performance.now() - t2).toFixed(0) + 'ms');
