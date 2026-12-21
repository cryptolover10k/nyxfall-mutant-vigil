import { describe, expect, it } from 'vitest';
import { retry } from '../../src/sample/retry.js';

// Hunt for the ConditionalExpression mutant on
// `!inspect(error) || !shouldRetry(attempt + 1, error, maxAttempts)` in retry:
// an error the caller deems non-retryable must abort the loop on the first
// failure instead of burning the rest of the attempt budget with backoff sleeps.

describe('retry fatal-error exit', () => {
  it('stops after the first non-retryable error instead of exhausting attempts', async () => {
    const attempts: number[] = [];
    const sleeps: number[] = [];
    const failure = new Error('fatal: unrecoverable');

    await expect(
      retry(
        async (attempt) => {
          attempts.push(attempt);
          throw failure;
        },
        {
          sleep: async (ms) => {
            sleeps.push(ms);
          },
        },
      ),
    ).rejects.toThrow('fatal: unrecoverable');

    expect(attempts).toEqual([0]);
    expect(sleeps).toEqual([]);
  });

  it('stops when a custom isRetryable rejects the error', async () => {
    const transient = new Error('socket hang up');
    const attempts: number[] = [];
    const sleeps: number[] = [];

    await expect(
      retry(
        async (attempt) => {
          attempts.push(attempt);
          throw transient;
        },
        {
          isRetryable: () => false,
          sleep: async (ms) => {
            sleeps.push(ms);
          },
        },
      ),
    ).rejects.toThrow('socket hang up');

    expect(attempts).toEqual([0]);
    expect(sleeps).toEqual([]);
  });
});
