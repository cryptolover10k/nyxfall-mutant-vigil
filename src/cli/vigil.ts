#!/usr/bin/env node
/**
 * The vigil itself: one run, one checkpoint, one report.
 *
 * `vigil run` discovers mutants with Stryker (Nyx), ranks them (Hecate), then hands each
 * mutant to Morrigan for one candidate test and to Charon for verification. Accepted test
 * files are copied into the main checkout, never committed. The checkpoint and the JSONL
 * log are written after every single mutant, so a kill -9 loses at most one decision.
 */

import { mkdir, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_RUNS_DIR,
  checkpointPath,
  createRunState,
  latestRunId,
  loadCheckpoint,
  resumeRun,
  runDir,
  saveCheckpoint,
} from '../core/checkpoint.js';
import { errorMessage } from '../core/exec.js';
import { collectMutants, runStrykerBatch } from '../core/mutation.js';
import { detectEquivalentMutant, rankMutants, type RankedMutant } from '../core/queue.js';
import { computeMetrics, writeReport, type RunMetrics } from '../core/report.js';
import { appendRunLog, readRunLog, type RunLogEvent, type RunLogEventType } from '../core/runlog.js';
import {
  DEFAULT_SONAR_BRANCH,
  DEFAULT_SONAR_PROJECT_KEY,
  fetchQualityGate,
  skippedQualityGate,
  type SonarGate,
} from '../core/sonar.js';
import { adoptTestFiles, removeWorktree, runMorrigan } from '../core/tirion.js';
import type { CrewMutantOutcome } from '../agents/crew.js';
import { AGENT_NAMES, isTerminalVerdict, type AgentName, type Mutant, type RunState, type TerminalVerdict, type Verdict } from '../core/types.js';
import { verifyCandidate } from '../core/verifier.js';

export const LATEST_FILENAME = 'latest.json';
export const DEFAULT_MAX_MUTANTS = 5;
export const DEFAULT_TIRION_CAP = 25;
export const QUEUE_LIMIT = 10;
export const LOG_TAIL_LIMIT = 20;

export interface RunOptions {
  readonly target: string;
  readonly maxMutants: number;
  readonly runId?: string;
  readonly resume: boolean;
  readonly skipSonar: boolean;
  readonly tirionCap: number;
  readonly baseDir: string;
}

function nextValue(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} needs a value`);
  }
  return value;
}

function positiveInt(raw: string, flag: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${flag} must be a positive integer, got ${JSON.stringify(raw)}`);
  }
  return value;
}

export const USAGE = [
  'usage: vigil run [options]',
  '',
  '  --target <dir>        repository to mutate (default: $NYXFALL_TARGET or cwd)',
  '  --max-mutants <n>     mutants to hunt this run (default: 5)',
  '  --tirion-cap <n>      model requests per hunt (default: 25)',
  '  --run-id <id>         run id to create or resume (default: timestamp)',
  '  --resume              resume the run checkpoint instead of re-discovering',
  '  --skip-sonar          skip the SonarCloud quality gate check',
  '',
  'usage: vigil crew [options]',
  '',
  '  Same flags as `vigil run`. One Omega crew batch: nyx ranks the queue,',
  '  hecate hunts, morrigan proves in a worktree, charon decides - the core',
  '  still verifies every verdict before it enters the checkpoint.',
  '',
  'usage: vigil [runId]    print the summary of one run (latest by default)',
].join('\n');

/** Parses `vigil run` flags; unknown flags are an error rather than silently ignored. */
export function parseRunOptions(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): RunOptions {
  let target = env.NYXFALL_TARGET ?? process.cwd();
  let maxMutants = DEFAULT_MAX_MUTANTS;
  let tirionCap = DEFAULT_TIRION_CAP;
  let resume = false;
  let skipSonar = false;
  let runId: string | undefined;
  const baseDir = env.VIGIL_RUNS_DIR ?? DEFAULT_RUNS_DIR;

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] ?? '';
    switch (flag) {
      case '--resume':
        resume = true;
        break;
      case '--skip-sonar':
        skipSonar = true;
        break;
      case '--target':
        target = nextValue(argv, index, flag);
        index += 1;
        break;
      case '--max-mutants':
        maxMutants = positiveInt(nextValue(argv, index, flag), flag);
        index += 1;
        break;
      case '--tirion-cap':
        tirionCap = positiveInt(nextValue(argv, index, flag), flag);
        index += 1;
        break;
      case '--run-id':
        runId = nextValue(argv, index, flag);
        index += 1;
        break;
      default:
        throw new Error(`unknown argument ${JSON.stringify(flag)}; run \`vigil run --help\` for the flags`);
    }
  }
  return { target, maxMutants, tirionCap, resume, skipSonar, baseDir, ...(runId ? { runId } : {}) };
}

