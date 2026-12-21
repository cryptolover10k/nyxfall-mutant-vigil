import { describe, expect, it } from 'vitest';
import { retry } from '../../src/sample/retry.js';

// Hunt for the LogicalOperator mutant on `options.maxDelayMs ?? MAX_DELAY_MS` in
// retry(): the caller-supplied cap must win over the module default. Under the
// `&&` replacement a truthy cap is dropped (becoming undefined), so backoffMs
// falls back to MAX_DELAY_MS and overdue delays are no longer clamped.

describe('retry maxDelayMs option', () => {
  it('clamps backoff delays to the caller-supplied cap', async () => {
    const delays: number[] = [];
    const failure = new Error('temporary outage');

    const run = retry(
      async () => {
        throw failure;
      },
      {
        attempts: 4,
        baseDelayMs: 200,
        maxDelayMs: 500,
        sleep: async (ms: number) => {
          delays.push(ms);
        },
      },
    );

    await expect(run).rejects.toBe(failure);
    // Uncapped backoff is 200, 400, 800; the 500ms cap must hold the third wait.
    expect(delays).toEqual([200, 400, 500]);
  });
});
