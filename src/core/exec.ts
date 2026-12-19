/**
 * Small process helpers shared by Stryker (Nyx), Tirion (Morrigan) and vitest (Charon).
 *
 * Every call captures stdout/stderr tail-only (a full mutation run is noisy), reports
 * its own timeout instead of throwing, and never inherits stdin so an agent that asks
 * a question cannot hang an overnight run.
 */

import { spawn, spawnSync } from 'node:child_process';

export const DEFAULT_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_CAPTURE_CHARS = 20_000;

export interface CommandOptions {
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly env?: NodeJS.ProcessEnv;
  /** Variables removed from the child environment even when the parent process sets them. */
  readonly unsetEnv?: readonly string[];
  readonly maxCaptureChars?: number;
}

export interface CommandResult {
  readonly command: string;
  readonly args: readonly string[];
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly spawnError?: string;
  readonly durationMs: number;
}

export type CommandExecutor = (
  command: string,
  args: readonly string[],
  options?: CommandOptions,
) => Promise<CommandResult>;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Splits a configured command line such as `npx stryker run` into program and arguments. */
export function splitCommand(command: string): string[] {
  return command
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
}

/** Keeps the tail of captured output, which is where failures and summaries live. */
export function keepTail(text: string, maxChars: number = DEFAULT_MAX_CAPTURE_CHARS): string {
  return text.length <= maxChars ? text : text.slice(text.length - maxChars);
}

/** Keeps the last `maxLines` lines of captured output, for logs and prompts. */
export function tailLines(text: string, maxLines = 40, maxChars: number = DEFAULT_MAX_CAPTURE_CHARS): string {
  const lines = text.split('\n').filter((line) => line.trim().length > 0);
  return keepTail(lines.slice(-maxLines).join('\n'), maxChars);
}

function mergedEnv(env: NodeJS.ProcessEnv | undefined, unset: readonly string[] | undefined): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...process.env, ...env };
  for (const key of unset ?? []) delete merged[key];
  return merged;
}

export async function runCommand(
  command: string,
  args: readonly string[],
  options: CommandOptions = {},
): Promise<CommandResult> {
  const startedAt = Date.now();
  const maxChars = options.maxCaptureChars ?? DEFAULT_MAX_CAPTURE_CHARS;
  return await new Promise<CommandResult>((resolve) => {
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    let timedOut = false;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (code: number | null, signal: NodeJS.Signals | null, spawnError?: string): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({
        command,
        args,
        code,
        signal,
        stdout: keepTail(stdoutChunks.join(''), maxChars),
        stderr: keepTail(stderrChunks.join(''), maxChars),
        timedOut,
        durationMs: Date.now() - startedAt,
        ...(spawnError ? { spawnError } : {}),
      });
    };

    let child;
    try {
      child = spawn(command, [...args], {
        cwd: options.cwd,
        env: mergedEnv(options.env, options.unsetEnv),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish(null, null, errorMessage(error));
      return;
    }

    const timeoutMs = options.timeoutMs ?? 0;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);
    }

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdoutChunks.push(chunk);
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrChunks.push(chunk);
    });
    child.on('error', (error: unknown) => finish(null, null, errorMessage(error)));
    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => finish(code, signal));
  });
}

/**
 * Synchronous variant. Charon uses it because applying a mutation and restoring the
 * original must stay inside one uninterrupted block even if a test process hangs.
 */
export function runCommandSync(
  command: string,
  args: readonly string[],
  options: CommandOptions = {},
): CommandResult {
  const startedAt = Date.now();
  const maxChars = options.maxCaptureChars ?? DEFAULT_MAX_CAPTURE_CHARS;
  const result = spawnSync(command, [...args], {
    cwd: options.cwd,
    env: mergedEnv(options.env, options.unsetEnv),
    timeout: options.timeoutMs ?? 0,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  const spawnError = result.error && !timedOut ? errorMessage(result.error) : undefined;
  return {
    command,
    args,
    code: result.status ?? null,
    signal: result.signal ?? null,
    stdout: keepTail(result.stdout ?? '', maxChars),
    stderr: keepTail(result.stderr ?? '', maxChars),
    timedOut,
    durationMs: Date.now() - startedAt,
    ...(spawnError ? { spawnError } : {}),
  };
}
