# Prompt 06 — last Sonar issue S8786 (2026-12-20)

SonarQube Cloud still flags one reliability issue in Nyxfall:
`typescript:S8786` at `src/core/tirion.ts:155` — the regex in `worktreeEntry`
(`path.replace(/\/+$/, '')`) is super-linear on long slash runs.

Fix only this:
- Replace the edge-anchored regex with a linear scan (same style as
  `trimSlugEdges` above it) that strips trailing `/` characters.
- Preserve behavior exactly: `node_modules/` -> `node_modules`,
  `a/b///` -> `a/b`, `/` -> ``, no trailing slash unchanged.
- If existing tests in `tests/core/tirion.test.ts` do not cover multiple
  trailing slashes, add a small case through `auditWorktreeChanges` ignore
  matching.
- Do not change any other file or behavior. Do not commit.
- Run the tirion test file if your sandbox allows; report what you changed.
