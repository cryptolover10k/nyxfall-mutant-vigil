import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runVigil, type RunOptions } from '../../src/cli/vigil.js';
import { loadCheckpoint } from '../../src/core/checkpoint.js';
import { readRunLog } from '../../src/core/runlog.js';
import { LIMIT_SOURCE } from './fixtures.js';
import { createTempRepo, writeNodeScript } from '../support/temp-repo.js';

/**
 * The pull-the-plug contract, in process: a run that stops after one decision must resume from
 * its checkpoint without re-hunting the mutant it already decided. `scripts/pull-the-plug.sh`
 * proves the same thing with a real `kill -9`; this test keeps the assertion in CI.
 */

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const STRYKER_STUB = [
  "import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';",
  "const calls = process.env.NYXFALL_STRYKER_CALLS;",
  "if (calls) appendFileSync(calls, 'stryker\\n');",
  "const source = readFileSync('src/sample/limit.ts', 'utf8');",
  "const mutant = (mutatorName, replacement) => ({",
  '  mutatorName,',
  '  replacement,',
  "  status: 'Survived',",
  '  location: { start: { line: 2, column: 7 }, end: { line: 2, column: 18 } },',
  '});',
  'const report = {',
  '  projectRoot: process.cwd(),',
  '  files: {',
  "    'src/sample/limit.ts': {",
  "      language: 'typescript',",
  '      source,',
  '      mutants: [',
  "        mutant('ConditionalExpression', 'false'),",
  "        mutant('EqualityOperator', 'value < 10'),",
  "        mutant('ArithmeticOperator', 'value > 10'),",
  '      ],',
  '    },',
  '  },',
  '};',
  "mkdirSync('reports/mutation', { recursive: true });",
  "writeFileSync('reports/mutation/mutation.json', JSON.stringify(report));",
  "console.log('stub stryker wrote three surviving mutants');",
].join('\n');

const TIRION_STUB = [
  "import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';",
  'const calls = process.env.NYXFALL_CALLS;',
  "const mutantId = process.env.NYXFALL_MUTANT_ID ?? 'unknown';",
  "mkdirSync('tests/hunt', { recursive: true });",
  "writeFileSync('tests/hunt/pull-plug.test.ts', \"import { limit } from '../../src/sample/limit.js';\\nexport const observed = limit(10);\\n\");",
  "if (calls) appendFileSync(calls, mutantId + '\\n');",
  "console.log('stub tirion wrote one test for ' + mutantId);",
].join('\n');

const VITEST_STUB = [
  "import { readFileSync } from 'node:fs';",
  "const source = readFileSync('src/sample/limit.ts', 'utf8');",
  "if (!source.includes('value >= 10')) { console.error('the mutation is still in place'); process.exit(1); }",
  "console.log('suite green');",
].join('\n');

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('pull the plug', () => {
  it('resumes a killed run without re-hunting the mutant it had already decided', async () => {
    const dir = await createTempRepo({ 'src/sample/limit.ts': LIMIT_SOURCE });
    tempDirs.push(dir);
    const calls = join(dir, 'tirion-calls.txt');
    const strykerCalls = join(dir, 'stryker-calls.txt');
    const env = {
      NYXFALL_STRYKER_CMD: await writeNodeScript(dir, 'stub-stryker.mjs', STRYKER_STUB),
      NYXFALL_TIRION_CMD: await writeNodeScript(dir, 'stub-tirion.mjs', TIRION_STUB),
      NYXFALL_VITEST_CMD: await writeNodeScript(dir, 'stub-vitest.mjs', VITEST_STUB),
      NYXFALL_CALLS: calls,
      NYXFALL_STRYKER_CALLS: strykerCalls,
    };
    const base: RunOptions = {
      target: dir,
      maxMutants: 1,
      tirionCap: 5,
      resume: false,
      skipSonar: true,
      baseDir: 'runs',
      runId: 'run-crash-proof',
    };

    // First process: discovers three mutants, decides one, then "dies" (the script kills it -9).
    const before = await runVigil(base, env);
    const decided = before.state.mutants.filter((mutant) => mutant.verdict === 'killed');
    expect(before.state.mutants).toHaveLength(3);
    expect(decided).toHaveLength(1);
    const decidedId = decided[0]?.id ?? '';
    expect(decidedId).not.toBe('');
    expect(decided[0]?.attempts).toBe(1);
    expect(before.state.mutants.filter((mutant) => mutant.verdict === 'pending')).toHaveLength(2);

    // Resume in the same process shape the CLI uses: same run id, same checkpoint, --resume.
    const after = await runVigil({ ...base, maxMutants: 3, resume: true }, env);

    expect(after.state.mutants).toHaveLength(3);
    expect(after.state.mutants.every((mutant) => mutant.verdict === 'killed')).toBe(true);
    expect(after.state.mutants.find((mutant) => mutant.id === decidedId)?.attempts).toBe(1);

    const events = await readRunLog('run-crash-proof', { baseDir: join(dir, 'runs') });
    const forDecided = events.filter((event) => event.mutantId === decidedId);
    expect(forDecided.map((event) => event.type)).toEqual(['mutant.hunting', 'mutant.killed']);
    expect(forDecided.filter((event) => event.type === 'mutant.killed')).toHaveLength(1);

    const checkpoint = await readFile(join(dir, 'runs', 'run-crash-proof', 'checkpoint.json'), 'utf8');
    expect(occurrences(checkpoint, decidedId)).toBe(1);
    const loaded = await loadCheckpoint('run-crash-proof', { baseDir: join(dir, 'runs') });
    expect(loaded?.mutants.filter((mutant) => mutant.id === decidedId)).toHaveLength(1);

    const tirionCalls = (await readFile(calls, 'utf8')).trim().split('\n');
    expect(tirionCalls.filter((id) => id === decidedId)).toHaveLength(1);
    expect(tirionCalls).toHaveLength(3);
    expect((await readFile(strykerCalls, 'utf8')).trim().split('\n')).toHaveLength(1);

    expect(events.at(-1)?.type).toBe('report.written');
    expect(events.some((event) => event.type === 'run.finished')).toBe(true);
    expect(after.reportPath).toContain(join('runs', 'run-crash-proof', 'report.md'));
    expect(await readFile(after.reportPath, 'utf8')).toContain('| killed | 3 |');
    expect(await readFile(after.latestPath, 'utf8')).toContain('"runId": "run-crash-proof"');
  }, 60_000);
});
