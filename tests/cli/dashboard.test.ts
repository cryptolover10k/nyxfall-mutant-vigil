import { once } from 'node:events';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRunState, saveCheckpoint } from '../../src/core/checkpoint.js';
import {
  DEFAULT_PUBLIC_DIR,
  LATEST_API_PATH,
  REPORT_PATH,
  contentTypeFor,
  createDashboardServer,
  handleRequest,
  loadLatestRun,
  parsePort,
  parseRequestPath,
  staticCandidates,
} from '../../src/cli/dashboard.js';
import { makeMutant } from '../core/fixtures.js';
import { createTempRepo } from '../support/temp-repo.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function emptyRunsDir(): Promise<string> {
  const dir = await createTempRepo({ 'src/sample/limit.ts': 'export const one = 1;\n' });
  tempDirs.push(dir);
  const runsDir = join(dir, 'runs');
  await mkdir(runsDir, { recursive: true });
  return runsDir;
}

/** One finished-looking run: checkpoint + latest.json + report.md, exactly as `vigil run` writes them. */
async function seededRun(): Promise<string> {
  const runsDir = await emptyRunsDir();
  const state = createRunState({
    runId: 'run-dash',
    target: '/tmp/target',
    sample: false,
    mutants: [makeMutant({ id: 'decided-1', verdict: 'killed' }), makeMutant({ id: 'open-1', verdict: 'pending' })],
  });
  await saveCheckpoint('run-dash', state, { baseDir: runsDir });
  const latest = {
    runId: 'run-dash',
    score: { before: 0.5, after: 1, improvement: 0.5 },
    counts: { pending: 1, hunting: 0, killed: 1, quarantined: 0, rejected: 0, total: 2 },
  };
  const dir = join(runsDir, 'run-dash');
  await writeFile(join(dir, 'latest.json'), `${JSON.stringify(latest)}\n`, 'utf8');
  await writeFile(join(dir, 'report.md'), '# The Grimoire\n\none measured paragraph\n', 'utf8');
  return runsDir;
}

describe('content types and routing', () => {
  it('serves only the page and one flat asset name, and rejects path traversal', () => {
    expect(staticCandidates('/', '/srv/public').map((entry) => entry.path)).toEqual([join('/srv/public', 'index.html')]);
    expect(staticCandidates('/index.html', '/srv/public')).toHaveLength(1);
    expect(staticCandidates('/assets/logo.png', '/srv/public').map((entry) => entry.path)).toEqual([
      join('/srv/public', 'assets', 'logo.png'),
      join('/srv/public', '..', 'assets', 'logo.png'),
    ]);
    expect(staticCandidates('/assets/../package.json', '/srv/public')).toEqual([]);
    expect(staticCandidates('/assets/sub/logo.png', '/srv/public')).toEqual([]);
    expect(staticCandidates('/package.json', '/srv/public')).toEqual([]);
    expect(contentTypeFor('index.html')).toBe('text/html; charset=utf-8');
    expect(contentTypeFor('logo.png')).toBe('image/png');
    expect(contentTypeFor('report.md')).toBe('text/markdown; charset=utf-8');
  });

  it('reads the request path without letting a query string or host through', () => {
    expect(parseRequestPath('/api/latest?x=1')).toBe(LATEST_API_PATH);
    expect(parseRequestPath(undefined)).toBe('/');
    expect(parseRequestPath('http://evil.test/../etc/passwd')).toBe('/etc/passwd');
  });

  it('defaults the port to 4173 and refuses nonsense', () => {
    expect(parsePort([], {})).toBe(4173);
    expect(parsePort([], { PORT: '8080' })).toBe(8080);
    expect(parsePort(['--port', '0'], {})).toBe(0);
    expect(() => parsePort(['--port', 'nope'], {})).toThrow(/port must be an integer/);
    expect(() => parsePort(['--port'], {})).toThrow(/needs a value/);
  });
});

