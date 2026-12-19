/**
 * Charon, the ferryman who refuses passage.
 *
 * A candidate test only earns a kill if all three checks hold in the worktree:
 *   1. with the mutation applied to the source file, the candidate tests FAIL;
 *   2. with the original source restored, the candidate tests PASS on every repeat;
 *   3. the full suite is green with the new test in place.
 * Anything else is rejected with an evidence trail. The original source is always
 * restored, including when a run throws.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_TIMEOUT_MS, errorMessage, runCommandSync, splitCommand } from './exec.js';
import { applyMutation } from './source.js';
import type { Mutant } from './types.js';

export const DEFAULT_VITEST_CMD = 'npx vitest run';
export const DEFAULT_REPEAT = 3;

/**
 * Model credentials that must never reach the child vitest process. The full-suite check runs
 * the repository's own tests, and some of them assert what happens when a credential is absent
 * (`tests/agents/crew.test.ts`); an inherited key turns those green tests red, so Charon would
 * reject a candidate that really does kill its mutant.
 */
export const VERIFIER_STRIPPED_ENV_KEYS: readonly string[] = [
  'FORTYTWO_API_KEY',
  'OPENAI_API_KEY',
  'OMEGA_MODEL_API_KEY',
  'OMEGA_API_KEY',
  'GATEWAY_API_KEY',
];

export interface TestRunSummary {
  readonly code: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: string;
}

export type TestRunner = (input: {
  readonly cwd: string;
  readonly files?: readonly string[];
}) => TestRunSummary | Promise<TestRunSummary>;

export interface VerificationInput {
  readonly worktree: string;
  readonly mutant: Mutant;
  readonly testFiles: readonly string[];
  readonly runner?: TestRunner;
  readonly repeat?: number;
  readonly timeoutMs?: number;
  readonly env?: NodeJS.ProcessEnv;
}

export interface VerificationOutcome {
  readonly verdict: 'killed' | 'rejected';
  readonly reason?: string;
  readonly evidence: readonly string[];
}

export interface CandidateRuns {
  readonly mutantRun: TestRunSummary;
  readonly originalRuns: readonly TestRunSummary[];
  readonly fullSuite: TestRunSummary;
}

function describeRun(label: string, run: TestRunSummary): string {
  const state = run.error ? `error: ${run.error}` : `exit ${run.code ?? 'null'}${run.timedOut ? ' (timed out)' : ''}`;
  return `${label}: ${state}`;
}

function runFailure(run: TestRunSummary): string {
  const detail = (run.stderr.trim() || run.stdout.trim()).split('\n').filter((line) => line.trim().length > 0);
  const last = detail[detail.length - 1] ?? 'no output';
  return last.length > 200 ? `${last.slice(0, 200)}…` : last;
}

/** Pure verdict logic over the three checks; unit tested without spawning anything. */
export function decideVerdict(runs: CandidateRuns, repeat: number = DEFAULT_REPEAT): VerificationOutcome {
  const evidence = [
    describeRun('mutant run', runs.mutantRun),
    ...runs.originalRuns.map((run, index) => describeRun(`original run ${index + 1}/${runs.originalRuns.length}`, run)),
    describeRun('full suite', runs.fullSuite),
  ];
  const reject = (reason: string): VerificationOutcome => ({ verdict: 'rejected', reason, evidence });

  if (runs.mutantRun.error) {
    return reject(`the test runner could not be executed: ${runs.mutantRun.error}`);
  }
  if (runs.mutantRun.timedOut) {
    return reject('the candidate tests timed out under the mutant; a timeout alone does not prove the assertion');
  }
  if (runs.mutantRun.code === 0 || runs.mutantRun.code === null) {
    return reject('the candidate tests passed on the mutant, so they do not kill it');
  }
  if (runs.originalRuns.length < repeat) {
    return reject(`only ${runs.originalRuns.length} of ${repeat} runs on the original code were completed`);
  }
  const flaky = runs.originalRuns.findIndex((run) => run.error !== undefined || run.timedOut || run.code !== 0);
  if (flaky >= 0) {
    const run = runs.originalRuns[flaky];
    return reject(
      `the candidate tests did not pass consistently on the original code (run ${flaky + 1}/${runs.originalRuns.length}: ${run ? runFailure(run) : 'unknown'})`,
    );
  }
  if (runs.fullSuite.error) {
    return reject(`the full suite could not be executed: ${runs.fullSuite.error}`);
  }
  if (runs.fullSuite.timedOut || runs.fullSuite.code !== 0) {
    return reject(`the full suite is not green with the new test: ${runFailure(runs.fullSuite)}`);
  }
  return { verdict: 'killed', evidence };
}

