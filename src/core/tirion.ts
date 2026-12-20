/**
 * Morrigan, the test author.
 *
 * One mutant, one isolated git worktree, one Tirion session that may add exactly one
 * test file under `tests/`. The worktree is the sandbox: the main checkout is never
 * touched, the prompt lives outside it, and anything Morrigan changes outside `tests/`
 * is rejected with the offending paths before Charon ever runs.
 *
 * The command is configurable through NYXFALL_TIRION_CMD (default `tirion`) so tests can
 * point it at a stub script; the real Tirion is never invoked by the test suite.
 */

import { createHash } from 'node:crypto';
import { access, copyFile, mkdir, symlink, writeFile, rm } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { DEFAULT_RUNS_DIR } from './checkpoint.js';
import { keepTail, runCommand, splitCommand, tailLines, type CommandExecutor } from './exec.js';
import type { Mutant } from './types.js';

export const DEFAULT_TIRION_CMD = 'tirion';
export const DEFAULT_TIRION_TIMEOUT_MS = 900_000;
export const GIT_TIMEOUT_MS = 120_000;
export const TEST_ALLOWLIST_PREFIX = 'tests/';
export const TEST_DIR = 'tests/hunt';
export const PROMPT_FILENAME = 'prompt.md';
export const DIFF_CAPTURE_CHARS = 40_000;
/** Worktree entry holding the main checkout's install; the vigil links it in itself. */
export const WORKTREE_TOOLING_ENTRY = 'node_modules';

export interface WorktreeChange {
  readonly status: string;
  readonly path: string;
  readonly previousPath?: string;
}

export interface WorktreeAudit {
  readonly allowed: boolean;
  readonly testFiles: readonly string[];
  readonly rejected: readonly string[];
  readonly reason?: string;
}

/** Options for the pure allowlist audit. */
export interface WorktreeAuditOptions {
  /**
   * Worktree-relative entries the vigil created itself. `git status` lists the
   * `node_modules` symlink as untracked because a `node_modules/` ignore rule only
   * matches real directories, so it must not count as a Morrigan edit. Matching is
   * exact: files written *inside* such an entry are still rejected.
   */
  readonly ignore?: readonly string[];
}

export interface MorriganInput {
  readonly repoDir: string;
  readonly runId: string;
  readonly mutant: Mutant;
  readonly maxModelRequests?: number;
  readonly timeoutMs?: number;
  readonly baseDir?: string;
  readonly command?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly exec?: CommandExecutor;
  readonly keepWorktree?: boolean;
}

export interface MorriganResult {
  readonly ok: boolean;
  readonly slug: string;
  readonly worktree: string;
  readonly promptPath: string;
  readonly testFiles: readonly string[];
  readonly diff: string;
  readonly logTail: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly reason?: string;
  readonly note?: string;
  readonly cleanedUp: boolean;
}

/** Filesystem- and git-safe directory name for one mutant, stable across runs. */
export function mutantSlug(mutant: Pick<Mutant, 'id'>): string {
  const digest = createHash('sha1').update(mutant.id).digest('hex').slice(0, 8);
  const stem = trimSlugEdges(collapseSlugCharacters(mutant.id)).slice(0, 60);
  return `${stem.length > 0 ? stem : 'mutant'}-${digest}`;
}

/**
 * One linear pass: every run of characters outside the slug alphabet collapses into a single dash.
 * Same output as `/[^A-Za-z0-9._-]+/g` without its super-linear backtracking (typescript:S8786).
 */
function collapseSlugCharacters(id: string): string {
  let slug = '';
  let inRun = false;
  for (const char of id) {
    const allowed =
      (char >= 'a' && char <= 'z') ||
      (char >= 'A' && char <= 'Z') ||
      (char >= '0' && char <= '9') ||
      char === '.' ||
      char === '_' ||
      char === '-';
    if (allowed) {
      slug += char;
      inRun = false;
    } else if (!inRun) {
      slug += '-';
      inRun = true;
    }
  }
  return slug;
}

