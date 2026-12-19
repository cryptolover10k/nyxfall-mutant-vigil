#!/usr/bin/env bash
# Pull-the-plug proof: a real `kill -9` lands in the middle of a batch, then the same run id
# resumes from its checkpoint, never re-hunts the mutant it already decided, and finishes.
#
# Fast and offline by construction: Stryker, Tirion and vitest are stubbed exactly the way the
# test suite stubs them, so this takes a few seconds and needs no API key and no network. The
# same resume assertion also runs in process in tests/core/pullplug.test.ts, so CI never depends
# on this demo script.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VIGIL="$ROOT/dist/cli/vigil.js"
RUN_ID="pull-the-plug"

if [ ! -f "$VIGIL" ]; then
  echo "FAIL: $VIGIL is missing; run 'npm run build' first" >&2
  exit 1
fi
if ! command -v git >/dev/null 2>&1; then
  echo "FAIL: git is required (Morrigan hunts in a git worktree)" >&2
  exit 1
fi
NODE="$(command -v node)"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/nyxfall-plug.XXXXXX")"
CHECKPOINT="$WORK/runs/$RUN_ID/checkpoint.json"
LOG="$WORK/runs/$RUN_ID/run.jsonl"
CALLS="$WORK/tirion-calls.txt"
STRYKER_CALLS="$WORK/stryker-calls.txt"
STOP="$WORK/.stop-hanging-tirion"

