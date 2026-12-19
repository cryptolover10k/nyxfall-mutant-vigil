# Evidence log (measured, 2026-12-19)

- Tirion 0.5.0.983 smoke via FortyTwo DeepSeek: `nyxfall-tirion-ok`, 10,388 in / 43 out tokens, $0.003167, session sess_3d6c4ec04ad9ebf4.
- Omega 1.5.0 smoke via FortyTwo Qwen gateway backend: `nyxfall-omega-ok`, 3,163 prompt / 39 completion tokens, run run_e48bc1b7-dbd4-4627-b8d9-0ee71cf4f20e.
- FortyTwo rejects Tirion's `reasoning` object; scripts/fortytwo-proxy.py translates it to `reasoning_effort` on localhost. Credential passes through as Muse surrogate; no key in repo/logs.
- Tirion chunk 1 (docs/prompts/01-scaffold-core.md): session sess_a51942740cdebfeb, 18m13s, 43 tool calls, $0.92, 35 tests green after real `npm install` (Tirion sandbox had no registry access; deps installed outside it).
- Baseline Stryker on sample target: mutation score 51.81%, 43 killed, 27 survived, 13 no-coverage, 31 compile/runtime errors, 65s.
