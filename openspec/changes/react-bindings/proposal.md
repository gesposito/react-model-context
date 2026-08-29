## Why

React apps are where WebMCP tools are written today, and the lifecycle a component tree imposes (StrictMode double effects, same-commit swaps, Suspense, hidden Activity trees, hydration) is where naive `registerTool` calls break. This change builds the React 19 bindings over the `model-context` registry so a component registers a tool with one hook and the tree's lifecycle costs nothing at the browser.

## What Changes

- New package `packages/react-model-context` (React 19 peer dependency, `use client` on every entry that exports hooks):
  - `ModelContextProvider` supplying a registry and the `ctx.commit()` / `ctx.touched()` plumbing, with a module-default registry so every hook also works without a provider;
  - `useWebMCPTool`, `useWebMCPTools`, `<Tool>`, `<ToolScope>`, `useSnapshotTool`, `useModelContextSupport`, `useTouched`, `useToolId`, `sanitizeToolName`, `joinToolName`;
  - `react-model-context/jsx`: the `toolname` attribute family typed on intrinsic elements and `useAgentSubmit` for Chrome's declarative forms.
- Adds to `model-context` (types and one constant only): `ConfirmationInput`, `ConfirmationResult`, `AWAITING_USER_CONFIRMATION`, `confirmWithoutHost`, so `ctx.confirm` is typed now and implemented by `agent-collaboration`.
- Declarative form submits are recorded in the nearest registry's activity feed rather than only under an `<AgentProvider>` (the feed is registry-owned since `core-registry`); a simplification of the prototype's behaviour.

## Capabilities

### New Capabilities
- `react-provider`: the provider, the default registry, `ctx.commit()`, the touched store and invocation ids.
- `react-tools`: `useWebMCPTool`, `useWebMCPTools`, `<Tool>`, `<ToolScope>`, `useSnapshotTool`, `useModelContextSupport`, naming, SSR/hydration behaviour and the React timing assumptions the hooks rely on.
- `declarative-forms`: the `toolname` attributes and `useAgentSubmit`.

### Modified Capabilities
None.

## Non-goals

- `AgentProvider`, `ctx.confirm`'s implementation, `ConfirmationHost`, activity/presence hooks (`agent-collaboration`).
- The panel (`agent-panel`) and auto mode (`auto-derive`).
- React 18 support.

## Impact

- New `packages/react-model-context/{src,test}` with `exports` for `.` and `./jsx` (`./panel` and `./auto` arrive with later changes).
- Dev dependencies: react, react-dom 19.2, `@testing-library/react`, `@types/react`, `@types/react-dom`.
- `model-context` gains `src/confirmation.ts` with types only; no behaviour change there.
