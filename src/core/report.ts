import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_RUNS_DIR, runDir } from './checkpoint.js';
import { rankMutants } from './queue.js';
import type { Mutant, RunState } from './types.js';

/**
 * Selene Grimoire — the morning report.
 *
 * Mutation score = killed / viable, with viable = total - quarantined - rejected.
 * "Before" counts only kills from the baseline StrykerJS run; "after" adds the
 * kills the vigil found overnight. Every number is computed from the run state,
 * never estimated.
 *
 * The checkpoint only holds the mutants this run queued, so a hunted subset can never
 * reconstruct the measured baseline. When the run carries `state.baseline` (recorded
 * from the Stryker batch) the before/after scores are computed over those totals and
 * the subset is only used to count the hunted kills; older checkpoints without a
 * baseline fall back to the checkpoint's own kill tally.
 */

export interface RunMetrics {
  readonly total: number;
  readonly killed: number;
  readonly killedByBaseline: number;
  readonly killedByHunting: number;
  readonly quarantined: number;
  readonly rejected: number;
  readonly pending: number;
  readonly hunting: number;
  readonly viable: number;
  /** Kills the before score counts (the Stryker baseline total when recorded). */
  readonly baselineKilled: number;
  /** Kills the after score counts: baseline kills plus the vigil's hunted kills. */
  readonly measuredKills: number;
  readonly scoreBefore: number;
  readonly scoreAfter: number;
  readonly improvement: number;
}

export function computeMetrics(state: RunState): RunMetrics {
  let killedByBaseline = 0;
  let killedByHunting = 0;
  let quarantined = 0;
  let rejected = 0;
  let pending = 0;
  let hunting = 0;

  for (const mutant of state.mutants) {
    switch (mutant.verdict) {
      case 'killed':
        if (mutant.baselineKilled) killedByBaseline += 1;
        else killedByHunting += 1;
        break;
      case 'quarantined':
        quarantined += 1;
        break;
      case 'rejected':
        rejected += 1;
        break;
      case 'hunting':
        hunting += 1;
        break;
      case 'pending':
        pending += 1;
        break;
    }
  }

  const total = state.mutants.length;
  const killed = killedByBaseline + killedByHunting;
  const recordViable = Math.max(total - quarantined - rejected, 0);
  const baseline = state.baseline;
  const viable = baseline ? Math.max(baseline.viable, 0) : recordViable;
  const baselineKilled = baseline ? Math.max(baseline.killed, 0) : killedByBaseline;
  const measuredKills = baselineKilled + killedByHunting;
  const scoreBefore = viable === 0 ? 0 : baselineKilled / viable;
  const scoreAfter = viable === 0 ? 0 : measuredKills / viable;

  return {
    total,
    killed,
    killedByBaseline,
    killedByHunting,
    quarantined,
    rejected,
    pending,
    hunting,
    viable,
    baselineKilled,
    measuredKills,
    scoreBefore,
    scoreAfter,
    improvement: scoreAfter - scoreBefore,
  };
}

