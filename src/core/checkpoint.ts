/**
 * Crash-safe run checkpoints at `runs/<runId>/checkpoint.json`.
 *
 * Writes go to a temp file in the same directory, are fsynced and then renamed,
 * so a kill -9 mid-save cannot leave a half-written checkpoint. Resume only adds
 * mutants that are not already decided, which is what keeps overnight runs from
 * repeating finished work.
 */

import { mkdir, open, readdir, readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CHECKPOINT_VERSION,
  HUNT_STEPS,
  VERDICTS,
  isTerminalVerdict,
  type AgentName,
  type HuntProgress,
  type HuntStep,
  type Mutant,
  type MutationBaseline,
  type RunState,
  type Verdict,
} from './types.js';

export const DEFAULT_RUNS_DIR = 'runs';
export const CHECKPOINT_FILENAME = 'checkpoint.json';

const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export class CheckpointError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CheckpointError';
  }
}

export function runDir(runId: string, baseDir: string = DEFAULT_RUNS_DIR): string {
  if (!RUN_ID_PATTERN.test(runId)) {
    throw new CheckpointError(`invalid run id ${JSON.stringify(runId)}: use letters, digits, dot, dash or underscore`);
  }
  return join(baseDir, runId);
}

export function checkpointPath(runId: string, baseDir: string = DEFAULT_RUNS_DIR): string {
  return join(runDir(runId, baseDir), CHECKPOINT_FILENAME);
}

