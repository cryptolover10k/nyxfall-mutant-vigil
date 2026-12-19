<p align="center"><img src="assets/logo.png" alt="Nyxfall" width="120" /></p>

# Nyxfall Mutant Vigil

*Overnight mutation-testing vigil: rank the mutants that survived, then hunt one killing test at a time.*

I built Nyxfall to answer a narrow question honestly: of the mutants Stryker says survived, how many can a test actually kill before morning? It runs a Stryker batch, ranks the survivors by risk, sends a five-agent Omega crew at them one mutant at a time in an isolated git worktree, and keeps a deterministic core in charge of every verdict. The morning report and the dashboard show measured numbers or a visible gap — never a guess.

## Evidence

Everything below was measured on this machine, on the bundled sample target, in December 2026.

| What | Measured |
| --- | --- |
| Baseline Stryker run (`src/sample`) | **51.81%** mutation score, 43 killed, 27 survived, 13 no-coverage, 31 compile/runtime errors, 65s |
| Spike run `spike2-2026-12-19` | 29 mutants discovered, 1 killed end to end, score **51.8% → 53.0%** |
| Omega crew run `crew-real-2026-12-19` | 2 mutants hunted by the five-agent crew, **2 killed**, score **53.0% → 55.4%**, full suite green in Charon's check |
| Test suite | **124 tests** across 16 files, all green (`npm test`) |
| Typecheck and build | clean (`npm run typecheck`, `npm run build`) |

The spike and crew runs are in `runs/spike-2026-12-19/`, `runs/spike2-2026-12-19/` and `runs/crew-real-2026-12-19/`: checkpoint, run log, morning report and the dashboard feed (`latest.json`). The evidence trail for the whole build is in `docs/evidence.md`.

### What the spikes proved, and what they did not

- **Proved:** discovery, ranking, hunting in a worktree, the three-check verification, checkpoint/resume, the run log, the morning report and the dashboard all work end to end offline.
- **Not proved yet:** the long overnight behaviour. The 6-hour run is pending; the spiked runs were capped at one mutant each. The 51.8% → 53.0% delta is one real kill, not a season of them.

## The crew

Five Omega agents sit over the same deterministic core the single-process vigil uses. They drive the steps as tool calls; they never decide a verdict.

| Agent | Role | Tools |
| --- | --- | --- |
| **Nyx** | Orchestrator · checkpoints | `rank_queue`, `checkpoint_status` |
| **Hecate** | Triage · ranking survivors | `rank_queue` |
| **Morrigan** | Testsmith · via Tirion | `hunt_mutant` |
| **Charon** | Verifier · three checks | `verify_mutant` |
| **Selene** | Reporter · morning report | `write_report`, `sonar_gate`, `checkpoint_status` |

Charon's three checks are the only way to a kill: the candidate test must fail with the mutation applied, pass with the source restored, and pass again when the full suite runs. The verdict is written by the core from the tool journal — not from a model's prose — and `decideOutcome` records a rejection whenever the crew leaves no verified decision.

## How to run it

```bash
npm install
cp .env.example .env          # FORTYTWO_API_KEY, OPENAI_BASE_URL, optional SONAR_TOKEN
npm run build
npm test
```

The deterministic vigil needs no model credential:

```bash
npm run vigil -- run --max-mutants 5
npm run vigil -- run --run-id overnight --max-mutants 25 --tirion-cap 25 --resume --skip-sonar
npm run vigil -- run --target /path/to/repo --max-mutants 10
npm run vigil -- spike2-2026-12-19        # print the summary of one run
```

`--resume` reopens the checkpoint instead of re-discovering, so a run that dies mid-batch continues where it stopped and never re-hunts a decided mutant.

The crew path drives real Omega agents and needs `FORTYTWO_API_KEY`:

```bash
npm run vigil -- crew --max-mutants 5
```

Without the key it fails loudly with `CrewKeyError` instead of rejecting every mutant.

The dashboard is a dependency-free Node HTTP server:

```bash
npm run dashboard             # http://localhost:4173, PORT overrides
```

It reads the newest `runs/*/latest.json` through `GET /api/latest`, serves the morning report text when one exists, and shows a `SAMPLE DATA` badge when there is no real run. The design is the approved mockup in `docs/ui-mockup-v2.html`: flat slate, one teal accent, no gradients.

