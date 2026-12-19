import { describe, expect, it } from 'vitest';
import {
  detectEquivalentMutant,
  isSensitivePath,
  nextSchedulable,
  rankMutants,
  scoreMutant,
} from '../../src/core/queue.js';
import { makeMutant } from './fixtures.js';

describe('queue ranking', () => {
  it('puts permission/auth mutants ahead of ordinary ones', () => {
    const mutants = [
      makeMutant({ id: 'pricing-arithmetic', file: 'src/sample/pricing.ts', mutator: 'ArithmeticOperator', line: 20 }),
      makeMutant({ id: 'pricing-equality', file: 'src/sample/pricing.ts', mutator: 'EqualityOperator', line: 5 }),
      makeMutant({ id: 'auth-session-equality', file: 'src/core/auth/session.ts', mutator: 'EqualityOperator', line: 3 }),
      makeMutant({
        id: 'permissions-conditional',
        file: 'src/sample/permissions.ts',
        mutator: 'ConditionalExpression',
        line: 9,
      }),
    ];

    const ranked = rankMutants(mutants);

    expect(ranked.map((mutant) => mutant.id)).toEqual([
      'permissions-conditional',
      'auth-session-equality',
      'pricing-equality',
      'pricing-arithmetic',
    ]);
    expect(ranked[0]?.rankReason).toContain('sensitive path');
    expect(nextSchedulable(ranked)?.id).toBe('permissions-conditional');
  });

  it('breaks score ties by file then line so order is deterministic', () => {
    const mutants = [
      makeMutant({ id: 'b', file: 'src/b.ts', line: 2 }),
      makeMutant({ id: 'a', file: 'src/a.ts', line: 9 }),
      makeMutant({ id: 'c', file: 'src/a.ts', line: 4 }),
    ];
    expect(rankMutants(mutants).map((mutant) => mutant.id)).toEqual(['c', 'a', 'b']);
  });

  it('deduplicates ids without mutating the input', () => {
    const mutants = [makeMutant({ id: 'm-1' }), makeMutant({ id: 'm-1' })];
    const snapshot = JSON.stringify(mutants);
    expect(rankMutants(mutants)).toHaveLength(1);
    expect(JSON.stringify(mutants)).toBe(snapshot);
  });

  it('scores sensitive paths above every non-sensitive mutator', () => {
    expect(isSensitivePath('src/core/auth/session.ts')).toBe(true);
    expect(isSensitivePath('src/sample/permissions.ts')).toBe(true);
    expect(isSensitivePath('src/sample/pricing.ts')).toBe(false);

    const sensitive = makeMutant({ file: 'src/core/auth/session.ts', mutator: 'ArithmeticOperator' });
    const plain = makeMutant({ file: 'src/sample/pricing.ts', mutator: 'ConditionalExpression' });
    expect(scoreMutant(sensitive)).toBeGreaterThan(scoreMutant(plain));
  });
});

describe('equivalent-mutant quarantine', () => {
  it('quarantines an annotated source line with a reason', () => {
    const decision = detectEquivalentMutant(makeMutant({ sourceLine: 'if (total >= 100) return 1; // vigil:equivalent' }));
    expect(decision.quarantined).toBe(true);
    expect(decision.reason).toContain('vigil:equivalent');
  });

  it('quarantines a no-op replacement', () => {
    const decision = detectEquivalentMutant(makeMutant({ original: '>=', replacement: '>=' }));
    expect(decision.quarantined).toBe(true);
    expect(decision.reason).toContain('identical');
  });

  it('quarantines block-statement removal', () => {
    const decision = detectEquivalentMutant(makeMutant({ mutator: 'BlockStatement' }));
    expect(decision.quarantined).toBe(true);
    expect(decision.reason).toContain('BlockStatement');
  });

  it('keeps a real boundary mutant schedulable', () => {
    expect(detectEquivalentMutant(makeMutant({ original: '>=', replacement: '>' })).quarantined).toBe(false);
  });

  it('ranks quarantined mutants behind open work and never schedules them', () => {
    const ranked = rankMutants([
      makeMutant({ id: 'quarantined-1', sourceLine: 'if (x) return 1; // vigil:equivalent' }),
      makeMutant({ id: 'open-1', mutator: 'ArithmeticOperator' }),
      makeMutant({ id: 'finished-1', verdict: 'killed', baselineKilled: true }),
    ]);

    expect(ranked.map((mutant) => mutant.id)).toEqual(['open-1', 'quarantined-1', 'finished-1']);
    expect(ranked.find((mutant) => mutant.id === 'quarantined-1')?.quarantined).toBe(true);
    expect(nextSchedulable(ranked)?.id).toBe('open-1');
  });
});