/** Newest run directory (by name) or undefined when the runs directory is empty. */
export async function latestRunId(baseDir: string = DEFAULT_RUNS_DIR): Promise<string | undefined> {
  let entries;
  try {
    entries = await readdir(baseDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const runs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  return runs[runs.length - 1];
}

export interface CreateRunStateInput {
  readonly runId: string;
  readonly target: string;
  readonly sample: boolean;
  readonly agents?: readonly AgentName[];
  readonly mutants?: readonly Mutant[];
  readonly baseline?: MutationBaseline;
  readonly startedAt?: string;
  readonly now?: Date;
}

export function createRunState(input: CreateRunStateInput): RunState {
  runDir(input.runId);
  const now = (input.now ?? new Date()).toISOString();
  return {
    checkpointVersion: CHECKPOINT_VERSION,
    runId: input.runId,
    startedAt: input.startedAt ?? now,
    updatedAt: now,
    target: input.target,
    sample: input.sample,
    ...(input.baseline ? { baseline: input.baseline } : {}),
    agents: input.agents ?? [],
    mutants: input.mutants ?? [],
    notes: [],
  };
}

export function finishedMutantIds(state: Pick<RunState, 'mutants'>): Set<string> {
  const finished = new Set<string>();
  for (const mutant of state.mutants) {
    if (isTerminalVerdict(mutant.verdict)) finished.add(mutant.id);
  }
  return finished;
}

export function pendingMutants(state: Pick<RunState, 'mutants'>): Mutant[] {
  return state.mutants.filter((mutant) => mutant.verdict === 'pending' || mutant.verdict === 'hunting');
}

export interface ResumeResult {
  readonly state: RunState;
  readonly skipped: readonly string[];
  readonly added: readonly Mutant[];
}

/**
 * Merges a freshly discovered mutant list into an existing checkpoint.
 * Mutants already decided are reported as skipped and never re-queued.
 */
export function resumeRun(state: RunState, discovered: readonly Mutant[], now: Date = new Date()): ResumeResult {
  const finished = finishedMutantIds(state);
  const known = new Set(state.mutants.map((mutant) => mutant.id));
  const skipped: string[] = [];
  const added: Mutant[] = [];

  for (const mutant of discovered) {
    if (finished.has(mutant.id) || isTerminalVerdict(mutant.verdict)) {
      skipped.push(mutant.id);
      finished.add(mutant.id);
      continue;
    }
    if (known.has(mutant.id)) continue;
    known.add(mutant.id);
    added.push(mutant);
  }

  if (added.length === 0) return { state, skipped, added };
  return {
    state: { ...state, mutants: [...state.mutants, ...added], updatedAt: now.toISOString() },
    skipped,
    added,
  };
}

export interface CheckpointWriteOptions {
  readonly baseDir?: string;
  readonly now?: Date;
}

/** Writes the checkpoint atomically and returns its path. */
export async function saveCheckpoint(
  runId: string,
  state: RunState,
  options: CheckpointWriteOptions = {},
): Promise<string> {
  if (state.runId !== runId) {
    throw new CheckpointError(`checkpoint run id ${JSON.stringify(state.runId)} does not match ${JSON.stringify(runId)}`);
  }
  const dir = runDir(runId, options.baseDir ?? DEFAULT_RUNS_DIR);
  const file = join(dir, CHECKPOINT_FILENAME);
  const stamped: RunState = {
    ...state,
    checkpointVersion: CHECKPOINT_VERSION,
    updatedAt: (options.now ?? new Date()).toISOString(),
  };
  const payload = `${JSON.stringify(stamped, null, 2)}\n`;
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.${CHECKPOINT_FILENAME}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 10)}.tmp`);

  const handle = await open(tmp, 'w');
  try {
    await handle.writeFile(payload, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(tmp, file);
  } catch (error) {
    await unlink(tmp).catch(() => undefined);
    throw error;
  }
  return file;
}

export interface CheckpointReadOptions {
  readonly baseDir?: string;
}

/** Returns null when the run has not been checkpointed yet. */
export async function loadCheckpoint(
  runId: string,
  options: CheckpointReadOptions = {},
): Promise<RunState | null> {
  const file = checkpointPath(runId, options.baseDir ?? DEFAULT_RUNS_DIR);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CheckpointError(`checkpoint ${file} is not valid JSON`, { cause: error });
  }
  return validateRunState(parsed, file);
}

function validateRunState(value: unknown, file: string): RunState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CheckpointError(`checkpoint ${file} must be a JSON object`);
  }
  const candidate = value as Partial<RunState>;
  if (typeof candidate.runId !== 'string' || !Array.isArray(candidate.mutants)) {
    throw new CheckpointError(`checkpoint ${file} is missing runId or mutants`);
  }
  const version = candidate.checkpointVersion ?? CHECKPOINT_VERSION;
  if (version !== CHECKPOINT_VERSION) {
    throw new CheckpointError(`checkpoint ${file} has schema version ${version}, expected ${CHECKPOINT_VERSION}`);
  }
  const baseline = validateBaseline(candidate.baseline);
  return {
    checkpointVersion: version,
    runId: candidate.runId,
    startedAt: typeof candidate.startedAt === 'string' ? candidate.startedAt : '',
    updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : '',
    target: typeof candidate.target === 'string' ? candidate.target : 'unknown',
    sample: candidate.sample === true,
    ...(baseline ? { baseline } : {}),
    agents: Array.isArray(candidate.agents) ? (candidate.agents as AgentName[]) : [],
    mutants: candidate.mutants.map((mutant, index) => validateMutant(mutant, index, file)),
    notes: Array.isArray(candidate.notes) ? (candidate.notes as string[]) : [],
  };
}

/**
 * Baseline totals are optional: checkpoints written before the field existed (and any
 * hand-edited run whose numbers are not usable) simply carry no baseline.
 */
function validateBaseline(value: unknown): MutationBaseline | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const baseline = value as Partial<MutationBaseline>;
  const { killed, viable, total, score } = baseline;
  if (
    typeof killed !== 'number' ||
    typeof viable !== 'number' ||
    typeof total !== 'number' ||
    !Number.isFinite(killed) ||
    !Number.isFinite(viable) ||
    !Number.isFinite(total)
  ) {
    return undefined;
  }
  return {
    killed,
    viable,
    total,
    score: typeof score === 'number' && Number.isFinite(score) ? score : viable === 0 ? 0 : killed / viable,
  };
}

function validateMutant(value: unknown, index: number, file: string): Mutant {
  if (typeof value !== 'object' || value === null) {
    throw new CheckpointError(`mutant #${index} in ${file} is not an object`);
  }
  const mutant = value as Partial<Mutant>;
  if (typeof mutant.id !== 'string' || mutant.id.length === 0) {
    throw new CheckpointError(`mutant #${index} in ${file} is missing an id`);
  }
  if (typeof mutant.file !== 'string' || typeof mutant.line !== 'number' || typeof mutant.verdict !== 'string') {
    throw new CheckpointError(`mutant ${mutant.id} in ${file} is missing file, line or verdict`);
  }
  if (!(VERDICTS as readonly string[]).includes(mutant.verdict)) {
    throw new CheckpointError(`mutant ${mutant.id} in ${file} has unknown verdict ${JSON.stringify(mutant.verdict)}`);
  }
  const hunt = validateHunt(mutant.hunt);
  return {
    id: mutant.id,
    file: mutant.file,
    mutator: typeof mutant.mutator === 'string' ? mutant.mutator : 'unknown',
    line: mutant.line,
    column: typeof mutant.column === 'number' ? mutant.column : 0,
    original: typeof mutant.original === 'string' ? mutant.original : '',
    replacement: typeof mutant.replacement === 'string' ? mutant.replacement : '',
    verdict: mutant.verdict as Verdict,
    baselineKilled: mutant.baselineKilled === true,
    attempts: typeof mutant.attempts === 'number' ? mutant.attempts : 0,
    discoveredAt: typeof mutant.discoveredAt === 'string' ? mutant.discoveredAt : '',
    updatedAt: typeof mutant.updatedAt === 'string' ? mutant.updatedAt : '',
    ...(typeof mutant.agent === 'string' ? { agent: mutant.agent as AgentName } : {}),
    ...(typeof mutant.reason === 'string' ? { reason: mutant.reason } : {}),
    ...(typeof mutant.sourceLine === 'string' ? { sourceLine: mutant.sourceLine } : {}),
    ...(hunt ? { hunt } : {}),
    ...(typeof mutant.endLine === 'number' ? { endLine: mutant.endLine } : {}),
    ...(typeof mutant.endColumn === 'number' ? { endColumn: mutant.endColumn } : {}),
    ...(typeof mutant.strykerId === 'string' ? { strykerId: mutant.strykerId } : {}),
    ...(typeof mutant.strykerStatus === 'string' ? { strykerStatus: mutant.strykerStatus } : {}),
  };
}

