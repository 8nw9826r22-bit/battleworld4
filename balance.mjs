// Headless balance simulator (Node). Usage: node tools/balance.mjs [runsPerCell=300] [--quick] [--no-extras] [--neutral]
// Prints win-rate matrices for S1-S6, overall rates, identity ranks, group/flag/stance/congestion tests and the pass criteria.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';

const self = fileURLToPath(import.meta.url);
if (!isMainThread) {
  const { runPairCell } = await import('./balance-runner.js');
  parentPort.on('message', job => {
    if (job === 'exit') process.exit(0);
    const v = runPairCell(job.scn, job.a, job.b, job.runs, 1, job.opts || {});
    parentPort.postMessage({ key: job.key, v });
  });
} else {
  const args = process.argv.slice(2);
  const runs = parseInt(args.find(a => /^\d+$/.test(a)) || '300', 10);
  const { PAIRS, matrixFromCells, evaluate, formatMatrix, runExtras } = await import('./balance-runner.js');
  const { SCENARIOS } = await import('./scenarios.js');
  const nW = Math.max(1, Math.min(os.cpus().length, 8));
  const runJobs = (jobs) => new Promise(res => {
    const out = {}; let next = 0, done = 0;
    const workers = Array.from({ length: nW }, () => new Worker(self));
    const t0 = Date.now();
    const feed = w => { if (next < jobs.length) w.postMessage(jobs[next++]); };
    for (const w of workers) {
      w.on('message', m => {
        out[m.key] = m.v; done++;
        if (done % 21 === 0) process.stderr.write(`  ${done}/${jobs.length} cells (${((Date.now() - t0) / 1000).toFixed(0)}s)\n`);
        if (done === jobs.length) { workers.forEach(x => x.postMessage('exit')); res(out); } else feed(w);
      });
      feed(w);
    }
  });
  const mkJobs = (opts, tag) => { const j = []; for (const scn of SCENARIOS) for (const [a, b] of PAIRS) j.push({ key: scn + '|' + a + '|' + b, scn, a, b, runs, opts, tag }); return j; };
  console.log(`Battle Draw balance suite: ${runs} runs per cell, ${nW} workers`);
  const cells = await runJobs(mkJobs({}));
  const M = matrixFromCells(cells);
  const extra = args.includes('--no-extras') ? {} : runExtras(Math.max(20, Math.round(runs / 5)), s => process.stderr.write('  extras: ' + s + '\n'));
  if (args.includes('--neutral')) {
    const nr = parseInt((args.find(a => a.startsWith('--neutral-runs=')) || '').split('=')[1] || String(runs), 10);
    const nJobs = mkJobs({ personalities: false, fleeing: false, escorts: false }).map(j => ({ ...j, runs: nr }));
    const onJobs = nr === runs ? null : mkJobs({}).map(j => ({ ...j, runs: nr }));
    const base = matrixFromCells(await runJobs(nJobs));
    const onM = onJobs ? matrixFromCells(await runJobs(onJobs)) : M;
    const N = Object.keys(M.S1);
    extra.neutral = {};
    for (const u of N) {
      let s1 = 0, s2 = 0, n = 0;
      for (const scn of SCENARIOS) for (const o of N) if (o !== u) { s1 += onM[scn][u][o]; s2 += base[scn][u][o]; n++; }
      extra.neutral[u] = s1 / n - s2 / n;
    }
  }
  const ev = evaluate(M, extra);
  let txt = '';
  for (const scn of SCENARIOS) txt += formatMatrix(M, scn) + '\n';
  txt += 'Overall average win rate across S1-S6:\n' + Object.entries(ev.overall).map(([u, v]) => `  ${u.padEnd(10)} ${(v * 100).toFixed(1)}%`).join('\n') + '\n\n';
  txt += 'Rank per scenario (best -> worst):\n' + Object.entries(ev.perScn).map(([s, l]) => `  ${s}: ` + l.map(([u, v]) => `${u} ${(v * 100).toFixed(0)}`).join(', ')).join('\n') + '\n';
  txt += 'Top-2 counts: ' + JSON.stringify(ev.top) + '\nBottom-2 counts: ' + JSON.stringify(ev.bot) + '\n\n';
  txt += `(a) pair expectations: ${ev.pass.a ? 'PASS' : 'FAIL'}  (${ev.aFails.length} cells outside target ±3pp, ${ev.over85.length} above 85%)\n` + ev.aFails.map(s => '     ' + s).join('\n') + (ev.over85.length ? '\n   >85%: ' + ev.over85.join('; ') : '') + '\n';
  txt += `(b) overall 45-55%: ${ev.pass.b ? 'PASS' : 'FAIL'}\n(c) identity: ${ev.pass.c ? 'PASS' : 'FAIL'}\n`;
  if (extra.mixed) txt += `(d) mixed beats mono >=52%: ${ev.pass.d ? 'PASS' : 'FAIL'}\n` + Object.entries(extra.mixed).map(([k, v]) => `     ${k}: ${(v * 100).toFixed(0)}%`).join('\n') + '\n';
  if (extra.policies) txt += `(e) stance policies <=58%: ${ev.pass.e ? 'PASS' : 'FAIL'}\n` + extra.policies.map(r => `     ${r.a} vs ${r.b}: ${(r.rate * 100).toFixed(0)}%`).join('\n') + '\n';
  if (extra.neutral) txt += `(f) personality neutrality <=4pp: ${ev.pass.f ? 'PASS' : 'FAIL'}\n` + Object.entries(extra.neutral).map(([u, d]) => `     ${u}: ${(d * 100).toFixed(1)}pp`).join('\n') + '\n';
  if (extra.flag) txt += `(g) flag fairness: ${ev.pass.g ? 'PASS' : 'FAIL'}  left side ${(extra.flag.side * 100).toFixed(1)}%, captures by type ${JSON.stringify(extra.flag.captures)}\n`;
  if (extra.congestion) txt += `(h) congestion: ${ev.pass.h ? 'PASS' : 'FAIL'}  ${extra.congestion.passed}/100 Romans through a 60-wide gap in 40s, ${extra.congestion.repathsPerSec.toFixed(1)} re-paths/s\n`;
  console.log(txt);
  writeFileSync(new URL('./balance-report.txt', import.meta.url), txt);
  writeFileSync(new URL('./balance-cells.json', import.meta.url), JSON.stringify(cells));
}