const VERDICT_EVENTS: Readonly<Record<TerminalVerdict | 'hunting', RunLogEventType>> = {
  hunting: 'mutant.hunting',
  killed: 'mutant.killed',
  quarantined: 'mutant.quarantined',
  rejected: 'mutant.rejected',
};

export function defaultRunId(now: Date = new Date()): string {
  return `run-${now.toISOString().replace(/[:.]/g, '-')}`;
}

function withMutant(state: RunState, mutantId: string, patch: Partial<Mutant>): RunState {
  const stamp = new Date().toISOString();
  return {
    ...state,
    updatedAt: stamp,
    mutants: state.mutants.map((mutant) => (mutant.id === mutantId ? { ...mutant, ...patch, updatedAt: stamp } : mutant)),
  };
}

async function persist(
  state: RunState,
  options: RunOptions,
  event: Omit<RunLogEvent, 'ts' | 'runId'>,
): Promise<RunState> {
  await saveCheckpoint(state.runId, state, { baseDir: options.baseDir });
  await appendRunLog(state.runId, event, { baseDir: options.baseDir });
  return state;
}

interface HuntDecision {
  readonly verdict: TerminalVerdict;
  readonly reason?: string;
  readonly evidence: readonly string[];
}

/** Copies Charon-approved tests into the main checkout; deliberately left uncommitted. */
async function huntWithAgents(
  mutant: Mutant,
  runId: string,
  options: RunOptions,
  env: NodeJS.ProcessEnv,
): Promise<HuntDecision> {
  const morrigan = await runMorrigan({
    repoDir: options.target,
    runId,
    mutant,
    maxModelRequests: options.tirionCap,
    baseDir: options.baseDir,
    env,
  });
  const notes = morrigan.note ? [morrigan.note] : [];
  if (!morrigan.ok) {
    return {
      verdict: 'rejected',
      reason: morrigan.reason ?? 'Morrigan returned no admissible test file',
      evidence: notes,
    };
  }
  try {
    const charon = await verifyCandidate({ worktree: morrigan.worktree, mutant, testFiles: morrigan.testFiles, env });
    if (charon.verdict === 'killed') {
      const copied = await adoptTestFiles(morrigan.worktree, morrigan.testFiles, options.target);
      return { verdict: 'killed', evidence: [...charon.evidence, ...notes, ...copied] };
    }
    return {
      verdict: 'rejected',
      reason: charon.reason ?? 'Charon rejected the candidate test',
      evidence: [...charon.evidence, ...notes],
    };
  } finally {
    await removeWorktree(options.target, morrigan.worktree);
  }
}

async function recordDecision(
  state: RunState,
  options: RunOptions,
  mutantId: string,
  decision: HuntDecision & { readonly agent: AgentName },
): Promise<RunState> {
  const updated = withMutant(state, mutantId, {
    verdict: decision.verdict,
    agent: decision.agent,
    ...(decision.reason ? { reason: decision.reason } : {}),
  });
  return await persist(updated, options, {
    type: VERDICT_EVENTS[decision.verdict],
    mutantId,
    agent: decision.agent,
    message: decision.reason ?? decision.verdict,
    data: { evidence: [...decision.evidence] },
  });
}

