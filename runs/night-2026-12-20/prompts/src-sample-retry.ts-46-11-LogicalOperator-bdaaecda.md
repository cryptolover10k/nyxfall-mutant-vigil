# Morrigan hunt

Run: night-2026-12-20
Repository: /home/hatch/workspace/nyxfall-mutant-vigil

## Target mutant

- File: `src/sample/retry.ts`
- Line: 46, column: 11
- Mutator: LogicalOperator
- Stryker id: 110
- Original: `!inspect(error) || !shouldRetry(attempt + 1, error, maxAttempts)`
- Replacement: `!inspect(error) && !shouldRetry(attempt + 1, error, maxAttempts)`

## Your job

Add exactly ONE new test file under `tests/hunt/` that kills exactly this mutant: the
test must fail while the replacement text is in place and pass on the original code.
It should exercise the mutated expression at the line above, not a neighbouring branch.

## Hard rules

- Create one new file, path starting with `tests/hunt/` and ending in `.test.ts`.
- Do not modify, delete or add anything under `src/`, `tests/` outside your file, or configs.
- Do not run Stryker, do not run git, do not edit other files to make the test pass.
- Do not weaken or delete existing tests; they must stay green.
- Import the code under test with a relative import and assert on behavior, not snapshots.

When the test is written, stop. Charon will apply the mutant and verify the test.
