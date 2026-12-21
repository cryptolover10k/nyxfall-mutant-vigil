import { describe, expect, it } from 'vitest';
import { BASE_DELAY_MS, backoffMs, retry } from '../../src/sample/retry.js';

// Hunt for the ArithmeticOperator mutant on `baseDelayMs * 2 ** attempt` in
// backoffMs. The backoff must grow by doubling the base delay per attempt; the
// mutant divides instead, so any attempt past zero yields a shorter wait.

describe('backoff exponential growth', () => {
  it('multiplies the base delay by two per attempt', () => {
    expect(backoffMs(1, BASE_DELAY_MS, 2000)).toBe(2 * BASE_DELAY_MS);
    expect(backoffMs(2, BASE_DELAY_MS, 5000)).toBe(4 * BASE_DELAY_MS);
    expect(backoffMs(3, 100, 10_000)).toBe(800);
  });

  it('waits for a growing delay between retries', async () => {
    const slept: number[] = [];
    await expect(
      retry(
        async () => {
          throw new Error('temporary failure');
        },
        {
          attempts: 3,
          baseDelayMs: 100,
          maxDelayMs: 10_000,
          sleep: async (ms) => {
            slept.push(ms);
          },
        },
      ),
    ).rejects.toThrow('temporary failure');

    expect(slept).toEqual([100, 200]);
  });
});
