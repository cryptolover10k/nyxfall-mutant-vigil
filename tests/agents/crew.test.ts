import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CREW_AGENTS,
  CREW_TASK_IDS,
  CREW_TOOL_NAMES,
  CrewKeyError,
  DEFAULT_MAX_HUNT_ATTEMPTS,
  buildCrew,
  createCrewContext,
  runCrewBatch,
  type CrewDeps,
  type CrewRunner,
  type CrewToolImpls,
  type VerifyOutcome,
} from '../../src/agents/crew.js';
import { loadCheckpoint } from '../../src/core/checkpoint.js';
import { readRunLog } from '../../src/core/runlog.js';
import { rankMutants } from '../../src/core/queue.js';
import { isTerminalVerdict, type RunState } from '../../src/core/types.js';
import { LIMIT_SOURCE, makeLimitMutant, makeState } from '../core/fixtures.js';
import { createTempRepo } from '../support/temp-repo.js';

/**
 * The crew keeps the deterministic core in charge: the model's prose never decides a verdict, only
 * the tool journal does, and the checkpoint and run log are written after every mutant.
 */

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function crewFixture(): Promise<{ dir: string; state: RunState; baseDir: string; mutants: RunState['mutants'] }> {
  const dir = await createTempRepo({ 'src/sample/limit.ts': LIMIT_SOURCE });
  tempDirs.push(dir);
  const mutants = [
    makeLimitMutant(),
    makeLimitMutant({
      id: 'src/sample/limit.ts:2:7:EqualityOperator',
      mutator: 'EqualityOperator',
      replacement: 'value < 10',
    }),
  ];
  const state = makeState({ runId: 'run-crew', target: dir, mutants });
  return { dir, state, baseDir: join(dir, 'runs'), mutants };
}

function schedulable(state: RunState, limit = 2): string[] {
  return rankMutants(state.mutants)
    .filter((mutant) => !isTerminalVerdict(mutant.verdict) && !mutant.quarantined)
    .slice(0, limit)
    .map((mutant) => mutant.id);
}

const jumpyHunt: CrewToolImpls['hunt'] = async ({ mutant }) => ({
  ok: true,
  testFiles: [`tests/hunt/${mutant.mutator}.test.ts`],
  evidence: ['Morrigan wrote one candidate test'],
});

describe('crew definition', () => {
  it('defines the five agents and the six tools on one Omega app', async () => {
    const { dir, baseDir } = await crewFixture();
    expect(CREW_AGENTS.map((definition) => definition.id)).toEqual(['nyx', 'hecate', 'morrigan', 'charon', 'selene']);
    expect(CREW_AGENTS[0]?.handoffs).toEqual(['hecate']);
    expect(CREW_AGENTS[1]?.handoffs).toEqual(['morrigan']);
    expect(CREW_AGENTS[4]?.handoffs).toEqual([]);
    expect(CREW_TASK_IDS).toEqual(['hecate-triage', 'morrigan-hunt', 'charon-verify', 'selene-record']);

    const deps: CrewDeps = { repoDir: dir, baseDir, skipSonar: true, env: { FORTYTWO_API_KEY: 'test-key' } };
    const build = buildCrew(deps);
    expect(build.agents.map((definition) => definition.spec.id)).toEqual(['nyx', 'hecate', 'morrigan', 'charon', 'selene']);
    expect(build.agents.map((definition) => definition.spec.model)).toEqual(Array(5).fill(build.modelId));
    expect(build.tools.map((definition) => definition.name)).toEqual([...CREW_TOOL_NAMES]);
    expect(build.toolNames).toEqual([...CREW_TOOL_NAMES]);
    expect(typeof build.app.run).toBe('function');
  });

  it('refuses to build without a model credential', async () => {
    const { dir, baseDir } = await crewFixture();
    expect(() => buildCrew({ repoDir: dir, baseDir, env: {} })).toThrow(CrewKeyError);
    expect(() => buildCrew({ repoDir: dir, baseDir, env: {} })).toThrow(/FORTYTWO_API_KEY/);
  });
});

