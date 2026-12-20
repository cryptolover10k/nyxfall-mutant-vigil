import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CheckpointError,
  checkpointPath,
  createRunState,
  loadCheckpoint,
  pendingMutants,
  resumeRun,
  saveCheckpoint,
} from '../../src/core/checkpoint.js';
import { makeMutant, makeState } from './fixtures.js';

const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vigil-checkpoint-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('checkpoint save/load', () => {
  it('creates a fresh state with the schema version and a timestamp', () => {
    const state = createRunState({
      runId: 'run-new',
      target: 'src/sample',
      sample: true,
      agents: ['selene'],
      now: new Date('2025-01-01T00:00:00.000Z'),
    });
    expect(state.checkpointVersion).toBe(1);
    expect(state.startedAt).toBe('2025-01-01T00:00:00.000Z');
    expect(state.mutants).toEqual([]);
  });

  it('round-trips run state atomically', async () => {
    const baseDir = await tempDir();
    const state = makeState({
      runId: 'run-a',
      mutants: [
        makeMutant({ id: 'm-1' }),
        makeMutant({ id: 'm-2', verdict: 'killed', baselineKilled: true }),
      ],
    });

    const file = await saveCheckpoint('run-a', state, { baseDir, now: new Date('2025-02-02T03:04:05.000Z') });

    expect(file).toBe(checkpointPath('run-a', baseDir));
    expect(await readdir(join(baseDir, 'run-a'))).toEqual(['checkpoint.json']);

    const loaded = await loadCheckpoint('run-a', { baseDir });
    expect(loaded?.runId).toBe('run-a');
    expect(loaded?.mutants.map((mutant) => mutant.id)).toEqual(['m-1', 'm-2']);
    expect(loaded?.mutants[1]?.verdict).toBe('killed');
    expect(loaded?.updatedAt).toBe('2025-02-02T03:04:05.000Z');
  });

  it('round-trips the Stryker baseline and loads checkpoints that predate it', async () => {
    const baseDir = await tempDir();
    const baseline = { killed: 43, viable: 83, total: 114, score: 43 / 83 };
    await saveCheckpoint('run-baseline', makeState({ runId: 'run-baseline', baseline }), { baseDir });

    const loaded = await loadCheckpoint('run-baseline', { baseDir });
    expect(loaded?.baseline).toEqual(baseline);

    await mkdir(join(baseDir, 'run-legacy'), { recursive: true });
    const legacy = {
      checkpointVersion: 1,
      runId: 'run-legacy',
      startedAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
      target: 'src/sample',
      sample: true,
      agents: [],
      mutants: [],
      notes: [],
    };
    await writeFile(checkpointPath('run-legacy', baseDir), JSON.stringify(legacy), 'utf8');

    const legacyState = await loadCheckpoint('run-legacy', { baseDir });
    expect(legacyState?.runId).toBe('run-legacy');
    expect(legacyState?.baseline).toBeUndefined();
  });

  it('round-trips hunt progress and drops a malformed hunt instead of the run', async () => {
    const baseDir = await tempDir();
    const hunt = {
      step: 'test-written' as const,
      worktree: '/tmp/vigil-worktree',
      testFiles: ['tests/hunt/ConditionalExpression.test.ts'],
      huntOk: true,
      evidence: ['Morrigan wrote one candidate test'],
      updatedAt: '2025-02-02T03:04:05.000Z',
    };
    const state = makeState({ runId: 'run-hunt', mutants: [makeMutant({ id: 'm-hunt', hunt })] });
    await saveCheckpoint('run-hunt', state, { baseDir });

    const loaded = await loadCheckpoint('run-hunt', { baseDir });
    expect(loaded?.mutants[0]?.hunt).toEqual(hunt);

    await mkdir(join(baseDir, 'run-bad-hunt'), { recursive: true });
    const malformed = {
      checkpointVersion: 1,
      runId: 'run-bad-hunt',
      startedAt: '',
      updatedAt: '',
      target: 'src/sample',
      sample: true,
      agents: [],
      notes: [],
      mutants: [
        {
          id: 'm-bad-hunt',
          file: 'src/sample/pricing.ts',
          mutator: 'ConditionalExpression',
          line: 10,
          column: 1,
          original: '>=',
          replacement: '>',
          verdict: 'pending',
          baselineKilled: false,
          attempts: 1,
          discoveredAt: '',
          updatedAt: '',
          hunt: { step: 'half-hunted', updatedAt: '' },
        },
      ],
    };
    await writeFile(checkpointPath('run-bad-hunt', baseDir), JSON.stringify(malformed), 'utf8');

    const recovered = await loadCheckpoint('run-bad-hunt', { baseDir });
    expect(recovered?.mutants[0]?.id).toBe('m-bad-hunt');
    expect(recovered?.mutants[0]?.attempts).toBe(1);
    expect(recovered?.mutants[0]?.hunt).toBeUndefined();
  });

  it('returns null for a run that was never checkpointed', async () => {
    const baseDir = await tempDir();
    await expect(loadCheckpoint('missing-run', { baseDir })).resolves.toBeNull();
  });

  it('refuses an unsafe run id', async () => {
    await expect(loadCheckpoint('../escape')).rejects.toBeInstanceOf(CheckpointError);
  });

  it('refuses a checkpoint whose run id does not match', async () => {
    const baseDir = await tempDir();
    await expect(saveCheckpoint('run-a', makeState({ runId: 'run-b' }), { baseDir })).rejects.toBeInstanceOf(
      CheckpointError,
    );
  });

  it('reports corrupt JSON instead of silently starting over', async () => {
    const baseDir = await tempDir();
    await mkdir(join(baseDir, 'run-b'), { recursive: true });
    await writeFile(checkpointPath('run-b', baseDir), '{not json', 'utf8');
    await expect(loadCheckpoint('run-b', { baseDir })).rejects.toBeInstanceOf(CheckpointError);
  });
});

