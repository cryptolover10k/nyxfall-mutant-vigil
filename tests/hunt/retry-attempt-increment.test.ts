import { describe, expect, it } from 'vitest';
import { retry } from '../../src/sample/retry.js';

// Hunt for the ArithmeticOperator mutant on `attempt + 1` in the shouldRetry(...)
// call inside retry: the retry budget must be derived from the zero-based attempt
// that just failed plus one, so the final attempt consumes the remaining budget
// and no extra backoff sleep happens after it.

describe('retry attempt budget accounting', () => {
  it('stops sleeping once the final attempt has consumed the budget', async () => {
    const delays: number[] = [];
    let calls = 0;
    const failure = new Error('socket hang up');

    await expect(
      retry(
        async () => {
          calls += 1;
          throw failure;
        },
        {
          attempts: 3,
          baseDelayMs: 10,
          maxDelayMs: 10_000,
          sleep: async (ms) => {
            delays.push(ms);
          },
        },
      ),
    ).rejects.toBe(failure);

    expect(calls).toBe(3);
    expect(delays).toEqual([10, 20]);
  });

  it('does not sleep after a single-attempt budget is exhausted', async () => {
    const delays: number[] = [];
    let calls = 0;
    const failure = new Error('service unavailable');

    await expect(
      retry(
        async () => {
          calls += 1;
          throw failure;
        },
        {
          attempts: 1,
          baseDelayMs: 10,
          maxDelayMs: 10_000,
          sleep: async (ms) => {
            delays.push(ms);
          },
        },
      ),
    ).rejects.toBe(failure);

    expect(calls).toBe(1);
    expect(delays).toEqual([]);
  });
});
