# Nyxfall Mutant Vigil — Selene Grimoire

Run `spike2-2026-12-19` · target `/home/hatch/workspace/nyxfall-mutant-vigil` (sample fixture — not production code)
Window 2026-12-19T13:46:38.370Z → 2026-12-19T13:49:00.465Z · report generated 2026-12-19T13:49:01.353Z
Agents on shift: nyx, hecate, morrigan, charon, selene

## Verdict counts

| Verdict | Count |
| --- | ---: |
| killed | 1 |
| quarantined | 0 |
| rejected | 0 |
| hunting | 0 |
| pending | 28 |
| **total** | **29** |

## Mutation score

| Stage | Killed | Viable | Score |
| --- | ---: | ---: | ---: |
| before (baseline StrykerJS) | 43 | 83 | 51.8% |
| after (vigil) | 44 | 83 | 53.0% |

Delta +1.2 points; 1 kill(s) came from hunted tests.

## Queue (next up)

| # | Mutant | File:line | Mutator | Score | Why |
| ---: | --- | --- | --- | ---: | --- |
| 1 | `src/sample/permissions.ts:25:29:ConditionalExpression` | `src/sample/permissions.ts:25` | ConditionalExpression | 160 | sensitive path (auth/permissions) + ConditionalExpression weight 60 |
| 2 | `src/sample/permissions.ts:26:38:ConditionalExpression` | `src/sample/permissions.ts:26` | ConditionalExpression | 160 | sensitive path (auth/permissions) + ConditionalExpression weight 60 |
| 3 | `src/sample/permissions.ts:26:60:ConditionalExpression` | `src/sample/permissions.ts:26` | ConditionalExpression | 160 | sensitive path (auth/permissions) + ConditionalExpression weight 60 |
| 4 | `src/sample/permissions.ts:25:29:EqualityOperator` | `src/sample/permissions.ts:25` | EqualityOperator | 155 | sensitive path (auth/permissions) + EqualityOperator weight 55 |
| 5 | `src/sample/permissions.ts:26:60:EqualityOperator` | `src/sample/permissions.ts:26` | EqualityOperator | 155 | sensitive path (auth/permissions) + EqualityOperator weight 55 |
| 6 | `src/sample/permissions.ts:26:38:LogicalOperator` | `src/sample/permissions.ts:26` | LogicalOperator | 145 | sensitive path (auth/permissions) + LogicalOperator weight 45 |
| 7 | `src/sample/permissions.ts:23:31:BooleanLiteral` | `src/sample/permissions.ts:23` | BooleanLiteral | 125 | sensitive path (auth/permissions) + BooleanLiteral weight 25 |
| 8 | `src/sample/permissions.ts:23:44:BooleanLiteral` | `src/sample/permissions.ts:23` | BooleanLiteral | 125 | sensitive path (auth/permissions) + BooleanLiteral weight 25 |
| 9 | `src/sample/permissions.ts:25:65:BooleanLiteral` | `src/sample/permissions.ts:25` | BooleanLiteral | 125 | sensitive path (auth/permissions) + BooleanLiteral weight 25 |
| 10 | `src/sample/pricing.ts:29:7:EqualityOperator` | `src/sample/pricing.ts:29` | EqualityOperator | 55 | EqualityOperator weight 55 |

## Honest failures

- 28 mutant(s) never reached the hunter (still pending)
- Sample fixture: these numbers describe the bundled `src/sample` target only, not production code.

## Method

All counts come from `runs/spike2-2026-12-19/checkpoint.json` (29 mutant record(s)).
Baseline StrykerJS totals: 43 killed of 83 viable (114 mutant(s), 51.8%).
Mutation score = killed / viable, where viable = total − quarantined − rejected.
Quarantine uses deterministic heuristics (annotation, no-op replacement, block removal) and is reported, never hidden.
