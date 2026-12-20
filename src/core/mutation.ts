/**
 * Nyx Hound — runs the StrykerJS batch and turns its JSON report into vigil mutants.
 *
 * The report is the only source of truth: every mutant keeps Stryker's own id, its raw
 * status and the exact replacement text, and the original node is recovered from the
 * source Stryker embedded in the report. Status mapping is deliberately conservative:
 * only `Killed`/`Timeout` count as baseline kills, `Survived`/`NoCoverage` enter the
 * hunt queue, and everything Stryker could not evaluate (compile errors, ignored,
 * runtime errors) is quarantined with the reason Stryker gave.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_TIMEOUT_MS, runCommand, splitCommand } from './exec.js';
import { extractOriginal, sourceLineAt } from './source.js';
import type { Mutant, Verdict } from './types.js';

export const DEFAULT_STRYKER_CMD = 'npx stryker run';
export const DEFAULT_MUTATION_REPORT = 'reports/mutation/mutation.json';
export const DEFAULT_STRYKER_TIMEOUT_MS = DEFAULT_TIMEOUT_MS * 5;

export interface MutationScore {
  readonly total: number;
  readonly killed: number;
  readonly survived: number;
  readonly noCoverage: number;
  readonly notViable: number;
  readonly viable: number;
  readonly score: number;
}

export interface ParsedMutationReport {
  readonly projectRoot: string;
  readonly mutants: readonly Mutant[];
  readonly score: MutationScore;
}

interface RawPosition {
  readonly line?: unknown;
  readonly column?: unknown;
}

interface RawLocation {
  readonly start?: RawPosition;
  readonly end?: RawPosition;
}

interface RawMutant {
  readonly id?: unknown;
  readonly mutatorName?: unknown;
  readonly replacement?: unknown;
  readonly status?: unknown;
  readonly location?: RawLocation;
  readonly mutator?: { readonly name?: unknown };
}

interface RawFile {
  readonly source?: unknown;
  readonly mutants?: readonly RawMutant[];
}

interface RawReport {
  readonly projectRoot?: unknown;
  readonly files?: Readonly<Record<string, RawFile>>;
}

export interface StatusDecision {
  readonly verdict: Verdict;
  readonly baselineKilled: boolean;
  readonly reason?: string;
}

/** Maps a Stryker status onto a vigil verdict. Unknown statuses are not silently dropped. */
export function classifyStatus(status: string): StatusDecision {
  switch (status) {
    case 'Killed':
    case 'Timeout':
      return { verdict: 'killed', baselineKilled: true };
    case 'Survived':
    case 'NoCoverage':
    case 'Pending':
      return { verdict: 'pending', baselineKilled: false };
    case 'CompileError':
      return {
        verdict: 'quarantined',
        baselineKilled: false,
        reason: 'Stryker could not compile the mutant, so it is not a viable kill target',
      };
    case 'Ignored':
      return {
        verdict: 'quarantined',
        baselineKilled: false,
        reason: 'Stryker marked the mutant as ignored',
      };
    case 'RuntimeError':
      return {
        verdict: 'quarantined',
        baselineKilled: false,
        reason: 'Stryker reported a runtime error, so its result is not a trustworthy kill',
      };
    default:
      return {
        verdict: 'quarantined',
        baselineKilled: false,
        reason: `Stryker reported an unrecognised mutant status ${JSON.stringify(status)}`,
      };
  }
}

export function stableMutantId(file: string, line: number, column: number, mutator: string): string {
  return `${file}:${line}:${column}:${mutator}`;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function mutatorName(raw: RawMutant): string {
  if (typeof raw.mutatorName === 'string') return raw.mutatorName;
  const nested = raw.mutator?.name;
  return typeof nested === 'string' ? nested : 'unknown';
}

function normaliseMutant(file: string, raw: RawMutant, source: string, now: Date): Mutant {
  const mutator = mutatorName(raw);
  const line = numberOr(raw.location?.start?.line, 0);
  const column = numberOr(raw.location?.start?.column, 0);
  const endLine = optionalNumber(raw.location?.end?.line);
  const endColumn = optionalNumber(raw.location?.end?.column);
  const status = typeof raw.status === 'string' ? raw.status : 'Unknown';
  const decision = classifyStatus(status);
  const original = extractOriginal(
    source,
    { line, column },
    endLine !== undefined && endColumn !== undefined ? { line: endLine, column: endColumn } : undefined,
  );
  const sourceLine = sourceLineAt(source, line);
  const stamp = now.toISOString();
  const strykerId = typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id) : undefined;

  return {
    id: stableMutantId(file, line, column, mutator),
    ...(strykerId ? { strykerId } : {}),
    strykerStatus: status,
    file,
    mutator,
    line,
    column,
    original,
    replacement: typeof raw.replacement === 'string' ? raw.replacement : '',
    verdict: decision.verdict,
    baselineKilled: decision.baselineKilled,
    attempts: 0,
    discoveredAt: stamp,
    updatedAt: stamp,
    ...(endLine !== undefined ? { endLine } : {}),
    ...(endColumn !== undefined ? { endColumn } : {}),
    ...(decision.reason ? { reason: decision.reason } : {}),
    ...(sourceLine.length > 0 ? { sourceLine } : {}),
  };
}

