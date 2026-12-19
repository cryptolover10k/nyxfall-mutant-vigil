/**
 * SAMPLE TARGET — small retry helper with exponential backoff. Under-tested on
 * purpose: the attempt ceiling, the fatal-error path and the delay cap are untested.
 */

export const MAX_ATTEMPTS = 3;
export const BASE_DELAY_MS = 200;
export const MAX_DELAY_MS = 2000;

export interface RetryOptions {
  readonly attempts?: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly isRetryable?: (error: unknown) => boolean;
}

export function isTransient(error: unknown): boolean {
  if (!(error instanceof Error)) return true;
  return !/fatal/i.test(error.message);
}

export function shouldRetry(attempt: number, error: unknown, maxAttempts: number = MAX_ATTEMPTS): boolean {
  if (attempt >= maxAttempts) return false;
  return isTransient(error);
}

export function backoffMs(attempt: number, baseDelayMs: number = BASE_DELAY_MS, maxDelayMs: number = MAX_DELAY_MS): number {
  const delay = baseDelayMs * 2 ** attempt;
  return Math.min(delay, maxDelayMs);
}

export async function retry<T>(operation: (attempt: number) => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const maxAttempts = options.attempts ?? MAX_ATTEMPTS;
  const baseDelay = options.baseDelayMs ?? BASE_DELAY_MS;
  const delayCap = options.maxDelayMs ?? MAX_DELAY_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const inspect = options.isRetryable ?? isTransient;

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (!inspect(error) || !shouldRetry(attempt + 1, error, maxAttempts)) break;
      await sleep(backoffMs(attempt, baseDelay, delayCap));
    }
  }
  throw lastError;
}