cleanup() {
  touch "$STOP" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

# ---------------------------------------------------------------------------------------------
# A throwaway target: one small file, one commit, so `git worktree add` works.
# ---------------------------------------------------------------------------------------------
mkdir -p "$WORK/src/sample"
cat >"$WORK/src/sample/limit.ts" <<'TARGET'
export function limit(value: number): number {
  if (value >= 10) return 3;
  return 0;
}
TARGET

cat >"$WORK/stub-stryker.mjs" <<'STRYKER'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const calls = process.env.NYXFALL_STRYKER_CALLS;
if (calls) appendFileSync(calls, 'stryker\n');
const source = readFileSync('src/sample/limit.ts', 'utf8');
const mutant = (mutatorName, replacement) => ({
  mutatorName,
  replacement,
  status: 'Survived',
  location: { start: { line: 2, column: 7 }, end: { line: 2, column: 18 } },
});
const report = {
  projectRoot: process.cwd(),
  files: {
    'src/sample/limit.ts': {
      language: 'typescript',
      source,
      mutants: [
        mutant('ConditionalExpression', 'false'),
        mutant('EqualityOperator', 'value < 10'),
        mutant('ArithmeticOperator', 'value > 10'),
      ],
    },
  },
};
mkdirSync('reports/mutation', { recursive: true });
writeFileSync('reports/mutation/mutation.json', JSON.stringify(report));
console.log('stub stryker wrote three surviving mutants');
STRYKER

# The first hunt is quick. Every later hunt writes its test file and then waits for STOP, which
# is exactly the in-flight window the kill -9 has to land in.
cat >"$WORK/stub-tirion.mjs" <<'TIRION'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const calls = process.env.NYXFALL_CALLS;
const stop = process.env.NYXFALL_STOP;
const mutantId = process.env.NYXFALL_MUTANT_ID ?? 'unknown';
mkdirSync('tests/hunt', { recursive: true });
writeFileSync('tests/hunt/pull-plug.test.ts', "import { limit } from '../../src/sample/limit.js';\nexport const observed = limit(10);\n");
appendFileSync(calls, mutantId + '\n');
const invocations = readFileSync(calls, 'utf8').split('\n').filter((line) => line.trim().length > 0).length;
if (invocations > 1) {
  // A real Tirion hunt takes minutes. Here it waits until the proof kills the vigil process.
  const deadline = Date.now() + 30000;
  while (!existsSync(stop) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
console.log('stub tirion wrote one test for ' + mutantId);
TIRION

cat >"$WORK/stub-vitest.mjs" <<'VITEST'
import { readFileSync } from 'node:fs';
const source = readFileSync('src/sample/limit.ts', 'utf8');
if (!source.includes('value >= 10')) { console.error('the mutation is still in place'); process.exit(1); }
console.log('suite green');
VITEST

git -C "$WORK" init -q
git -C "$WORK" -c user.email=vigil@example.test -c user.name=vigil add -A
git -C "$WORK" -c user.email=vigil@example.test -c user.name=vigil -c commit.gpgsign=false commit -qm fixture

export NYXFALL_STRYKER_CMD="$NODE $WORK/stub-stryker.mjs"
export NYXFALL_TIRION_CMD="$NODE $WORK/stub-tirion.mjs"
export NYXFALL_VITEST_CMD="$NODE $WORK/stub-vitest.mjs"
export NYXFALL_CALLS="$CALLS"
export NYXFALL_STRYKER_CALLS="$STRYKER_CALLS"
export NYXFALL_STOP="$STOP"

# ---------------------------------------------------------------------------------------------
# Run 1: start a real vigil, wait for the first checkpointed decision, then kill -9 mid-batch.
# ---------------------------------------------------------------------------------------------
echo "pull-the-plug: starting $RUN_ID against $WORK"
"$NODE" "$VIGIL" run --target "$WORK" --max-mutants 3 --run-id "$RUN_ID" --skip-sonar >"$WORK/run1.log" 2>&1 &
VIGIL_PID=$!

DECIDED=""
for _ in $(seq 1 300); do
  DECIDED="$("$NODE" -e '
    const { readFileSync } = require("node:fs");
    try {
      const state = JSON.parse(readFileSync(process.argv[1], "utf8"));
      const decided = (state.mutants || []).find((mutant) => mutant.verdict === "killed");
      if (decided) { process.stdout.write(decided.id); process.exit(0); }
    } catch {}
    process.exit(1);
  ' "$CHECKPOINT" 2>/dev/null)" && break
  DECIDED=""
  if ! kill -0 "$VIGIL_PID" 2>/dev/null; then
    echo "FAIL: the vigil exited before it checkpointed a decision" >&2
    cat "$WORK/run1.log" >&2
    exit 1
  fi
  sleep 0.1
done
if [ -z "$DECIDED" ]; then
  echo "FAIL: no mutant was checkpointed within 30s" >&2
  cat "$WORK/run1.log" >&2
  exit 1
fi

echo "  kill -9 $VIGIL_PID while the next mutant was still in flight"
kill -9 "$VIGIL_PID" 2>/dev/null || true
wait "$VIGIL_PID" 2>/dev/null || true
touch "$STOP" # lets the stubbed hunt that was in flight exit instead of orphaning it
sleep 1

# ---------------------------------------------------------------------------------------------
# Run 2: resume the same run id. The stale worktree is cleared and the finished mutant skipped.
# ---------------------------------------------------------------------------------------------
echo "  resuming $RUN_ID"
if ! "$NODE" "$VIGIL" run --target "$WORK" --max-mutants 3 --run-id "$RUN_ID" --resume --skip-sonar >"$WORK/run2.log" 2>&1; then
  echo "FAIL: the resumed run did not complete" >&2
  cat "$WORK/run2.log" >&2
  exit 1
fi

# ---------------------------------------------------------------------------------------------
# Assertions over the files the two processes left behind (no re-processing, run complete).
# ---------------------------------------------------------------------------------------------
cat >"$WORK/verify.mjs" <<'VERIFY'
import { existsSync, readFileSync } from 'node:fs';

const [checkpointPath, logPath, callsPath, strykerPath, decidedId, workDir, runId] = process.argv.slice(2);
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };
const evidence = [];

const checkpointRaw = readFileSync(checkpointPath, 'utf8');
const state = JSON.parse(checkpointRaw);
const mutants = state.mutants ?? [];
if (mutants.length !== 3) fail(`expected 3 mutants in the checkpoint, found ${mutants.length}`);
const decided = mutants.filter((mutant) => mutant.id === decidedId);
if (decided.length !== 1) fail(`mutant ${decidedId} appears ${decided.length} times in the checkpoint, expected exactly once`);
if (decided[0].attempts !== 1) fail(`mutant ${decidedId} has ${decided[0].attempts} attempt(s), expected 1`);
if (decided[0].verdict !== 'killed') fail(`mutant ${decidedId} is ${decided[0].verdict}, expected killed`);
const undecided = mutants.filter((mutant) => mutant.verdict !== 'killed');
if (undecided.length > 0) fail(`${undecided.length} mutant(s) still undecided after the resume`);
evidence.push(`checkpoint: 3 mutant(s) decided, ${decidedId} recorded once with 1 attempt`);

const events = readFileSync(logPath, 'utf8').split('\n').filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
const forDecided = events.filter((event) => event.mutantId === decidedId).map((event) => event.type);
if (forDecided.join(',') !== 'mutant.hunting,mutant.killed') fail(`log for ${decidedId} is ${JSON.stringify(forDecided)}, expected one hunt and one kill`);
evidence.push(`run log: ${decidedId} -> ${forDecided.join(' -> ')}`);
if (!events.some((event) => event.type === 'run.finished')) fail('the resumed run never wrote run.finished');
if (!events.some((event) => event.type === 'report.written')) fail('the resumed run never wrote the morning report');
evidence.push(`run log: run.finished and report.written present (${events.length} events)`);

const calls = readFileSync(callsPath, 'utf8').split('\n').filter((line) => line.trim().length > 0);
const rehunts = calls.filter((id) => id === decidedId).length;
if (rehunts !== 1) fail(`Morrigan (stub) ran ${rehunts} time(s) for ${decidedId}, expected 1`);
if (calls.length !== 3) fail(`expected 3 hunts in total, saw ${calls.length}`);
evidence.push(`Tirion (stub) invocations: ${calls.length}, ${decidedId} hunted exactly once`);

const stryker = readFileSync(strykerPath, 'utf8').split('\n').filter((line) => line.trim().length > 0);
if (stryker.length !== 1) fail(`Stryker (stub) ran ${stryker.length} time(s), expected 1: the resume must not re-discover`);
evidence.push('Stryker (stub) ran once: the resume read the checkpoint instead of re-discovering');

const reportPath = `${workDir}/runs/${runId}/report.md`;
if (!existsSync(reportPath)) fail(`no morning report at ${reportPath}`);
if (!readFileSync(reportPath, 'utf8').includes('| killed | 3 |')) fail('the morning report does not record 3 kills');
evidence.push(`morning report: ${reportPath} records 3 kills`);

const latestPath = `${workDir}/runs/${runId}/latest.json`;
if (!existsSync(latestPath)) fail(`no dashboard data at ${latestPath}`);
evidence.push(`dashboard data: ${latestPath}`);

for (const line of evidence) console.log(`  evidence: ${line}`);
VERIFY

"$NODE" "$WORK/verify.mjs" "$CHECKPOINT" "$LOG" "$CALLS" "$STRYKER_CALLS" "$DECIDED" "$WORK" "$RUN_ID"

echo "PASS pull-the-plug: $RUN_ID survived kill -9 after $DECIDED was checkpointed, resumed without re-hunting it, and finished"
