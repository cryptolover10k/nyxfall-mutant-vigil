import { afterEach, describe, expect, it, vi } from 'vitest';
import { retry } from '../../src/sample/retry.js';

// Hunt for the ArrowFunction mutant that replaces retry's built-in sleep with
// `() => undefined`: when the caller supplies no `sleep`, a retry must actually
// wait out the backoff delay on a real timer before the next attempt runs.

describe('retry default sleep', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('waits out the backoff delay on a timer when no sleep option is supplied', async () => {
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const startedAt = performance.now();
    let calls = 0;
    let secondAttemptAt = -1;

    const value = await retry(
      async () => {
        calls += 1;
        if (calls === 1) throw new Error('socket hang up');
        if (secondAttemptAt < 0) secondAttemptAt = performance.now() - startedAt;
        return 'ok';
      },
      { attempts: 2, baseDelayMs: 40 },
    );

    const elapsed = performance.now() - startedAt;

    expect(value).toBe('ok');
    expect(calls).toBe(2);
    // The retry cannot happen before roughly one 40ms backoff period has passed.
    expect(secondAttemptAt).toBeGreaterThanOrEqual(30);
    expect(elapsed).toBeGreaterThanOrEqual(30);
    // The default sleep must schedule a real timer at the backoff delay.
    expect(timer.mock.calls.some(([, ms]) => ms === 40)).toBe(true);
    expect(timer.mock.calls.some(([handler]) => typeof handler === 'function')).toBe(true);
  });
});
