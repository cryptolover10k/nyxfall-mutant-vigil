import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyMutation, extractOriginal, lineColumnToOffset, sourceLineAt } from '../../src/core/source.js';
import {
  createVitestRunner,
  decideVerdict,
  verifyCandidate,
  VERIFIER_STRIPPED_ENV_KEYS,
  type CandidateRuns,
  type TestRunSummary,
} from '../../src/core/verifier.js';
import { writeFileAt, writeNodeScript } from '../support/temp-repo.js';
import { LIMIT_SOURCE, makeLimitMutant } from './fixtures.js';

const tempDirs: string[] = [];

async function worktree(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vigil-verify-'));
  tempDirs.push(dir);
  await writeFileAt(dir, 'src/sample/limit.ts', LIMIT_SOURCE);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const pass = (): TestRunSummary => ({ code: 0, timedOut: false, stdout: '', stderr: '' });
const fail = (stderr = 'expected 3, received 0'): TestRunSummary => ({ code: 1, timedOut: false, stdout: '', stderr });

function killedRuns(): CandidateRuns {
  return { mutantRun: fail(), originalRuns: [pass(), pass(), pass()], fullSuite: pass() };
}

describe('applyMutation', () => {
  it('replaces exactly the reported span', () => {
    const applied = applyMutation(LIMIT_SOURCE, makeLimitMutant());
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const start = LIMIT_SOURCE.indexOf('value >= 10');
    expect(applied.span).toEqual({ start, end: start + 11 });
    expect(applied.content).toContain('if (false) return 3;');
    expect(applied.content).not.toContain('value >= 10');
  });

  it('refuses a source slice that drifted from the report', () => {
    const applied = applyMutation(LIMIT_SOURCE, makeLimitMutant({ original: 'value > 10' }));
    expect(applied.ok).toBe(false);
    if (applied.ok) return;
    expect(applied.reason).toContain('does not match the reported original');
  });

  it('refuses a location outside the file', () => {
    const applied = applyMutation(LIMIT_SOURCE, makeLimitMutant({ line: 99 }));
    expect(applied.ok).toBe(false);
    if (applied.ok) return;
    expect(applied.reason).toContain('does not exist');
  });

  it('refuses an empty span with no replacement', () => {
    const applied = applyMutation(LIMIT_SOURCE, makeLimitMutant({ line: 1, column: 2, endLine: 1, endColumn: 2, original: '', replacement: '' }));
    expect(applied.ok).toBe(false);
    if (applied.ok) return;
    expect(applied.reason).toContain('empty');
  });

  it('recovers originals and lines from 1-based positions', () => {
    expect(extractOriginal(LIMIT_SOURCE, { line: 2, column: 7 }, { line: 2, column: 18 })).toBe('value >= 10');
    expect(sourceLineAt(LIMIT_SOURCE, 2)).toBe('  if (value >= 10) return 3;');
    expect(sourceLineAt(LIMIT_SOURCE, 99)).toBe('');
    expect(lineColumnToOffset(LIMIT_SOURCE, 0, 1)).toBe(-1);
    expect(lineColumnToOffset(LIMIT_SOURCE, 99, 1)).toBe(-1);
  });
});

describe('decideVerdict', () => {
  it('kills only when the mutant fails, the original passes three times and the suite is green', () => {
    const outcome = decideVerdict(killedRuns());
    expect(outcome.verdict).toBe('killed');
    expect(outcome.reason).toBeUndefined();
    expect(outcome.evidence).toHaveLength(5);
    expect(outcome.evidence[0]).toBe('mutant run: exit 1');
    expect(outcome.evidence[4]).toBe('full suite: exit 0');
  });

  it('rejects tests that pass on the mutant', () => {
    const outcome = decideVerdict({ ...killedRuns(), mutantRun: pass() });
    expect(outcome.verdict).toBe('rejected');
    expect(outcome.reason).toContain('passed on the mutant');
  });

  it('rejects a mutant run that timed out', () => {
    const outcome = decideVerdict({ ...killedRuns(), mutantRun: { ...fail(), timedOut: true } });
    expect(outcome.verdict).toBe('rejected');
    expect(outcome.reason).toContain('timed out');
  });

  it('rejects flaky tests', () => {
    const outcome = decideVerdict({ ...killedRuns(), originalRuns: [pass(), fail('boom'), pass()] });
    expect(outcome.verdict).toBe('rejected');
    expect(outcome.reason).toContain('did not pass consistently');
    expect(outcome.reason).toContain('run 2/3');
  });

  it('rejects fewer than the required original runs', () => {
    const outcome = decideVerdict({ ...killedRuns(), originalRuns: [pass(), pass()] });
    expect(outcome.verdict).toBe('rejected');
    expect(outcome.reason).toContain('only 2 of 3');
  });

  it('rejects a red full suite', () => {
    const outcome = decideVerdict({ ...killedRuns(), fullSuite: fail('1 failing test') });
    expect(outcome.verdict).toBe('rejected');
    expect(outcome.reason).toContain('full suite is not green');
  });

  it('rejects a runner that could not start', () => {
    const outcome = decideVerdict({
      ...killedRuns(),
      mutantRun: { code: null, timedOut: false, stdout: '', stderr: '', error: 'spawn vitest ENOENT' },
    });
    expect(outcome.verdict).toBe('rejected');
    expect(outcome.reason).toContain('could not be executed');
  });
});

describe('createVitestRunner', () => {
  it('names the model credentials the verifier must not leak', () => {
    expect([...VERIFIER_STRIPPED_ENV_KEYS]).toEqual([
      'FORTYTWO_API_KEY',
      'OPENAI_API_KEY',
      'OMEGA_MODEL_API_KEY',
      'OMEGA_API_KEY',
      'GATEWAY_API_KEY',
    ]);
  });

  it('spawns vitest without the model credentials in the child environment', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vigil-env-'));
    tempDirs.push(dir);
    const command = await writeNodeScript(dir, 'probe-env.mjs', 'process.stdout.write(JSON.stringify(Object.keys(process.env)));');
    const runner = createVitestRunner({
      command,
      env: { FORTYTWO_API_KEY: 'leaked', OPENAI_API_KEY: 'leaked', VIGIL_KEPT: 'kept' },
    });

    const run = await runner({ cwd: dir });

    expect(run.error).toBeUndefined();
    expect(run.code).toBe(0);
    const keys = JSON.parse(run.stdout) as string[];
    for (const key of VERIFIER_STRIPPED_ENV_KEYS) expect(keys).not.toContain(key);
    expect(keys).toContain('VIGIL_KEPT');
    expect(keys).toContain('PATH');
  });

  it('strips credentials inherited from the parent process', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vigil-env-'));
    tempDirs.push(dir);
    const command = await writeNodeScript(dir, 'probe-env.mjs', 'process.stdout.write(JSON.stringify(Object.keys(process.env)));');
    const previous = process.env.FORTYTWO_API_KEY;
    process.env.FORTYTWO_API_KEY = 'inherited';
    try {
      const run = await createVitestRunner({ command })({ cwd: dir });
      expect(run.code).toBe(0);
      expect(JSON.parse(run.stdout) as string[]).not.toContain('FORTYTWO_API_KEY');
    } finally {
      if (previous === undefined) delete process.env.FORTYTWO_API_KEY;
      else process.env.FORTYTWO_API_KEY = previous;
    }
  });
});

