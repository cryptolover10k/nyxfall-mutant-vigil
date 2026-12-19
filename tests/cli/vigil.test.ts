import { join } from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LATEST_FILENAME,
  USAGE,
  buildAgents,
  buildDashboardPayload,
  buildQueue,
  defaultRunId,
  main,
  parseRunOptions,
  renderRunSummary,
  runVigil,
  type RunOptions,
} from '../../src/cli/vigil.js';
import { createRunState, loadCheckpoint, runDir, saveCheckpoint } from '../../src/core/checkpoint.js';
import { readRunLog } from '../../src/core/runlog.js';
import { computeMetrics } from '../../src/core/report.js';
import { skippedQualityGate } from '../../src/core/sonar.js';
import { LIMIT_SOURCE, makeLimitMutant, makeMutant, makeState } from '../core/fixtures.js';
import { createTempRepo, writeNodeScript } from '../support/temp-repo.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('parseRunOptions', () => {
  it('defaults to five mutants, a cap of 25 requests and the current directory', () => {
    const options = parseRunOptions([], {});
    expect(options.target).toBe(process.cwd());
    expect(options.maxMutants).toBe(5);
    expect(options.tirionCap).toBe(25);
    expect(options.resume).toBe(false);
    expect(options.skipSonar).toBe(false);
    expect(options.baseDir).toBe('runs');
    expect(options.runId).toBeUndefined();
  });

  it('reads every flag', () => {
    const options = parseRunOptions(
      ['--target', '/tmp/target', '--max-mutants', '2', '--tirion-cap', '7', '--run-id', 'run-1', '--resume', '--skip-sonar'],
      {},
    );
    expect(options).toEqual({
      target: '/tmp/target',
      maxMutants: 2,
      tirionCap: 7,
      runId: 'run-1',
      resume: true,
      skipSonar: true,
      baseDir: 'runs',
    });
  });

  it('rejects unknown flags and bad values instead of guessing', () => {
    expect(() => parseRunOptions(['--nope'], {})).toThrow(/unknown argument/);
    expect(() => parseRunOptions(['--max-mutants'], {})).toThrow(/needs a value/);
    expect(() => parseRunOptions(['--max-mutants', '0'], {})).toThrow(/positive integer/);
    expect(() => parseRunOptions(['--tirion-cap', 'abc'], {})).toThrow(/positive integer/);
  });
});

describe('main', () => {
  it('prints usage for --help without touching a run', async () => {
    const logged = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await main(['run', '--help']);
      expect(logged).toHaveBeenCalledWith(USAGE);
    } finally {
      logged.mockRestore();
    }
  });
});

describe('defaultRunId', () => {
  it('is a checkpoint-safe id', () => {
    const runId = defaultRunId(new Date('2025-03-04T05:06:07.008Z'));
    expect(runId).toBe('run-2025-03-04T05-06-07-008Z');
    expect(() => runDir(runId)).not.toThrow();
  });
});

