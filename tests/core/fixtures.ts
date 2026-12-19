import type { Mutant, RunState } from '../../src/core/types.js';

const EPOCH = '2025-01-01T00:00:00.000Z';

export function makeMutant(overrides: Partial<Mutant> = {}): Mutant {
  return {
    id: overrides.id ?? 'mutant-1',
    file: 'src/sample/pricing.ts',
    mutator: 'ConditionalExpression',
    line: 10,
    column: 1,
    original: '>=',
    replacement: '>',
    verdict: 'pending',
    baselineKilled: false,
    attempts: 0,
    discoveredAt: EPOCH,
    updatedAt: EPOCH,
    ...overrides,
  };
}

export function makeState(overrides: Partial<RunState> = {}): RunState {
  return {
    checkpointVersion: 1,
    runId: 'run-test',
    startedAt: EPOCH,
    updatedAt: EPOCH,
    target: 'src/sample',
    sample: true,
    agents: ['nyx', 'hecate', 'morrigan', 'charon', 'selene'],
    mutants: [],
    notes: [],
    ...overrides,
  };
}

/** Source of the tiny sample file used by the worktree (Morrigan/Charon) tests. */
export const LIMIT_SOURCE = [
  'export function limit(value: number): number {',
  '  if (value >= 10) return 3;',
  '  return 0;',
  '}',
  '',
].join('\n');

/** A Survived ConditionalExpression mutant on LIMIT_SOURCE that Charon can apply. */
export function makeLimitMutant(overrides: Partial<Mutant> = {}): Mutant {
  return makeMutant({
    id: 'src/sample/limit.ts:2:7:ConditionalExpression',
    file: 'src/sample/limit.ts',
    mutator: 'ConditionalExpression',
    line: 2,
    column: 7,
    original: 'value >= 10',
    replacement: 'false',
    sourceLine: '  if (value >= 10) return 3;',
    endLine: 2,
    endColumn: 18,
    ...overrides,
  });
}