/** Trims leading and trailing dashes and dots in one pass, without an edge-anchored regex. */
function trimSlugEdges(slug: string): string {
  let start = 0;
  let end = slug.length;
  while (start < end && (slug[start] === '-' || slug[start] === '.')) start += 1;
  while (end > start && (slug[end - 1] === '-' || slug[end - 1] === '.')) end -= 1;
  return slug.slice(start, end);
}

/** True for a relative path that is an added or modified test file under `tests/`. */
export function isAllowedTestPath(path: string): boolean {
  if (path.length === 0 || path.startsWith('/') || path.includes('\\')) return false;
  if (path.split('/').includes('..')) return false;
  return path.startsWith(TEST_ALLOWLIST_PREFIX) && /\.(?:test|spec)\.tsx?$/.test(path);
}

function unquote(value: string): string {
  return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
}

/** Parses `git status --porcelain` output, including rename arrows. */
export function parseWorktreeStatus(output: string): WorktreeChange[] {
  const changes: WorktreeChange[] = [];
  for (const line of output.split('\n')) {
    if (line.trim().length === 0) continue;
    const status = line.slice(0, 2).trim();
    let path = line.slice(3).trim();
    let previousPath: string | undefined;
    const arrow = path.indexOf(' -> ');
    if (arrow >= 0) {
      previousPath = unquote(path.slice(0, arrow));
      path = unquote(path.slice(arrow + 4));
    }
    changes.push({ status, path: unquote(path), ...(previousPath ? { previousPath } : {}) });
  }
  return changes;
}

/** Trailing slashes come from directory entries (`?? node_modules/`); compare without them. */
function worktreeEntry(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end -= 1;
  return path.slice(0, end);
}

/**
 * Enforces the test-files-only allowlist. Deletions are always rejected: removing an
 * existing test could hide a failure instead of killing a mutant.
 *
 * `.gitignore`d paths never reach git status in the first place; the one exception is a
 * symlink checked against a `dir/` rule, which is exactly the link the vigil creates and
 * names in `options.ignore`.
 */
export function auditWorktreeChanges(
  changes: readonly WorktreeChange[],
  options: WorktreeAuditOptions = {},
): WorktreeAudit {
  const ignored = new Set((options.ignore ?? []).map(worktreeEntry).filter((path) => path.length > 0));
  const testFiles: string[] = [];
  const rejected: string[] = [];
  for (const change of changes) {
    if (ignored.has(worktreeEntry(change.path))) continue;
    if (change.status.startsWith('D')) {
      rejected.push(`${change.path} (deleted)`);
      continue;
    }
    if (!isAllowedTestPath(change.path)) {
      rejected.push(change.path);
      continue;
    }
    if (change.previousPath && !isAllowedTestPath(change.previousPath)) {
      rejected.push(`${change.previousPath} (moved out of tests/)`);
    }
    if (!testFiles.includes(change.path)) testFiles.push(change.path);
  }
  if (rejected.length > 0) {
    return {
      allowed: false,
      testFiles,
      rejected,
      reason: `Morrigan touched files outside the tests/ allowlist: ${rejected.join(', ')}`,
    };
  }
  if (testFiles.length === 0) {
    return {
      allowed: false,
      testFiles,
      rejected,
      reason: `Morrigan left no new test file under ${TEST_DIR}/ (only tests/**.test.ts additions are admissible)`,
    };
  }
  return { allowed: true, testFiles, rejected };
}

export interface PromptOptions {
  readonly repoDir?: string;
  readonly runId?: string;
  readonly testDir?: string;
}