/**
 * Hunt progress is additive: a checkpoint whose `hunt` is malformed keeps loading and only loses
 * that field, so an old or hand-edited run is never rejected over a resume hint.
 */
function validateHunt(value: unknown): HuntProgress | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const hunt = value as Partial<HuntProgress>;
  if (typeof hunt.step !== 'string' || !(HUNT_STEPS as readonly string[]).includes(hunt.step)) return undefined;
  const testFiles = Array.isArray(hunt.testFiles)
    ? hunt.testFiles.filter((path): path is string => typeof path === 'string')
    : undefined;
  const evidence = Array.isArray(hunt.evidence)
    ? hunt.evidence.filter((item): item is string => typeof item === 'string')
    : undefined;
  return {
    step: hunt.step as HuntStep,
    ...(typeof hunt.worktree === 'string' ? { worktree: hunt.worktree } : {}),
    ...(testFiles ? { testFiles } : {}),
    ...(typeof hunt.huntOk === 'boolean' ? { huntOk: hunt.huntOk } : {}),
    ...(typeof hunt.huntReason === 'string' ? { huntReason: hunt.huntReason } : {}),
    ...(evidence ? { evidence } : {}),
    ...(hunt.verifyVerdict === 'killed' || hunt.verifyVerdict === 'rejected'
      ? { verifyVerdict: hunt.verifyVerdict }
      : {}),
    ...(typeof hunt.verifyReason === 'string' ? { verifyReason: hunt.verifyReason } : {}),
    updatedAt: typeof hunt.updatedAt === 'string' ? hunt.updatedAt : '',
  };
}
