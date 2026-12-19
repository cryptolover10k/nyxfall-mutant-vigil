# Nyxfall Mutant Vigil — Selene Grimoire

Run `crew-real-2026-12-19` · target `/home/hatch/workspace/nyxfall-mutant-vigil` (sample fixture — not production code)
Window 2026-12-19T14:46:32.598Z → 2026-12-19T14:51:26.390Z · report generated 2026-12-19T14:51:27.111Z
Agents on shift: nyx, hecate, morrigan, charon, selene

## Verdict counts

| Verdict | Count |
| --- | ---: |
| killed | 2 |
| quarantined | 0 |
| rejected | 0 |
| hunting | 0 |
| pending | 29 |
| **total** | **31** |

## Mutation score

| Stage | Killed | Viable | Score |
| --- | ---: | ---: | ---: |
| before (baseline StrykerJS) | 44 | 83 | 53.0% |
| after (vigil) | 46 | 83 | 55.4% |

Delta +2.4 points; 2 kill(s) came from hunted tests.

## Queue (next up)

| # | Mutant | File:line | Mutator | Score | Why |
| ---: | --- | --- | --- | ---: | --- |
| 1 | `src/sample/permissions.ts:26:60:ConditionalExpression` | `src/sample/permissions.ts:26` | ConditionalExpression | 160 | sensitive path (auth/permissions) + ConditionalExpression weight 60 |
| 2 | `src/sample/permissions.ts:25:29:EqualityOperator` | `src/sample/permissions.ts:25` | EqualityOperator | 155 | sensitive path (auth/permissions) + EqualityOperator weight 55 |
| 3 | `src/sample/permissions.ts:26:60:EqualityOperator` | `src/sample/permissions.ts:26` | EqualityOperator | 155 | sensitive path (auth/permissions) + EqualityOperator weight 55 |
| 4 | `src/sample/permissions.ts:26:38:LogicalOperator` | `src/sample/permissions.ts:26` | LogicalOperator | 145 | sensitive path (auth/permissions) + LogicalOperator weight 45 |
| 5 | `src/sample/permissions.ts:23:31:BooleanLiteral` | `src/sample/permissions.ts:23` | BooleanLiteral | 125 | sensitive path (auth/permissions) + BooleanLiteral weight 25 |
| 6 | `src/sample/permissions.ts:23:44:BooleanLiteral` | `src/sample/permissions.ts:23` | BooleanLiteral | 125 | sensitive path (auth/permissions) + BooleanLiteral weight 25 |
| 7 | `src/sample/permissions.ts:25:65:BooleanLiteral` | `src/sample/permissions.ts:25` | BooleanLiteral | 125 | sensitive path (auth/permissions) + BooleanLiteral weight 25 |
| 8 | `src/sample/pricing.ts:29:7:ConditionalExpression` | `src/sample/pricing.ts:29` | ConditionalExpression | 60 | ConditionalExpression weight 60 |
| 9 | `src/sample/pricing.ts:30:7:ConditionalExpression` | `src/sample/pricing.ts:30` | ConditionalExpression | 60 | ConditionalExpression weight 60 |
| 10 | `src/sample/retry.ts:46:11:ConditionalExpression` | `src/sample/retry.ts:46` | ConditionalExpression | 60 | ConditionalExpression weight 60 |

## Honest failures

- 29 mutant(s) never reached the hunter (still pending)
- Sample fixture: these numbers describe the bundled `src/sample` target only, not production code.

## Method

All counts come from `runs/crew-real-2026-12-19/checkpoint.json` (31 mutant record(s)).
Baseline StrykerJS totals: 44 killed of 83 viable (114 mutant(s), 53.0%).
Mutation score = killed / viable, where viable = total − quarantined − rejected.
Quarantine uses deterministic heuristics (annotation, no-op replacement, block removal) and is reported, never hidden.