describe('checkpoint resume', () => {
  it('skips finished mutants and queues only new ones', () => {
    const finished = makeMutant({ id: 'm-killed', verdict: 'killed', baselineKilled: true });
    const quarantined = makeMutant({ id: 'm-equivalent', verdict: 'quarantined', reason: 'no-op replacement' });
    const open = makeMutant({ id: 'm-open' });
    const state = makeState({ mutants: [finished, quarantined, open] });

    const result = resumeRun(
      state,
      [finished, quarantined, open, makeMutant({ id: 'm-open' }), makeMutant({ id: 'm-new' })],
      new Date('2025-03-03T00:00:00.000Z'),
    );

    expect(result.skipped).toEqual(['m-killed', 'm-equivalent']);
    expect(result.added.map((mutant) => mutant.id)).toEqual(['m-new']);
    expect(result.state.mutants.map((mutant) => mutant.id)).toEqual(['m-killed', 'm-equivalent', 'm-open', 'm-new']);
    expect(pendingMutants(result.state).map((mutant) => mutant.id)).toEqual(['m-open', 'm-new']);
    expect(result.state.updatedAt).toBe('2025-03-03T00:00:00.000Z');
  });

  it('leaves the checkpoint untouched when everything is already known', () => {
    const state = makeState({ mutants: [makeMutant({ id: 'm-1', verdict: 'killed', baselineKilled: true })] });
    const result = resumeRun(state, [makeMutant({ id: 'm-1', verdict: 'killed', baselineKilled: true })]);
    expect(result.state).toBe(state);
    expect(result.added).toEqual([]);
    expect(result.skipped).toEqual(['m-1']);
  });

  it('does not repeat finished work across save/load cycles', async () => {
    const baseDir = await tempDir();
    const state = makeState({ runId: 'run-c', mutants: [makeMutant({ id: 'm-done', verdict: 'killed', baselineKilled: true })] });
    await saveCheckpoint('run-c', state, { baseDir });
    const loaded = await loadCheckpoint('run-c', { baseDir });
    expect(loaded).not.toBeNull();
    if (!loaded) throw new Error('checkpoint was not written');

    const resumed = resumeRun(loaded, [
      makeMutant({ id: 'm-done', verdict: 'killed', baselineKilled: true }),
      makeMutant({ id: 'm-next' }),
    ]);

    expect(resumed.skipped).toEqual(['m-done']);
    expect(resumed.state.mutants.map((mutant) => mutant.id)).toEqual(['m-done', 'm-next']);
  });
});
