import { access, lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  auditWorktreeChanges,
  buildMorriganPrompt,
  isAllowedTestPath,
  mutantSlug,
  parseWorktreeStatus,
  runMorrigan,
} from '../../src/core/tirion.js';
import { createTempRepo, writeFileAt, writeNodeScript } from '../support/temp-repo.js';
import { LIMIT_SOURCE, makeLimitMutant } from './fixtures.js';

const tempDirs: string[] = [];

async function gitRepo(): Promise<string> {
  const dir = await createTempRepo({ 'src/sample/limit.ts': LIMIT_SOURCE });
  tempDirs.push(dir);
  return dir;
}

async function plainDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vigil-plain-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('mutantSlug', () => {
  it('is a stable directory-safe name', () => {
    const slug = mutantSlug(makeLimitMutant());
    expect(slug).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(slug).toBe(mutantSlug(makeLimitMutant()));
    expect(slug.startsWith('src-sample-limit.ts-2-7-ConditionalExpression')).toBe(true);
  });

  it('keeps mutants with the same stem apart', () => {
    expect(mutantSlug(makeLimitMutant({ id: 'a-1' }))).not.toBe(mutantSlug(makeLimitMutant({ id: 'a-2' })));
  });
});

describe('test allowlist', () => {
  it('admits added or modified test files under tests/', () => {
    expect(isAllowedTestPath('tests/hunt/killed.test.ts')).toBe(true);
    expect(isAllowedTestPath('tests/core/queue.spec.tsx')).toBe(true);
  });

  it('rejects source, config, escaping and non-test paths', () => {
    expect(isAllowedTestPath('src/sample/limit.ts')).toBe(false);
    expect(isAllowedTestPath('vitest.config.ts')).toBe(false);
    expect(isAllowedTestPath('tests/hunt/helper.ts')).toBe(false);
    expect(isAllowedTestPath('../tests/hunt/killed.test.ts')).toBe(false);
    expect(isAllowedTestPath('/tests/hunt/killed.test.ts')).toBe(false);
    expect(isAllowedTestPath('tests\\hunt\\killed.test.ts')).toBe(false);
  });
});

describe('parseWorktreeStatus and auditWorktreeChanges', () => {
  it('parses porcelain status including renames', () => {
    const changes = parseWorktreeStatus(
      '?? tests/hunt/killed.test.ts\n M src/sample/limit.ts\nR  tests/old.test.ts -> tests/new.test.ts\n',
    );
    expect(changes).toEqual([
      { status: '??', path: 'tests/hunt/killed.test.ts' },
      { status: 'M', path: 'src/sample/limit.ts' },
      { status: 'R', path: 'tests/new.test.ts', previousPath: 'tests/old.test.ts' },
    ]);
  });

  it('admits a single new test file', () => {
    const audit = auditWorktreeChanges([{ status: '??', path: 'tests/hunt/killed.test.ts' }]);
    expect(audit).toEqual({ allowed: true, testFiles: ['tests/hunt/killed.test.ts'], rejected: [] });
  });

  it('rejects source edits and names them', () => {
    const audit = auditWorktreeChanges([
      { status: '??', path: 'tests/hunt/killed.test.ts' },
      { status: 'M', path: 'src/sample/limit.ts' },
    ]);
    expect(audit.allowed).toBe(false);
    expect(audit.rejected).toEqual(['src/sample/limit.ts']);
    expect(audit.reason).toContain('outside the tests/ allowlist');
  });

  it('rejects deletions of existing tests', () => {
    const audit = auditWorktreeChanges([{ status: 'D', path: 'tests/sample/pricing.test.ts' }]);
    expect(audit.allowed).toBe(false);
    expect(audit.rejected).toEqual(['tests/sample/pricing.test.ts (deleted)']);
  });

  it('rejects an empty change set', () => {
    const audit = auditWorktreeChanges([]);
    expect(audit.allowed).toBe(false);
    expect(audit.reason).toContain('no new test file');
  });

  it('ignores exactly the node_modules entry the vigil linked into the worktree', () => {
    const changes = [
      { status: '??', path: 'node_modules' },
      { status: '??', path: 'tests/hunt/killed.test.ts' },
    ];

    const withoutIgnore = auditWorktreeChanges(changes);
    expect(withoutIgnore.allowed).toBe(false);
    expect(withoutIgnore.rejected).toEqual(['node_modules']);

    expect(auditWorktreeChanges(changes, { ignore: ['node_modules'] })).toEqual({
      allowed: true,
      testFiles: ['tests/hunt/killed.test.ts'],
      rejected: [],
    });
  });

  it('matches ignored entries with a directory-style trailing slash', () => {
    const audit = auditWorktreeChanges(
      [{ status: '??', path: 'node_modules/' }, { status: '??', path: 'tests/hunt/killed.test.ts' }],
      { ignore: ['node_modules'] },
    );
    expect(audit).toEqual({ allowed: true, testFiles: ['tests/hunt/killed.test.ts'], rejected: [] });
  });

  it('matches ignored entries that carry several trailing slashes', () => {
    const audit = auditWorktreeChanges(
      [{ status: '??', path: 'node_modules///' }, { status: '??', path: 'tests/hunt/killed.test.ts' }],
      { ignore: ['node_modules'] },
    );
    expect(audit).toEqual({ allowed: true, testFiles: ['tests/hunt/killed.test.ts'], rejected: [] });
  });

  it('still rejects files written inside an ignored entry', () => {
    const audit = auditWorktreeChanges([{ status: '??', path: 'node_modules/evil/index.js' }], {
      ignore: ['node_modules'],
    });
    expect(audit.allowed).toBe(false);
    expect(audit.rejected).toEqual(['node_modules/evil/index.js']);
  });
});

