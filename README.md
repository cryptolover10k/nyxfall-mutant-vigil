<p align="center"><img src="assets/logo.png" alt="Nyxfall" width="120" /></p>

# Nyxfall Mutant Vigil

![Night Shift](https://img.shields.io/badge/WeMakeDevs-Night%20Shift-e03d31)
![tests](https://img.shields.io/badge/tests-185%20passing-brightgreen)
![Sonar gate](https://img.shields.io/badge/SonarQube%20gate-Passed-brightgreen)
![license](https://img.shields.io/badge/license-MIT-blue)

**Coverage tells you lines ran. Nyxfall tells you whether your tests would notice if those lines were wrong — then it writes the missing tests overnight and only keeps the ones that prove themselves.**

I built Nyxfall for the WeMakeDevs Night Shift hackathon: a five-agent Omega crew hunts the mutants Stryker says survived, Tirion writes one killing test per mutant in an isolated git worktree, and a deterministic verifier — not a model — decides every kill. A test is kept only if it fails with the mutation applied, passes on the original code three times, and the full suite stays green. Everything is checkpointed after every step, so a machine that dies at 3 a.m. loses minutes, not the night.

> **In plain English.** Mutation testing deliberately breaks your code in small ways ("mutants") and checks whether your tests catch the break. A surviving mutant is a bug your tests would miss. Nyxfall ranks those survivors by risk, writes tests aimed at them while you sleep, verifies each test three ways, and leaves a morning report — the Grimoire of Surviving Mutants — with measured numbers, including the failures.

**Measured on the bundled sample target:** baseline mutation score **51.81%**; after the spike and crew runs **55.4%**; after the Dec 19 night run **72.3%** (6 kills); after the Dec 20 proof run **79.5%**; after the unattended Dec 20 night run **97.6%** (13 kills, 14 bounded steps); a fresh Dec 22 verification run with the adopted hunt tests in the tree measured **100.0% (83/83 viable mutants killed, 0 surviving, 0 pending)** (`runs/night-2026-12-22/report.md`). The first night run also failed in an instructive way — 42 machine-restart interruptions — and that failure, its root cause, and its fix are documented below with the log intact, not edited away.

**Demo (2:21):** https://youtu.be/Q4l21kmS4Uk — narration is synthetic, captions burned in. **Submitted** to WeMakeDevs Night Shift on Dec 21, 2026. **Introduction thread:** https://x.com/kingvickman/status/2135004418906947606 · **LinkedIn:** https://www.linkedin.com/mwlite/feed/update/activity:7540760857815724032

**SonarQube Cloud quality gate: Passed on main** ([project](https://sonarcloud.io/project/overview?id=cryptolover10k_nyxfall-mutant-vigil), API status `OK`, 0 open issues). **185 tests.** Every number in this README re-checks with one no-keys script: `node evidence/verify.mjs`.

### What only Nyxfall does

- **It proves the test, not just writes it.** Most AI test generators stop at "a test exists". Charon applies the actual mutation and demands the new test fail, then restores the source and demands it pass three times, then runs the full suite. A test that passes on the mutant is rejected with the reason recorded.
- **The verdict never comes from a model.** Omega agents drive tools; the deterministic core reads the tool journal and writes the verdict. If the crew leaves no verified decision, the core records a rejection rather than a kill. Agent prose cannot inflate the score.
- **It checkpoints after every step, not every batch.** Each mutant moves `scheduled → test-written → verified → decided`, persisted to `checkpoint.json` and `run.jsonl` before the next step starts. Kill the process after the test is written and the resume verifies the cached test — Tirion is never re-called for work already done, and interrupted attempts do not count against the mutant.
- **It ranks by risk, not by order.** Sensitive paths (permissions, auth, session, token) outweigh everything; then mutator weight decides. The queue a judge sees is the queue that ran.
- **Its failures stay in the repo.** The Dec 19 night run log, all 42 interruptions, the 38-attempt mutant, and the pause decision are committed as evidence. The fix that followed is proven against that exact failure.

### What the evidence shows

Each finding points at its data in this repo.

1. **The sample target's tests were weaker than coverage suggested.** Baseline Stryker: **51.81%** mutation score, 43 killed, 27 survived, 13 no-coverage, 31 compile/runtime errors, 65s. Nearly half the viable mutants survived a green suite. (`docs/evidence.md`)
2. **One mutant, end to end, works.** Spike run `spike2-2026-12-19`: 29 mutants discovered, 1 killed through the full hunt → verify → checkpoint path, score **51.8% → 53.0%**. (`runs/spike2-2026-12-19/`)
3. **The Omega crew kills without deciding.** Crew run `crew-real-2026-12-19`: five agents, 2 mutants hunted, **2 killed**, **53.0% → 55.4%**, full suite green inside Charon's check. (`runs/crew-real-2026-12-19/`)
4. **The night run worked, then the machine didn't.** Run `night-2026-12-19` started 16:04 Lagos, killed **6 mutants** by 17:12, score **65.1% → 72.3%**. Then VM restarts roughly every 10 minutes killed every resumed batch before its hunt finished: **42 INTERRUPTION lines**, one mutant attempted **38 times**, no progress all evening. I paused it at 23:55 and kept the log as-is. (`runs/night-2026-12-19.log`, `runs/night-2026-12-19/`)
5. **The root cause was checkpoint granularity.** The crew checkpointed before and after the whole four-task Omega kickoff; the hunt journal lived in memory and attempts incremented at scheduling. A restart mid-Tirion-call therefore re-hunted from scratch and counted the interruption against the mutant.
6. **The fix survives the exact failure.** Proof run `proof-2026-12-20`: the 38-attempt mutant (`pricing.ts:37`) killed on attempt **1**. Then `retry.ts:24` was checkpointed at `test-written`, the process was `kill -9`'d, and the resume verified the cached test and killed the mutant — Tirion prompt file unchanged, attempts stayed **1**, score **77.1% → 79.5%**. (`runs/proof-2026-12-20/`)
7. **The fixed design ran the whole night unattended.** Run `night-2026-12-20`: 14/14 bounded steps, 21:23 Lagos Dec 20 → 03:59 Lagos Dec 21 (about 6.5 hours, one mutant per 30-minute tick), **13 killed, 0 quarantined, 0 rejected, 1 pending** — an equivalent `BlockStatement` mutant at `src/sample/retry.ts:44`, left in the Grimoire report rather than hidden — score **81.9% → 97.6%** (+15.7 points) on the labelled sample target. (`runs/night-2026-12-20.log`, `runs/night-2026-12-20/report.md`)
8. **The gate is green and re-checkable.** SonarQube Cloud gate **Passed** on main (API `OK`, 0 open issues, re-checked Dec 21); the 3 remaining reliability issues (sort compare, two super-linear regexes) were fixed in the Dec 20 pass. `node evidence/verify.mjs` re-reads the checkpoints, logs, and public gate: **25 passed, 0 failed**, no keys.

### Every sponsor feature it uses

| Tool | What Nyxfall does with it | Where |
| --- | --- | --- |
| **Tirion** as main builder | Every code chunk started as a prompt file in `docs/prompts/` and was written by Tirion on FortyTwo DeepSeek — scaffold, hunt loop, Omega crew, dashboard, and the Dec 20 step-checkpoint fix (session `sess_75d0df35bc44b032`, $0.70). Sessions and costs in `docs/evidence.md` | `docs/prompts/`, `docs/evidence.md` |
| **Tirion** at runtime | Morrigan calls `tirion --prompt` headlessly in an isolated git worktree, one mutant, one admissible test file under `tests/`, model-request cap per hunt | `src/core/tirion.ts` |
| **Omega** agents | Five agents (Nyx, Hecate, Morrigan, Charon, Selene), six tools, four ordered crew tasks with context handoffs on one Omega app | `src/agents/crew.ts` |
| **Omega** tool discipline | Agents only call tools; verdicts come from the deterministic core reading the journal, never from agent prose | `decideOutcome` in `src/agents/crew.ts` |
| **SonarQube Cloud** | Automatic analysis on main, quality gate read by Selene into every report and by `evidence/verify.mjs` with no key; gate **Passed** | `src/core/sonar.ts`, `.sonarcloud.properties` |
| **StrykerJS** | Mutation batch that discovers and scores the survivors the crew hunts | `src/core/mutation.ts`, `stryker.config.json` |

### Measured

| What | Measured |
| --- | --- |
| Baseline Stryker, sample target | **51.81%**, 43 killed / 27 survived / 13 no-coverage / 31 errors, 65s |
| Spike `spike2-2026-12-19` | 1 kill end to end, **51.8% → 53.0%** |
| Omega crew `crew-real-2026-12-19` | 2 hunted, **2 killed**, **53.0% → 55.4%** |
| Night run `night-2026-12-19` | 6 killed, **65.1% → 72.3%**, last kill 17:12 Lagos, then 42 interruptions, paused 23:55 |
| Proof run `proof-2026-12-20` | 2 killed incl. kill -9 resume, **77.1% → 79.5%**, attempts stayed 1 |
| Night run `night-2026-12-20` | 14/14 steps, 21:23 → 03:59 Lagos, 13 killed, 0 quarantined/rejected, 1 pending equivalent, **81.9% → 97.6%** |
| Test suite | **185 tests / 39 files** (`npm test`; one end-to-end test needs >5s under load and passes with a longer timeout) |
| SonarQube gate | **Passed** on main, API status `OK` |
| Evidence check | `node evidence/verify.mjs` — **25 passed, 0 failed**, no keys |
| Tirion build cost | ~$3.35 first build + $0.70 Dec 20 fix, sessions in `docs/evidence.md` |

Scores rise between runs partly because adopted hunt tests stay in the tree — each run's baseline is stated, so the deltas are honest per run, not compounded quietly.

### Check it yourself in 90 seconds

1. `node evidence/verify.mjs` — re-reads every checkpoint and log above plus the public Sonar gate. No keys, nothing to install.
2. Open `runs/night-2026-12-19.log` and count the `INTERRUPTION` lines; then open `runs/proof-2026-12-20/run.jsonl` and find `hunt step test-written` followed, after the kill, by `hunt step verified: killed`.
3. `./scripts/pull-the-plug.sh` — the crash story in under a minute with stubs and no API key: kill -9 mid-batch, resume, finished mutant decided exactly once.
4. `npm test` — 185 tests, including step-resume, verified-cache, attempt-cap quarantine, and the Dec 20 night run's adopted hunt tests.

### For the judges

| Judged on | Where to see it |
| --- | --- |
| **Tirion + SonarQube use** | Tirion wrote the code (prompts + sessions + costs in repo) and writes every hunt test at runtime; Sonar gate Passed on main and is read into each report |
| **Omega use** | Five agents, six tools, four ordered tasks; the crew run and both later runs are Omega batches, logs in `runs/` |
| **Tools working together** | Omega schedules and triages, hands each mutant to Tirion, Charon verifies three ways, Selene reports with the Sonar gate — nothing is kept until verification and gate agree |
| **Would a team leave it running** | Bounded cron steps (`scripts/overnight-step.sh`, one mutant per tick), per-step checkpoints, attempt cap with quarantine, honest morning report, failures logged not hidden |
| **Demo** | https://youtu.be/Q4l21kmS4Uk (2:21, synthetic narration disclosed), plus the pull-the-plug script and proof run's kill -9 resume in this repo |

The fresh unattended run with the fixed step design ran Dec 20–21 (`night-2026-12-20`, 14/14 steps, log and Grimoire in `runs/`). The Dec 19 run is **not** presented as a completed 6-hour run — it spanned the evening with interruptions and was paused, and the log says so.


## Why this chore, and who it is for

Mutation testing is exactly the kind of useful work that loses to feature deadlines: running Stryker is easy, but working through dozens of survivors, understanding each one, writing a targeted test, and proving that test actually catches the mutation takes focused hours. Nyxfall turns that backlog into a bounded overnight queue.

| Situation | What I would point Nyxfall at | What should come back by morning |
| --- | --- | --- |
| Green CI, quiet doubt | The service whose tests pass but whose edge cases nobody trusts | Proven tests for surviving mutants, ranked by risk |
| Permissions or access logic | Auth, session, token, ACL, or permission paths first | Boundary tests Charon has already failed against the mutant |
| Money and retry logic | Pricing tiers, discounts, backoff, attempt ceilings | Tests for the exact comparisons and counters coverage cannot judge |
| A legacy module before refactoring | A bounded `--max-mutants` batch, not the whole repo at once | A small set of verified tests plus an honest pending queue |
| A team reviewing AI-written tests | Any run directory and its `run.jsonl` | Evidence for every verdict, including rejections and quarantines |

The bundled sample target models those three risk areas directly: `src/sample/permissions.ts`, `src/sample/pricing.ts`, and `src/sample/retry.ts`. Its adopted hunt tests include admin/viewer/suspended permission guards, pricing-tier boundaries, and retry attempt/backoff ceilings. That is why the sample is useful for judging the pipeline, and also why I label it a sample everywhere: it demonstrates the mechanism, not production impact.

## One project, three nights of evidence

| When (Lagos) | What happened | Result I can prove |
| --- | --- | --- |
| Dec 19, daytime | Tirion built the MVP in prompt-file chunks; spike and live Omega crew runs hunted real mutants | 51.8% baseline → 55.4%; 185-test suite eventually grew from the adopted hunt tests |
| Dec 19, 16:04–23:55 | First unattended night run; machine restarts repeatedly killed resumed batches | 6 killed, 72.3%, then 42 logged interruptions and one mutant attempted 38 times; I paused it and kept the log |
| Dec 20, daytime | Tirion implemented per-step checkpointing; proof run deliberately killed mid-hunt with `kill -9` | Former 38-attempt mutant killed on attempt 1; cached test resumed and killed; 79.5% |
| Dec 20 21:23 – Dec 21 03:59 | Fixed design ran 14 bounded unattended steps, one mutant per tick | 13 killed, 0 quarantined, 0 rejected, 1 equivalent pending; 81.9% → 97.6% |
| Dec 21, 14:37 | Demo, X thread, LinkedIn post, feedback, and submission completed | Submitted solo for WeMakeDevs Night Shift, ahead of the Dec 23 19:29 Lagos close |

## What the morning report actually contains

Selene's Grimoire is not a success banner. For `night-2026-12-20`, `runs/night-2026-12-20/report.md` records:

- the run window and the five agents on shift;
- verdict counts: **13 killed, 0 quarantined, 0 rejected, 0 hunting, 1 pending**;
- score arithmetic: **68/83 viable = 81.9%** before, **81/83 = 97.6%** after, a **+15.7-point** delta;
- the next queue item with file, line, mutator, score, and the equivalent-mutant reason it remains pending;
- an explicit honest-failures section, including that the numbers describe the bundled sample fixture only;
- the method: counts come from `checkpoint.json`, and mutation score is killed divided by viable mutants.

That structure matters to me. A report that only celebrates kills would hide exactly the information a team needs before trusting an overnight agent with its test suite.

## Safety boundaries

Nyxfall is designed so the model has the smallest useful amount of power:

- **One mutant, one test.** Morrigan's brief names a single mutant and admits one new test file under `tests/hunt/`.
- **Isolated worktree.** Tirion works outside the main checkout; the prompt lives outside the worktree too.
- **Allowlist audit.** Additions or modifications outside `tests/` are rejected, deletions are rejected, and moving a file out of `tests/` is rejected.
- **Deterministic verdict.** Charon applies the mutation, requires failure, restores the source, requires three passes, then runs the full suite. Agent prose cannot turn a rejection into a kill.
- **Bounded spend and work.** `--max-mutants` bounds a batch and `--tirion-cap` bounds model requests per hunt (default 25; overnight steps used 20).
- **Attempt cap.** Three completed hunts without progress quarantine a mutant instead of burning the night on it.
- **Human adoption.** Hunt tests are copied into the tree uncommitted for review; committing them remains a human decision.
- **No silent fallback.** The Omega crew fails loudly without `FORTYTWO_API_KEY`; the deterministic vigil is the no-key path, not a pretend crew run.
- **Secrets stay out.** Credentials are environment-only, verifier subprocesses strip model keys, and no key belongs in the repo or run evidence.

## Objections I would ask as a judge

**Is 97.6% a production result?** No. It is the labelled bundled sample target. The pipeline accepts `--target`, but I have not measured a production repository, so I do not claim one.

**Did the score rise just because tests accumulated?** Partly, and the README states each run's baseline for that reason. The Dec 20 night delta is still specific: 13 hunted kills moved that run from 81.9% to 97.6%.

**Can an agent fake a kill?** It can write a bad test, but Charon then rejects it. The verdict comes from applying the mutation and running tests, not from the agent saying it succeeded.

**What about flaky tests?** A candidate must pass on original code three times and keep the full suite green. That reduces obvious flakiness; it does not prove a test can never flake under different load. One end-to-end test in the current suite needs more than 5 seconds under load and passes with a longer timeout, which I state in Measured rather than hiding.

**What if the machine dies?** That happened 42 times on Dec 19. The fix checkpoints after `scheduled`, `test-written`, `verified`, and `decided`; the proof run and Dec 20 unattended run are the evidence.

**What if a mutant is equivalent?** It may be impossible to kill because behavior does not change. Nyxfall quarantines what its heuristics can identify and leaves the Dec 20 `retry.ts:44` BlockStatement mutant pending with its reason, instead of inventing a meaningless test.

**Does it edit production code?** No. The runtime hunt admits test files only, in an isolated worktree, under an allowlist audit.

## Failure modes and recovery

| Failure | What Nyxfall does | Evidence |
| --- | --- | --- |
| Process killed after a test is written | Resume verifies the cached test; Tirion is not re-called | `proof-2026-12-20`, prompt unchanged, attempts stayed 1 |
| Process killed after verification | Resume decides from the persisted verdict instead of re-verifying | Per-step checkpoint design and tests |
| Repeated machine restarts | Each bounded tick exits after checkpointing; at most one step is exposed | Dec 19 failure log, then Dec 20 14/14 steps |
| Test passes on the mutant | Rejected with reason; score does not move | Charon acceptance checks |
| Tirion touches source or deletes files | Allowlist audit rejects the hunt | `src/core/tirion.ts` |
| Mutant survives repeated completed hunts | Quarantined after 3 completed attempts | Core attempt accounting |
| Equivalent mutant | Quarantined or left pending with reason, never hidden | Grimoire queue and honest-failures section |
| Missing model key | Crew stops loudly; deterministic vigil remains available | `src/agents/crew.ts` |
| Sonar gate unavailable or failing | Gate state is reported from the API; `--skip-sonar` is explicit, not silent | `src/core/sonar.ts`, verify script |

## What it costs

Measured build cost is small and recorded, not estimated from a pricing page: about **$3.35** of Tirion/FortyTwo usage for the first build, **$0.70** for the Dec 20 step-checkpoint fix, and **$0.02** for the last Sonar regex fix. Runtime cost depends on the model gateway and the caps I set: overnight steps hunted one mutant per tick with a 20-request Tirion cap. The deterministic vigil and evidence check need no model credential. I do not claim a universal per-night price, because target size, mutant difficulty, and gateway pricing change it.

## The crew

| Agent | Role | Tools |
| --- | --- | --- |
| **Nyx** | Orchestrator · checkpoints | `rank_queue`, `checkpoint_status` |
| **Hecate** | Triage · ranking survivors | `rank_queue` |
| **Morrigan** | Testsmith · via Tirion | `hunt_mutant` |
| **Charon** | Verifier · three checks | `verify_mutant` |
| **Selene** | Reporter · Grimoire + Sonar gate | `write_report`, `sonar_gate`, `checkpoint_status` |

Charon's three checks are the only way to a kill: fail on the mutant, pass on the original three times, full suite green. Equivalent mutants are quarantined with the reason; a mutant that burns 3 completed hunt attempts without progress is quarantined by the core, not hunted forever.

## How it runs

```mermaid
flowchart TD
    A[Stryker batch] --> B[checkpoint.json<br/>survivors ranked]
    B --> C[scheduled<br/>checkpoint]
    C --> D[Morrigan: Tirion<br/>in a git worktree]
    D --> E[test-written<br/>checkpoint]
    E --> F[Charon: apply · fail ·<br/>restore · pass x3 · suite]
    F --> G[verified<br/>checkpoint]
    G --> H[decided: killed /<br/>rejected / quarantined]
    H --> I[run.jsonl + Grimoire<br/>report.md + dashboard]
    I --> J[next mutant / next cron tick]
    J --> C
```

Checkpoints are written atomically (temp file, fsync, rename). A restart at any arrow resumes at the last persisted step: a written test is verified, not rewritten; a verified verdict is decided, not re-verified.

## Run it yourself

```bash
npm install
cp .env.example .env          # FORTYTWO_API_KEY, OPENAI_BASE_URL, optional SONAR_TOKEN
npm run build
npm test                      # 185 tests
node evidence/verify.mjs      # no-keys evidence check
```

Deterministic vigil, no model credential:

```bash
npm run vigil -- run --max-mutants 5
npm run vigil -- run --target /path/to/repo --max-mutants 10
npm run vigil -- proof-2026-12-20        # print one run's summary
```

Omega crew (needs `FORTYTWO_API_KEY`; fails loudly without it):

```bash
npm run vigil -- crew --max-mutants 5
npm run vigil -- crew --run-id overnight --max-mutants 1 --resume
```

Unattended, bounded steps — one mutant per cron tick, exit after each:

```bash
# crontab: 14 ticks, 30 min apart = 7h span, restart-safe at every step
*/30 * * * * cd /path/to/nyxfall-mutant-vigil && ./scripts/overnight-step.sh night-2026-12-20 >> runs/night-2026-12-20.log 2>&1
```

Dashboard (dependency-free Node HTTP, approved v2 design, `SAMPLE DATA` badge when no real run exists):

```bash
npm run dashboard             # http://localhost:4173
```

![Nyxfall dashboard with real run data](docs/dashboard-real-run.png)

### CLI and configuration reference

| Command or flag | Meaning |
| --- | --- |
| `npm run vigil -- run` | Deterministic vigil; no model credential required |
| `npm run vigil -- crew` | One Omega crew batch; requires `FORTYTWO_API_KEY` |
| `npm run vigil -- <runId>` | Print one run summary (latest by default) |
| `--target <dir>` | Repository to mutate; defaults to `$NYXFALL_TARGET` or the current directory |
| `--max-mutants <n>` | Bound how many mutants a run hunts (default 5) |
| `--tirion-cap <n>` | Bound model requests per hunt (default 25) |
| `--run-id <id>` | Create or resume a named run |
| `--resume` | Resume its checkpoint instead of rediscovering mutants |
| `--skip-sonar` | Explicitly skip the SonarCloud gate check |
| `npm run dashboard` | Serve the dashboard on http://localhost:4173 |
| `node evidence/verify.mjs` | Re-check the published numbers with no keys |

| Environment variable | Used for |
| --- | --- |
| `FORTYTWO_API_KEY` | Omega crew and Tirion runtime hunts through my chosen gateway |
| `OPENAI_BASE_URL` | OpenAI-compatible gateway base URL for the crew |
| `SONAR_TOKEN` | Optional SonarCloud access; the public gate check needs no key |
| `SONAR_PROJECT_KEY`, `SONAR_BRANCH` | Override the Sonar project/branch Selene reads |
| `NYXFALL_TARGET` | Default target repository |
| `VIGIL_RUNS_DIR` | Override where run checkpoints and reports live |

Node 22 or newer is required (`engines` in `package.json`). Runtime dependency is Omega core; StrykerJS, Vitest, and TypeScript are development dependencies.

## What I would build next

These are not built and I do not present them as features:

1. **A measured run on a real external repository**, with the owner’s permission, to replace sample-only performance claims.
2. **Pull-request output** that proposes adopted hunt tests for review instead of leaving them uncommitted in the tree.
3. **Flakiness history per hunt test**, so three passes become a longer reliability record across nights.
4. **Cost reporting per mutant** in the Grimoire, joining model usage to verdicts instead of keeping build costs only in the evidence log.
5. **More mutation runners and languages** beyond the current StrykerJS/TypeScript path.
6. **A hosted scheduler** for teams that do not want to own cron, while keeping the bounded-step and checkpoint design.


## Tools I used, honestly

- **Tirion** (0.5.0.983) was the main builder and is the runtime test author. Prompts in `docs/prompts/`, sessions and costs in `docs/evidence.md`.
- **Omega 1.5.0** (`@future-agi/omega-core`) is the agent runtime.
- **StrykerJS 10** produces the mutant batch. **FortyTwo** serves the models (DeepSeek for building/hunting, Qwen for crew); `scripts/fortytwo-proxy.py` translates Tirion's `reasoning` object for the gateway. No OpenAI was used; credentials never enter the repo.
- **Muse** assisted with the brief, logo, UI mockup, review passes, the proxy script, the Dec 20 proof harness, verify script, and this README.
- **SonarQube Cloud** gate Passed on main; analysis scope in `.sonarcloud.properties`.

## Honest limits

- Measured numbers are the bundled `src/sample` target, labelled sample everywhere. The pipeline is repo-agnostic (`--target`), but I have not measured it on a production repo.
- The Dec 19 night run did not complete as a clean 6-hour run: 42 interruptions, paused by me at 23:55. The fixed design then ran unattended Dec 20–21 (14/14 steps, 13 killed, 97.6%); one equivalent mutant remains pending in that report, not hidden.
- Equivalent mutants can survive every test; the core quarantines what it can prove equivalent and records the rest with reasons.
- The crew needs a model key; the deterministic vigil does not. Missing key stops the crew instead of pretending.
- Adopted hunt tests are copied into the tree uncommitted during a run for review; committing them is a human decision.

## Repository

```
src/core/      deterministic core: checkpoint, mutation, queue, verifier, sonar, report, runlog, tirion
src/agents/    crew.ts: five Omega agents, tools, per-step checkpointing batch
src/cli/       vigil.ts (run/crew/summary), dashboard.ts
src/sample/    bundled sample target Stryker measures
tests/         185 tests incl. tests/hunt/ adopted killing tests
runs/          spike, crew, night and proof checkpoints, logs, Grimoire reports
evidence/      verify.mjs — no-keys check of every number above
docs/          evidence log, Tirion prompts, approved UI mockup, dashboard screenshot
scripts/       overnight-step.sh, overnight-run.sh, pull-the-plug.sh, fortytwo-proxy.py
```

## License

MIT. See [LICENSE](LICENSE). Built solo by Christian John, team GovMind, for WeMakeDevs Night Shift.
