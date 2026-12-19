/**
 * Source-slice helpers shared by Nyx (reading the mutated text out of the report)
 * and Charon (re-applying that text in a worktree).
 *
 * Stryker reports 1-based line/column positions and the replacement text, never the
 * original text. The original is recovered by slicing the file's source between the
 * reported start and end positions, and Charon refuses to apply a mutation whose
 * slice no longer matches what the report described.
 */

import type { Mutant } from './types.js';

export interface SourceSpan {
  readonly start: number;
  readonly end: number;
}

export type MutationApplication =
  | { readonly ok: true; readonly content: string; readonly span: SourceSpan }
  | { readonly ok: false; readonly reason: string };

/**
 * Converts a 1-based line/column pair into a 0-based string offset.
 * Returns -1 when the position cannot exist in the given source.
 */
export function lineColumnToOffset(source: string, line: number, column: number): number {
  if (!Number.isInteger(line) || !Number.isInteger(column) || line < 1 || column < 1) return -1;
  let offset = 0;
  for (let current = 1; current < line; current += 1) {
    const nextBreak = source.indexOf('\n', offset);
    if (nextBreak < 0) return -1;
    offset = nextBreak + 1;
  }
  const lineBreak = source.indexOf('\n', offset);
  const lineEnd = lineBreak < 0 ? source.length : lineBreak;
  const target = offset + column - 1;
  return target > lineEnd ? -1 : target;
}

/** The full text of a 1-based source line, or an empty string when out of range. */
export function sourceLineAt(source: string, line: number): string {
  if (!Number.isInteger(line) || line < 1) return '';
  const lines = source.split('\n');
  return lines[line - 1] ?? '';
}

type MutantSpan = Pick<Mutant, 'original' | 'replacement' | 'line' | 'column' | 'endLine' | 'endColumn'>;

function endOffset(source: string, mutant: MutantSpan, start: number): number | undefined {
  if (typeof mutant.endLine === 'number' && typeof mutant.endColumn === 'number') {
    const reported = lineColumnToOffset(source, mutant.endLine, mutant.endColumn);
    return reported < 0 ? undefined : reported;
  }
  return start + mutant.original.length;
}

/**
 * Replaces the mutated span with Stryker's replacement text, after checking that the
 * span still holds the reported original node. Applying a mutation to drifted source
 * would "kill" a mutant that no longer exists, so that is rejected instead.
 */
export function applyMutation(source: string, mutant: MutantSpan): MutationApplication {
  const start = lineColumnToOffset(source, mutant.line, mutant.column);
  if (start < 0) {
    return { ok: false, reason: `mutation location ${mutant.line}:${mutant.column} does not exist in the source` };
  }
  const end = endOffset(source, mutant, start);
  if (end === undefined || end < start) {
    return { ok: false, reason: `mutation span ending at ${mutant.endLine ?? '?'}:${mutant.endColumn ?? '?'} is invalid` };
  }
  const actual = source.slice(start, end);
  if (mutant.original.length > 0 && actual !== mutant.original) {
    return {
      ok: false,
      reason: `source slice ${JSON.stringify(actual)} does not match the reported original ${JSON.stringify(mutant.original)}`,
    };
  }
  if (actual.length === 0 && mutant.replacement.length === 0) {
    return { ok: false, reason: 'the mutation span is empty, so applying it cannot change behavior' };
  }
  return {
    ok: true,
    span: { start, end },
    content: `${source.slice(0, start)}${mutant.replacement}${source.slice(end)}`,
  };
}

/** Recovers the original text of a reported mutation from a known source file. */
export function extractOriginal(
  source: string,
  start: { readonly line: number; readonly column: number },
  end: { readonly line: number; readonly column: number } | undefined,
): string {
  if (source.length === 0) return '';
  const from = lineColumnToOffset(source, start.line, start.column);
  if (from < 0) return '';
  const to = end ? lineColumnToOffset(source, end.line, end.column) : from;
  if (to < 0 || to < from) return '';
  return source.slice(from, to);
}
