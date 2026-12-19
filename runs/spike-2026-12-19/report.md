# Nyxfall Mutant Vigil — Selene Grimoire

Run `spike-2026-12-19` · target `/home/hatch/workspace/nyxfall-mutant-vigil` (sample fixture — not production code)
Window 2026-12-19T13:37:10.963Z → 2026-12-19T13:39:10.391Z · report generated 2026-12-19T13:39:12.263Z
Agents on shift: nyx, hecate, morrigan, charon, selene

## Verdict counts

| Verdict | Count |
| --- | ---: |
| killed | 0 |
| quarantined | 0 |
| rejected | 1 |
| hunting | 0 |
| pending | 28 |
| **total** | **29** |

## Mutation score

| Stage | Killed | Viable | Score |
| --- | ---: | ---: | ---: |
| before (baseline StrykerJS) | 0 | 28 | 0.0% |
| after (vigil) | 0 | 28 | 0.0% |

Delta +0.0 points; 0 kill(s) came from hunted tests.

## Queue (next up)

| # | Mutant | File:line | Mutator | Score | Why |
| ---: | --- | --- | --- | ---: | --- |
| 1 | `src/sample/permissions.ts:26:38:ConditionalExpression` | `src/sample/permissions.ts:26` | ConditionalExpression | 160 | sensitive path (auth/permissions) + ConditionalExpression weight 60 |
| 2 | `src/sample/permissions.ts:26:60:ConditionalExpression` | `src/sample/permissions.ts:26` | ConditionalExpression | 160 | sensitive path (auth/permissions) + ConditionalExpression weight 60 |
| 3 | `src/sample/permissions.ts:25:29:EqualityOperator` | `src/sample/permissions.ts:25` | EqualityOperator | 155 | sensitive path (auth/permissions) + EqualityOperator weight 55 |
| 4 | `src/sample/permissions.ts:26:60:EqualityOperator` | `src/sample/permissions.ts:26` | EqualityOperator | 155 | sensitive path (auth/permissions) + EqualityOperator weight 55 |
| 5 | `src/sample/permissions.ts:26:38:LogicalOperator` | `src/sample/permissions.ts:26` | LogicalOperator | 145 | sensitive path (auth/permissions) + LogicalOperator weight 45 |
| 6 | `src/sample/permissions.ts:23:31:BooleanLiteral` | `src/sample/permissions.ts:23` | BooleanLiteral | 125 | sensitive path (auth/permissions) + BooleanLiteral weight 25 |
| 7 | `src/sample/permissions.ts:23:44:BooleanLiteral` | `src/sample/permissions.ts:23` | BooleanLiteral | 125 | sensitive path (auth/permissions) + BooleanLiteral weight 25 |
| 8 | `src/sample/permissions.ts:25:65:BooleanLiteral` | `src/sample/permissions.ts:25` | BooleanLiteral | 125 | sensitive path (auth/permissions) + BooleanLiteral weight 25 |
| 9 | `src/sample/pricing.ts:28:7:EqualityOperator` | `src/sample/pricing.ts:28` | EqualityOperator | 55 | EqualityOperator weight 55 |
| 10 | `src/sample/pricing.ts:29:7:EqualityOperator` | `src/sample/pricing.ts:29` | EqualityOperator | 55 | EqualityOperator weight 55 |

## Honest failures

- `src/sample/permissions.ts:25:29:ConditionalExpression` (`src/sample/permissions.ts:25`) rejected — Morrigan touched files outside the tests/ allowlist: node_modules
- 28 mutant(s) never reached the hunter (still pending)
- Sample fixture: these numbers describe the bundled `src/sample` target only, not production code.

## Method

All counts come from `runs/spike-2026-12-19/checkpoint.json` (29 mutant record(s)).
Mutation score = killed / viable, where viable = total − quarantined − rejected.
Quarantine uses deterministic heuristics (annotation, no-op replacement, block removal) and is reported, never hidden.
