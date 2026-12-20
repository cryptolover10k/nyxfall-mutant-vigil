/**
 * The Omega crew.
 *
 * Five agents sit over the same deterministic core the single-process vigil uses: Nyx schedules
 * a batch, Hecate ranks it, Morrigan writes one candidate test through Tirion, Charon applies the
 * mutation and verifies, and Selene writes the morning report. The agents drive those steps as
 * tool calls; they never decide a verdict. A mutant is killed only when Charon's three checks pass,
 * and the checkpoint, the run log and the report are still written by the core after every mutant.
 *
 * Two things are therefore deliberately separate:
 *   - the tool executors (`CrewToolImpls`), which wrap `runMorrigan`, `verifyCandidate`, `writeReport`
 *     and the Sonar gate, and are injected as fakes in tests;
 *   - the runner (`CrewRunner`), which turns the four crew tasks into Omega agent runs. Tests inject
 *     a scripted runner that calls the tool executors directly, so the batch logic is exercised with
 *     no network and no API key.
 */

import {
  agent,
  chatCompletionsModel,
  createOmega,
  defineCrew,
  tool,
  type JsonObject,
  type JsonValue,
  type ModelProvider,
  type OmegaAgent,
  type OmegaApp,
  type ToolDefinition,
} from '@future-agi/omega-core';
import { createRunState, runDir, saveCheckpoint } from '../core/checkpoint.js';
import { errorMessage } from '../core/exec.js';
import { rankMutants } from '../core/queue.js';
import { computeMetrics, writeReport } from '../core/report.js';
import { appendRunLog, type RunLogEventType } from '../core/runlog.js';
import {
  DEFAULT_SONAR_BRANCH,
  DEFAULT_SONAR_PROJECT_KEY,
  fetchQualityGate,
  skippedQualityGate,
  type SonarGate,
} from '../core/sonar.js';
import { adoptTestFiles, removeWorktree, runMorrigan } from '../core/tirion.js';
import { isTerminalVerdict, type AgentName, type HuntProgress, type Mutant, type RunState, type TerminalVerdict } from '../core/types.js';
import { verifyCandidate } from '../core/verifier.js';

export const DEFAULT_CREW_MODEL = 'qwen/qwen4-35b-a3b';
export const DEFAULT_CREW_BASE_URL = 'https://api.fortytwo.network/v1';
export const CREW_MODEL_ID = 'fortytwo';
export const DEFAULT_CREW_MAX_MUTANTS = 5;
export const DEFAULT_CREW_TIRION_CAP = 25;
/** Completed hunt attempts one mutant may receive before the core quarantines it. */
export const DEFAULT_MAX_HUNT_ATTEMPTS = 3;
export const CREW_MAX_HANDOFFS = 4;

export const CREW_TOOL_NAMES = [
  'rank_queue',
  'hunt_mutant',
  'verify_mutant',
  'write_report',
  'sonar_gate',
  'checkpoint_status',
] as const;
export type CrewToolName = (typeof CREW_TOOL_NAMES)[number];

/** The four ordered crew tasks. Nyx orchestrates; these run against one mutant. */
export const CREW_TASK_IDS = ['hecate-triage', 'morrigan-hunt', 'charon-verify', 'selene-record'] as const;
export type CrewTaskId = (typeof CREW_TASK_IDS)[number];

export interface CrewAgentDefinition {
  readonly id: AgentName;
  readonly name: string;
  readonly role: string;
  readonly tools: readonly CrewToolName[];
  readonly handoffs: readonly AgentName[];
  readonly instructions: string;
}

const NYX_INSTRUCTIONS = [
  'You are Nyx, the orchestrator of the Nyxfall mutant vigil.',
  'You schedule one batch of surviving mutants and keep the checkpoint honest.',
  'Call rank_queue to see the queue and checkpoint_status to see what is already decided.',
  'You never label a mutant killed: only Charon\'s verification can do that.',
].join(' ');

const HECATE_INSTRUCTIONS = [
  'You are Hecate, the triage agent.',
  'Call rank_queue and pick the highest-risk surviving mutant of the batch.',
  'A sensitive path (auth, permissions, session, token) outweighs everything else; then the mutator weight decides.',
  'Report the mutant id, its file and line, its score and the reason it ranked first. Never invent a verdict.',
].join(' ');

const MORRIGAN_INSTRUCTIONS = [
  'You are Morrigan, the test author.',
  'Call hunt_mutant with the mutant id from the task input, and nothing else.',
  'The tool runs Tirion in an isolated git worktree and admits only one new test file under tests/.',
  'Do not invent a verdict and do not claim the mutant is killed; Charon verifies.',
].join(' ');

const CHARON_INSTRUCTIONS = [
  'You are Charon, the verifier.',
  'Call verify_mutant with the mutant id from the task input.',
  'The tool applies the mutation, runs the candidate tests, restores the original source, repeats the original runs and runs the full suite.',
  'Report the kill or the rejection reason exactly as the tool returned it. You may not override it.',
].join(' ');

