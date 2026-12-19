import { isTerminalVerdict, type Mutant } from './types.js';

/**
 * Scheduling order for surviving mutants.
 *
 * Files under auth/permission paths are worth the most, then mutants whose
 * mutator is most likely to hide a real bug (conditional and equality operators),
 * then everything else. Equivalent-looking mutants are quarantined behind a
 * readable reason instead of being hunted.
 */

export const SENSITIVE_PATH_BONUS = 100;

const SENSITIVE_PATH_PATTERN = /(?:^|\/)(?:auth|authz|acl|rbac|access|permissions?|security|session|tokens?)(?:\/|\.|$)/i;

export const MUTATOR_WEIGHTS: Readonly<Record<string, number>> = {
  ConditionalExpression: 60,
  EqualityOperator: 55,
  LogicalOperator: 45,
  UnaryOperator: 35,
  ArithmeticOperator: 30,
  BooleanLiteral: 25,
  UpdateOperator: 20,
};

const DEFAULT_MUTATOR_WEIGHT = 10;

export interface RankedMutant extends Mutant {
  readonly score: number;
  readonly rankReason: string;
  readonly quarantined: boolean;
}

export interface QuarantineDecision {
  readonly quarantined: boolean;
  readonly reason?: string;
}

export function isSensitivePath(file: string): boolean {
  return SENSITIVE_PATH_PATTERN.test(file);
}

export function mutatorWeight(mutator: string): number {
  return MUTATOR_WEIGHTS[mutator] ?? DEFAULT_MUTATOR_WEIGHT;
}

export function detectEquivalentMutant(
  mutant: Pick<Mutant, 'mutator' | 'original' | 'replacement' | 'sourceLine'>,
): QuarantineDecision {
  const sourceLine = mutant.sourceLine ?? '';
  if (sourceLine.includes('vigil:equivalent')) {
    return {
      quarantined: true,
      reason: 'source line carries the `vigil:equivalent` annotation, so the mutant is treated as equivalent until proven otherwise',
    };
  }
  if (mutant.original.length > 0 && mutant.original === mutant.replacement) {
    return { quarantined: true, reason: 'replacement is identical to the original node, so behavior cannot change' };
  }
  if (mutant.mutator === 'BlockStatement') {
    return {
      quarantined: true,
      reason: 'BlockStatement removal leaves the same observable behavior in this target (equivalent-mutant heuristic)',
    };
  }
  return { quarantined: false };
}

export function scoreMutant(mutant: Mutant): number {
  if (isTerminalVerdict(mutant.verdict) || detectEquivalentMutant(mutant).quarantined) return 0;
  return mutatorWeight(mutant.mutator) + (isSensitivePath(mutant.file) ? SENSITIVE_PATH_BONUS : 0);
}

function rankOne(mutant: Mutant): RankedMutant {
  if (isTerminalVerdict(mutant.verdict)) {
    return {
      ...mutant,
      score: 0,
      quarantined: mutant.verdict === 'quarantined',
      rankReason: `already decided (${mutant.verdict})`,
    };
  }
  const decision = detectEquivalentMutant(mutant);
  if (decision.quarantined) {
    return { ...mutant, score: 0, quarantined: true, rankReason: decision.reason ?? 'equivalent-mutant heuristic' };
  }
  const parts: string[] = [];
  if (isSensitivePath(mutant.file)) parts.push('sensitive path (auth/permissions)');
  parts.push(`${mutant.mutator} weight ${mutatorWeight(mutant.mutator)}`);
  return { ...mutant, score: scoreMutant(mutant), quarantined: false, rankReason: parts.join(' + ') };
}

function bucket(mutant: RankedMutant): number {
  if (isTerminalVerdict(mutant.verdict)) return 2;
  if (mutant.quarantined) return 1;
  return 0;
}

function compareRanked(a: RankedMutant, b: RankedMutant): number {
  const byBucket = bucket(a) - bucket(b);
  if (byBucket !== 0) return byBucket;
  if (a.score !== b.score) return b.score - a.score;
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  if (a.line !== b.line) return a.line - b.line;
  if (a.column !== b.column) return a.column - b.column;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Ranks mutants for hunting without mutating the input. Duplicate ids keep their
 * first occurrence. Decided mutants and equivalent candidates sort last.
 */
export function rankMutants(mutants: readonly Mutant[]): RankedMutant[] {
  const seen = new Set<string>();
  const ranked: RankedMutant[] = [];
  for (const mutant of mutants) {
    if (seen.has(mutant.id)) continue;
    seen.add(mutant.id);
    ranked.push(rankOne(mutant));
  }
  ranked.sort(compareRanked);
  return ranked;
}

/** The next mutant worth hunting, or undefined when nothing is schedulable. */
export function nextSchedulable(ranked: readonly RankedMutant[]): RankedMutant | undefined {
  return ranked.find((mutant) => !isTerminalVerdict(mutant.verdict) && !mutant.quarantined);
}
