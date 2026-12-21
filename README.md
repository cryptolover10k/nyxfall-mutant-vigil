<p align="center"><img src="assets/logo.png" alt="Nyxfall" width="120" /></p>

# Nyxfall Mutant Vigil

![Night Shift](https://img.shields.io/badge/WeMakeDevs-Night%20Shift-e03d31)
![tests](https://img.shields.io/badge/tests-185%20passing-brightgreen)
![Sonar gate](https://img.shields.io/badge/SonarQube%20gate-Passed-brightgreen)
![license](https://img.shields.io/badge/license-MIT-blue)

**Coverage tells you lines ran. Nyxfall tells you whether your tests would notice if those lines were wrong — then it writes the missing tests overnight and only keeps the ones that prove themselves.**

I built Nyxfall for the WeMakeDevs Night Shift hackathon: a five-agent Omega crew hunts the mutants Stryker says survived, Tirion writes one killing test per mutant in an isolated git worktree, and a deterministic verifier — not a model — decides every kill. A test is kept only if it fails with the mutation applied, passes on the original code three times, and the full suite stays green. Everything is checkpointed after every step, so a machine that dies at 3 a.m. loses minutes, not the night.

> **In plain English.** Mutation testing deliberately breaks your code in small ways ("mutants") and checks whether your tests catch the break. A surviving mutant is a bug your tests would miss. Nyxfall ranks those survivors by risk, writes tests aimed at them while you sleep, verifies each test three ways, and leaves a morning report — the Grimoire of Surviving Mutants — with measured numbers, including the failures.

**Measured on the bundled sample target:** baseline mutation score **51.81%**; after the spike and crew runs **55.4%**; after the Dec 19 night run **72.3%** (6 kills); after the Dec 20 proof run **79.5%**; after the unattended Dec 20 night run **97.6%** (13 kills, 14 bounded steps). The first night run also failed in an instructive way — 42 machine-restart interruptions — and that failure, its root cause, and its fix are documented below with the log intact, not edited away.

**Demo (2:21):** https://youtu.be/Q4l21kmS4Uk — narration is synthetic, captions burned in.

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
| **Demo** | Pull-the-plug script plus the proof run's kill -9 resume, both reproducible from this repo |

The fresh unattended run with the fixed step design ran Dec 20–21 (`night-2026-12-20`, 14/14 steps, log and Grimoire in `runs/`). The Dec 19 run is **not** presented as a completed 6-hour run — it spanned the evening with interruptions and was paused, and the log says so.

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
