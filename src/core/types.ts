/**
 * Domain model shared by the vigil pipeline: agents, verdicts, mutants and run state.
 */

export const AGENT_NAMES = ['nyx', 'hecate', 'morrigan', 'charon', 'selene'] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

export const VERDICTS = ['pending', 'hunting', 'killed', 'quarantined', 'rejected'] as const;
export type Verdict = (typeof VERDICTS)[number];

export const TERMINAL_VERDICTS = ['killed', 'quarantined', 'rejected'] as const;
export type TerminalVerdict = (typeof TERMINAL_VERDICTS)[number];

export function isTerminalVerdict(verdict: Verdict): verdict is TerminalVerdict {
  return (TERMINAL_VERDICTS as readonly string[]).includes(verdict);
}

/** Ordered milestones of one mutant's hunt, persisted on `Mutant.hunt` after every step. */
export const HUNT_STEPS = ['scheduled', 'test-written', 'verified', 'decided'] as const;
export type HuntStep = (typeof HUNT_STEPS)[number];

/**
 * Crash-safe progress of a single mutant's hunt. Written after every crew step, so a restarted
 * crew resumes a half-hunted mutant instead of calling Tirion again for the same mutant.
 */
export interface HuntProgress {
  readonly step: HuntStep;
  readonly worktree?: string;
  readonly testFiles?: readonly string[];
  readonly huntOk?: boolean;
  readonly huntReason?: string;
  readonly evidence?: readonly string[];
  readonly verifyVerdict?: 'killed' | 'rejected';
  readonly verifyReason?: string;
  readonly updatedAt: string;
}

/** Bumped whenever the checkpoint shape changes; old checkpoints are rejected. */
export const CHECKPOINT_VERSION = 1;

/** What the baseline StrykerJS batch measured, independent of the hunted subset. */
export interface MutationBaseline {
  readonly killed: number;
  readonly viable: number;
  readonly total: number;
  readonly score: number;
}

export interface Mutant {
  readonly id: string;
  readonly file: string;
  readonly mutator: string;
  readonly line: number;
  readonly column: number;
  readonly original: string;
  readonly replacement: string;
  readonly verdict: Verdict;
  /** True when the baseline StrykerJS run already killed this mutant. */
  readonly baselineKilled: boolean;
  readonly attempts: number;
  readonly discoveredAt: string;
  readonly updatedAt: string;
  readonly agent?: AgentName;
  /** Why the mutant was quarantined or rejected. Required for both verdicts. */
  readonly reason?: string;
  /** Source line at the mutation point; feeds the equivalent-mutant heuristics. */
  readonly sourceLine?: string;
  /** Hunt progress persisted after every crew step; absent until the mutant is scheduled. */
  readonly hunt?: HuntProgress;
  /** End of the mutated span, when the report carries it; needed to apply the mutation. */
  readonly endLine?: number;
  readonly endColumn?: number;
  /** Stryker's own mutant id inside its JSON report, kept for traceability. */
  readonly strykerId?: string;
  /** Raw Stryker status (`Survived`, `NoCoverage`, ...), kept so reports stay honest. */
  readonly strykerStatus?: string;
}

export interface RunState {
  readonly checkpointVersion: number;
  readonly runId: string;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly target: string;
  /** Honesty flag: true when the target is the bundled sample fixture. */
  readonly sample: boolean;
  /**
   * Totals from the baseline StrykerJS batch. The checkpoint only records the mutants
   * this run considered, so the hunted subset cannot reconstruct the measured score;
   * absent in checkpoints written before baseline tracking existed.
   */
  readonly baseline?: MutationBaseline;
  readonly agents: readonly AgentName[];
  readonly mutants: readonly Mutant[];
  readonly notes: readonly string[];
}
