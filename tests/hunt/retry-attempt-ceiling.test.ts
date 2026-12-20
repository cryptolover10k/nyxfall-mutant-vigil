import { describe, expect, it } from 'vitest';
import { MAX_ATTEMPTS, shouldRetry } from '../../src/sample/retry.js';

// Hunt for the EqualityOperator mutant on `attempt >= maxAttempts` in
// shouldRetry: the ceiling attempt must be refused, not merely attempts past it.

describe('shouldRetry attempt ceiling', () => {
  it('refuses to retry once the attempt count reaches the ceiling', () => {
    const transient = new Error('socket hang up');
    expect(shouldRetry(3, transient, 3)).toBe(false);
  });

  it('refuses to retry at the default ceiling too, while allowing earlier attempts', () => {
    const transient = new Error('temporary failure');
    expect(shouldRetry(MAX_ATTEMPTS, transient)).toBe(false);
    expect(shouldRetry(MAX_ATTEMPTS - 1, transient)).toBe(true);
  });
});
