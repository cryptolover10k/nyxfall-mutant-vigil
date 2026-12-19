#!/usr/bin/env node
/**
 * Selene's dashboard: one static page plus a read-only JSON endpoint.
 *
 * The server has no dependencies and no state of its own. Every number on the page comes from
 * the newest `runs/<runId>/latest.json` (written by `vigil run`), the matching `checkpoint.json`
 * (decided mutants) and `report.md` (the Grimoire). When no run exists yet the API answers with
 * nulls and the page says SAMPLE DATA instead of inventing a run.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_RUNS_DIR, latestRunId, loadCheckpoint, runDir } from '../core/checkpoint.js';
import { errorMessage } from '../core/exec.js';
import type { RunState } from '../core/types.js';

export const DEFAULT_PORT = 4173;
export const DASHBOARD_MODULE_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PUBLIC_DIR = resolve(DASHBOARD_MODULE_DIR, '../../public');
export const LATEST_API_PATH = '/api/latest';
export const REPORT_PATH = '/report.md';
export const LOGO_PATH = '/assets/logo.png';

export const USAGE = [
  'usage: dashboard [options]',
  '',
  '  --port <n>        port to listen on (default: $PORT or 4173)',
  '  --runs <dir>      runs directory to read (default: $VIGIL_RUNS_DIR or runs)',
  '',
  'Serves public/index.html at /, the logo at /assets/logo.png, the newest run at',
  '/api/latest and its morning report at /report.md. Read-only: nothing is written.',
].join('\n');

export interface StaticCandidate {
  readonly path: string;
  readonly contentType: string;
  readonly binary: boolean;
}

const ASSET_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

export function contentTypeFor(name: string): string {
  const dot = name.lastIndexOf('.');
  const extension = dot >= 0 ? name.slice(dot).toLowerCase() : '';
  return CONTENT_TYPES[extension] ?? 'application/octet-stream';
}

export function resolvePublicDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.NYXFALL_PUBLIC_DIR;
  return configured && configured.length > 0 ? resolve(configured) : DEFAULT_PUBLIC_DIR;
}

/**
 * Maps a request path onto files that may be served. `/assets/*` is looked up in the page's own
 * folder first and in the repository's `assets/` second, so the approved logo is served without
 * being duplicated. Anything outside index.html and one flat asset name is not a route.
 */
export function staticCandidates(urlPath: string, publicDir: string): StaticCandidate[] {
  if (urlPath === '/' || urlPath === '/index.html') {
    return [{ path: join(publicDir, 'index.html'), contentType: CONTENT_TYPES['.html'] ?? 'text/html', binary: false }];
  }
  const match = /^\/assets\/([^/]+)$/.exec(urlPath);
  const name = match?.[1];
  if (!name || !ASSET_NAME_PATTERN.test(name)) return [];
  const contentType = contentTypeFor(name);
  const binary = !contentType.startsWith('text/');
  return [
    { path: join(publicDir, 'assets', name), contentType, binary },
    { path: join(publicDir, '..', 'assets', name), contentType, binary },
  ];
}

/** The request path only; query strings and absolute URLs never reach the filesystem. */
export function parseRequestPath(rawUrl: string | undefined): string {
  if (!rawUrl) return '/';
  try {
    return new URL(rawUrl, 'http://localhost').pathname;
  } catch {
    return '/';
  }
}

export interface LatestRun {
  readonly runId: string | null;
  readonly payload: unknown;
  readonly checkpoint: RunState | null;
  readonly report: string | null;
}

async function readTextFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function readJsonFile(path: string): Promise<unknown> {
  const raw = await readTextFile(path);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    throw new Error(`${path} is not valid JSON`, { cause: error });
  }
}

/**
 * Reads the newest run: latest.json feeds the KPIs and the queue, checkpoint.json supplies the
 * decided mutants the queue no longer carries, report.md is the morning report. A run directory
 * that has no latest.json yet still reports its run id, so the page never claims a run it lacks.
 */
export async function loadLatestRun(runsDir: string = DEFAULT_RUNS_DIR): Promise<LatestRun> {
  const runId = await latestRunId(runsDir);
  if (!runId) return { runId: null, payload: null, checkpoint: null, report: null };
  const dir = runDir(runId, runsDir);
  const payload = await readJsonFile(join(dir, 'latest.json'));
  const report = await readTextFile(join(dir, 'report.md'));
  let checkpoint: RunState | null = null;
  try {
    checkpoint = await loadCheckpoint(runId, { baseDir: runsDir });
  } catch {
    checkpoint = null;
  }
  return { runId, payload, checkpoint, report };
}

