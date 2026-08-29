## Why

Every consumer of WebMCP in this monorepo (the React bindings, the auto deriver, the panel, a plain-script caller) needs the same registry, the same client facts and the same test double. In the prototype they live inside the React package; here they become the framework-free `model-context` package so the other packages build on one implementation and its tests, and so the workspace itself exists.

## What Changes

- New package `packages/model-context` (framework-free, no React):
  - the registry: acquire/release with reference counting, deferred release, same-tick handoff, drain-before-abort, name queue, sticky gating, structured failures, input validation, the tool snapshot;
  - client detection and the support store (Chrome native, ChatGPT shim, polyfill, none) with the per-client facts the registry adapts to;
  - the change budget a ChatGPT-style host observes (warn at 6, limit 10, 64 KB);
  - the activity feed, owned by the registry, one entry per routed call;
  - schema helpers: stable serialisation, fingerprints, validation, dev lint, `defineSchema`;
  - `model-context/testing`: the behavioural fake with the chrome150 / chrome152 / chrome153 / chatgpt presets.
- Workspace bootstrap: Bun workspaces, per-package tsup + vitest + jsdom, root `build` / `test` / `typecheck` / `spec` scripts.
- Rename of the dev-warning prefix from `[react-model-context]` to `[model-context]`: the warnings are emitted by the core, which no longer knows about React.

## Capabilities

### New Capabilities
- `registry`: the lifecycle of a browser registration from acquire to abort, and what an agent call receives.
- `client-adapters`: detecting the client, finding the context, the support store, and the facts the registry adapts to per client.
- `change-budget`: counting tool-set changes and descriptor bytes the way the ChatGPT host does, and warning before it cuts the page off.
- `activity-feed`: one entry per routed call, presence, retention and the hooks a wrapper links onto an entry.
- `tool-schema`: stable serialisation, fingerprints, closed object schemas, input validation and dev lint.
- `testing-fake`: the `document.modelContext` fake and its four presets.

### Modified Capabilities
None (greenfield repository).

## Non-goals

- React hooks, components, the collaboration layer, the panel, auto mode (later changes).
- Publishing to npm; consumers use `bun link` or a packed tarball.
- A confirmation store: `agent-collaboration` adds it to this package later.

## Impact

- New directories `packages/model-context/{src,test}`; root `package.json` scripts and a shared `tsconfig.base.json`.
- Public API: everything the prototype's public entry exports that does not import React (see design.md for the table), plus `model-context/testing`.
- Dependencies: tsup, vitest, jsdom, typescript (dev only). No runtime dependencies.