describe('dashboard payload', () => {
  it('carries the scores, counts, agents, queue and sonar verdict', () => {
    const state = makeState({
      runId: 'run-dash',
      target: 'src/sample',
      sample: true,
      mutants: [
        makeMutant({ id: 'killed-1', verdict: 'killed', baselineKilled: true }),
        makeMutant({ id: 'hunted-1', verdict: 'killed' }),
        makeMutant({ id: 'open-1', verdict: 'pending' }),
      ],
    });
    const metrics = computeMetrics(state);
    const sonar = skippedQualityGate('not queried');
    const events = [{ ts: '2025-01-01T00:00:00.000Z', runId: 'run-dash', type: 'run.started' as const, message: 'start' }];
    const options: RunOptions = {
      target: 'src/sample',
      maxMutants: 5,
      tirionCap: 25,
      resume: false,
      skipSonar: true,
      baseDir: 'runs',
      runId: 'run-dash',
    };

    const payload = buildDashboardPayload({
      state,
      metrics,
      sonar,
      events,
      options,
      now: new Date('2025-01-02T00:00:00.000Z'),
    });

    expect(payload.runId).toBe('run-dash');
    expect(payload.generatedAt).toBe('2025-01-02T00:00:00.000Z');
    expect(payload.score.before).toBeCloseTo(1 / 3, 10);
    expect(payload.score.after).toBeCloseTo(2 / 3, 10);
    expect(payload.counts).toEqual({ pending: 1, hunting: 0, killed: 2, quarantined: 0, rejected: 0, total: 3 });
    expect(payload.agents.map((agent) => agent.name)).toEqual(['nyx', 'hecate', 'morrigan', 'charon', 'selene']);
    expect(payload.queue.map((entry) => entry.id)).toEqual(['open-1']);
    expect(payload.log.events).toBe(1);
    expect(payload.log.tail).toHaveLength(1);
    expect(payload.sonar.passing).toBe(false);
    expect(payload.budget).toEqual({ maxMutants: 5, huntsStarted: 0, maxRequestsPerHunt: 25 });
    expect(payload.artifacts.checkpoint).toContain(join('runs', 'run-dash', 'checkpoint.json'));
  });

  it('marks agents done when nothing is hunting', () => {
    const state = makeState({ mutants: [makeMutant({ id: 'done-1', verdict: 'killed' })] });
    const metrics = computeMetrics(state);
    const agents = buildAgents(state, metrics, skippedQualityGate('not queried'));
    expect(agents.every((agent) => agent.status === 'done' || agent.status === 'idle')).toBe(true);
    expect(agents[1]?.detail).toBe('0 pending, 0 hunting');
    expect(buildQueue(makeState())).toEqual([]);
  });
});

describe('renderRunSummary', () => {
  it('states scores, counts, gate honesty and artifact paths', () => {
    const state = makeState({ runId: 'run-sum', mutants: [makeLimitMutant({ verdict: 'killed' })] });
    const metrics = computeMetrics(state);
    const options: RunOptions = {
      target: 'src/sample',
      maxMutants: 5,
      tirionCap: 25,
      resume: false,
      skipSonar: true,
      baseDir: 'runs',
    };
    const lines = renderRunSummary(
      {
        state,
        metrics,
        sonar: skippedQualityGate('not queried (--skip-sonar)'),
        reportPath: 'runs/run-sum/report.md',
        latestPath: 'runs/run-sum/latest.json',
      },
      options,
    ).join('\n');
    expect(lines).toContain('run-sum');
    expect(lines).toContain('score 0.0% → 100.0%');
    expect(lines).toContain('1 killed');
    expect(lines).toContain('sonar gate UNKNOWN (not passing)');
    expect(lines).toContain('latest.json');
  });
});