/** The Morrigan brief: one mutant, one test file, exact mutation and allowlist. */
export function buildMorriganPrompt(mutant: Mutant, options: PromptOptions = {}): string {
  const testDir = options.testDir ?? TEST_DIR;
  const lines = [
    '# Morrigan hunt',
    '',
    `Run: ${options.runId ?? '(unrecorded)'}`,
    `Repository: ${options.repoDir ?? '(unknown)'}`,
    '',
    '## Target mutant',
    '',
    `- File: \`${mutant.file}\``,
    `- Line: ${mutant.line}, column: ${mutant.column}`,
    `- Mutator: ${mutant.mutator}`,
    `- Stryker id: ${mutant.strykerId ?? '(not recorded)'}`,
    `- Original: \`${mutant.original}\``,
    `- Replacement: \`${mutant.replacement}\``,
    '',
    '## Your job',
    '',
    `Add exactly ONE new test file under \`${testDir}/\` that kills exactly this mutant: the`,
    'test must fail while the replacement text is in place and pass on the original code.',
    'It should exercise the mutated expression at the line above, not a neighbouring branch.',
    '',
    '## Hard rules',
    '',
    `- Create one new file, path starting with \`${testDir}/\` and ending in \`.test.ts\`.`,
    '- Do not modify, delete or add anything under `src/`, `tests/` outside your file, or configs.',
    '- Do not run Stryker, do not run git, do not edit other files to make the test pass.',
    '- Do not weaken or delete existing tests; they must stay green.',
    '- Import the code under test with a relative import and assert on behavior, not snapshots.',
    '',
    'When the test is written, stop. Charon will apply the mutant and verify the test.',
    '',
  ];
  return lines.join('\n');
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * `node_modules` is untracked, so a new worktree has no test tooling. Link the main
 * checkout's install instead of reinstalling. A `node_modules/` ignore rule only
 * matches real directories, so git does report the symlink as untracked; the returned
 * entry is handed to the allowlist audit so it is not mistaken for a Morrigan edit.
 * Returns undefined when no link was created.
 */
async function linkNodeModules(repoDir: string, worktree: string): Promise<string | undefined> {
  const source = join(repoDir, 'node_modules');
  const target = join(worktree, 'node_modules');
  if ((await exists(target)) || !(await exists(source))) return undefined;
  try {
    await symlink(source, target, 'dir');
    return WORKTREE_TOOLING_ENTRY;
  } catch {
    // A missing link only means Charon cannot run tests in this worktree; it reports that.
    return undefined;
  }
}

async function worktreeDiff(exec: CommandExecutor, worktree: string): Promise<string> {
  await exec('git', ['add', '--intent-to-add', '-A'], { cwd: worktree, timeoutMs: GIT_TIMEOUT_MS });
  const diff = await exec('git', ['diff', '--no-color', '--no-ext-diff'], {
    cwd: worktree,
    timeoutMs: GIT_TIMEOUT_MS,
    maxCaptureChars: DIFF_CAPTURE_CHARS,
  });
  return keepTail(diff.stdout.length > 0 ? diff.stdout : diff.stderr, DIFF_CAPTURE_CHARS);
}

/** Removes a hunt worktree, falling back to a plain delete when git refuses. */
export async function removeWorktree(
  repoDir: string,
  worktree: string,
  options: { readonly exec?: CommandExecutor } = {},
): Promise<boolean> {
  const exec = options.exec ?? runCommand;
  const removed = await exec('git', ['worktree', 'remove', '--force', worktree], {
    cwd: repoDir,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (removed.code === 0) return true;
  try {
    await rm(worktree, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/** Copies Charon-approved tests into the main checkout; deliberately left uncommitted. */
export async function adoptTestFiles(
  worktree: string,
  testFiles: readonly string[],
  repoDir: string,
): Promise<string[]> {
  const evidence: string[] = [];
  for (const file of testFiles) {
    const destination = join(repoDir, file);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(join(worktree, file), destination);
    evidence.push(`copied ${file} from the hunt worktree into the main checkout (uncommitted)`);
  }
  if (evidence.length > 0) evidence.push('new tests are not committed; review them before committing');
  return evidence;
}

/**
 * A kill -9 leaves its worktree behind. Removing it (and pruning the admin entry a plain delete
 * would orphan) is what lets the resume re-create the same path instead of failing on `exists`.
 */
async function clearStaleWorktree(repoDir: string, worktree: string, exec: CommandExecutor): Promise<void> {
  if (await exists(worktree)) {
    await removeWorktree(repoDir, worktree, { exec });
  }
  await exec('git', ['worktree', 'prune'], { cwd: repoDir, timeoutMs: GIT_TIMEOUT_MS });
}

function firstLine(...candidates: readonly (string | undefined)[]): string {
  for (const candidate of candidates) {
    const text = tailLines(candidate ?? '', 1);
    if (text.length > 0) return text;
  }
  return '';
}

export async function runMorrigan(input: MorriganInput): Promise<MorriganResult> {
  const exec = input.exec ?? runCommand;
  const slug = mutantSlug(input.mutant);
  const baseDir = input.baseDir ?? DEFAULT_RUNS_DIR;
  const worktree = resolve(input.repoDir, baseDir, input.runId, 'worktrees', slug);
  const relativeWorktree = relative(input.repoDir, worktree);
  const promptPath = resolve(input.repoDir, baseDir, input.runId, 'prompts', `${slug}.md`);
  const base = (extra: Partial<MorriganResult>): MorriganResult => ({
    ok: false,
    slug,
    worktree,
    promptPath,
    testFiles: [],
    diff: '',
    logTail: '',
    exitCode: null,
    timedOut: false,
    cleanedUp: false,
    ...extra,
  });
  const reject = async (extra: Partial<MorriganResult>): Promise<MorriganResult> => {
    const cleanedUp = input.keepWorktree ? false : await removeWorktree(input.repoDir, worktree, { exec });
    return base({ ...extra, cleanedUp });
  };

  await clearStaleWorktree(input.repoDir, worktree, exec);
  const added = await exec('git', ['worktree', 'add', '--detach', relativeWorktree, 'HEAD'], {
    cwd: input.repoDir,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (added.code !== 0) {
    return base({
      reason: `git worktree add failed: ${firstLine(added.stderr, added.stdout, added.spawnError)}`,
    });
  }

  const cap = input.maxModelRequests ?? 25;
  await mkdir(dirname(promptPath), { recursive: true });
  await writeFile(promptPath, buildMorriganPrompt(input.mutant, { repoDir: input.repoDir, runId: input.runId }), 'utf8');
  const linked = await linkNodeModules(input.repoDir, worktree);

  const [command, ...baseArgs] = splitCommand(
    input.command ?? input.env?.NYXFALL_TIRION_CMD ?? process.env.NYXFALL_TIRION_CMD ?? DEFAULT_TIRION_CMD,
  );
  if (!command) {
    return await reject({ reason: 'the Tirion command is empty; check NYXFALL_TIRION_CMD' });
  }
  const args = [
    ...baseArgs,
    '--prompt',
    `@${promptPath}`,
    '--access',
    'workspace',
    '--max-model-requests',
    String(cap),
  ];
  const run = await exec(command, args, {
    cwd: worktree,
    timeoutMs: input.timeoutMs ?? DEFAULT_TIRION_TIMEOUT_MS,
    env: {
      ...input.env,
      NYXFALL_RUN_ID: input.runId,
      NYXFALL_MUTANT_ID: input.mutant.id,
      NYXFALL_WORKTREE: worktree,
    },
  });
  const logTail = tailLines(`${run.stdout}\n${run.stderr}`, 40);
  if (run.spawnError) {
    return await reject({ reason: `could not run Tirion (${command}): ${run.spawnError}`, logTail, exitCode: run.code });
  }

  const status = await exec('git', ['status', '--porcelain', '-uall'], { cwd: worktree, timeoutMs: GIT_TIMEOUT_MS });
  const changes = parseWorktreeStatus(status.stdout);
  const audit = auditWorktreeChanges(changes, linked ? { ignore: [linked] } : {});
  const diff = await worktreeDiff(exec, worktree);

  if (run.timedOut) {
    return await reject({
      reason: `Morrigan timed out after ${input.timeoutMs ?? DEFAULT_TIRION_TIMEOUT_MS}ms with ${audit.testFiles.length} admissible test file(s); an interrupted hunt is not trusted`,
      testFiles: audit.testFiles,
      diff,
      logTail,
      exitCode: run.code,
      timedOut: true,
    });
  }
  if (!audit.allowed) {
    return await reject({
      reason: audit.reason ?? 'Morrigan produced no admissible change',
      testFiles: audit.testFiles,
      diff,
      logTail,
      exitCode: run.code,
    });
  }

  const note =
    run.code === 0 ? undefined : `Tirion exited with code ${run.code}; Charon still verifies the test before it is kept`;
  return {
    ok: true,
    slug,
    worktree,
    promptPath,
    testFiles: audit.testFiles,
    diff,
    logTail,
    exitCode: run.code,
    timedOut: false,
    cleanedUp: false,
    ...(note ? { note } : {}),
  };
}
