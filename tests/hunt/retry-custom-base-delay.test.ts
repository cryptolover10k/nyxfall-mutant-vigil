import { describe, expect, it } from 'vitest';
import { BASE_DELAY_MS, retry } from '../../src/sample/retry.js';

// Hunt for the LogicalOperator mutant on `options.baseDelayMs ?? BASE_DELAY_MS` in
// retry: a caller-supplied positive base delay must be used as the delay seed. The
// `&&` replacement collapses that expression to BASE_DELAY_MS, so the observed
// delays become the default 200/400 instead of the caller's 50/100.

describe('retry custom base delay', () => {
  it('seeds the backoff from the caller base delay, not the module default', async () => {
    const delays: number[] = [];
    let calls = 0;

    const value = await retry(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error('flaky');
        return 'ok';
      },
      {
        attempts: 4,
        baseDelayMs: 50,
        sleep: async (ms: number) => {
          delays.push(ms);
        },
      },
    );

    expect(value).toBe('ok');
    expect(calls).toBe(3);
    expect(delays).toEqual([50, 100]);
    expect(delays[0]).not.toBe(BASE_DELAY_MS);
  });
});
