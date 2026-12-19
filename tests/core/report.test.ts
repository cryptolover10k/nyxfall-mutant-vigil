import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { computeMetrics, renderReport, writeReport } from '../../src/core/report.js';
import { makeMutant, makeState } from './fixtures.js';

const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vigil-report-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function measuredState() {
  return makeState({
    runId: 'run-grimoire',
    mutants: [
      makeMutant({ id: 'base-1', verdict: 'killed', baselineKilled: true }),
      makeMutant({ id: 'base-2', verdict: 'killed', baselineKilled: true }),
      makeMutant({ id: 'base-3', verdict: 'killed', baselineKilled: true }),
      makeMutant({ id: 'hunt-1', verdict: 'killed' }),
      makeMutant({ id: 'hunt-2', verdict: 'killed' }),
      makeMutant({
        id: 'equiv-1',
        verdict: 'quarantined',
        reason: 'BlockStatement removal leaves the same observable behavior',
      }),
      makeMutant({ id: 'reject-1', verdict: 'rejected', reason: 'the drafted test could not be made to fail on the mutant' }),
      makeMutant({ id: 'open-1', verdict: 'pending' }),
    ],
  });
}

describe('report numbers', () => {
  it('computes counts and before/after scores from the mutant records', () => {
    const metrics = computeMetrics(measuredState());
    expect(metrics.total).toBe(8);
    expect(metrics.killed).toBe(5);
    expect(metrics.killedByBaseline).toBe(3);
    expect(metrics.killedByHunting).toBe(2);
    expect(metrics.quarantined).toBe(1);
    expect(metrics.rejected).toBe(1);
    expect(metrics.pending).toBe(1);
    expect(metrics.viable).toBe(6);
    expect(metrics.scoreBefore).toBeCloseTo(0.5, 10);
    expect(metrics.scoreAfter).toBeCloseTo(5 / 6, 10);
    expect(metrics.improvement).toBeCloseTo(5 / 6 - 0.5, 10);
  });

  it('scores against the recorded Stryker baseline, not the hunted subset', () => {
    const state = makeState({
      runId: 'run-baseline',
      baseline: { killed: 43, viable: 83, total: 114, score: 43 / 83 },
      mutants: [makeMutant({ id: 'hunt-1', verdict: 'killed' })],
    });

    const metrics = computeMetrics(state);
    expect(metrics.viable).toBe(83);
    expect(metrics.baselineKilled).toBe(43);
    expect(metrics.measuredKills).toBe(44);
    expect(metrics.scoreBefore).toBeCloseTo(43 / 83, 10);
    expect(metrics.scoreAfter).toBeCloseTo(44 / 83, 10);
    expect(metrics.improvement).toBeCloseTo(1 / 83, 10);

    const report = renderReport(state);
    expect(report).toContain('| before (baseline StrykerJS) | 43 | 83 | 51.8% |');
    expect(report).toContain('| after (vigil) | 44 | 83 | 53.0% |');
    expect(report).toContain('Delta +1.2 points; 1 kill(s) came from hunted tests.');
    expect(report).toContain('Baseline StrykerJS totals: 43 killed of 83 viable (114 mutant(s), 51.8%).');
  });

  it('renders the measured counts and scores into the Grimoire', () => {
    const report = renderReport(measuredState(), { now: new Date('2025-01-02T03:04:05.000Z') });

    expect(report).toContain('# Nyxfall Mutant Vigil — Selene Grimoire');
    expect(report).toContain('`run-grimoire`');
    expect(report).toContain('sample fixture — not production code');
    expect(report).toContain('| killed | 5 |');
    expect(report).toContain('| **total** | **8** |');
    expect(report).toContain('| before (baseline StrykerJS) | 3 | 6 | 50.0% |');
    expect(report).toContain('| after (vigil) | 5 | 6 | 83.3% |');
    expect(report).toContain('Delta +33.3 points; 2 kill(s) came from hunted tests.');
    expect(report).toContain('report generated 2025-01-02T03:04:05.000Z');
    expect(report).toContain('runs/run-grimoire/checkpoint.json');
  });

  it('reports honest failures instead of hiding them', () => {
    const report = renderReport(measuredState());
    expect(report).toContain('## Honest failures');
    expect(report).toContain('reject-1');
    expect(report).toContain('the drafted test could not be made to fail on the mutant');
    expect(report).toContain('equiv-1');
    expect(report).toContain('BlockStatement removal leaves the same observable behavior');
    expect(report).toContain('1 mutant(s) never reached the hunter (still pending)');
  });

  it('claims no score when there are no viable mutants', () => {
    const state = makeState({ mutants: [] });
    const metrics = computeMetrics(state);
    expect(metrics.viable).toBe(0);
    expect(metrics.scoreBefore).toBe(0);
    expect(metrics.scoreAfter).toBe(0);

    const report = renderReport(state);
    expect(report).toContain('n/a (no viable mutants)');
    expect(report).toContain('No viable mutants were recorded, so no score is claimed.');
    expect(report).toContain('Nothing left to hunt.');
    expect(report).toContain('Nothing was rejected or quarantined this run.');
    expect(report).not.toContain('NaN');
  });

  it('writes report.md into the run directory', async () => {
    const baseDir = await tempDir();
    const file = await writeReport('run-write', measuredState(), { baseDir });
    expect(file).toBe(join(baseDir, 'run-write', 'report.md'));
    const written = await readFile(file, 'utf8');
    expect(written).toContain('Selene Grimoire');
    expect(written).toContain('| **total** | **8** |');
  });
});
