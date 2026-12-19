Fix two bugs found in the first real spike run (runs/spike-2026-12-19). Do not reinstall deps. Keep tests green, add regression tests.

Bug 1: Morrigan hunt rejected with "touched files outside the tests/ allowlist: node_modules". linkNodeModules symlinks node_modules into the worktree, and git status then lists it. The allowlist audit must ignore exactly the node_modules entry we created (and .gitignore'd paths generally should not count as touched). Fix in src/core/tirion.ts auditWorktreeChanges/parseWorktreeStatus as appropriate + regression test.

Bug 2: Report/dashboard score shows before 0.0% / viable 28, but measured baseline was 51.8% (43 killed of 83 viable, 114 total). RunState must carry baseline {killed, viable, total, score} from the Stryker batch, and report.ts + latest.json must compute before = baseline score, after = (baseline killed + hunted kills) / viable. Fix types/checkpoint/cli/report as needed with backward-compatible checkpoint loading (old checkpoints without baseline still load). Regression test with baseline 43/83 and 1 hunted kill expecting 51.8% -> 53.0%.

Run npm test + typecheck. Do not commit. Summarize.