async function huntOne(
  state: RunState,
  options: RunOptions,
  candidate: RankedMutant,
  env: NodeJS.ProcessEnv,
): Promise<RunState> {
  const hunting = withMutant(state, candidate.id, {
    verdict: 'hunting',
    attempts: candidate.attempts + 1,
    agent: 'morrigan',
  });
  let current = await persist(hunting, options, {
    type: VERDICT_EVENTS.hunting,
    mutantId: candidate.id,
    agent: 'morrigan',
    message: `hunting ${candidate.file}:${candidate.line} (${candidate.mutator})`,
    data: { score: candidate.score, rankReason: candidate.rankReason },
  });

  const equivalence = detectEquivalentMutant(candidate);
  if (equivalence.quarantined) {
    return await recordDecision(current, options, candidate.id, {
      verdict: 'quarantined',
      reason: equivalence.reason ?? 'equivalent-mutant heuristic',
      evidence: [candidate.rankReason],
      agent: 'hecate',
    });
  }

  let decision: HuntDecision;
  try {
    decision = await huntWithAgents(candidate, current.runId, options, env);
  } catch (error) {
    decision = { verdict: 'rejected', reason: `pipeline error: ${errorMessage(error)}`, evidence: [] };
  }
  return await recordDecision(current, options, candidate.id, {
    ...decision,
    agent: decision.verdict === 'killed' ? 'selene' : 'charon',
  });
}

async function huntQueue(state: RunState, options: RunOptions, env: NodeJS.ProcessEnv): Promise<RunState> {
  const ranked = rankMutants(state.mutants);
  const candidates = ranked
    .filter((mutant) => !isTerminalVerdict(mutant.verdict) && !mutant.quarantined)
    .slice(0, options.maxMutants);
  let current = await persist(state, options, {
    type: 'mutant.ranked',
    agent: 'hecate',
    message: `${candidates.length} mutant(s) scheduled of ${ranked.length} ranked`,
    data: { queue: candidates.map((mutant) => ({ id: mutant.id, score: mutant.score, rankReason: mutant.rankReason })) },
  });
  for (const candidate of candidates) {
    current = await huntOne(current, options, candidate, env);
  }
  return current;
}

async function openRun(runId: string, options: RunOptions, now: Date): Promise<RunState> {
  const existing = await loadCheckpoint(runId, { baseDir: options.baseDir });
  if (existing) return existing;
  if (options.resume) {
    throw new Error(`no checkpoint for run ${runId} under ${options.baseDir}; drop --resume to start a new run`);
  }
  const state = createRunState({
    runId,
    target: options.target,
    sample: false,
    agents: [...AGENT_NAMES],
    now,
  });
  await saveCheckpoint(runId, state, { baseDir: options.baseDir });
  return await persist(state, options, {
    type: 'run.started',
    agent: 'nyx',
    message: `run ${runId} against ${options.target}`,
  });
}

async function assertTarget(target: string): Promise<void> {
  const info = await stat(target).catch(() => undefined);
  if (!info || !info.isDirectory()) {
    throw new Error(`target ${target} is not a directory`);
  }
}

async function ensureMutants(
  state: RunState,
  options: RunOptions,
  now: Date,
  env: NodeJS.ProcessEnv,
): Promise<RunState> {
  if (state.mutants.length > 0) return state;
  const batch = await runStrykerBatch({ target: options.target, env });
  const notes: string[] = [];
  if (batch.timedOut) notes.push('Stryker timed out; the report it left on disk is used as-is.');
  else if (batch.code !== 0) notes.push(`Stryker exited with code ${batch.code}; the report it left on disk is used as-is.`);
  const report = await collectMutants({ target: options.target, now });
  const merged = resumeRun(state, report.mutants, now);
  const sample = merged.state.mutants.length > 0 && merged.state.mutants.every((mutant) => mutant.file.startsWith('src/sample/'));
  const summary = `Stryker batch: ${report.score.total} mutant(s), ${report.score.killed} baseline kill(s), ${report.score.survived} surviving, ${report.score.noCoverage} not covered, score ${(report.score.score * 100).toFixed(1)}%.`;
  const baseline = {
    killed: report.score.killed,
    viable: report.score.viable,
    total: report.score.total,
    score: report.score.score,
  };
  const next: RunState = {
    ...merged.state,
    sample,
    baseline,
    notes: [...state.notes, summary, ...notes],
  };
  return await persist(next, options, {
    type: 'agent.message',
    agent: 'nyx',
    message: summary,
    data: { score: report.score, reportPath: report.reportPath, skipped: merged.skipped.length },
  });
}

