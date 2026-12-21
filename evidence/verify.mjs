#!/usr/bin/env node
// No-keys evidence check: re-reads the run checkpoints and logs in this repo and
// the public SonarCloud gate, then prints PASS/FAIL per claim in the README.
// Usage: node evidence/verify.mjs   (network only for the Sonar gate; --offline skips it)
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const offline = process.argv.includes('--offline');
let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (ok) passed += 1; else failed += 1;
}
function load(run) {
  return JSON.parse(readFileSync(join(root, 'runs', run, 'checkpoint.json'), 'utf8'));
}
function pct(x) { return `${(x * 100).toFixed(1)}%`; }

// Night run Dec 19: 6 kills, 65.1% -> 72.3%, interruptions honest in the log.
const night = load('night-2026-12-19');
const nightKilled = night.mutants.filter((m) => m.verdict === 'killed').length;
check('night run kills', nightKilled === 6, `${nightKilled} killed`);
check('night baseline score', pct(night.baseline.score) === '65.1%', pct(night.baseline.score));
const nightAfter = (night.baseline.killed + nightKilled) / night.baseline.viable;
check('night score after', pct(nightAfter) === '72.3%', pct(nightAfter));
const log = readFileSync(join(root, 'runs', 'night-2026-12-19.log'), 'utf8');
const interruptions = (log.match(/INTERRUPTION/g) ?? []).length;
check('night interruptions logged, not hidden', interruptions === 42, `${interruptions} INTERRUPTION lines`);
check('night pause recorded', log.includes('PAUSED: Francis chose to pause'));

// Proof run Dec 20: step checkpointing, kill -9 at test-written, resume decides.
const proof = load('proof-2026-12-20');
const proofKilled = proof.mutants.filter((m) => m.verdict === 'killed');
check('proof run kills', proofKilled.length === 2, proofKilled.map((m) => m.id).join(', '));
check('proof attempts stay 1 (interrupted attempts not counted)',
  proofKilled.every((m) => m.attempts === 1));
check('proof hunt steps decided', proofKilled.every((m) => m.hunt?.step === 'decided'));
const proofLog = readFileSync(join(root, 'runs', 'proof-2026-12-20', 'run.jsonl'), 'utf8');
check('proof test-written checkpointed before kill',
  proofLog.includes('"hunt step test-written"'));
check('proof verified after resume', proofLog.includes('"hunt step verified: killed"'));


// Night run Dec 20: 14/14 bounded steps, 13 killed, 1 pending equivalent, 81.9% -> 97.6%.
const night20 = load('night-2026-12-20');
const n20 = (v) => night20.mutants.filter((m) => m.verdict === v).length;
check('night-2026-12-20 kills', n20('killed') === 13, `${n20('killed')} killed`);
check('night-2026-12-20 quarantined/rejected', n20('quarantined') === 0 && n20('rejected') === 0,
  `${n20('quarantined')} quarantined, ${n20('rejected')} rejected`);
check('night-2026-12-20 pending equivalent', n20('pending') === 1, `${n20('pending')} pending`);
check('night-2026-12-20 baseline score', pct(night20.baseline.score) === '81.9%', pct(night20.baseline.score));
const n20After = (night20.baseline.killed + n20('killed')) / night20.baseline.viable;
check('night-2026-12-20 score after', pct(n20After) === '97.6%', pct(n20After));
const log20 = readFileSync(join(root, 'runs', 'night-2026-12-20.log'), 'utf8');
check('night-2026-12-20 steps', (log20.match(/vigil step done/g) ?? []).length === 14,
  `${(log20.match(/vigil step done/g) ?? []).length} steps done`);
check('night-2026-12-20 finished line', log20.includes('FINISHED run night-2026-12-20: 14/14 steps, 13 killed'));
check('night-2026-12-20 report present', existsSync(join(root, 'runs', 'night-2026-12-20', 'report.md')));

// Earlier spikes still on disk.
for (const run of ['spike2-2026-12-19', 'crew-real-2026-12-19']) {
  check(`${run} checkpoint present`, existsSync(join(root, 'runs', run, 'checkpoint.json')));
}

// Adopted hunt tests are in the tree.
for (const f of ['pricing-discount-boundary-equality.test.ts', 'retry-attempt-ceiling.test.ts', 'retry-backoff-doubling.test.ts', 'pricing-region-nullish-fallback.test.ts']) {
  check(`hunt test ${f}`, existsSync(join(root, 'tests', 'hunt', f)));
}

if (!offline) {
  try {
    const res = await fetch('https://sonarcloud.io/api/qualitygates/project_status?projectKey=cryptolover10k_nyxfall-mutant-vigil&branch=main');
    const body = await res.json();
    check('SonarCloud quality gate', body.projectStatus?.status === 'OK', body.projectStatus?.status ?? 'unknown');
  } catch (e) {
    check('SonarCloud quality gate', false, `fetch failed: ${e.message}`);
  }
} else {
  console.log('SKIP  SonarCloud quality gate (--offline)');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