describe('runCrewBatch', () => {
  it('checkpoints after every mutant and lets the core decide, not the runner', async () => {
    const { dir, state, baseDir } = await crewFixture();
    const expected = schedulable(state);
    expect(expected).toHaveLength(2);

    let verifies = 0;
    let checkpointDuringSecond: RunState | null | undefined;
    const impls: Partial<CrewToolImpls> = {
      hunt: jumpyHunt,
      verify: async (): Promise<VerifyOutcome> => {
        verifies += 1;
        return verifies === 1
          ? { verdict: 'killed', evidence: ['the candidate test failed only with the mutation applied'] }
          : { verdict: 'rejected', reason: 'the candidate test did not kill the mutant', evidence: ['the mutation survived'] };
      },
    };
    const calls: string[] = [];
    const runner: CrewRunner = {
      name: 'scripted',
      async kickoff({ mutant, tools }) {
        calls.push(`hunt:${mutant.id}`);
        const hunted = (await tools.hunt_mutant({ mutant_id: mutant.id })) as { ok?: boolean };
        calls.push(`hunted:${String(hunted.ok)}`);
        const verified = (await tools.verify_mutant({ mutant_id: mutant.id })) as { verdict?: string };
        calls.push(`verify:${String(verified.verdict)}`);
        if (calls.filter((call) => call.startsWith('hunt:')).length === 2) {
          checkpointDuringSecond = await loadCheckpoint('run-crew', { baseDir });
        }
        await tools.write_report({});
        return { taskIds: [...CREW_TASK_IDS], output: 'recorded' };
      },
    };

    const result = await runCrewBatch(state, { repoDir: dir, baseDir, skipSonar: true, env: { FORTYTWO_API_KEY: 'test-key' }, impls, runner });

    expect(result.processed).toEqual(expected);
    expect(calls).toEqual([
      `hunt:${expected[0]}`,
      'hunted:true',
      'verify:killed',
      `hunt:${expected[1]}`,
      'hunted:true',
      'verify:rejected',
    ]);
    expect(result.outcomes.map((outcome) => outcome.verdict)).toEqual(['killed', 'rejected']);
    expect(result.outcomes[0]?.agent).toBe('charon');
    expect(result.outcomes[1]?.reason).toBe('the candidate test did not kill the mutant');

    // The first decision was already on disk while the second mutant was being hunted.
    const first = checkpointDuringSecond?.mutants.find((mutant) => mutant.id === expected[0]);
    const second = checkpointDuringSecond?.mutants.find((mutant) => mutant.id === expected[1]);
    expect(first?.verdict).toBe('killed');
    expect(first?.attempts).toBe(1);
    expect(second?.verdict).toBe('hunting');

    const final = await loadCheckpoint('run-crew', { baseDir });
    expect(final?.mutants.map((mutant) => [mutant.id, mutant.verdict, mutant.attempts])).toEqual([
      [expected[0], 'killed', 1],
      [expected[1], 'rejected', 1],
    ]);

    const events = await readRunLog('run-crew', { baseDir });
    expect(events[0]?.type).toBe('agent.message');
    expect(events[0]?.agent).toBe('nyx');
    expect(events[0]?.message).toContain('crew batch (scripted)');
    expect(events.filter((event) => event.type === 'mutant.hunting').map((event) => event.mutantId)).toEqual(expected);
    expect(events.filter((event) => event.type === 'mutant.killed').map((event) => event.mutantId)).toEqual([expected[0]]);
    expect(events.filter((event) => event.type === 'mutant.rejected').map((event) => event.mutantId)).toEqual([expected[1]]);
    expect(events.at(-1)?.type).toBe('report.written');
    expect(result.sonar.reason).toContain('--skip-sonar');

    expect(result.reportPath).toBe(join(baseDir, 'run-crew', 'report.md'));
    const report = await readFile(result.reportPath ?? '', 'utf8');
    expect(report).toContain('| killed | 1 |');
    expect(report).toContain('| rejected | 1 |');
  });

  it('records a rejection, never a kill, when the runner leaves no verified decision', async () => {
    const { dir, state, baseDir } = await crewFixture();
    const expected = schedulable(state, 1);
    const runner: CrewRunner = { name: 'idle', async kickoff() { return { taskIds: [] }; } };

    const result = await runCrewBatch(state, { repoDir: dir, baseDir, skipSonar: true, maxMutants: 1, impls: { hunt: jumpyHunt }, runner });

    expect(result.processed).toEqual(expected);
    expect(result.outcomes[0]?.verdict).toBe('rejected');
    expect(result.outcomes[0]?.agent).toBe('charon');
    expect(result.outcomes[0]?.reason).toContain('left no verified decision');
    const checkpoint = await loadCheckpoint('run-crew', { baseDir });
    expect(checkpoint?.mutants.find((mutant) => mutant.id === expected[0])?.verdict).toBe('rejected');
  });

  it('refuses to verify before a hunt', async () => {
    const { dir, state, baseDir } = await crewFixture();
    const expected = schedulable(state, 1);
    const runner: CrewRunner = {
      name: 'out-of-order',
      async kickoff({ mutant, tools }) {
        await tools.verify_mutant({ mutant_id: mutant.id });
        return { taskIds: ['charon-verify'] };
      },
    };

    const result = await runCrewBatch(state, { repoDir: dir, baseDir, skipSonar: true, maxMutants: 1, impls: { hunt: jumpyHunt }, runner });

    expect(result.processed).toEqual(expected);
    expect(result.outcomes[0]?.verdict).toBe('rejected');
    expect(result.outcomes[0]?.reason).toContain('verify_mutant ran before hunt_mutant');
  });

  it('fails loudly, and writes no checkpoint, when the crew has no credential', async () => {
    const { dir, state, baseDir } = await crewFixture();
    await expect(runCrewBatch(state, { repoDir: dir, baseDir, skipSonar: true, env: {} })).rejects.toBeInstanceOf(CrewKeyError);
    expect(await loadCheckpoint('run-crew', { baseDir })).toBeNull();
  });
});