export interface DashboardResponse {
  readonly status: number;
  readonly contentType: string;
  readonly body: string | Buffer;
}

export interface RequestOptions {
  readonly runsDir?: string;
  readonly publicDir?: string;
}

function notFound(message: string): DashboardResponse {
  return { status: 404, contentType: 'text/plain; charset=utf-8', body: `${message}\n` };
}

/** Pure request handling, so the routes are testable without listening on a socket. */
export async function handleRequest(rawUrl: string | undefined, options: RequestOptions = {}): Promise<DashboardResponse> {
  const runsDir = options.runsDir ?? DEFAULT_RUNS_DIR;
  const publicDir = options.publicDir ?? resolvePublicDir();
  const urlPath = parseRequestPath(rawUrl);

  if (urlPath === LATEST_API_PATH) {
    const latest = await loadLatestRun(runsDir);
    const body = JSON.stringify({
      generatedAt: new Date().toISOString(),
      runId: latest.runId,
      payload: latest.payload,
      checkpoint: latest.checkpoint,
      report: latest.report,
    });
    return { status: 200, contentType: CONTENT_TYPES['.json'] ?? 'application/json', body };
  }

  if (urlPath === REPORT_PATH) {
    const latest = await loadLatestRun(runsDir);
    if (latest.report === null) return notFound('no morning report yet: run the vigil first');
    return { status: 200, contentType: CONTENT_TYPES['.md'] ?? 'text/markdown', body: latest.report };
  }

  for (const candidate of staticCandidates(urlPath, publicDir)) {
    try {
      const file = await readFile(candidate.path);
      return {
        status: 200,
        contentType: candidate.contentType,
        body: candidate.binary ? file : file.toString('utf8'),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
  }

  return notFound(`not found: ${urlPath}`);
}

export interface DashboardServerOptions extends RequestOptions {
  /** Receives a one-line note per failed request instead of failing silently; defaults to stderr. */
  readonly onError?: (message: string) => void;
}

export function createDashboardServer(options: DashboardServerOptions = {}): Server {
  const onError = options.onError ?? ((message: string): void => void console.error(message));
  return createServer((request: IncomingMessage, response: ServerResponse) => {
    const respond = async (): Promise<void> => {
      const result = await handleRequest(request.url, options);
      response.writeHead(result.status, {
        'content-type': result.contentType,
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(result.body),
      });
      response.end(result.body);
    };
    void respond().catch((error: unknown) => {
      onError(`dashboard: ${errorMessage(error)}`);
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('dashboard failed to answer this request\n');
    });
  });
}

function nextValue(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} needs a value`);
  }
  return value;
}

export function parsePort(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): number {
  let raw = env.PORT ?? String(DEFAULT_PORT);
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--port') {
      raw = nextValue(argv, index, '--port');
      index += 1;
    }
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`port must be an integer between 0 and 65535, got ${JSON.stringify(raw)}`);
  }
  return port;
}

export function parseRunsDir(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): string {
  let runsDir = env.VIGIL_RUNS_DIR ?? DEFAULT_RUNS_DIR;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--runs') {
      runsDir = nextValue(argv, index, '--runs');
      index += 1;
    }
  }
  return resolve(runsDir);
}

export async function main(argv: readonly string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<Server | undefined> {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return undefined;
  }
  const port = parsePort(argv, env);
  const runsDir = parseRunsDir(argv, env);
  const publicDir = resolvePublicDir(env);
  const server = createDashboardServer({ runsDir, publicDir });
  await new Promise<void>((resolveListening, reject) => {
    server.once('error', reject);
    server.listen(port, () => {
      server.removeListener('error', reject);
      resolveListening();
    });
  });
  const address = server.address();
  const bound = typeof address === 'object' && address !== null ? address.port : port;
  console.log(`Nyxfall dashboard on http://localhost:${bound}`);
  console.log(`reading the newest run under ${runsDir}`);
  return server;
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  await main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`dashboard: ${errorMessage(error)}`);
    process.exitCode = 1;
  });
}