const SELENE_INSTRUCTIONS = [
  'You are Selene, the reporter.',
  'Call write_report to write the morning report, sonar_gate for the quality gate and checkpoint_status for the measured counts.',
  'Every number you state must come from those tools; estimate nothing.',
].join(' ');

export const CREW_AGENTS: readonly CrewAgentDefinition[] = [
  {
    id: 'nyx',
    name: 'Nyx',
    role: 'Orchestrator · checkpoints',
    tools: ['rank_queue', 'checkpoint_status'],
    handoffs: ['hecate'],
    instructions: NYX_INSTRUCTIONS,
  },
  {
    id: 'hecate',
    name: 'Hecate',
    role: 'Triage · ranking survivors',
    tools: ['rank_queue'],
    handoffs: ['morrigan'],
    instructions: HECATE_INSTRUCTIONS,
  },
  {
    id: 'morrigan',
    name: 'Morrigan',
    role: 'Testsmith · via Tirion',
    tools: ['hunt_mutant'],
    handoffs: ['charon'],
    instructions: MORRIGAN_INSTRUCTIONS,
  },
  {
    id: 'charon',
    name: 'Charon',
    role: 'Verifier · three checks',
    tools: ['verify_mutant'],
    handoffs: ['selene'],
    instructions: CHARON_INSTRUCTIONS,
  },
  {
    id: 'selene',
    name: 'Selene',
    role: 'Reporter · morning report',
    tools: ['write_report', 'sonar_gate', 'checkpoint_status'],
    handoffs: [],
    instructions: SELENE_INSTRUCTIONS,
  },
];

/** Raised when the crew is asked to build an Omega app without a model credential. */
export class CrewKeyError extends Error {
  constructor(
    message = 'the Omega crew needs FORTYTWO_API_KEY (it drives real agents); `vigil run` stays deterministic and needs no key',
  ) {
    super(message);
    this.name = 'CrewKeyError';
  }
}

// ---------------------------------------------------------------------------------------------
// Tool executors: the deterministic core behind the crew
// ---------------------------------------------------------------------------------------------

export interface HuntOutcome {
  readonly ok: boolean;
  readonly worktree?: string;
  readonly testFiles: readonly string[];
  readonly reason?: string;
  readonly note?: string;
  readonly evidence: readonly string[];
}

export interface VerifyOutcome {
  readonly verdict: 'killed' | 'rejected';
  readonly reason?: string;
  readonly evidence: readonly string[];
}

export interface ReportOutcome {
  readonly path: string;
}

/** What the crew tools do; the defaults are the real core, tests inject fakes. */
export interface CrewToolImpls {
  hunt(input: { readonly state: RunState; readonly mutant: Mutant }): Promise<HuntOutcome>;
  verify(input: { readonly state: RunState; readonly mutant: Mutant; readonly hunt: HuntOutcome }): Promise<VerifyOutcome>;
  report(input: { readonly state: RunState }): Promise<ReportOutcome>;
  sonar(input: { readonly state: RunState }): Promise<SonarGate>;
}

export interface CrewDeps {
  /** Repository to mutate; worktrees, checkpoints and prompts live under it. */
  readonly repoDir: string;
  readonly baseDir?: string;
  readonly maxMutants?: number;
  readonly tirionCap?: number;
  /** Overrides `DEFAULT_MAX_HUNT_ATTEMPTS`; a capped mutant is quarantined instead of re-hunted. */
  readonly maxHuntAttempts?: number;
  readonly skipSonar?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly apiKey?: string;
  readonly modelId?: string;
  readonly baseUrl?: string;
  /** Overrides for the real tool executors (tests, replays). */
  readonly impls?: Partial<CrewToolImpls>;
  /** Drives the four tasks; defaults to real Omega agent runs. */
  readonly runner?: CrewRunner;
}

export interface MutantJournal {
  readonly mutantId: string;
  readonly steps: string[];
  hunt?: HuntOutcome;
  verify?: VerifyOutcome;
}

export type ToolExecutor = (input: JsonObject) => Promise<JsonValue>;
export type CrewToolbox = Readonly<Record<CrewToolName, ToolExecutor>>;

