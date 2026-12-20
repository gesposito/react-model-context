# react-model-context — working notes for agents

- Bun 1.4 workspaces; `bun install`, `bun run <script>`, `bunx`. Tests are vitest + jsdom (not `bun test`); builds are tsup. TypeScript 7 (`bun check` type-checks); tsup's declaration build loads TypeScript 6, installed as `typescript`.
- `bun run check` runs the type check, `bun fmt --check`, oxlint and the tests; run it before committing.
- Spec-first: read `openspec/config.yaml`, then the change you are applying under `openspec/changes/<name>/` (proposal → specs → design → tasks). Every requirement gets a vitest test that names it. Tick the task in `tasks.md` only after `bun run test` and `bun run typecheck` pass for that package.
- Port notes: a change may carry an untracked `reference.md` beside its proposal (git-ignored) naming what to port from. Port function by function against the spec; never copy files wholesale, and never name that source or its files in tracked files (call it "the prototype").
- Public names stay as the design tables say; a rename needs a line in the proposal.
- Docs wording: "one import and one wrapper, no other app code" (never "no code" / "any React app"); "shared in the tab by every caller of its tools" (never "real-time" / "multi-user"). Comments describe the code, not the diff.
- Git: commit only when asked; no Co-Authored-By trailers; never commit tokens.
