# Nyxfall Mutant Vigil — Selene Grimoire

Run `night-2026-12-19` · target `/home/hatch/workspace/nyxfall-mutant-vigil` (sample fixture — not production code)
Window 2026-12-19T15:04:11.623Z → 2026-12-19T16:12:51.729Z · report generated 2026-12-19T16:12:52.380Z
Agents on shift: nyx, hecate, morrigan, charon, selene

## Verdict counts

| Verdict | Count |
| --- | ---: |
| killed | 6 |
| quarantined | 0 |
| rejected | 0 |
| hunting | 0 |
| pending | 16 |
| **total** | **22** |

## Mutation score

| Stage | Killed | Viable | Score |
| --- | ---: | ---: | ---: |
| before (baseline StrykerJS) | 54 | 83 | 65.1% |
| after (vigil) | 60 | 83 | 72.3% |

Delta +7.2 points; 6 kill(s) came from hunted tests.

## Queue (next up)

| # | Mutant | File:line | Mutator | Score | Why |
| ---: | --- | --- | --- | ---: | --- |
| 1 | `src/sample/pricing.ts:37:7:EqualityOperator` | `src/sample/pricing.ts:37` | EqualityOperator | 55 | EqualityOperator weight 55 |
| 2 | `src/sample/retry.ts:24:7:EqualityOperator` | `src/sample/retry.ts:24` | EqualityOperator | 55 | EqualityOperator weight 55 |
| 3 | `src/sample/retry.ts:41:25:EqualityOperator` | `src/sample/retry.ts:41` | EqualityOperator | 55 | EqualityOperator weight 55 |
| 4 | `src/sample/pricing.ts:61:31:LogicalOperator` | `src/sample/pricing.ts:61` | LogicalOperator | 45 | LogicalOperator weight 45 |
| 5 | `src/sample/retry.ts:35:21:LogicalOperator` | `src/sample/retry.ts:35` | LogicalOperator | 45 | LogicalOperator weight 45 |
| 6 | `src/sample/retry.ts:36:20:LogicalOperator` | `src/sample/retry.ts:36` | LogicalOperator | 45 | LogicalOperator weight 45 |
| 7 | `src/sample/retry.ts:46:11:LogicalOperator` | `src/sample/retry.ts:46` | LogicalOperator | 45 | LogicalOperator weight 45 |
| 8 | `src/sample/retry.ts:29:17:ArithmeticOperator` | `src/sample/retry.ts:29` | ArithmeticOperator | 30 | ArithmeticOperator weight 30 |
| 9 | `src/sample/retry.ts:46:43:ArithmeticOperator` | `src/sample/retry.ts:46` | ArithmeticOperator | 30 | ArithmeticOperator weight 30 |
| 10 | `src/sample/retry.ts:19:41:BooleanLiteral` | `src/sample/retry.ts:19` | BooleanLiteral | 25 | BooleanLiteral weight 25 |

## Honest failures

- 16 mutant(s) never reached the hunter (still pending)
- Sample fixture: these numbers describe the bundled `src/sample` target only, not production code.

## Method

All counts come from `runs/night-2026-12-19/checkpoint.json` (22 mutant record(s)).
Baseline StrykerJS totals: 54 killed of 83 viable (114 mutant(s), 65.1%).
Mutation score = killed / viable, where viable = total − quarantined − rejected.
Quarantine uses deterministic heuristics (annotation, no-op replacement, block removal) and is reported, never hidden.