The pull-the-plug demo proves the crash story in seconds, with stubs and no API key:

```bash
./scripts/pull-the-plug.sh
```

It starts a real vigil run, waits for the first mutant to be checkpointed, sends `kill -9` while the next hunt is in flight, resumes the same run id, and asserts that the finished mutant appears exactly once as decided in the checkpoint and the log, that the resumed run never re-hunts it, and that the run completes. The same assertion runs in process in CI (`tests/core/pullplug.test.ts`); the script is the demo.

The 6-hour run, once the overnight window is booked:

```bash
npm run vigil -- run --run-id vigil-night --max-mutants 25 --tirion-cap 25 --skip-sonar
```

## Architecture

```mermaid
flowchart TD
    A[Stryker batch] --> B[checkpoint.json<br/>survivors ranked]
    B --> C[Morrigan<br/>Tirion in a git worktree]
    C --> D[Charon<br/>apply · candidate test · restore · full suite]
    D --> E{killed?}
    E -->|three checks pass| F[checkpoint kill]
    E -->|otherwise| G[checkpoint rejection]
    F --> H[run.jsonl + report.md + latest.json]
    G --> H
    H --> I[dashboard 4173]
    H --> J[next mutant]
    J --> C
```

Every mutant gets one checkpoint write and one log pair (`mutant.hunting` → `mutant.killed|rejected`), so a `kill -9` loses at most the mutant in flight. Checkpoints are written atomically through a temp file and rename.

## Repo map

```
src/core/      deterministic core: checkpoint, mutation, queue, source, exec, verifier, sonar, report, runlog, tirion
src/agents/    crew.ts: five Omega agents, tool executors, crew batch runner
src/cli/       vigil.ts (run/crew/summary), dashboard.ts (HTTP, no deps)
src/sample/    the bundled sample target that Stryker measures
public/        index.html, the dashboard page
docs/          evidence log, prompts that built each chunk, approved UI mockup
scripts/       pull-the-plug.sh, fortytwo-proxy.py
tests/         124 tests: core, cli, agents, plus the sample target's own suite
runs/          spike checkpoints, reports and dashboard feeds
```

## Tools I used, honestly

- **Tirion** (0.5.0.983) was the main builder. Each chunk started as a prompt file in `docs/prompts/` and was driven through Tirion against FortyTwo's DeepSeek; the prompt files are in the repo so the work is reproducible and reviewable.
- **Omega 1.5.0** (`@future-agi/omega-core`) is the agent runtime: five agents, six tools, four ordered crew tasks, one shared app.
- **StrykerJS 10** with the vitest runner and the TypeScript checker produces the mutant batch.
- **FortyTwo** serves the models the crew uses (DeepSeek and Qwen). `scripts/fortytwo-proxy.py` translates Tirion's `reasoning` object into `reasoning_effort` for the gateway; credentials pass through and never enter the repo.
- **Muse** assisted with the brief, the UI mockup, the code review passes and the proxy script.
- **SonarQube Cloud** is wired for the report gate: <https://sonarcloud.io/project/overview?id=cryptolover10k_nyxfall-mutant-vigil>. Gate status is **NONE** — the project has not had its first analysis yet. `.sonarcloud.properties` sets the scope.

## Honest limits

- The measured run is the bundled `src/sample` target, not a production repository. The pipeline is repo-agnostic (`--target`), but the numbers above are the sample's.
- The 27 survivors were measured once; the killed-mutant delta is one mutant, so the 53.0% is a demonstrable kill, not a trend.
- The crew needs `FORTYTWO_API_KEY`; the deterministic vigil does not. If the key is missing the crew stops instead of pretending.
- Equivalent mutants can survive every test. The core quarantines the ones it can prove equivalent and records the rest as rejections with the reason, rather than calling them kills.
- The Sonar quality gate is unqueried (`NONE`) until the first analysis; the report says so rather than showing a green badge it never earned.
- The dashboard shows `SAMPLE DATA` whenever no real run exists — no fabricated numbers.

## License

No license has been chosen yet. Treat the code as all rights reserved until one is added.
