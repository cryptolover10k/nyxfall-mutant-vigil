import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appendRunLog, readRunLog, runLogPath } from '../../src/core/runlog.js';

const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vigil-runlog-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('run log', () => {
  it('appends timestamped JSONL events and reads them back', async () => {
    const baseDir = await tempDir();
    const first = await appendRunLog(
      'run-log',
      { type: 'mutant.killed', mutantId: 'm-1', agent: 'nyx', message: 'boundary test added' },
      { baseDir, now: new Date('2025-01-01T00:00:00.000Z') },
    );
    const second = await appendRunLog('run-log', { type: 'checkpoint.saved', data: { mutants: 1 } }, { baseDir });

    expect(first.ts).toBe('2025-01-01T00:00:00.000Z');
    expect(first.runId).toBe('run-log');
    expect(runLogPath('run-log', baseDir)).toBe(join(baseDir, 'run-log', 'run.jsonl'));

    const events = await readRunLog('run-log', { baseDir });
    expect(events).toHaveLength(2);
    expect(events[0]?.mutantId).toBe('m-1');
    expect(second.type).toBe('checkpoint.saved');
    expect(events[1]?.type).toBe('checkpoint.saved');
    expect(events[1]?.data).toEqual({ mutants: 1 });
  });

  it('treats a missing log as an empty run', async () => {
    const baseDir = await tempDir();
    await expect(readRunLog('never-started', { baseDir })).resolves.toEqual([]);
  });
});
