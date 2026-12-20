// Diagnostic: node tools/duel.mjs S3 sniper roman [runs]
import { pairScenario, testRules } from './scenarios.js';
import { Sim } from './sim.js';
import { OBJ_NAMES } from './units.js';
const [scn, a, b, runsS] = process.argv.slice(2);
const runs = +(runsS || 4);
for (let r = 0; r < runs; r++) {
  const s = pairScenario(scn, a, b, 1 + r * 7919);
  const sim = new Sim({ terrain: s.terrain, armies: s.armies, rules: testRules(), seed: 1 + r, headless: true, noFlags: true, instantReact: true });
  const U = sim.units;
  let line = '';
  for (let k = 0; k < 2700 && !sim.over; k++) {
    sim.step();
    if (k % 60 === 0) {
      const objs = [0, 1].map(t => { const c = {}; for (const i of sim.teamList[t]) { const o = OBJ_NAMES[U.obj[i]] + (U.target[i] >= 0 ? '*' : ''); c[o] = (c[o] || 0) + 1; } return JSON.stringify(c); });
      const hp = [0, 1].map(t => sim.teamList[t].reduce((s, i) => s + U.hp[i], 0).toFixed(0));
      line += `\n  t=${sim.time.toFixed(0)} alive ${sim.alive} hp ${hp} ${objs.join(' | ')}`;
    }
  }
  console.log(`run ${r}: winner ${sim.winner} (${sim.reason}) t=${sim.time.toFixed(1)} flee=${sim.fleeEvents}${line}`);
}
