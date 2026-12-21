import { describe, expect, it, vi } from 'vitest';
import { retry } from '../../src/sample/retry.js';

// Hunt for the AssignmentOperator mutant on `attempt += 1` in the retry loop
// (src/sample/retry.ts:41): the loop index must climb towards the attempt
// ceiling. With `attempt -= 1` the index walks away from the ceiling, so a
// retryable failure retries forever. The operation below turns fatal after a
// fixed number of calls so the mutant terminates (and fails the assertions)
// instead of hanging the runner.

describe('retry loop attempt counter', () => {
  it('increments the attempt index, retrying exactly up to the ceiling', async () => {
    const attempts: number[] = [];
    const sleep = vi.fn(async () => {});
    const transient = new Error('socket hang up');

    const operation = async (attempt: number): Promise<never> => {
      attempts.push(attempt);
      if (attempts.length > 20) {
        throw new Error('fatal: attempt counter is not climbing');
      }
      throw transient;
    };

    await expect(retry(operation, { attempts: 2, sleep })).rejects.toBe(transient);

    expect(attempts).toEqual([0, 1]);
    expect(sleep).toHaveBeenCalledTimes(1);
  });
});