describe('handleRequest', () => {
  it('serves the dashboard page', async () => {
    const response = await handleRequest('/', { publicDir: DEFAULT_PUBLIC_DIR });
    expect(response.status).toBe(200);
    expect(response.contentType).toContain('text/html');
    const html = response.body.toString();
    expect(html).toContain('Nyxfall Mutant Vigil');
    expect(html).toContain('/assets/logo.png');
    expect(html).toContain('SAMPLE DATA');
    expect(html).toContain('/api/latest');
  });

  it('serves the approved logo through /assets/logo.png', async () => {
    const response = await handleRequest('/assets/logo.png', { publicDir: DEFAULT_PUBLIC_DIR });
    expect(response.status).toBe(200);
    expect(response.contentType).toBe('image/png');
    expect(Buffer.isBuffer(response.body)).toBe(true);
    expect((response.body as Buffer).byteLength).toBeGreaterThan(1000);
  });

  it('answers /api/latest with the newest run, its checkpoint and its report', async () => {
    const runsDir = await seededRun();
    const response = await handleRequest(LATEST_API_PATH, { runsDir, publicDir: DEFAULT_PUBLIC_DIR });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body.toString()) as {
      runId: string;
      payload: { score: { after: number } };
      checkpoint: { mutants: { id: string; verdict: string }[] };
      report: string;
    };
    expect(body.runId).toBe('run-dash');
    expect(body.payload.score.after).toBe(1);
    expect(body.checkpoint.mutants.map((mutant) => mutant.id)).toEqual(['decided-1', 'open-1']);
    expect(body.report).toContain('The Grimoire');
  });

  it('answers nulls when no run exists, so the page can say SAMPLE DATA', async () => {
    const runsDir = await emptyRunsDir();
    const response = await handleRequest(LATEST_API_PATH, { runsDir, publicDir: DEFAULT_PUBLIC_DIR });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body.toString())).toMatchObject({ runId: null, payload: null, checkpoint: null, report: null });
    expect(await loadLatestRun(runsDir)).toEqual({ runId: null, payload: null, checkpoint: null, report: null });
  });

  it('serves the morning report as markdown and says so when there is none', async () => {
    const runsDir = await seededRun();
    const report = await handleRequest(REPORT_PATH, { runsDir, publicDir: DEFAULT_PUBLIC_DIR });
    expect(report.status).toBe(200);
    expect(report.contentType).toContain('text/markdown');
    expect(report.body.toString()).toContain('one measured paragraph');

    const empty = await emptyRunsDir();
    const missing = await handleRequest(REPORT_PATH, { runsDir: empty, publicDir: DEFAULT_PUBLIC_DIR });
    expect(missing.status).toBe(404);
    expect(missing.body.toString()).toContain('no morning report yet');
  });

  it('404s unknown paths instead of reading arbitrary files', async () => {
    const runsDir = await emptyRunsDir();
    for (const path of ['/package.json', '/assets/../../package.json', '/etc/passwd', '/favicon.ico']) {
      const response = await handleRequest(path, { runsDir, publicDir: DEFAULT_PUBLIC_DIR });
      expect(response.status).toBe(404);
    }
  });
});

describe('createDashboardServer', () => {
  it('listens, serves the page and the JSON endpoint over http', async () => {
    const runsDir = await seededRun();
    const server = createDashboardServer({ runsDir, publicDir: DEFAULT_PUBLIC_DIR });
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const { port } = server.address() as AddressInfo;

      const page = await fetch(`http://127.0.0.1:${port}/`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('Mutant queue');

      const api = await fetch(`http://127.0.0.1:${port}${LATEST_API_PATH}`);
      expect(api.headers.get('cache-control')).toBe('no-store');
      expect((await api.json() as { runId: string }).runId).toBe('run-dash');
    } finally {
      server.close();
      await once(server, 'close');
    }
  });

  it('keeps the page free of emoji and external assets', async () => {
    const html = await readFile(join(DEFAULT_PUBLIC_DIR, 'index.html'), 'utf8');
    expect(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(html)).toBe(false);
    expect(html).not.toMatch(/linear-gradient|box-shadow|glow/i);
    expect(html).not.toMatch(/https?:\/\//);
  });
});
