// ?balance=1 : in-browser headless balance simulator (same code as tools/balance.mjs, single-threaded, chunked).
import { PAIRS, runPairCell, matrixFromCells, evaluate, formatMatrix, runExtras } from './balance-runner.js';
import { SCENARIOS } from './scenarios.js';
import { h, btn, chips } from './ui.js';

export function startBalancePage(game) {
  game.state = 'balance';
  game.customFrame = (dt) => { game.renderer.begin(dt); game.renderer.background(); };
  let runs = 20, running = false;
  const out = h('pre', { class: 'out', style: 'max-height:62vh' }, 'Choose runs per cell and press Run. 20 runs ≈ 1-3 minutes on a laptop; the Node script (tools/balance.mjs) is faster and uses all cores.');
  const status = h('div', { style: 'font-weight:800;margin:6px 0' });
  const go = async () => {
    if (running) return; running = true;
    const cells = {}; const jobs = [];
    for (const scn of SCENARIOS) for (const [a, b] of PAIRS) jobs.push([scn, a, b]);
    const t0 = performance.now();
    for (let k = 0; k < jobs.length; k++) {
      const [scn, a, b] = jobs[k];
      cells[scn + '|' + a + '|' + b] = runPairCell(scn, a, b, runs);
      status.textContent = `Pairs: ${k + 1}/${jobs.length} (${((performance.now() - t0) / 1000).toFixed(0)}s)`;
      await new Promise(r => setTimeout(r, 0));
    }
    const M = matrixFromCells(cells);
    status.textContent = 'Running group / flag / stance / congestion tests…';
    await new Promise(r => setTimeout(r, 30));
    const extra = runExtras(Math.max(10, Math.round(runs / 2)));
    const ev = evaluate(M, extra);
    let txt = SCENARIOS.map(s => formatMatrix(M, s)).join('\n');
    txt += '\nOverall: ' + Object.entries(ev.overall).map(([u, v]) => `${u} ${(v * 100).toFixed(1)}%`).join(', ');
    txt += '\nCriteria: ' + Object.entries(ev.pass).map(([k, v]) => `(${k}) ${v ? 'PASS' : 'FAIL'}`).join('  ');
    txt += '\nMixed vs mono: ' + Object.entries(extra.mixed).map(([k, v]) => `${k} ${(v * 100).toFixed(0)}%`).join(', ');
    txt += '\nStance policies: ' + extra.policies.map(r => `${r.a} vs ${r.b} ${(r.rate * 100).toFixed(0)}%`).join('; ');
    txt += `\nFlag fairness: left ${(extra.flag.side * 100).toFixed(0)}%  captures ${JSON.stringify(extra.flag.captures)}`;
    txt += `\nCongestion: ${extra.congestion.passed}/100 through in 40s, ${extra.congestion.repathsPerSec.toFixed(1)} re-paths/s`;
    out.textContent = txt; status.textContent = `Done in ${((performance.now() - t0) / 1000).toFixed(0)}s`;
    running = false;
  };
  game.screens.show(h('div', { class: 'panel wide' }, h('h2', {}, 'Balance simulator'),
    h('div', { class: 'row' }, chips([['10', 10], ['20', 20], ['50', 50], ['100', 100], ['300', 300]], runs, v => { runs = v; }), btn('Run', go, 'btn primary'), btn('Menu', () => { location.href = location.pathname; })),
    status, out), 'solid');
}