describe('verifyCandidate', () => {
  it('kills a real candidate test and restores the source', async () => {
    const dir = await worktree();
    const calls: Array<readonly string[] | undefined> = [];
    const runner = async (input: { cwd: string; files?: readonly string[] }): Promise<TestRunSummary> => {
      calls.push(input.files);
      const text = await readFile(join(input.cwd, 'src/sample/limit.ts'), 'utf8');
      return text.includes('if (false)') ? fail() : pass();
    };

    const outcome = await verifyCandidate({
      worktree: dir,
      mutant: makeLimitMutant(),
      testFiles: ['tests/hunt/killed.test.ts'],
      runner,
    });

    expect(outcome.verdict).toBe('killed');
    expect(calls).toHaveLength(5);
    expect(await readFile(join(dir, 'src/sample/limit.ts'), 'utf8')).toBe(LIMIT_SOURCE);
  });

  it('rejects a test that passes on the mutant and restores the source', async () => {
    const dir = await worktree();
    const outcome = await verifyCandidate({
      worktree: dir,
      mutant: makeLimitMutant(),
      testFiles: ['tests/hunt/killed.test.ts'],
      runner: pass,
    });
    expect(outcome.verdict).toBe('rejected');
    expect(outcome.reason).toContain('do not kill it');
    expect(await readFile(join(dir, 'src/sample/limit.ts'), 'utf8')).toBe(LIMIT_SOURCE);
  });

  it('rejects a candidate whose source no longer matches the report', async () => {
    const dir = await worktree();
    await writeFileAt(dir, 'src/sample/limit.ts', 'export function limit(): number {\n  return 0;\n}\n');
    const outcome = await verifyCandidate({
      worktree: dir,
      mutant: makeLimitMutant(),
      testFiles: ['tests/hunt/killed.test.ts'],
      runner: pass,
    });
    expect(outcome.verdict).toBe('rejected');
    expect(outcome.reason).toContain('could not apply the mutation');
  });

  it('rejects a red full suite', async () => {
    const dir = await worktree();
    const runner = async (input: { cwd: string; files?: readonly string[] }): Promise<TestRunSummary> => {
      if (input.files === undefined) return fail('1 failing test');
      const text = await readFile(join(input.cwd, 'src/sample/limit.ts'), 'utf8');
      return text.includes('if (false)') ? fail() : pass();
    };
    const outcome = await verifyCandidate({
      worktree: dir,
      mutant: makeLimitMutant(),
      testFiles: ['tests/hunt/killed.test.ts'],
      runner,
    });
    expect(outcome.verdict).toBe('rejected');
    expect(outcome.reason).toContain('full suite is not green');
    expect(await readFile(join(dir, 'src/sample/limit.ts'), 'utf8')).toBe(LIMIT_SOURCE);
  });

  it('rejects an empty candidate list without running anything', async () => {
    const dir = await worktree();
    let called = false;
    const outcome = await verifyCandidate({
      worktree: dir,
      mutant: makeLimitMutant(),
      testFiles: [],
      runner: () => {
        called = true;
        return pass();
      },
    });
    expect(outcome.verdict).toBe('rejected');
    expect(outcome.reason).toContain('no candidate test file');
    expect(called).toBe(false);
  });
});
