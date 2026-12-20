# Fix: bounded hunt steps with per-step checkpointing (2026-12-20)

Root cause from the Dec 19 night run: the crew checkpointed only before the whole
four-task Omega kickoff (verdict=hunting, attempts+1) and after it finished. The
hunt/verify journal was in memory only. VM restarts every ~10 minutes killed the
process mid-Tirion-call, so on resume the same mutant was re-hunted from scratch
(38 attempts, 42 interruptions, last kill 17:12, then no progress all evening).

Implement, keeping the existing architecture and test style. Only touch:
src/core/types.ts, src/core/checkpoint.ts, src/agents/crew.ts,
src/core/mutation.ts, src/core/tirion.ts, tests/agents/crew.test.ts,
tests/core/checkpoint.test.ts (only if needed for new field validation).

## 1. Per-mutant hunt step state (types.ts + checkpoint.ts)

Add `HUNT_STEPS = ['scheduled','test-written','verified','decided']` and a
`HuntProgress` interface persisted on `Mutant.hunt`:
{ step, worktree?, testFiles?: string[], huntOk?: boolean, huntReason?,
  evidence?: string[], verifyVerdict?: 'killed'|'rejected', verifyReason?,
  updatedAt: string }
Checkpoint validation must round-trip `hunt` (validate step against HUNT_STEPS,
drop malformed hunt rather than rejecting the whole checkpoint).
Keep CHECKPOINT_VERSION = 1 (additive optional field; old checkpoints still load).

## 2. Crew persists after every step (crew.ts)

- When a mutant is scheduled: persist hunt={step:'scheduled'} — do NOT increment
  attempts here. Interrupted attempts must not count.
- hunt_mutant tool: if checkpoint already has hunt.step 'test-written' or later
  with huntOk true and testFiles, return the cached outcome WITHOUT calling the
  hunt impl (never re-call Tirion for a mutant whose test is already written).
  After a real hunt impl returns, persist step 'test-written' (ok) or 'decided'
  (not ok, with huntReason) including worktree, testFiles, evidence, and
  increment attempts by 1 (a completed hunt attempt). Persist checkpoint +
  run log event before returning to the agent.
- verify_mutant tool: if hunt.step is 'verified'/'decided' with verifyVerdict,
  return cached verdict without re-running verification. After real verify,
  persist step 'verified' with verifyVerdict/verifyReason/evidence before
  returning. (Worktree may already be removed by verify; cached path must not
  need it.)
- Batch decision: persist step 'decided' with the terminal verdict as today.
- Candidate selection: mutants with hunt step 'test-written'/'verified' resume
  first (they are mid-hunt), then ranked pending. Terminal/quarantined excluded
  as today.
- Attempt cap: export DEFAULT_MAX_HUNT_ATTEMPTS = 3 (CrewDeps.maxHuntAttempts
  override). A non-terminal mutant whose completed attempts >= cap and which has
  no cached test-written/verified progress is quarantined by the core with
  reason naming the cap, persisted + logged, instead of being hunted again.
  Note: legacy checkpoints may carry inflated attempts from interrupted
  scheduling; only attempts incremented by the new completed-hunt path should
  count going forward — do not special-case old data beyond that.

The toolbox currently has no persist access; thread a persist callback through
CrewContext/createToolbox so tools can checkpoint. Keep injected-impl tests
working: existing tests that call tools directly must still pass (persist to the
run dir as the batch does).

## 3. Sonar reliability fixes

- src/core/mutation.ts:215 `Object.keys(files).sort()` -> sort with an explicit
  compare function using String.localeCompare (typescript:S2871).
- src/core/tirion.ts mutantSlug regexes (typescript:S8786 super-linear):
  replace `/^[-.]+|[-.]+$/g` trimming and the character-class replace with
  linear-time equivalents (e.g. split/map/join or anchored single-pass trims)
  preserving exact slug output for existing inputs.

## 4. Tests (tests/agents/crew.test.ts)

Add tests proving:
a) Step resume: hunt impl called once, checkpoint persisted with
   step 'test-written'; a fresh batch/context over that checkpoint verifies
   WITHOUT calling hunt impl again, and decides the mutant.
b) Verified cache: checkpoint with step 'verified' decides without calling
   hunt or verify impls.
c) Attempt cap: mutant at cap with no cached progress is quarantined, hunt
   impl not called.
d) Interrupted scheduling does not count: scheduling a mutant (batch that dies
   before hunt completes — simulate via runner that throws before hunt tool)
   leaves attempts unchanged... if that is hard to simulate, instead assert
   attempts increments only after hunt impl completes (hunt impl throws ->
   attempts unchanged, step not test-written).

Run the full test suite and typecheck; fix regressions you introduce.
Do not change README, dashboard, sample target, or overnight script.
Do not commit; leave changes in the working tree.