describe('bounded hunt steps', () => {
  function freshDeps(dir: string, baseDir: string, overrides: Partial<CrewDeps> = {}): CrewDeps {
    return { repoDir: dir, baseDir, skipSonar: true, env: { FORTYTWO_API_KEY: 'test-key' }, ...overrides };
  }

  function firstSchedulable(state: RunState): string {
    const mutantId = schedulable(state, 1)[0];
    if (!mutantId) throw new Error('fixture has no schedulable mutant');
    return mutantId;
  }

  it('resumes a half-hunted mutant from its test-written checkpoint without calling Tirion again', async () => {
    const { dir, state, baseDir } = await crewFixture();
    const mutantId = firstSchedulable(state);
    const worktree = join(dir, 'worktrees', 'hunted');

    let hunts = 0;
    const huntImpl: CrewToolImpls['hunt'] = async ({ mutant }) => {
      hunts += 1;
      return {
        ok: true,
        worktree,
        testFiles: [`tests/hunt/${mutant.mutator}.test.ts`],
        evidence: ['Morrigan wrote one candidate test'],
      };
    };

    // The first batch dies right after the hunt; drive the tool directly, as that kickoff would.
    const context = createCrewContext(state, freshDeps(dir, baseDir, { impls: { hunt: huntImpl } }));
    await context.toolbox.hunt_mutant({ mutant_id: mutantId });

    const half = await loadCheckpoint('run-crew', { baseDir });
    const halfMutant = half?.mutants.find((mutant) => mutant.id === mutantId);
    expect(hunts).toBe(1);
    expect(halfMutant?.hunt?.step).toBe('test-written');
    expect(halfMutant?.hunt?.worktree).toBe(worktree);
    expect(halfMutant?.attempts).toBe(1);
    if (!half) throw new Error('the hunt did not write a checkpoint');

    let verifies = 0;
    const runner: CrewRunner = {
      name: 'resume',
      async kickoff({ mutant, tools }) {
        const verified = (await tools.verify_mutant({ mutant_id: mutant.id })) as { verdict?: string };
        expect(verified.verdict).toBe('killed');
        return { taskIds: ['charon-verify'] };
      },
    };
    const result = await runCrewBatch(
      half,
      freshDeps(dir, baseDir, {
        runner,
        maxMutants: 1,
        impls: {
          hunt: async () => {
            throw new Error('Tirion must not run again for a written test');
          },
          verify: async () => {
            verifies += 1;
            return { verdict: 'killed', evidence: ['the candidate test failed only with the mutation applied'] };
          },
        },
      }),
    );

    expect(verifies).toBe(1);
    expect(result.processed).toEqual([mutantId]);
    expect(result.outcomes.map((outcome) => outcome.verdict)).toEqual(['killed']);
    const decided = await loadCheckpoint('run-crew', { baseDir });
    const stored = decided?.mutants.find((mutant) => mutant.id === mutantId);
    expect(stored?.verdict).toBe('killed');
    expect(stored?.attempts).toBe(1);
    expect(stored?.hunt?.step).toBe('decided');
    expect(stored?.hunt?.verifyVerdict).toBe('killed');
  });

  it('decides a verified mutant from the checkpoint without re-running hunt or verify', async () => {
    const { dir, baseDir } = await crewFixture();
    const mutant = makeLimitMutant({
      verdict: 'hunting',
      attempts: 1,
      hunt: {
        step: 'verified',
        worktree: join(dir, 'worktrees', 'already-removed'),
        testFiles: ['tests/hunt/ConditionalExpression.test.ts'],
        huntOk: true,
        evidence: ['Morrigan wrote one candidate test'],
        verifyVerdict: 'killed',
        verifyReason: 'the candidate test failed only with the mutation applied',
        updatedAt: '2025-01-02T00:00:00.000Z',
      },
    });
    const state = makeState({ runId: 'run-crew', target: dir, mutants: [mutant] });

    let verifies = 0;
    const runner: CrewRunner = {
      name: 'cached',
      async kickoff({ mutant: scheduled, tools }) {
        const verified = (await tools.verify_mutant({ mutant_id: scheduled.id })) as { verdict?: string; reason?: string };
        expect(verified.verdict).toBe('killed');
        expect(verified.reason).toBe('the candidate test failed only with the mutation applied');
        return { taskIds: ['charon-verify'] };
      },
    };
    const result = await runCrewBatch(
      state,
      freshDeps(dir, baseDir, {
        runner,
        impls: {
          hunt: async () => {
            throw new Error('hunt must not run for a verified mutant');
          },
          verify: async () => {
            verifies += 1;
            return { verdict: 'rejected', evidence: [] };
          },
        },
      }),
    );

    expect(verifies).toBe(0);
    expect(result.processed).toEqual([mutant.id]);
    expect(result.outcomes.map((outcome) => outcome.verdict)).toEqual(['killed']);
    const checkpoint = await loadCheckpoint('run-crew', { baseDir });
    expect(checkpoint?.mutants[0]?.verdict).toBe('killed');
  });

  it('quarantines a mutant at the attempt cap instead of hunting it again', async () => {
    const { dir, baseDir } = await crewFixture();
    const capped = makeLimitMutant({ attempts: DEFAULT_MAX_HUNT_ATTEMPTS });
    const state = makeState({ runId: 'run-crew', target: dir, mutants: [capped] });

    let hunts = 0;
    const runner: CrewRunner = {
      name: 'never',
      async kickoff() {
        throw new Error('a capped mutant must not be scheduled');
      },
    };
    const result = await runCrewBatch(
      state,
      freshDeps(dir, baseDir, {
        runner,
        impls: {
          hunt: async () => {
            hunts += 1;
            return { ok: true, testFiles: ['tests/hunt/late.test.ts'], evidence: [] };
          },
        },
      }),
    );

    expect(hunts).toBe(0);
    expect(result.processed).toEqual([]);
    const checkpoint = await loadCheckpoint('run-crew', { baseDir });
    const stored = checkpoint?.mutants[0];
    expect(stored?.verdict).toBe('quarantined');
    expect(stored?.agent).toBe('hecate');
    expect(stored?.reason).toContain(String(DEFAULT_MAX_HUNT_ATTEMPTS));
    expect(stored?.attempts).toBe(DEFAULT_MAX_HUNT_ATTEMPTS);
    const events = await readRunLog('run-crew', { baseDir });
    expect(events.filter((event) => event.type === 'mutant.quarantined').map((event) => event.mutantId)).toEqual([capped.id]);
  });

  it('does not count a hunt that never reached the tool as an attempt', async () => {
    const { dir, state, baseDir } = await crewFixture();
    const mutantId = firstSchedulable(state);
    const runner: CrewRunner = {
      name: 'dies',
      async kickoff() {
        throw new Error('the VM restarted before the hunt tool ran');
      },
    };
    await runCrewBatch(
      state,
      freshDeps(dir, baseDir, {
        runner,
        maxMutants: 1,
        impls: {
          hunt: async () => {
            throw new Error('the hunt impl must not run');
          },
        },
      }),
    );

    const checkpoint = await loadCheckpoint('run-crew', { baseDir });
    const stored = checkpoint?.mutants.find((mutant) => mutant.id === mutantId);
    expect(stored?.attempts).toBe(0);
    expect(stored?.hunt?.step).not.toBe('test-written');
  });

  it('leaves attempts unchanged when the hunt impl itself fails', async () => {
    const { dir, state, baseDir } = await crewFixture();
    const mutantId = firstSchedulable(state);
    const runner: CrewRunner = {
      name: 'failing-hunt',
      async kickoff({ mutant, tools }) {
        await tools.hunt_mutant({ mutant_id: mutant.id });
        return { taskIds: ['morrigan-hunt'] };
      },
    };
    await runCrewBatch(
      state,
      freshDeps(dir, baseDir, {
        runner,
        maxMutants: 1,
        impls: {
          hunt: async () => {
            throw new Error('Tirion exited without writing a test');
          },
        },
      }),
    );

    const checkpoint = await loadCheckpoint('run-crew', { baseDir });
    const stored = checkpoint?.mutants.find((mutant) => mutant.id === mutantId);
    expect(stored?.attempts).toBe(0);
    expect(stored?.hunt?.step).not.toBe('test-written');
  });
});
