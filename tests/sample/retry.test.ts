import { describe, expect, it } from 'vitest';
import { isTransient, retry } from '../../src/sample/retry.js';

// SAMPLE TARGET TESTS — intentionally weak. The attempt ceiling, the fatal-error
// path and the backoff cap are untested.

describe('sample retry (weak suite)', () => {
  it('retries a flaky operation until it succeeds', async () => {
    let calls = 0;
    const value = await retry(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error('flaky');
        return 'ok';
      },
      { sleep: async () => {} },
    );
    expect(value).toBe('ok');
    expect(calls).toBe(3);
  });

  it('treats a plain error as transient', () => {
    expect(isTransient(new Error('socket hang up'))).toBe(true);
  });
});