describe('runVigil end to end', () => {
  it('discovers, hunts, verifies and reports one mutant with stubbed tools', async () => {
    const dir = await createTempRepo({ 'src/sample/limit.ts': LIMIT_SOURCE });
    tempDirs.push(dir);

    const stryker = await writeNodeScript(
      dir,
      'stub-stryker.mjs',
      [
        "import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';",
        "const source = readFileSync('src/sample/limit.ts', 'utf8');",
        "mkdirSync('reports/mutation', { recursive: true });",
        "const report = { projectRoot: process.cwd(), files: { 'src/sample/limit.ts': { language: 'typescript', source, mutants: [{ id: '0', mutatorName: 'ConditionalExpression', replacement: 'false', status: 'Survived', location: { start: { line: 2, column: 7 }, end: { line: 2, column: 18 } } }] } } };",
        "writeFileSync('reports/mutation/mutation.json', JSON.stringify(report));",
        "console.log('stub stryker wrote the report');",
      ].join('\n'),
    );
    const tirion = await writeNodeScript(
      dir,
      'stub-tirion.mjs',
      [
        "import { mkdirSync, writeFileSync } from 'node:fs';",
        "mkdirSync('tests/hunt', { recursive: true });",
        "writeFileSync('tests/hunt/killed.test.ts', \"import { limit } from '../../src/sample/limit.js';\\nexport const one = limit(10);\\n\");",
        "console.log('stub tirion wrote tests/hunt/killed.test.ts');",
      ].join('\n'),
    );
    const vitest = await writeNodeScript(
      dir,
      'stub-vitest.mjs',
      [
        "import { readFileSync } from 'node:fs';",
        "const source = readFileSync('src/sample/limit.ts', 'utf8');",
        "if (!source.includes('value >= 10')) { console.error('mutation survived'); process.exit(1); }",
        "console.log('suite green');",
      ].join('\n'),
    );

    const options: RunOptions = {
      target: dir,
      maxMutants: 1,
      tirionCap: 5,
      resume: false,
      skipSonar: true,
      baseDir: 'runs',
      runId: 'run-e2e',
    };
    const result = await runVigil(options, {
      NYXFALL_STRYKER_CMD: stryker,
      NYXFALL_TIRION_CMD: tirion,
      NYXFALL_VITEST_CMD: vitest,
    });

    expect(result.state.mutants).toHaveLength(1);
    expect(result.state.mutants[0]?.verdict).toBe('killed');
    expect(result.state.mutants[0]?.attempts).toBe(1);
    expect(result.metrics.killedByBaseline).toBe(0);
    expect(result.metrics.killedByHunting).toBe(1);
    expect(result.metrics.scoreBefore).toBe(0);
    expect(result.metrics.scoreAfter).toBe(1);
    expect(result.sonar.status).toBe('UNKNOWN');

    expect(await readFile(join(dir, 'tests/hunt/killed.test.ts'), 'utf8')).toContain('limit(10)');
    expect(await readFile(result.reportPath, 'utf8')).toContain('| killed | 1 |');

    const latest = JSON.parse(await readFile(result.latestPath, 'utf8')) as {
      score: { after: number };
      counts: { killed: number };
      agents: unknown[];
      sonar: { status: string };
    };
    expect(result.latestPath).toBe(join(dir, 'runs', 'run-e2e', LATEST_FILENAME));
    expect(latest.score.after).toBe(1);
    expect(latest.counts.killed).toBe(1);
    expect(latest.agents).toHaveLength(5);
    expect(latest.sonar.status).toBe('UNKNOWN');

    const checkpoint = await loadCheckpoint('run-e2e', { baseDir: join(dir, 'runs') });
    expect(checkpoint?.mutants[0]?.verdict).toBe('killed');
    expect(checkpoint?.baseline).toEqual({ killed: 0, viable: 1, total: 1, score: 0 });
    const events = await readRunLog('run-e2e', { baseDir: join(dir, 'runs') });
    expect(events.map((event) => event.type)).toEqual(
      expect.arrayContaining(['run.started', 'mutant.hunting', 'mutant.killed', 'run.finished']),
    );
  });

  it('resumes without re-running Stryker when the checkpoint already has mutants', async () => {
    const dir = await createTempRepo({ 'src/sample/limit.ts': LIMIT_SOURCE });
    tempDirs.push(dir);
    const baseDir = join(dir, 'runs');
    const state = createRunState({
      runId: 'run-resume',
      target: dir,
      sample: false,
      mutants: [makeLimitMutant({ verdict: 'killed', baselineKilled: true })],
    });
    await saveCheckpoint('run-resume', state, { baseDir });

    const options: RunOptions = {
      target: dir,
      maxMutants: 1,
      tirionCap: 1,
      resume: true,
      skipSonar: true,
      baseDir: 'runs',
      runId: 'run-resume',
    };
    const result = await runVigil(options, { NYXFALL_STRYKER_CMD: 'this-binary-does-not-exist' });
    expect(result.state.mutants).toHaveLength(1);
    expect(result.metrics.scoreAfter).toBe(1);
    expect(result.metrics.killedByBaseline).toBe(1);
  });
});