function compareMutants(a: Mutant, b: Mutant): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  if (a.line !== b.line) return a.line - b.line;
  if (a.column !== b.column) return a.column - b.column;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Counts what Stryker's own scoring counts: kills over viable mutants. */
export function scoreMutants(mutants: readonly Mutant[]): MutationScore {
  let killed = 0;
  let survived = 0;
  let noCoverage = 0;
  let notViable = 0;
  for (const mutant of mutants) {
    if (mutant.verdict === 'killed') killed += 1;
    else if (mutant.verdict === 'quarantined' || mutant.verdict === 'rejected') notViable += 1;
    else if (mutant.strykerStatus === 'NoCoverage') noCoverage += 1;
    else survived += 1;
  }
  const total = mutants.length;
  const viable = total - notViable;
  return {
    total,
    killed,
    survived,
    noCoverage,
    notViable,
    viable,
    score: viable === 0 ? 0 : killed / viable,
  };
}

export interface ParseReportOptions {
  readonly now?: Date;
}

/** Pure report parser; no filesystem access, safe to unit test with a fixture. */
export function parseMutationReport(payload: unknown, options: ParseReportOptions = {}): ParsedMutationReport {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('mutation report must be a JSON object');
  }
  const report = payload as RawReport;
  const files = report.files;
  if (typeof files !== 'object' || files === null || Array.isArray(files)) {
    throw new Error('mutation report has no files object; run Stryker with the json reporter');
  }
  const now = options.now ?? new Date();
  const mutants: Mutant[] = [];
  for (const file of Object.keys(files).sort((a, b) => a.localeCompare(b))) {
    const entry = files[file];
    if (!entry) continue;
    const source = typeof entry.source === 'string' ? entry.source : '';
    for (const raw of entry.mutants ?? []) {
      mutants.push(normaliseMutant(file, raw, source, now));
    }
  }
  mutants.sort(compareMutants);
  return {
    projectRoot: typeof report.projectRoot === 'string' ? report.projectRoot : '.',
    mutants,
    score: scoreMutants(mutants),
  };
}

export interface StrykerRunOptions {
  readonly target: string;
  readonly mutate?: readonly string[];
  readonly timeoutMs?: number;
  readonly command?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface StrykerRunResult {
  readonly command: string;
  readonly args: readonly string[];
  readonly code: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly spawnError?: string;
}

/** Runs the mutation batch in the target directory. Tests stub it via NYXFALL_STRYKER_CMD. */
export async function runStrykerBatch(options: StrykerRunOptions): Promise<StrykerRunResult> {
  const configured =
    options.command ?? options.env?.NYXFALL_STRYKER_CMD ?? process.env.NYXFALL_STRYKER_CMD ?? DEFAULT_STRYKER_CMD;
  const [command, ...baseArgs] = splitCommand(configured);
  if (!command) throw new Error('the Stryker command is empty; check NYXFALL_STRYKER_CMD');
  const mutateArgs = options.mutate && options.mutate.length > 0 ? ['--mutate', options.mutate.join(',')] : [];
  const args = [...baseArgs, ...mutateArgs];
  const result = await runCommand(command, args, {
    cwd: options.target,
    timeoutMs: options.timeoutMs ?? DEFAULT_STRYKER_TIMEOUT_MS,
    env: options.env,
  });
  return {
    command,
    args,
    code: result.code,
    timedOut: result.timedOut,
    stdout: result.stdout,
    stderr: result.stderr,
    ...(result.spawnError ? { spawnError: result.spawnError } : {}),
  };
}

export interface CollectMutantsOptions {
  readonly target: string;
  readonly reportPath?: string;
  readonly now?: Date;
}

export interface CollectedMutationReport extends ParsedMutationReport {
  readonly reportPath: string;
}

/** Reads and parses the JSON report Stryker wrote under the target directory. */
export async function collectMutants(options: CollectMutantsOptions): Promise<CollectedMutationReport> {
  const reportPath = options.reportPath ?? process.env.NYXFALL_MUTATION_REPORT ?? DEFAULT_MUTATION_REPORT;
  const file = join(options.target, reportPath);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`no Stryker report at ${file}; the mutation batch did not produce one`);
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Stryker report ${file} is not valid JSON`, { cause: error });
  }
  return { ...parseMutationReport(parsed, { now: options.now }), reportPath: file };
}