export interface ReportOptions {
  readonly now?: Date;
  readonly queueLimit?: number;
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function scoreLabel(score: number, viable: number): string {
  return viable === 0 ? 'n/a (no viable mutants)' : pct(score);
}

function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function describe(mutant: Mutant): string {
  return `\`${cell(mutant.id)}\` (\`${cell(mutant.file)}:${mutant.line}\`)`;
}

export function renderReport(state: RunState, options: ReportOptions = {}): string {
  const metrics = computeMetrics(state);
  const generatedAt = (options.now ?? new Date()).toISOString();
  const queueLimit = options.queueLimit ?? 10;
  const lines: string[] = [];

  lines.push('# Nyxfall Mutant Vigil — Selene Grimoire', '');
  lines.push(`Run \`${state.runId}\` · target \`${state.target}\`${state.sample ? ' (sample fixture — not production code)' : ''}`);
  lines.push(`Window ${state.startedAt} → ${state.updatedAt} · report generated ${generatedAt}`);
  lines.push(`Agents on shift: ${state.agents.length > 0 ? state.agents.join(', ') : 'none recorded'}`);
  lines.push('');

  lines.push('## Verdict counts', '');
  lines.push('| Verdict | Count |');
  lines.push('| --- | ---: |');
  lines.push(`| killed | ${metrics.killed} |`);
  lines.push(`| quarantined | ${metrics.quarantined} |`);
  lines.push(`| rejected | ${metrics.rejected} |`);
  lines.push(`| hunting | ${metrics.hunting} |`);
  lines.push(`| pending | ${metrics.pending} |`);
  lines.push(`| **total** | **${metrics.total}** |`);
  lines.push('');

  lines.push('## Mutation score', '');
  lines.push('| Stage | Killed | Viable | Score |');
  lines.push('| --- | ---: | ---: | ---: |');
  lines.push(`| before (baseline StrykerJS) | ${metrics.baselineKilled} | ${metrics.viable} | ${scoreLabel(metrics.scoreBefore, metrics.viable)} |`);
  lines.push(`| after (vigil) | ${metrics.measuredKills} | ${metrics.viable} | ${scoreLabel(metrics.scoreAfter, metrics.viable)} |`);
  lines.push('');
  lines.push(
    metrics.viable === 0
      ? 'No viable mutants were recorded, so no score is claimed.'
      : `Delta ${metrics.improvement >= 0 ? '+' : ''}${(metrics.improvement * 100).toFixed(1)} points; ${metrics.killedByHunting} kill(s) came from hunted tests.`,
  );
  lines.push('');

  const ranked = rankMutants(state.mutants);
  const open = ranked.filter((mutant) => mutant.verdict === 'pending' || mutant.verdict === 'hunting').slice(0, queueLimit);
  lines.push('## Queue (next up)', '');
  if (open.length === 0) {
    lines.push('- Nothing left to hunt.');
  } else {
    lines.push('| # | Mutant | File:line | Mutator | Score | Why |');
    lines.push('| ---: | --- | --- | --- | ---: | --- |');
    open.forEach((mutant, index) => {
      lines.push(
        `| ${index + 1} | \`${cell(mutant.id)}\` | \`${cell(mutant.file)}:${mutant.line}\` | ${cell(mutant.mutator)} | ${mutant.score} | ${cell(mutant.rankReason)} |`,
      );
    });
  }
  lines.push('');

  lines.push('## Honest failures', '');
  const failures: string[] = [];
  let flagged = 0;
  for (const mutant of state.mutants) {
    if (mutant.verdict === 'rejected') {
      failures.push(`- ${describe(mutant)} rejected — ${cell(mutant.reason ?? 'no reason recorded')}`);
      flagged += 1;
    }
    if (mutant.verdict === 'quarantined') {
      failures.push(`- ${describe(mutant)} quarantined — ${cell(mutant.reason ?? 'no quarantine reason recorded')}`);
      flagged += 1;
    }
  }
  for (const mutant of state.mutants) {
    if (mutant.verdict === 'hunting') {
      failures.push(`- ${describe(mutant)} still hunting after ${mutant.attempts} attempt(s) — unresolved at report time`);
      flagged += 1;
    }
  }
  const untouched = state.mutants.filter((mutant) => mutant.verdict === 'pending').length;
  if (untouched > 0) {
    failures.push(`- ${untouched} mutant(s) never reached the hunter (still pending)`);
    flagged += 1;
  }
  if (flagged === 0) {
    failures.push('- Nothing was rejected or quarantined this run.');
  }
  if (state.sample) {
    failures.push('- Sample fixture: these numbers describe the bundled `src/sample` target only, not production code.');
  }
  lines.push(...failures);
  lines.push('');

  lines.push('## Method', '');
  lines.push(`All counts come from \`runs/${state.runId}/checkpoint.json\` (${metrics.total} mutant record(s)).`);
  if (state.baseline) {
    lines.push(
      `Baseline StrykerJS totals: ${state.baseline.killed} killed of ${state.baseline.viable} viable (${state.baseline.total} mutant(s), ${pct(state.baseline.score)}).`,
    );
  }
  lines.push('Mutation score = killed / viable, where viable = total − quarantined − rejected.');
  lines.push('Quarantine uses deterministic heuristics (annotation, no-op replacement, block removal) and is reported, never hidden.');
  lines.push('');

  return lines.join('\n');
}

export interface WriteReportOptions extends ReportOptions {
  readonly baseDir?: string;
}

/** Renders the Grimoire and writes it to `runs/<runId>/report.md`. */
export async function writeReport(
  runId: string,
  state: RunState,
  options: WriteReportOptions = {},
): Promise<string> {
  const dir = runDir(runId, options.baseDir ?? DEFAULT_RUNS_DIR);
  const file = join(dir, 'report.md');
  await mkdir(dir, { recursive: true });
  await writeFile(file, renderReport(state, options), 'utf8');
  return file;
}
