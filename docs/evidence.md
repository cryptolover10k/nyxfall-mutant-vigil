# Evidence log (measured, 2026-12-19)

- Tirion 0.5.0.983 smoke via FortyTwo DeepSeek: `nyxfall-tirion-ok`, 10,388 in / 43 out tokens, $0.003167, session sess_3d6c4ec04ad9ebf4.
- Omega 1.5.0 smoke via FortyTwo Qwen gateway backend: `nyxfall-omega-ok`, 3,163 prompt / 39 completion tokens, run run_e48bc1b7-dbd4-4627-b8d9-0ee71cf4f20e.
- FortyTwo rejects Tirion's `reasoning` object; scripts/fortytwo-proxy.py translates it to `reasoning_effort` on localhost. Credential passes through as Muse surrogate; no key in repo/logs.
- Tirion chunk 1 (docs/prompts/01-scaffold-core.md): session sess_a51942740cdebfeb, 18m13s, 43 tool calls, $0.92, 35 tests green after real `npm install` (Tirion sandbox had no registry access; deps installed outside it).
- Baseline Stryker on sample target: mutation score 51.81%, 43 killed, 27 survived, 13 no-coverage, 31 compile/runtime errors, 65s.
- SonarQube Cloud gate Passed on main 2026-12-19 16:19 Lagos after fixing .sonarcloud.properties scope (sonar.sources=src); API status OK. 3 reliability issues remained (sort compare, 2 regex).
- Night run night-2026-12-19: started 16:04 Lagos, 6 mutants killed, score 65.1% -> 72.3% on the sample target, last kill 17:12. VM restarts every ~10 min killed each resumed batch before its hunt finished; 42 INTERRUPTION lines logged, hunting mutant reached 38 attempts. Francis paused it 23:55; evidence preserved as-is.
- Root cause: checkpoint only before/after the whole four-task Omega kickoff; hunt journal in memory only, attempts incremented at scheduling.
- Fix 2026-12-20 (docs/prompts/05-step-checkpoint-fix.md, Tirion session sess_75d0df35bc44b032, 9m07s, 47 tool calls, $0.70): per-mutant hunt steps scheduled -> test-written -> verified -> decided persisted to checkpoint.json + run.jsonl after each step; cached hunt/verify on resume (Tirion never re-called for a written test); attempts count completed hunts only; quarantine after 3 completed attempts; Sonar S2871/S8786 fixes. Muse assist: prompt, proof harness, verify script, README.
- Proof run proof-2026-12-20: baseline 77.1% (adopted hunt tests in tree), pricing.ts:37 killed (the 38-attempt mutant, attempts 1), then retry.ts:24 hunt checkpointed test-written, process kill -9, resume verified the cached test and killed it; Tirion prompt file unchanged, attempts stayed 1; score 77.1% -> 79.5%.
- Tests after fix: 160 passed / 26 files; typecheck + build clean; node evidence/verify.mjs 15 passed / 0 failed.
- Last Sonar issue S8786 at src/core/tirion.ts:155 fixed 2026-12-20 (docs/prompts/06-sonar-regex-fix.md, Tirion session sess_ae80ddcb56095039, 40s, 5 tool calls, $0.02): trailing-slash regex replaced with linear scan, +1 test; 161 passed / 26 files, typecheck + build clean.
