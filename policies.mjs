// Stance-policy tournament only: node tools/policies.mjs [runs]
import { runFlagMatch, POLICIES } from './scenarios.js';
const runs = +(process.argv[2] || 40);
const pols = Object.keys(POLICIES);
const reasons = {};
for (let i = 0; i < pols.length; i++) for (let j = i + 1; j < pols.length; j++) {
  let s = 0;
  for (let r = 0; r < runs; r++) {
    const swap = r % 2 === 1;
    const res = runFlagMatch(5000 + r * 13, swap ? pols[j] : pols[i], swap ? pols[i] : pols[j]);
    reasons[res.reason] = (reasons[res.reason] || 0) + 1;
    const w = res.winner, winA = swap ? w === 1 : w === 0;
    s += w === -1 ? 0.5 : winA ? 1 : 0;
  }
  console.log(`${pols[i]} vs ${pols[j]}: ${(s / runs * 100).toFixed(0)}%`);
}
console.log('end reasons', reasons);
