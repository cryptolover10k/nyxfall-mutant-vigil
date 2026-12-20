# Nyxfall Mutant Vigil — Selene Grimoire

Run `proof-2026-12-20` · target `/home/hatch/workspace/nyxfall-mutant-vigil` (sample fixture — not production code)
Window 2026-12-20T06:44:53.325Z → 2026-12-20T06:51:01.182Z · report generated 2026-12-20T06:51:01.929Z
Agents on shift: nyx, hecate, morrigan, charon, selene

## Verdict counts

| Verdict | Count |
| --- | ---: |
| killed | 2 |
| quarantined | 0 |
| rejected | 0 |
| hunting | 0 |
| pending | 14 |
| **total** | **16** |

## Mutation score

| Stage | Killed | Viable | Score |
| --- | ---: | ---: | ---: |
| before (baseline StrykerJS) | 64 | 83 | 77.1% |
| after (vigil) | 66 | 83 | 79.5% |

Delta +2.4 points; 2 kill(s) came from hunted tests.

## Queue (next up)

| # | Mutant | File:line | Mutator | Score | Why |
| ---: | --- | --- | --- | ---: | --- |
| 1 | `src/sample/retry.ts:41:25:EqualityOperator` | `src/sample/retry.ts:41` | EqualityOperator | 55 | EqualityOperator weight 55 |
| 2 | `src/sample/pricing.ts:61:31:LogicalOperator` | `src/sample/pricing.ts:61` | LogicalOperator | 45 | LogicalOperator weight 45 |
| 3 | `src/sample/retry.ts:35:21:LogicalOperator` | `src/sample/retry.ts:35` | LogicalOperator | 45 | LogicalOperator weight 45 |
| 4 | `src/sample/retry.ts:36:20:LogicalOperator` | `src/sample/retry.ts:36` | LogicalOperator | 45 | LogicalOperator weight 45 |
| 5 | `src/sample/retry.ts:46:11:LogicalOperator` | `src/sample/retry.ts:46` | LogicalOperator | 45 | LogicalOperator weight 45 |
| 6 | `src/sample/retry.ts:29:17:ArithmeticOperator` | `src/sample/retry.ts:29` | ArithmeticOperator | 30 | ArithmeticOperator weight 30 |
| 7 | `src/sample/retry.ts:46:43:ArithmeticOperator` | `src/sample/retry.ts:46` | ArithmeticOperator | 30 | ArithmeticOperator weight 30 |
| 8 | `src/sample/retry.ts:19:41:BooleanLiteral` | `src/sample/retry.ts:19` | BooleanLiteral | 25 | BooleanLiteral weight 25 |
| 9 | `src/sample/retry.ts:24:38:BooleanLiteral` | `src/sample/retry.ts:24` | BooleanLiteral | 25 | BooleanLiteral weight 25 |
| 10 | `src/sample/retry.ts:30:10:MethodExpression` | `src/sample/retry.ts:30` | MethodExpression | 10 | MethodExpression weight 10 |

## Honest failures

- 14 mutant(s) never reached the hunter (still pending)
- Sample fixture: these numbers describe the bundled `src/sample` target only, not production code.

## Method

All counts come from `runs/proof-2026-12-20/checkpoint.json` (16 mutant record(s)).
Baseline StrykerJS totals: 64 killed of 83 viable (114 mutant(s), 77.1%).
Mutation score = killed / viable, where viable = total − quarantined − rejected.
Quarantine uses deterministic heuristics (annotation, no-op replacement, block removal) and is reported, never hidden.
