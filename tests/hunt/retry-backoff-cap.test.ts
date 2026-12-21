import { describe, expect, it } from 'vitest';
import { backoffMs, retry } from '../../src/sample/retry.js';

// Hunt for the MethodExpression mutant on `Math.min(delay, maxDelayMs)` in
// backoffMs: the exponential delay must be clamped DOWN to the cap, never raised
// up to it. Under `Math.max` an uncapped delay would come back as the cap and a
// capped delay would come back as the raw exponential value.

describe('backoffMs delay cap', () => {
  it('returns the raw exponential delay while it stays below the cap', () => {
    expect(backoffMs(0, 200, 2000)).toBe(200);
    expect(backoffMs(1, 200, 2000)).toBe(400);
  });

  it('clamps the delay down to the cap once the exponential delay exceeds it', () => {
    expect(backoffMs(4, 200, 2000)).toBe(2000);
    expect(backoffMs(5, 500, 1200)).toBe(1200);
  });

  it('uses the clamped delay for the sleep between retried attempts', async () => {
    const delays: number[] = [];
    let calls = 0;

    await expect(
      retry(
        async () => {
          calls += 1;
          throw new Error('flaky');
        },
        {
          attempts: 4,
          baseDelayMs: 200,
          maxDelayMs: 500,
          sleep: async (ms: number) => {
            delays.push(ms);
          },
        },
      ),
    ).rejects.toThrow('flaky');

    expect(calls).toBe(4);
    expect(delays).toEqual([200, 400, 500]);
  });
});
