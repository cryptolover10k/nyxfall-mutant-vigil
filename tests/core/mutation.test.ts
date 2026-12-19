import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { classifyStatus, collectMutants, parseMutationReport, scoreMutants, stableMutantId } from '../../src/core/mutation.js';
import { writeFileAt } from '../support/temp-repo.js';

const SOURCE = [
  'export function limit(value: number): number {',
  '  if (value >= 10) return 3;',
  '  return value + 1;',
  '}',
  '',
].join('\n');

const FILE = 'src/sample/limit.ts';

function fixture(): unknown {
  return {
    schemaVersion: '3',
    projectRoot: '/repo',
    files: {
      [FILE]: {
        language: 'typescript',
        source: SOURCE,
        mutants: [
          {
            id: '0',
            mutatorName: 'ConditionalExpression',
            replacement: 'false',
            status: 'Survived',
            location: { start: { line: 2, column: 7 }, end: { line: 2, column: 18 } },
          },
          {
            id: '1',
            mutatorName: 'EqualityOperator',
            replacement: '<',
            status: 'NoCoverage',
            location: { start: { line: 2, column: 13 }, end: { line: 2, column: 15 } },
          },
          {
            id: '2',
            mutatorName: 'ArithmeticOperator',
            replacement: '-',
            status: 'Killed',
            location: { start: { line: 3, column: 16 }, end: { line: 3, column: 17 } },
          },
          {
            id: '3',
            mutatorName: 'StringLiteral',
            replacement: '"1"',
            status: 'CompileError',
            location: { start: { line: 3, column: 18 }, end: { line: 3, column: 19 } },
          },
        ],
      },
    },
  };
}

const NOW = new Date('2025-01-01T00:00:00.000Z');
const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vigil-mutation-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('parseMutationReport', () => {
  it('keeps Stryker ids, statuses and the recovered original text', () => {
    const report = parseMutationReport(fixture(), { now: NOW });
    expect(report.mutants.map((mutant) => mutant.id)).toEqual([
      stableMutantId(FILE, 2, 7, 'ConditionalExpression'),
      stableMutantId(FILE, 2, 13, 'EqualityOperator'),
      stableMutantId(FILE, 3, 16, 'ArithmeticOperator'),
      stableMutantId(FILE, 3, 18, 'StringLiteral'),
    ]);
    const [survived] = report.mutants;
    expect(survived?.strykerId).toBe('0');
    expect(survived?.strykerStatus).toBe('Survived');
    expect(survived?.original).toBe('value >= 10');
    expect(survived?.replacement).toBe('false');
    expect(survived?.sourceLine).toBe('  if (value >= 10) return 3;');
    expect(survived?.endLine).toBe(2);
    expect(survived?.endColumn).toBe(18);
    expect(survived?.discoveredAt).toBe(NOW.toISOString());
  });

  it('maps statuses onto the queue honestly', () => {
    const report = parseMutationReport(fixture(), { now: NOW });
    expect(report.mutants.map((mutant) => mutant.verdict)).toEqual(['pending', 'pending', 'killed', 'quarantined']);
    expect(report.mutants[2]?.baselineKilled).toBe(true);
    expect(report.mutants[3]?.baselineKilled).toBe(false);
    expect(report.mutants[3]?.reason).toContain('compile');
  });

  it('scores kills over viable mutants only', () => {
    const report = parseMutationReport(fixture(), { now: NOW });
    expect(report.score).toEqual({
      total: 4,
      killed: 1,
      survived: 1,
      noCoverage: 1,
      notViable: 1,
      viable: 3,
      score: 1 / 3,
    });
    expect(scoreMutants([]).score).toBe(0);
  });

  it('rejects payloads that are not a Stryker report', () => {
    expect(() => parseMutationReport(null)).toThrow(/JSON object/);
    expect(() => parseMutationReport({ files: [] })).toThrow(/files object/);
  });

  it('quarantines unknown statuses instead of dropping them', () => {
    const decision = classifyStatus('SomethingNew');
    expect(decision.verdict).toBe('quarantined');
    expect(decision.reason).toContain('SomethingNew');
    expect(classifyStatus('Timeout')).toEqual({ verdict: 'killed', baselineKilled: true });
  });
});

describe('collectMutants', () => {
  it('reads the JSON report from the target directory', async () => {
    const target = await tempDir();
    const reportPath = 'reports/mutation/mutation.json';
    await writeFileAt(target, reportPath, JSON.stringify(fixture()));
    const report = await collectMutants({ target, reportPath, now: NOW });
    expect(report.reportPath).toBe(join(target, reportPath));
    expect(report.mutants).toHaveLength(4);
    expect(report.projectRoot).toBe('/repo');
  });

  it('explains a missing report instead of throwing ENOENT', async () => {
    const target = await tempDir();
    await expect(collectMutants({ target, reportPath: 'reports/mutation/mutation.json' })).rejects.toThrow(
      /no Stryker report/,
    );
  });

  it('explains a corrupt report', async () => {
    const target = await tempDir();
    await writeFileAt(target, 'reports/mutation/mutation.json', '{not json');
    await expect(collectMutants({ target, reportPath: 'reports/mutation/mutation.json' })).rejects.toThrow(
      /not valid JSON/,
    );
  });
});