describe('buildMorriganPrompt', () => {
  it('states the mutant, the mutation and the allowlist', () => {
    const prompt = buildMorriganPrompt(makeLimitMutant(), { repoDir: '/repo', runId: 'run-1' });
    expect(prompt).toContain('src/sample/limit.ts');
    expect(prompt).toContain('Line: 2, column: 7');
    expect(prompt).toContain('ConditionalExpression');
    expect(prompt).toContain('value >= 10');
    expect(prompt).toContain('false');
    expect(prompt).toContain('tests/hunt/');
    expect(prompt).toContain('ONE new test file');
    expect(prompt).toContain('run-1');
    expect(prompt).toContain('Do not run Stryker');
  });
});

describe('runMorrigan', () => {
  it('creates an isolated worktree and returns the admissible test file', async () => {
    const dir = await gitRepo();
    const command = await writeNodeScript(
      dir,
      'stub-tirion.mjs',
      [
        "import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';",
        'const args = process.argv.slice(2);',
        "const promptArg = args[args.indexOf('--prompt') + 1] ?? '';",
        "const prompt = promptArg.startsWith('@') ? readFileSync(promptArg.slice(1), 'utf8') : '';",
        "mkdirSync('tests/hunt', { recursive: true });",
        "writeFileSync('tests/hunt/killed.test.ts', 'export const promptChars = ' + prompt.length + ';\\n');",
        "console.log('stub tirion wrote one test for a prompt of ' + prompt.length + ' chars');",
      ].join('\n'),
    );

    const result = await runMorrigan({
      repoDir: dir,
      runId: 'run-test',
      mutant: makeLimitMutant(),
      command,
      maxModelRequests: 7,
    });

    expect(result.ok).toBe(true);
    expect(result.testFiles).toEqual(['tests/hunt/killed.test.ts']);
    expect(result.logTail).toContain('stub tirion wrote one test');
    expect(result.diff).toContain('tests/hunt/killed.test.ts');
    expect(result.exitCode).toBe(0);
    expect(result.cleanedUp).toBe(false);
    expect(await readFile(join(result.worktree, 'src/sample/limit.ts'), 'utf8')).toBe(LIMIT_SOURCE);
    expect(await readFile(join(result.worktree, 'tests/hunt/killed.test.ts'), 'utf8')).toContain('promptChars');
    expect(await readFile(join(dir, 'src/sample/limit.ts'), 'utf8')).toBe(LIMIT_SOURCE);
    await expect(access(join(dir, 'tests/hunt/killed.test.ts'))).rejects.toThrow();
    expect(await readFile(result.promptPath, 'utf8')).toContain('ONE new test file');
  });

  it('tolerates the node_modules symlink it links into the worktree', async () => {
    const dir = await createTempRepo({
      'src/sample/limit.ts': LIMIT_SOURCE,
      '.gitignore': 'node_modules/\n',
    });
    tempDirs.push(dir);
    await writeFileAt(dir, 'node_modules/vitest/index.js', 'export const version = 1;\n');

    const command = await writeNodeScript(
      dir,
      'stub-tirion-node-modules.mjs',
      [
        "import { mkdirSync, writeFileSync } from 'node:fs';",
        "mkdirSync('tests/hunt', { recursive: true });",
        "writeFileSync('tests/hunt/linked.test.ts', 'export const linked = true;\\n');",
        "console.log('stub tirion wrote one test beside the linked node_modules');",
      ].join('\n'),
    );

    const result = await runMorrigan({ repoDir: dir, runId: 'run-node-modules', mutant: makeLimitMutant(), command });

    expect((await lstat(join(result.worktree, 'node_modules'))).isSymbolicLink()).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.reason).toBeUndefined();
    expect(result.testFiles).toEqual(['tests/hunt/linked.test.ts']);
    expect(result.logTail).toContain('linked node_modules');
  });

  it('rejects and cleans up when Morrigan edits source', async () => {
    const dir = await gitRepo();
    const command = await writeNodeScript(
      dir,
      'stub-tirion-bad.mjs',
      [
        "import { mkdirSync, writeFileSync } from 'node:fs';",
        "mkdirSync('tests/hunt', { recursive: true });",
        "writeFileSync('tests/hunt/ok.test.ts', 'export const ok = true;\\n');",
        "writeFileSync('src/hack.ts', 'export const hack = 1;\\n');",
        "console.log('stub tirion also edited src/hack.ts');",
      ].join('\n'),
    );

    const result = await runMorrigan({ repoDir: dir, runId: 'run-bad', mutant: makeLimitMutant(), command });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('allowlist');
    expect(result.reason).toContain('src/hack.ts');
    expect(result.cleanedUp).toBe(true);
    await expect(access(result.worktree)).rejects.toThrow();
    await expect(access(join(dir, 'src/hack.ts'))).rejects.toThrow();
    await expect(access(join(dir, 'tests/hunt/ok.test.ts'))).rejects.toThrow();
  });

  it('reports a missing Tirion binary instead of throwing', async () => {
    const dir = await gitRepo();
    const result = await runMorrigan({
      repoDir: dir,
      runId: 'run-missing',
      mutant: makeLimitMutant(),
      command: 'vigil-definitely-not-a-real-binary',
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('could not run Tirion');
    expect(result.cleanedUp).toBe(true);
  });

  it('explains a worktree that cannot be created', async () => {
    const dir = await plainDir();
    const result = await runMorrigan({ repoDir: dir, runId: 'run-nogit', mutant: makeLimitMutant() });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('git worktree add failed');
    expect(result.cleanedUp).toBe(false);
  });
});
