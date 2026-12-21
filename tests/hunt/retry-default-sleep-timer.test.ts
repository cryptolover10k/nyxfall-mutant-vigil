import { afterEach, describe, expect, it, vi } from 'vitest';
import { retry } from '../../src/sample/retry.js';

// Hunt for the ArrowFunction mutant on the default sleep in retry:
// `(resolve) => setTimeout(resolve, ms)` becomes `() => undefined`.
// The default sleep must resolve only once its timer fires; a no-op would let the
// retry loop continue immediately, without any delay at all.

describe('retry default sleep', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('defers the next attempt until the backoff timer fires', async () => {
    vi.useFakeTimers();

    let calls = 0;
    const operation = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error('socket hang up');
      return 'ok';
    });

    const pending = Symbol('pending');
    let settled: unknown = pending;

    const result = retry(operation, { attempts: 2, baseDelayMs: 200 }).then((value) => {
      settled = value;
      return value;
    });

    // Let the first attempt reject and the loop reach the default sleep.
    await vi.advanceTimersByTimeAsync(0);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(settled).toBe(pending);

    // Inside the 200ms backoff window the default sleep must not have resolved yet.
    await vi.advanceTimersByTimeAsync(199);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(settled).toBe(pending);

    // The timer has now fired, so the retried attempt runs and the promise settles.
    // (Also flushed well past the delay so a sleep that never resolves is caught
    // by these assertions rather than by the test timeout.)
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(operation).toHaveBeenCalledTimes(2);
    expect(settled).toBe('ok');
    await expect(result).resolves.toBe('ok');
  });
});
