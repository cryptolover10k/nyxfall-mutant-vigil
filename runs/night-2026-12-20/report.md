# Nyxfall Mutant Vigil — Selene Grimoire

Run `night-2026-12-20` · target `/home/hatch/workspace/nyxfall-mutant-vigil` (sample fixture — not production code)
Window 2026-12-20T20:23:34.354Z → 2026-12-21T02:59:41.503Z · report generated 2026-12-21T02:59:42.342Z
Agents on shift: nyx, hecate, morrigan, charon, selene

## Verdict counts

| Verdict | Count |
| --- | ---: |
| killed | 13 |
| quarantined | 0 |
| rejected | 0 |
| hunting | 0 |
| pending | 1 |
| **total** | **14** |

## Mutation score

| Stage | Killed | Viable | Score |
| --- | ---: | ---: | ---: |
| before (baseline StrykerJS) | 68 | 83 | 81.9% |
| after (vigil) | 81 | 83 | 97.6% |

Delta +15.7 points; 13 kill(s) came from hunted tests.

## Queue (next up)

| # | Mutant | File:line | Mutator | Score | Why |
| ---: | --- | --- | --- | ---: | --- |
| 1 | `src/sample/retry.ts:44:21:BlockStatement` | `src/sample/retry.ts:44` | BlockStatement | 0 | BlockStatement removal leaves the same observable behavior in this target (equivalent-mutant heuristic) |

## Honest failures

- 1 mutant(s) never reached the hunter (still pending)
- Sample fixture: these numbers describe the bundled `src/sample` target only, not production code.

## Method

All counts come from `runs/night-2026-12-20/checkpoint.json` (14 mutant record(s)).
Baseline StrykerJS totals: 68 killed of 83 viable (114 mutant(s), 81.9%).
Mutation score = killed / viable, where viable = total − quarantined − rejected.
Quarantine uses deterministic heuristics (annotation, no-op replacement, block removal) and is reported, never hidden.
