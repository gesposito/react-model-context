## Context

`model-context` (core-registry) owns registration, drain and the activity feed. This change adds the React-shaped surface over it. Everything difficult about the lifecycle is already inside the registry (deferred release, same-tick handoff); the hooks' job is to call `acquire`/`release`/`update` at the right moments in React's effect timing and to hand `execute` the React-only extras. See proposal.md for motivation, the three specs for behaviour.

## Goals / Non-Goals

**Goals:**
- Pure render: no registration, no side effect, only a fingerprint.
- One `registerTool` per mounted tool across StrictMode, same-commit swaps and re-renders.
- SSR and hydration without mismatches; every store read through `useSyncExternalStore` with a server snapshot.

**Non-Goals:**
- Confirmation UI and activity hooks (`agent-collaboration`).
- A hooks-free vanilla API (the registry already is one).

## Decisions

### D1. Effect choreography
- Render computes `name` (scope prefix + `def.name` + optional `useId` suffix) and the fingerprint (`useMemo` over the agent-visible fields).
- A layout effect publishes `{ def, name, fingerprint, enabled, exposedTo, host }` to a ref on every commit, so a call that arrives between commit and passive effects sees committed state.
- A passive effect keyed on `[registry, name, sticky, cancelOnUnmount, validateInput, owner]` acquires and releases; a second passive effect keyed on `[state, host, fingerprint, enabled, hasOnError]` calls `handle.update` so descriptor changes go through the registry's repoint-or-re-register logic.
- Status and error are read through a `useSyncExternalStore` over the handle (`useHandleStore`), with `"unknown"` / `null` as server snapshots.
- Alternative considered: registering in the layout effect. Rejected: a layout effect runs before the browser paints and would put `registerTool` on the critical path; the registry's microtask deferral makes the passive effect free under StrictMode anyway.

### D2. Execute enrichment
`enrichedExecute` wraps the definition's `execute` once per hook instance (stored in a ref) and, per call, assigns an invocation id, reads the latest definition and passes `{ signal, invocationId, commit, touched, confirm }`. `confirm` is `ctx.confirm` when a wrapper (the collaboration layer) put one on the context, else `confirmWithoutHost` from `model-context`. The registry receives the same wrapper object across updates, so an equal-fingerprint update repoints nothing at the browser.

### D3. Provider and commit
`ModelContextProvider` keeps a queue of resolvers; `commit()` pushes one and bumps a reducer, so React batches that update with the tool's own updates and the provider's deps-less effect flushes the queue after the commit that contains them. Unmounted or providerless, `commit()` resolves after a macrotask (React commits default-lane work in a scheduler task). The default host is a module singleton so hooks outside a provider share one registry and one touched store.

### D4. Scopes
`ScopeContext` carries `{ prefix, enabled, sticky, exposedTo }`; `ToolScope` joins with the parent (`joinToolName`), ANDs `enabled`, inherits `sticky`/`exposedTo`. Sticky left `undefined` everywhere lets the registry decide per client.

### D5. Declarative forms
`useAgentSubmit` calls `preventDefault()` then `respondWith(promise)` then `startTransition(handler)`: react-dom skips a React 19 function `action` once the event is prevented, and Chrome needs `respondWith` during dispatch. The activity entry is opened on `useRegistry().activity` (not on a provider), which is the one behavioural change from the prototype and follows from the registry-owned feed.

### D6. Build
tsup entries `index` and `jsx/index`, both prefixed with `'use client'` by the `use-client-directive` renderChunk plugin (esbuild drops the directive of a bundled entry; rollup treeshake stays off because it strips directives too). `external`: `react`, `react-dom`, `react/jsx-runtime`, `model-context`. Peer dependency `react`/`react-dom` `^19.0.0`.

### D7. Confirmation types in the core
`model-context/src/confirmation.ts` starts with `ConfirmationInput`, `ConfirmationResult`, `AWAITING_USER_CONFIRMATION` and `confirmWithoutHost()`; `agent-collaboration` adds the store and `declined()` to the same file. The types are framework-free, so the auto deriver and vanilla callers can type `confirm` too.

## Public API

| Export | Kind | Module |
| --- | --- | --- |
| `ModelContextProvider`, `getDefaultRegistry`, `useRegistry`, `useTouched`, `joinToolName` | component, functions | context |
| `ModelContextProviderProps`, `ScopeValue`, `ToolHost`, `TouchedMarker` | types | context |
| `useWebMCPTool`, `useWebMCPTools`, `useModelContextSupport`, `useToolId`, `sanitizeToolName` | hooks, function | hooks |
| `ToolExecuteContext`, `WebMCPToolDefinition`, `WebMCPToolOptions`, `ToolRegistration`, `ToolsRegistration`, `ModelContextSupport` | types | hooks |
| `Tool`, `ToolScope` | components | components |
| `ToolProps`, `ToolScopeProps` | types | components |
| `useSnapshotTool` | hook | snapshot |
| `SnapshotToolOptions` | type | snapshot |
| `useAgentSubmit` | hook | jsx (subpath `./jsx`) |
| `AgentSubmitEvent`, `AgentSubmitHandler`, `AgentSubmitOptions` | types | jsx |
| re-exports of every `model-context` value and type | | index |
| `ConfirmationInput`, `ConfirmationResult`, `AWAITING_USER_CONFIRMATION`, `confirmWithoutHost` | types, const, function | model-context/confirmation (added here) |

## Risks / Trade-offs

- [React's passive-effect timing differs by lane and version] → `hooks-timing.test.tsx` pins the assumptions against the installed React and fails loudly on an upgrade.
- [`useId` format changes across react-dom versions] → `sanitizeToolName` rewrites any format; a timing test checks the installed format.
- [A tool's `execute` closure is read from a ref, so a call during render of a pending update sees the previous commit] → documented; `ctx.commit()` exists for the write side.

## Migration Plan

None (greenfield).
