import { describe, expect, it } from 'vitest';
import { retry } from '../../src/sample/retry.js';

// Hunt for the LogicalOperator mutant on
// `if (!inspect(error) || !shouldRetry(attempt + 1, error, maxAttempts)) break;`
// The guard is a disjunction: the loop must stop when EITHER the caller's
// isRetryable predicate rejects the error OR shouldRetry refuses the next
// attempt. Turning `||` into `&&` keeps retrying whenever only one side is
// false, so both single-sided cases below must stay observable.

describe('retry retryable guard', () => {
  it('stops immediately when the caller predicate rejects the error, even if shouldRetry would allow it', async () => {
    const failure = new Error('socket hang up');
    let calls = 0;
    const sleeps: number[] = [];

    await expect(
      retry(
        async () => {
          calls += 1;
          throw failure;
        },
        {
          isRetryable: () => false,
          sleep: async (ms: number) => {
            sleeps.push(ms);
          },
        },
      ),
    ).rejects.toBe(failure);

    expect(calls).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('stops on the first attempt when shouldRetry refuses a fatal error, even if the caller predicate allows it', async () => {
    const failure = new Error('fatal disk error');
    let calls = 0;
    const sleeps: number[] = [];

    await expect(
      retry(
        async () => {
          calls += 1;
          throw failure;
        },
        {
          isRetryable: () => true,
          sleep: async (ms: number) => {
            sleeps.push(ms);
          },
        },
      ),
    ).rejects.toBe(failure);

    expect(calls).toBe(1);
    expect(sleeps).toEqual([]);
  });
});
