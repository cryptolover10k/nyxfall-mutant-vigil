import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Disposable git repositories for the worktree-based tests (Morrigan, Charon, vigil). */

const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Vigil Test',
  GIT_AUTHOR_EMAIL: 'vigil@example.test',
  GIT_COMMITTER_NAME: 'Vigil Test',
  GIT_COMMITTER_EMAIL: 'vigil@example.test',
  GIT_CONFIG_NOSYSTEM: '1',
};

function git(dir: string, args: readonly string[]): void {
  execFileSync('git', ['-c', 'commit.gpgsign=false', '-C', dir, ...args], { env: GIT_ENV, stdio: 'pipe' });
}

/** Creates a temp directory with the given files committed on a first commit. */
export async function createTempRepo(files: Readonly<Record<string, string>> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vigil-repo-'));
  git(dir, ['init', '-q']);
  for (const [path, content] of Object.entries(files)) {
    await writeFileAt(dir, path, content);
  }
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'fixture']);
  return dir;
}

export async function writeFileAt(dir: string, path: string, content: string): Promise<string> {
  const full = join(dir, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content, 'utf8');
  return full;
}

/** Writes an executable-free node script and returns `node <script>` as a shell command. */
export async function writeNodeScript(dir: string, name: string, body: string): Promise<string> {
  const path = await writeFileAt(dir, name, body);
  return `${process.execPath} ${path}`;
}

export async function removeTempDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}