export interface DashboardAgent {
  readonly name: AgentName;
  readonly role: string;
  readonly status: 'active' | 'idle' | 'done';
  readonly detail: string;
}

export interface DashboardQueueEntry {
  readonly id: string;
  readonly file: string;
  readonly line: number;
  readonly mutator: string;
  readonly score: number;
  readonly rankReason: string;
}

export interface DashboardCounts extends Record<Verdict, number> {
  readonly total: number;
}

export interface DashboardPayload {
  readonly runId: string;
  readonly target: string;
  readonly sample: boolean;
  readonly generatedAt: string;
  readonly score: { readonly before: number; readonly after: number; readonly improvement: number };
  readonly counts: DashboardCounts;
  readonly agents: readonly DashboardAgent[];
  readonly queue: readonly DashboardQueueEntry[];
  readonly log: { readonly events: number; readonly tail: readonly RunLogEvent[] };
  readonly sonar: SonarGate;
  readonly budget: {
    readonly maxMutants: number;
    readonly huntsStarted: number;
    readonly maxRequestsPerHunt: number;
  };
  readonly artifacts: { readonly checkpoint: string; readonly report: string };
}

export function buildAgents(state: RunState, metrics: RunMetrics, sonar: SonarGate): DashboardAgent[] {
  const hunts = state.mutants.filter((mutant) => mutant.attempts > 0).length;
  const hunting = metrics.hunting > 0;
  return [
    {
      name: 'nyx',
      role: 'Stryker batch',
      status: metrics.total > 0 ? 'done' : 'idle',
      detail: `${metrics.total} mutant(s) discovered`,
    },
    {
      name: 'hecate',
      role: 'queue ranking',
      status: hunting ? 'active' : 'done',
      detail: `${metrics.pending} pending, ${metrics.hunting} hunting`,
    },
    {
      name: 'morrigan',
      role: 'Tirion test author',
      status: hunting ? 'active' : 'done',
      detail: `${hunts} hunt(s) started`,
    },
    {
      name: 'charon',
      role: 'verification',
      status: hunting ? 'active' : 'done',
      detail: `${metrics.killedByHunting} verified kill(s), ${metrics.rejected} rejection(s)`,
    },
    {
      name: 'selene',
      role: 'report',
      status: 'done',
      detail: `sonar gate ${sonar.status}`,
    },
  ];
}

export function buildQueue(state: RunState): DashboardQueueEntry[] {
  return rankMutants(state.mutants)
    .filter((mutant) => !isTerminalVerdict(mutant.verdict))
    .slice(0, QUEUE_LIMIT)
    .map((mutant) => ({
      id: mutant.id,
      file: mutant.file,
      line: mutant.line,
      mutator: mutant.mutator,
      score: mutant.score,
      rankReason: mutant.rankReason,
    }));
}

export function buildDashboardPayload(input: {
  readonly state: RunState;
  readonly metrics: RunMetrics;
  readonly sonar: SonarGate;
  readonly events: readonly RunLogEvent[];
  readonly options: RunOptions;
  readonly now?: Date;
}): DashboardPayload {
  const { state, metrics, sonar, events, options } = input;
  const generatedAt = (input.now ?? new Date()).toISOString();
  return {
    runId: state.runId,
    target: state.target,
    sample: state.sample,
    generatedAt,
    score: { before: metrics.scoreBefore, after: metrics.scoreAfter, improvement: metrics.improvement },
    counts: {
      pending: metrics.pending,
      hunting: metrics.hunting,
      killed: metrics.killed,
      quarantined: metrics.quarantined,
      rejected: metrics.rejected,
      total: metrics.total,
    },
    agents: buildAgents(state, metrics, sonar),
    queue: buildQueue(state),
    log: { events: events.length, tail: events.slice(-LOG_TAIL_LIMIT) },
    sonar,
    budget: {
      maxMutants: options.maxMutants,
      huntsStarted: state.mutants.filter((mutant) => mutant.attempts > 0).length,
      maxRequestsPerHunt: options.tirionCap,
    },
    artifacts: { checkpoint: checkpointPath(state.runId, options.baseDir), report: join(runDir(state.runId, options.baseDir), 'report.md') },
  };
}

