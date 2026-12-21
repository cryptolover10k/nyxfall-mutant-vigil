import { describe, expect, it } from 'vitest';
import { retry } from '../../src/sample/retry.js';

// Hunt for the EqualityOperator mutant on `attempt < maxAttempts` in the retry
// loop: with zero permitted attempts the loop body must never run. The strictly
// less-than bound stops before the first iteration, while `attempt <= maxAttempts`
// would let attempt 0 through and invoke the operation once.

describe('retry attempt loop bound', () => {
  it('never invokes the operation when zero attempts are permitted', async () => {
    let calls = 0;
    let outcome: unknown = 'loop-body-ran';

    try {
      const value = await retry(
        async () => {
          calls += 1;
          return 'ok';
        },
        { attempts: 0, sleep: async () => {} },
      );
      outcome = value;
    } catch (error) {
      outcome = error;
    }

    expect(calls).toBe(0);
    // The original loop skips the body entirely and rethrows the untouched
    // lastError (undefined), never reaching the operation.
    expect(outcome).toBeUndefined();
  });

  it('rethrows the untouched lastError without consulting the operation', async () => {
    let calls = 0;

    await expect(
      retry(
        async () => {
          calls += 1;
          throw new Error('temporary failure');
        },
        { attempts: 0, sleep: async () => {} },
      ),
    ).rejects.toBeUndefined();

    expect(calls).toBe(0);
  });
});