export interface CrewPersistEvent {
  readonly type: RunLogEventType;
  readonly agent: AgentName;
  readonly mutantId?: string;
  readonly message: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

/**
 * What a tool needs: the mutable checkpoint, the in-memory journal and the writer that mirrors
 * every hunt step to `checkpoint.json` and `run.jsonl` before the tool returns to the agent.
 */
export interface CrewToolContext {
  /** Mutable so the tools always see the checkpoint the batch last wrote. */
  readonly holder: { state: RunState };
  readonly journal: Map<string, MutantJournal>;
  readonly persist: (event: CrewPersistEvent) => Promise<void>;
}

export interface CrewContext extends CrewToolContext {
  readonly toolbox: CrewToolbox;
}

function text(value: JsonValue | undefined, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function mutantIdFrom(input: JsonObject): string {
  return text(input.mutant_id);
}

function emptyState(repoDir: string): RunState {
  return createRunState({
    runId: 'crew-preview',
    target: repoDir,
    sample: false,
    agents: ['nyx', 'hecate', 'morrigan', 'charon', 'selene'],
  });
}

async function defaultHunt(deps: CrewDeps, state: RunState, mutant: Mutant): Promise<HuntOutcome> {
  const morrigan = await runMorrigan({
    repoDir: deps.repoDir,
    runId: state.runId,
    mutant,
    maxModelRequests: deps.tirionCap ?? DEFAULT_CREW_TIRION_CAP,
    baseDir: deps.baseDir ?? 'runs',
    env: deps.env ?? process.env,
  });
  const evidence = [`Morrigan worktree ${morrigan.worktree}`, ...(morrigan.note ? [morrigan.note] : [])];
  if (!morrigan.ok) {
    return {
      ok: false,
      worktree: morrigan.worktree,
      testFiles: morrigan.testFiles,
      reason: morrigan.reason ?? 'Morrigan returned no admissible test file',
      evidence,
    };
  }
  return {
    ok: true,
    worktree: morrigan.worktree,
    testFiles: morrigan.testFiles,
    evidence,
    ...(morrigan.note ? { note: morrigan.note } : {}),
  };
}

async function defaultVerify(
  deps: CrewDeps,
  mutant: Mutant,
  hunt: HuntOutcome,
): Promise<VerifyOutcome> {
  if (!hunt.worktree) {
    return { verdict: 'rejected', reason: 'the hunt left no worktree for Charon to verify', evidence: hunt.evidence };
  }
  try {
    const charon = await verifyCandidate({
      worktree: hunt.worktree,
      mutant,
      testFiles: hunt.testFiles,
      env: deps.env ?? process.env,
    });
    if (charon.verdict !== 'killed') {
      return {
        verdict: 'rejected',
        reason: charon.reason ?? 'Charon rejected the candidate test',
        evidence: [...charon.evidence, ...hunt.evidence],
      };
    }
    const copied = await adoptTestFiles(hunt.worktree, hunt.testFiles, deps.repoDir);
    return { verdict: 'killed', evidence: [...charon.evidence, ...hunt.evidence, ...copied] };
  } finally {
    await removeWorktree(deps.repoDir, hunt.worktree);
  }
}

export function resolveToolImpls(deps: CrewDeps): CrewToolImpls {
  const overrides = deps.impls ?? {};
  return {
    hunt: overrides.hunt ?? ((input) => defaultHunt(deps, input.state, input.mutant)),
    verify: overrides.verify ?? ((input) => defaultVerify(deps, input.mutant, input.hunt)),
    report: overrides.report ?? (async (input) => ({ path: await writeReport(input.state.runId, input.state, { baseDir: deps.baseDir ?? 'runs' }) })),
    sonar:
      overrides.sonar ??
      (async () => {
        if (deps.skipSonar) return skippedQualityGate('Sonar quality gate was not queried (--skip-sonar)');
        const env = deps.env ?? process.env;
        return await fetchQualityGate({
          projectKey: env.SONAR_PROJECT_KEY ?? DEFAULT_SONAR_PROJECT_KEY,
          branch: env.SONAR_BRANCH ?? DEFAULT_SONAR_BRANCH,
          ...(env.SONAR_TOKEN ? { token: env.SONAR_TOKEN } : {}),
        });
      }),
  };
}

function findMutant(state: RunState, mutantId: string): Mutant | undefined {
  return state.mutants.find((candidate) => candidate.id === mutantId);
}

/** True once a candidate test for this mutant is on disk and can be verified again. */
function hasWrittenTest(progress: HuntProgress | undefined): boolean {
  return progress?.huntOk === true && (progress.testFiles?.length ?? 0) > 0;
}

function huntOutcomeFromProgress(progress: HuntProgress | undefined): HuntOutcome | undefined {
  if (!progress || progress.step === 'scheduled' || progress.huntOk === undefined) return undefined;
  return {
    ok: progress.huntOk,
    ...(progress.worktree ? { worktree: progress.worktree } : {}),
    testFiles: [...(progress.testFiles ?? [])],
    ...(progress.huntReason ? { reason: progress.huntReason } : {}),
    evidence: [...(progress.evidence ?? [])],
  };
}

/** A completed hunt already on disk: calling the hunt impl again would only repeat Tirion. */
function cachedHunt(progress: HuntProgress | undefined): HuntOutcome | undefined {
  if (!hasWrittenTest(progress)) return undefined;
  if (progress?.step === 'scheduled') return undefined;
  return huntOutcomeFromProgress(progress);
}

/** A verification already decided on disk: the verdict is final and must not be re-run. */
function cachedVerify(progress: HuntProgress | undefined): VerifyOutcome | undefined {
  if (!progress || (progress.step !== 'verified' && progress.step !== 'decided') || !progress.verifyVerdict) return undefined;
  return {
    verdict: progress.verifyVerdict,
    ...(progress.verifyReason ? { reason: progress.verifyReason } : {}),
    evidence: [...(progress.evidence ?? [])],
  };
}

function huntPayload(outcome: HuntOutcome): JsonObject {
  return {
    ok: outcome.ok,
    test_files: [...outcome.testFiles],
    ...(outcome.reason ? { reason: outcome.reason } : {}),
  };
}

function verifyPayload(outcome: VerifyOutcome): JsonObject {
  const payload: JsonObject = { verdict: outcome.verdict, evidence: [...outcome.evidence] };
  if (outcome.reason) payload.reason = outcome.reason;
  return payload;
}

function journalFor(context: CrewToolContext, mutantId: string): MutantJournal {
  const existing = context.journal.get(mutantId);
  if (existing) return existing;
  const entry: MutantJournal = { mutantId, steps: [] };
  context.journal.set(mutantId, entry);
  return entry;
}

function record(context: CrewToolContext, mutantId: string, step: string): MutantJournal {
  const entry = journalFor(context, mutantId);
  entry.steps.push(step);
  return entry;
}

/** Builds the six tool executors over one crew context. Pure apart from the journal. */
export function createToolbox(deps: CrewDeps, context: CrewToolContext): CrewToolbox {
  const impls = resolveToolImpls(deps);
  const current = (): RunState => context.holder.state;

  const rank: ToolExecutor = async (input) => {
    const limit = typeof input.limit === 'number' && Number.isInteger(input.limit) ? input.limit : 10;
    const ranked = rankMutants(current().mutants)
      .filter((mutant) => !isTerminalVerdict(mutant.verdict) && !mutant.quarantined)
      .slice(0, limit);
    return {
      queue: ranked.map((mutant) => ({
        id: mutant.id,
        file: mutant.file,
        line: mutant.line,
        mutator: mutant.mutator,
        score: mutant.score,
        rank_reason: mutant.rankReason,
      })),
    };
  };

  const hunt: ToolExecutor = async (input) => {
    const mutantId = mutantIdFrom(input);
    const mutant = findMutant(current(), mutantId);
    if (!mutant) return { ok: false, reason: `mutant ${JSON.stringify(mutantId)} is not in this checkpoint` };

    // A test already written for this mutant comes from the checkpoint, never from Tirion again.
    const resumed = cachedHunt(mutant.hunt);
    if (resumed) {
      record(context, mutantId, 'hunt_mutant cached');
      journalFor(context, mutantId).hunt = resumed;
      return huntPayload(resumed);
    }

    try {
      const outcome = await impls.hunt({ state: current(), mutant });
      record(context, mutantId, 'hunt_mutant');
      journalFor(context, mutantId).hunt = outcome;
      // Only a completed hunt attempt counts: an interrupted one must not exhaust the cap.
      const attempts = mutant.attempts + 1;
      const progress: HuntProgress = {
        step: outcome.ok ? 'test-written' : 'decided',
        ...(outcome.worktree ? { worktree: outcome.worktree } : {}),
        testFiles: [...outcome.testFiles],
        huntOk: outcome.ok,
        ...(outcome.reason ? { huntReason: outcome.reason } : {}),
        evidence: [...outcome.evidence],
        updatedAt: new Date().toISOString(),
      };
      context.holder.state = withMutant(current(), mutantId, { hunt: progress, attempts });
      await context.persist({
        type: 'checkpoint.saved',
        agent: 'morrigan',
        mutantId,
        message: `hunt step ${progress.step}`,
        data: { step: progress.step, testFiles: [...outcome.testFiles], attempts },
      });
      return huntPayload(outcome);
    } catch (error) {
      const reason = `the hunt failed: ${errorMessage(error)}`;
      record(context, mutantId, 'hunt_mutant failed');
      journalFor(context, mutantId).hunt = { ok: false, testFiles: [], reason, evidence: [reason] };
      return { ok: false, reason };
    }
  };

  const verify: ToolExecutor = async (input) => {
    const mutantId = mutantIdFrom(input);
    const mutant = findMutant(current(), mutantId);
    if (!mutant) return { verdict: 'rejected', reason: `mutant ${JSON.stringify(mutantId)} is not in this checkpoint` };
    const entry = journalFor(context, mutantId);

    // Charon already decided this mutant; the verdict is final and its worktree may be gone.
    const resumed = cachedVerify(mutant.hunt);
    if (resumed) {
      record(context, mutantId, 'verify_mutant cached');
      entry.verify = resumed;
      return verifyPayload(resumed);
    }

    const huntOutcome = entry.hunt ?? huntOutcomeFromProgress(mutant.hunt);
    if (!huntOutcome) {
      const reason = 'verify_mutant ran before hunt_mutant, so there is no candidate test to verify';
      record(context, mutantId, 'verify_mutant refused');
      entry.verify = { verdict: 'rejected', reason, evidence: [reason] };
      return { verdict: 'rejected', reason, evidence: [reason] };
    }
    if (!huntOutcome.ok) {
      const reason = huntOutcome.reason ?? 'the hunt produced no admissible test file, so nothing was verified';
      entry.verify = { verdict: 'rejected', reason, evidence: huntOutcome.evidence };
      return { verdict: 'rejected', reason, evidence: [...huntOutcome.evidence] };
    }
    try {
      const outcome = await impls.verify({ state: current(), mutant, hunt: huntOutcome });
      record(context, mutantId, 'verify_mutant');
      entry.verify = outcome;
      const progress: HuntProgress = {
        ...(mutant.hunt ?? {}),
        step: 'verified',
        verifyVerdict: outcome.verdict,
        ...(outcome.reason ? { verifyReason: outcome.reason } : {}),
        evidence: [...outcome.evidence],
        updatedAt: new Date().toISOString(),
      };
      context.holder.state = withMutant(current(), mutantId, { hunt: progress });
      await context.persist({
        type: 'checkpoint.saved',
        agent: 'charon',
        mutantId,
        message: `hunt step verified: ${outcome.verdict}`,
        data: { step: 'verified', verdict: outcome.verdict },
      });
      return verifyPayload(outcome);
    } catch (error) {
      const reason = `verification failed: ${errorMessage(error)}`;
      record(context, mutantId, 'verify_mutant failed');
      entry.verify = { verdict: 'rejected', reason, evidence: [reason] };
      return { verdict: 'rejected', reason, evidence: [reason] };
    }
  };

  const report: ToolExecutor = async () => {
    try {
      const outcome = await impls.report({ state: current() });
      const payload: JsonObject = { path: outcome.path };
      return payload;
    } catch (error) {
      const payload: JsonObject = { error: `the report could not be written: ${errorMessage(error)}` };
      return payload;
    }
  };

  const sonar: ToolExecutor = async () => {
    const gate = await impls.sonar({ state: current() });
    return {
      status: gate.status,
      passing: gate.passing,
      reason: gate.reason,
      failing: [...gate.failing],
    };
  };

  const checkpoint: ToolExecutor = async () => {
    const state = current();
    const metrics = computeMetrics(state);
    return {
      run_id: state.runId,
      target: state.target,
      total: metrics.total,
      killed: metrics.killed,
      quarantined: metrics.quarantined,
      rejected: metrics.rejected,
      pending: metrics.pending,
      hunting: metrics.hunting,
      score_before: metrics.scoreBefore,
      score_after: metrics.scoreAfter,
      checkpoint: runDir(state.runId, deps.baseDir ?? 'runs'),
    };
  };

  return { rank_queue: rank, hunt_mutant: hunt, verify_mutant: verify, write_report: report, sonar_gate: sonar, checkpoint_status: checkpoint };
}

export function createCrewContext(state: RunState, deps: CrewDeps): CrewContext {
  const holder = { state };
  const journal = new Map<string, MutantJournal>();
  const persist = (event: CrewPersistEvent): Promise<void> => persistCrewState(deps, holder, event);
  const toolContext: CrewToolContext = { holder, journal, persist };
  return { ...toolContext, toolbox: createToolbox(deps, toolContext) };
}

// ---------------------------------------------------------------------------------------------
// The runner: four ordered tasks on one Omega app
// ---------------------------------------------------------------------------------------------

export interface CrewKickoffInput {
  readonly runId: string;
  readonly mutant: Mutant;
  /** The executor map, so an offline runner can drive the same deterministic tools. */
  readonly tools: CrewToolbox;
}

export interface CrewKickoffResult {
  readonly taskIds: readonly string[];
  readonly output?: JsonValue;
}

export interface CrewRunner {
  readonly name: string;
  kickoff(input: CrewKickoffInput): Promise<CrewKickoffResult>;
}

export interface CrewBuild {
  readonly app: OmegaApp;
  readonly model: ModelProvider;
  readonly modelId: string;
  readonly agents: readonly OmegaAgent[];
  readonly tools: readonly ToolDefinition[];
  readonly toolNames: readonly CrewToolName[];
  readonly context: CrewContext;
}

function resolveApiKey(deps: CrewDeps): string {
  const key = (deps.apiKey ?? deps.env?.FORTYTWO_API_KEY ?? process.env.FORTYTWO_API_KEY ?? '').trim();
  if (key.length === 0) throw new CrewKeyError();
  return key;
}

function resolveModel(deps: CrewDeps): { model: ModelProvider; modelId: string; name: string } {
  const env = deps.env ?? process.env;
  const name = deps.modelId ?? env.NYXFALL_MODEL ?? DEFAULT_CREW_MODEL;
  const model = chatCompletionsModel({
    id: CREW_MODEL_ID,
    model: name,
    baseUrl: deps.baseUrl ?? env.OPENAI_BASE_URL ?? DEFAULT_CREW_BASE_URL,
    apiKey: resolveApiKey(deps),
  });
  return { model, modelId: CREW_MODEL_ID, name };
}

/** The Omega tool objects, bound to the crew context's toolbox. */
function crewTools(context: CrewContext): ToolDefinition[] {
  return [
    tool<JsonObject, JsonValue>({
      name: 'rank_queue',
      description: 'Rank the surviving mutants of this checkpoint by risk and return the top of the queue.',
      inputSchema: { limit: 'integer' },
      execute: (input: JsonObject) => context.toolbox.rank_queue(input),
    }),
    tool<JsonObject, JsonValue>({
      name: 'hunt_mutant',
      description: 'Run Morrigan (Tirion) in an isolated worktree to write one candidate test for a mutant. Returns whether an admissible test file appeared.',
      inputSchema: { mutant_id: 'string' },
      execute: (input: JsonObject) => context.toolbox.hunt_mutant(input),
    }),
    tool<JsonObject, JsonValue>({
      name: 'verify_mutant',
      description: 'Run Charon: apply the mutation, run the candidate tests, restore the source, repeat, run the full suite. The verdict is final.',
      inputSchema: { mutant_id: 'string' },
      execute: (input: JsonObject) => context.toolbox.verify_mutant(input),
    }),
    tool<JsonObject, JsonValue>({
      name: 'write_report',
      description: 'Write the Selene Grimoire morning report for this run and return its path.',
      execute: () => context.toolbox.write_report({}),
    }),
    tool<JsonObject, JsonValue>({
      name: 'sonar_gate',
      description: 'Read the SonarCloud quality gate for this project and branch.',
      execute: () => context.toolbox.sonar_gate({}),
    }),
    tool<JsonObject, JsonValue>({
      name: 'checkpoint_status',
      description: 'Return the measured counts and mutation score of this checkpoint.',
      execute: () => context.toolbox.checkpoint_status({}),
    }),
  ];
}

/**
 * Builds the five-agent app. Throws `CrewKeyError` when no model credential is available, because
 * a crew without a model cannot run; the deterministic `vigil run` path needs no key.
 */
export function buildCrew(deps: CrewDeps, context: CrewContext = createCrewContext(emptyState(deps.repoDir), deps)): CrewBuild {
  const { model, modelId } = resolveModel(deps);
  const tools = crewTools(context);
  const byName = new Map(tools.map((definition) => [definition.name, definition]));
  const agents = CREW_AGENTS.map((definition) =>
    agent({
      id: definition.id,
      name: definition.name,
      description: definition.role,
      instructions: definition.instructions,
      model: modelId,
      tools: definition.tools.map((name) => {
        const found = byName.get(name);
        if (!found) throw new Error(`crew agent ${definition.id} names an unknown tool ${name}`);
        return found;
      }),
      handoffs: [...definition.handoffs],
    }),
  );
  const app = createOmega({ providers: [model], agents, defaultAgent: 'nyx' });
  return { app, model, modelId, agents, tools, toolNames: [...CREW_TOOL_NAMES], context };
}

/** The tasks `defineCrew` runs for one mutant, in order, with earlier outputs as context. */
export const CREW_TASKS = [
  {
    id: 'hecate-triage',
    agent: 'hecate' as AgentName,
    description: 'Triage the batch: call rank_queue and name the highest-risk surviving mutant. Mutant id: {mutant_id}.',
    expectedOutput: 'One line: mutant id, file:line, score and the reason it ranked first.',
    context: [] as string[],
  },
  {
    id: 'morrigan-hunt',
    agent: 'morrigan' as AgentName,
    description: 'Hunt mutant {mutant_id}: call hunt_mutant with mutant_id {mutant_id} and report whether an admissible test file existed.',
    expectedOutput: 'One line: hunted or not, the test file paths, or the rejection reason returned by the tool.',
    context: ['hecate-triage'],
  },
  {
    id: 'charon-verify',
    agent: 'charon' as AgentName,
    description: 'Verify mutant {mutant_id}: call verify_mutant with mutant_id {mutant_id} and report the verdict exactly as returned.',
    expectedOutput: 'One line: killed or rejected, with the tool\'s reason and its evidence.',
    context: ['hecate-triage', 'morrigan-hunt'],
  },
  {
    id: 'selene-record',
    agent: 'selene' as AgentName,
    description: 'Record mutant {mutant_id}: call write_report, sonar_gate and checkpoint_status and summarise the measured numbers.',
    expectedOutput: 'One line: the verdict of this mutant and the measured run counts.',
    context: ['charon-verify'],
  },
];

/** A runner that drives the four tasks with real Omega agents (needs a credential). */
export function createOmegaCrewRunner(deps: CrewDeps, context: CrewContext): CrewRunner {
  let build: CrewBuild | undefined;
  return {
    name: 'omega',
    async kickoff(input: CrewKickoffInput): Promise<CrewKickoffResult> {
      build ??= buildCrew(deps, context);
      const crew = defineCrew({
        app: build.app,
        tasks: CREW_TASKS.map((task) => ({
          id: task.id,
          agent: task.agent,
          description: task.description,
          expectedOutput: task.expectedOutput,
          ...(task.context.length > 0 ? { context: task.context } : {}),
        })),
      });
      const result = await crew.kickoff({
        mutant_id: input.mutant.id,
        run_id: input.runId,
        mutant: {
          file: input.mutant.file,
          line: input.mutant.line,
          mutator: input.mutant.mutator,
          original: input.mutant.original,
          replacement: input.mutant.replacement,
        },
      });
      return { taskIds: result.tasks.map((task) => task.id), output: result.output };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The batch: one checkpoint write per mutant, decided by the core
// ---------------------------------------------------------------------------------------------

export interface CrewMutantOutcome {
  readonly mutantId: string;
  readonly verdict: TerminalVerdict;
  readonly agent: AgentName;
  readonly reason?: string;
  readonly evidence: readonly string[];
}

export interface CrewBatchResult {
  readonly state: RunState;
  readonly processed: readonly string[];
  readonly outcomes: readonly CrewMutantOutcome[];
  readonly sonar: SonarGate;
  readonly reportPath?: string;
}

const VERDICT_EVENTS: Readonly<Record<TerminalVerdict, RunLogEventType>> = {
  killed: 'mutant.killed',
  quarantined: 'mutant.quarantined',
  rejected: 'mutant.rejected',
};

function withMutant(state: RunState, mutantId: string, patch: Partial<Mutant>): RunState {
  const stamp = new Date().toISOString();
  return {
    ...state,
    updatedAt: stamp,
    mutants: state.mutants.map((mutant) => (mutant.id === mutantId ? { ...mutant, ...patch, updatedAt: stamp } : mutant)),
  };
}

/** The terminal decision closes the hunt progress, so a resume never reopens it. */
function decidedProgress(previous: HuntProgress | undefined, outcome: CrewMutantOutcome): HuntProgress {
  const stamp = new Date().toISOString();
  if (previous) return { ...previous, step: 'decided', updatedAt: stamp };
  return {
    step: 'decided',
    huntOk: false,
    ...(outcome.reason ? { huntReason: outcome.reason } : {}),
    evidence: [...outcome.evidence],
    updatedAt: stamp,
  };
}

async function persistCrewState(
  deps: CrewDeps,
  holder: { state: RunState },
  event: CrewPersistEvent,
): Promise<void> {
  const state = holder.state;
  await saveCheckpoint(state.runId, state, { baseDir: deps.baseDir ?? 'runs' });
  await appendRunLog(state.runId, event, { baseDir: deps.baseDir ?? 'runs' });
}

/** Reads the journal, never the model's prose: the deterministic core decides the verdict. */
export function decideOutcome(mutantId: string, journal: MutantJournal | undefined): CrewMutantOutcome {
  const verify = journal?.verify;
  if (verify) {
    if (verify.verdict === 'killed') {
      // Charon's three checks decided this kill; Selene only writes the report afterwards.
      return { mutantId, verdict: 'killed', agent: 'charon', evidence: [...verify.evidence] };
    }
    return {
      mutantId,
      verdict: 'rejected',
      agent: 'charon',
      reason: verify.reason ?? 'the candidate test did not kill the mutant',
      evidence: [...verify.evidence],
    };
  }
  const hunt = journal?.hunt;
  if (hunt && !hunt.ok) {
    return {
      mutantId,
      verdict: 'rejected',
      agent: 'morrigan',
      reason: hunt.reason ?? 'Morrigan returned no admissible test file',
      evidence: [...hunt.evidence],
    };
  }
  return {
    mutantId,
    verdict: 'rejected',
    agent: 'charon',
    reason: 'the crew left no verified decision for this mutant, so the core records a rejection rather than a kill',
    evidence: [...(journal?.steps ?? [])],
  };
}

/**
 * Processes ONE batch: the next `maxMutants` schedulable mutants, in rank order, through the four
 * crew tasks. The checkpoint and the run log are written after every mutant, so a kill -9 loses at
 * most the mutant that was in flight.
 */
export async function runCrewBatch(state: RunState, deps: CrewDeps): Promise<CrewBatchResult> {
  // A crew without a credential cannot hunt. Fail loudly instead of rejecting every mutant,
  // which would record dishonest verdicts in the checkpoint.
  if (!deps.runner) resolveApiKey(deps);
  const context = createCrewContext(state, deps);
  const runner = deps.runner ?? createOmegaCrewRunner(deps, context);
  const startState = context.holder.state;
  const ranked = rankMutants(startState.mutants);
  const limit = deps.maxMutants ?? DEFAULT_CREW_MAX_MUTANTS;
  const cap = deps.maxHuntAttempts ?? DEFAULT_MAX_HUNT_ATTEMPTS;
  const open = ranked.filter((mutant) => !isTerminalVerdict(mutant.verdict) && !mutant.quarantined);
  // Mid-hunt mutants resume first: they already own a worktree or a written candidate test.
  const resumable = open.filter((mutant) => mutant.hunt?.step === 'test-written' || mutant.hunt?.step === 'verified');
  const resumableIds = new Set(resumable.map((mutant) => mutant.id));
  // A completed-attempt cap without cached hunt progress ends the mutant instead of re-hunting it.
  const exhausted = open.filter((mutant) => !resumableIds.has(mutant.id) && mutant.attempts >= cap);
  const schedulable = open.filter((mutant) => !resumableIds.has(mutant.id) && mutant.attempts < cap);
  const candidates = [...resumable, ...schedulable].slice(0, limit);

  context.holder.state = {
    ...startState,
    updatedAt: new Date().toISOString(),
    notes: [...startState.notes, `crew batch (${runner.name}): ${candidates.length} mutant(s) of ${ranked.length} ranked`],
  };
  await context.persist({
    type: 'agent.message',
    agent: 'nyx',
    message: `crew batch (${runner.name}): ${candidates.length} mutant(s) scheduled of ${ranked.length} ranked`,
    data: { queue: candidates.map((mutant) => ({ id: mutant.id, score: mutant.score })) },
  });

  for (const mutant of exhausted) {
    const reason = `hunt attempt cap reached (${mutant.attempts}/${cap} completed attempts): quarantined instead of hunting it again`;
    const progress: HuntProgress = {
      ...(mutant.hunt ?? {}),
      step: 'decided',
      huntReason: reason,
      updatedAt: new Date().toISOString(),
    };
    context.holder.state = withMutant(context.holder.state, mutant.id, {
      verdict: 'quarantined',
      agent: 'hecate',
      reason,
      hunt: progress,
    });
    await context.persist({
      type: 'mutant.quarantined',
      agent: 'hecate',
      mutantId: mutant.id,
      message: reason,
      data: { attempts: mutant.attempts, cap },
    });
  }

  const outcomes: CrewMutantOutcome[] = [];
  for (const candidate of candidates) {
    const scheduled = findMutant(context.holder.state, candidate.id) ?? candidate;
    // A resumed mutant keeps its written test; only a fresh hunt starts again at 'scheduled'.
    const resumed = hasWrittenTest(scheduled.hunt);
    context.holder.state = withMutant(context.holder.state, candidate.id, {
      verdict: 'hunting',
      agent: 'morrigan',
      ...(resumed ? {} : { hunt: { step: 'scheduled', updatedAt: new Date().toISOString() } }),
    });
    context.journal.delete(candidate.id);
    await context.persist({
      type: 'mutant.hunting',
      agent: 'hecate',
      mutantId: candidate.id,
      message: `crew hunting ${candidate.file}:${candidate.line} (${candidate.mutator})`,
      data: { score: candidate.score, rankReason: candidate.rankReason },
    });

    let outcome: CrewMutantOutcome;
    try {
      await runner.kickoff({ runId: context.holder.state.runId, mutant: candidate, tools: context.toolbox });
      outcome = decideOutcome(candidate.id, context.journal.get(candidate.id));
    } catch (error) {
      outcome = {
        mutantId: candidate.id,
        verdict: 'rejected',
        agent: 'charon',
        reason: `crew task failed: ${errorMessage(error)}`,
        evidence: [...(context.journal.get(candidate.id)?.steps ?? [])],
      };
    }

    context.holder.state = withMutant(context.holder.state, candidate.id, {
      verdict: outcome.verdict,
      agent: outcome.agent,
      ...(outcome.reason ? { reason: outcome.reason } : {}),
      hunt: decidedProgress(findMutant(context.holder.state, candidate.id)?.hunt, outcome),
    });
    await context.persist({
      type: VERDICT_EVENTS[outcome.verdict],
      agent: outcome.agent,
      mutantId: candidate.id,
      message: outcome.reason ?? outcome.verdict,
      data: { evidence: [...outcome.evidence] },
    });
    outcomes.push(outcome);
  }

  const impls = resolveToolImpls(deps);
  const sonar = await impls.sonar({ state: context.holder.state });
  let reportPath: string | undefined;
  try {
    reportPath = (await impls.report({ state: context.holder.state })).path;
    await appendRunLog(
      context.holder.state.runId,
      { type: 'report.written', agent: 'selene', message: `report ${reportPath}`, data: { sonar: sonar.status } },
      { baseDir: deps.baseDir ?? 'runs' },
    );
  } catch (error) {
    await appendRunLog(
      context.holder.state.runId,
      { type: 'error', agent: 'selene', message: `report failed: ${errorMessage(error)}` },
      { baseDir: deps.baseDir ?? 'runs' },
    );
  }

  return {
    state: context.holder.state,
    processed: outcomes.map((outcome) => outcome.mutantId),
    outcomes,
    sonar,
    ...(reportPath ? { reportPath } : {}),
  };
}