/** Default runner: `npx vitest run <files> --reporter dot`, synchronous with a timeout. */
export function createVitestRunner(
  options: { readonly command?: string; readonly timeoutMs?: number; readonly env?: NodeJS.ProcessEnv } = {},
): TestRunner {
  const configured = options.command ?? options.env?.NYXFALL_VITEST_CMD ?? process.env.NYXFALL_VITEST_CMD ?? DEFAULT_VITEST_CMD;
  const [command, ...baseArgs] = splitCommand(configured);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return (input) => {
    if (!command) {
      return { code: null, timedOut: false, stdout: '', stderr: '', error: 'the vitest command is empty; check NYXFALL_VITEST_CMD' };
    }
    const files = input.files && input.files.length > 0 ? [...input.files] : [];
    const result = runCommandSync(command, [...baseArgs, ...files, '--reporter', 'dot'], {
      cwd: input.cwd,
      timeoutMs,
      env: options.env,
      unsetEnv: VERIFIER_STRIPPED_ENV_KEYS,
    });
    return {
      code: result.code,
      timedOut: result.timedOut,
      stdout: result.stdout,
      stderr: result.stderr,
      ...(result.spawnError ? { error: result.spawnError } : {}),
    };
  };
}

async function safeRestore(path: string, original: string): Promise<void> {
  try {
    await writeFile(path, original, 'utf8');
  } catch {
    // Charon reports verification failures; it must not mask the original error here.
  }
}

/** Runs the three checks against a prepared worktree and restores the source afterwards. */
export async function verifyCandidate(input: VerificationInput): Promise<VerificationOutcome> {
  if (input.testFiles.length === 0) {
    return { verdict: 'rejected', reason: 'Morrigan produced no candidate test file', evidence: [] };
  }
  const sourcePath = join(input.worktree, input.mutant.file);
  let original: string;
  try {
    original = await readFile(sourcePath, 'utf8');
  } catch (error) {
    return {
      verdict: 'rejected',
      reason: `could not read ${input.mutant.file} in the worktree: ${errorMessage(error)}`,
      evidence: [],
    };
  }
  const applied = applyMutation(original, input.mutant);
  if (!applied.ok) {
    return { verdict: 'rejected', reason: `could not apply the mutation: ${applied.reason}`, evidence: [] };
  }

  const runner = input.runner ?? createVitestRunner({ timeoutMs: input.timeoutMs, env: input.env });
  const repeat = input.repeat ?? DEFAULT_REPEAT;
  const files = [...input.testFiles];
  try {
    await writeFile(sourcePath, applied.content, 'utf8');
    const mutantRun = await runner({ cwd: input.worktree, files });
    await safeRestore(sourcePath, original);

    const originalRuns: TestRunSummary[] = [];
    for (let index = 0; index < repeat; index += 1) {
      originalRuns.push(await runner({ cwd: input.worktree, files }));
    }
    const fullSuite = await runner({ cwd: input.worktree });
    return decideVerdict({ mutantRun, originalRuns, fullSuite }, repeat);
  } catch (error) {
    return { verdict: 'rejected', reason: `verification crashed: ${errorMessage(error)}`, evidence: [] };
  } finally {
    await safeRestore(sourcePath, original);
  }
}