async function writeLatest(
  state: RunState,
  options: RunOptions,
  metrics: RunMetrics,
  sonar: SonarGate,
): Promise<string> {
  const dir = runDir(state.runId, options.baseDir);
  const file = join(dir, LATEST_FILENAME);
  const events = await readRunLog(state.runId, { baseDir: options.baseDir });
  const payload = buildDashboardPayload({ state, metrics, sonar, events, options });
  await mkdir(dir, { recursive: true });
  await writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return file;
}

export interface VigilRunResult {
  readonly state: RunState;
  readonly metrics: RunMetrics;
  readonly sonar: SonarGate;
  readonly reportPath: string;
  readonly latestPath: string;
}

export async function runVigil(options: RunOptions, env: NodeJS.ProcessEnv = process.env): Promise<VigilRunResult> {
  await assertTarget(options.target);
  const runOptions: RunOptions = {
    ...options,
    baseDir: isAbsolute(options.baseDir) ? options.baseDir : resolve(options.target, options.baseDir),
  };
  const now = new Date();
  const runId = runOptions.runId ?? defaultRunId(now);
  let state = await openRun(runId, runOptions, now);
  state = await ensureMutants(state, runOptions, now, env);
  state = await huntQueue(state, runOptions, env);

  const metrics = computeMetrics(state);
  const sonar = options.skipSonar
    ? skippedQualityGate('Sonar quality gate was not queried (--skip-sonar)')
    : await fetchQualityGate({
        projectKey: env.SONAR_PROJECT_KEY ?? DEFAULT_SONAR_PROJECT_KEY,
        branch: env.SONAR_BRANCH ?? DEFAULT_SONAR_BRANCH,
        ...(env.SONAR_TOKEN ? { token: env.SONAR_TOKEN } : {}),
      });

  state = await persist(state, runOptions, {
    type: 'run.finished',
    agent: 'selene',
    message: `${metrics.killed} kill(s), ${metrics.rejected} rejection(s), sonar ${sonar.status}`,
  });
  const reportPath = await writeReport(runId, state, { baseDir: runOptions.baseDir });
  await appendRunLog(runId, { type: 'report.written', agent: 'selene', message: `report ${reportPath}` }, { baseDir: runOptions.baseDir });
  const latestPath = await writeLatest(state, runOptions, metrics, sonar);
  return { state, metrics, sonar, reportPath, latestPath };
}

export interface CrewVigilResult extends VigilRunResult {
  readonly outcomes: readonly CrewMutantOutcome[];
}

/**
 * `vigil crew`: the Omega-provided path. Same checkpoint, run log and report as `vigil run`, but the
 * four tasks are Omega agents with the deterministic tools attached, and the core still re-verifies
 * every verdict before it is written.
 */
