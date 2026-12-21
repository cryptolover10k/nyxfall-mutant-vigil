import { describe, expect, it } from 'vitest';
import { isTransient, retry } from '../../src/sample/retry.js';

// Hunt for the BooleanLiteral mutant on the non-Error branch of isTransient
// (`if (!(error instanceof Error)) return true;`): a thrown value that is not an
// Error must be treated as transient and therefore retried.

describe('isTransient non-Error values', () => {
  it('treats a thrown string as transient', () => {
    expect(isTransient('provider rejected the request')).toBe(true);
  });

  it('treats thrown plain objects, including fatal-looking ones, as transient', () => {
    expect(isTransient({ code: 'ECONNRESET' })).toBe(true);
    expect(isTransient({ message: 'fatal: transport closed' })).toBe(true);
  });
});

describe('retry with non-Error rejections', () => {
  it('retries an operation that rejects with a non-Error value until it succeeds', async () => {
    const sleeps: number[] = [];
    let calls = 0;

    const value = await retry(
      async (attempt) => {
        calls += 1;
        if (attempt < 2) throw { code: 'EAGAIN', detail: 'not an Error instance' };
        return `ok after ${attempt}`;
      },
      { sleep: async (ms) => void sleeps.push(ms) },
    );

    expect(value).toBe('ok after 2');
    expect(calls).toBe(3);
    expect(sleeps).toEqual([200, 400]);
  });
});
