import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DEFAULT_RUNS_DIR, runDir } from './checkpoint.js';
import type { AgentName } from './types.js';

/** Append-only JSONL event log at `runs/<runId>/run.jsonl`. */

export const RUN_LOG_FILENAME = 'run.jsonl';

export type RunLogEventType =
  | 'run.started'
  | 'run.finished'
  | 'mutant.ranked'
  | 'mutant.hunting'
  | 'mutant.killed'
  | 'mutant.quarantined'
  | 'mutant.rejected'
  | 'mutant.pending'
  | 'checkpoint.saved'
  | 'report.written'
  | 'agent.message'
  | 'error';

export interface RunLogEvent {
  readonly ts: string;
  readonly runId: string;
  readonly type: RunLogEventType;
  readonly message?: string;
  readonly mutantId?: string;
  readonly agent?: AgentName;
  readonly data?: Readonly<Record<string, unknown>>;
}

export interface RunLogOptions {
  readonly baseDir?: string;
  readonly now?: Date;
}

export function runLogPath(runId: string, baseDir: string = DEFAULT_RUNS_DIR): string {
  return join(runDir(runId, baseDir), RUN_LOG_FILENAME);
}

/** Appends one timestamped event and returns the entry that was written. */
export async function appendRunLog(
  runId: string,
  event: Omit<RunLogEvent, 'ts' | 'runId'>,
  options: RunLogOptions = {},
): Promise<RunLogEvent> {
  const entry: RunLogEvent = { ts: (options.now ?? new Date()).toISOString(), runId, ...event };
  const file = runLogPath(runId, options.baseDir ?? DEFAULT_RUNS_DIR);
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

/** Reads the event log; a missing log is an empty run, not an error. */
export async function readRunLog(runId: string, options: RunLogOptions = {}): Promise<RunLogEvent[]> {
  const file = runLogPath(runId, options.baseDir ?? DEFAULT_RUNS_DIR);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return raw
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      try {
        return JSON.parse(line) as RunLogEvent;
      } catch (error) {
        throw new Error(`corrupt run log line ${index + 1} in ${file}`, { cause: error });
      }
    });
}