export async function runCrewVigil(options: RunOptions, env: NodeJS.ProcessEnv = process.env): Promise<CrewVigilResult> {
  await assertTarget(options.target);
  const runOptions: RunOptions = {
    ...options,
    baseDir: isAbsolute(options.baseDir) ? options.baseDir : resolve(options.target, options.baseDir),
  };
  const now = new Date();
  const runId = runOptions.runId ?? defaultRunId(now);
  let state = await openRun(runId, runOptions, now);
  state = await ensureMutants(state, runOptions, now, env);

  const { runCrewBatch } = await import('../agents/crew.js');
  const batch = await runCrewBatch(state, {
    repoDir: runOptions.target,
    baseDir: runOptions.baseDir,
    maxMutants: runOptions.maxMutants,
    tirionCap: runOptions.tirionCap,
    skipSonar: runOptions.skipSonar,
    env,
  });
  state = batch.state;
  const metrics = computeMetrics(state);
  state = await persist(state, runOptions, {
    type: 'run.finished',
    agent: 'selene',
    message: `crew batch: ${batch.outcomes.length} decision(s), ${batch.processed.length} mutant(s) processed`,
  });
  const reportPath = batch.reportPath ?? (await writeReport(runId, state, { baseDir: runOptions.baseDir }));
  const latestPath = await writeLatest(state, runOptions, metrics, batch.sonar);
  return { state, metrics, sonar: batch.sonar, reportPath, latestPath, outcomes: batch.outcomes };
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

/** One-screen summary printed after a run. */
export function renderRunSummary(result: VigilRunResult, options: RunOptions): string[] {
  const { state, metrics, sonar } = result;
  return [
    `Nyxfall Mutant Vigil — run ${state.runId}`,
    `target ${state.target}${state.sample ? ' (sample fixture — not production code)' : ''}`,
    `score ${pct(metrics.scoreBefore)} → ${pct(metrics.scoreAfter)} (${metrics.improvement >= 0 ? '+' : ''}${(metrics.improvement * 100).toFixed(1)} points)`,
    `mutants ${metrics.total}: ${metrics.killed} killed (${metrics.killedByBaseline} baseline, ${metrics.killedByHunting} hunted) · ${metrics.quarantined} quarantined · ${metrics.rejected} rejected · ${metrics.pending} pending`,
    `budget: ${options.maxMutants} mutant(s) per run, ${options.tirionCap} model request(s) per hunt`,
    `sonar gate ${sonar.status}${sonar.passing ? '' : ' (not passing)'} — ${sonar.reason}`,
    `report ${result.reportPath}`,
    `dashboard data ${result.latestPath}`,
  ];
}

function summarise(state: RunState): string[] {
  const ranked = rankMutants(state.mutants);
  const next = ranked.find((mutant) => !isTerminalVerdict(mutant.verdict) && !mutant.quarantined);
  const counts = new Map<string, number>();
  for (const mutant of state.mutants) {
    counts.set(mutant.verdict, (counts.get(mutant.verdict) ?? 0) + 1);
  }
  const tally = [...counts].map(([verdict, count]) => `${count} ${verdict}`).join(' · ') || 'none recorded';
  const open = ranked.filter((mutant) => !isTerminalVerdict(mutant.verdict)).slice(0, 5);
  const lines = [
    `Nyxfall Mutant Vigil — run ${state.runId}`,
    `target ${state.target}${state.sample ? ' (sample fixture — not production code)' : ''}`,
    `mutants ${state.mutants.length}: ${tally}`,
    next
      ? `next: ${next.id}  ${next.file}:${next.line}  ${next.mutator}  score=${next.score}`
      : 'next: nothing schedulable',
  ];
  if (open.length > 0) {
    lines.push('queue:');
    open.forEach((mutant, index) => {
      lines.push(`  ${index + 1}. ${mutant.file}:${mutant.line} ${mutant.mutator} score=${mutant.score}`);
    });
  }
  return lines;
}

async function summariseLatest(baseDir: string, requested?: string): Promise<void> {
  const runId = requested ?? (await latestRunId(baseDir));
  if (!runId) {
    throw new Error(`No runs under ${baseDir}. Run \`vigil run\` first, then resume from its checkpoint.`);
  }
  const state = await loadCheckpoint(runId, { baseDir });
  if (!state) throw new Error(`No checkpoint for run ${runId} under ${baseDir}.`);
  console.log(summarise(state).join('\n'));
}

export async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === '--help' || command === '-h' || rest.includes('--help') || rest.includes('-h')) {
    console.log(USAGE);
    return;
  }
  if (command === 'run') {
    const options = parseRunOptions(rest);
    const result = await runVigil(options);
    console.log(renderRunSummary(result, options).join('\n'));
    return;
  }
  if (command === 'crew') {
    const options = parseRunOptions(rest);
    const result = await runCrewVigil(options);
    const lines = renderRunSummary(result, options);
    for (const outcome of result.outcomes) {
      const reason = outcome.reason ? ` - ${outcome.reason}` : '';
      lines.push(`  ${outcome.mutantId}: ${outcome.verdict} by ${outcome.agent}${reason}`);
    }
    console.log(lines.join('\n'));
    return;
  }
  const baseDir = process.env.VIGIL_RUNS_DIR ?? DEFAULT_RUNS_DIR;
  await summariseLatest(baseDir, command);
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  await main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`vigil: ${errorMessage(error)}`);
    process.exitCode = 1;
  });
}
