Estimate: 16 h

## 1. Package skeleton

- [x] 1.1 Create `packages/react-model-context/package.json` (peer react/react-dom ^19, `workspace:*` on model-context, `exports` for `.` and `./jsx`), `tsconfig.json`, `tsup.config.ts` with the `use-client-directive` plugin, `vitest.config.ts` sharing `test/setup.ts`; verify `bun run build` emits `dist/index.js` starting with `'use client'`
- [ ] 1.2 Add `model-context/src/confirmation.ts` with `ConfirmationInput`, `ConfirmationResult`, `AWAITING_USER_CONFIRMATION`, `confirmWithoutHost`, exported from `model-context`; verify `test/confirmation.test.ts` in model-context covers `confirmWithoutHost` resolving declined with the constant

## 2. Provider and host

- [ ] 2.1 Port `src/context.tsx` (`ScopeContext`, `joinToolName`, default registry and fallback host, `ModelContextProvider` with the commit queue, touched store, `useRegistry`, `useTouched`); verify `test/provider.test.tsx` covers every `react-provider` requirement (injected fake, shared registry, no provider, commit after commit, owner unmount, touched marker, invocation ids, no dispose on unmount)

## 3. Hooks

- [ ] 3.1 Port `src/hooks.tsx` `useWebMCPTool` (`useHandleStore`, `enrichedExecute`, the two effects, `sanitizeToolName`, `useToolId`); verify the first half of `test/hooks.test.tsx` (StrictMode, equal re-render, changed description, same-commit handoff, click state, cancelOnUnmount, validation/onError, collisions)
- [ ] 3.2 Port `src/components.tsx` (`Tool`, `ToolScope`) and the scope behaviour; verify the ToolScope, sticky, Activity-hidden, Suspense and nested-scope cases of `test/hooks.test.tsx`
- [ ] 3.3 Port `useWebMCPTools` and `useModelContextSupport`; verify the list-diff, unique-suffix and support-detection cases of `test/hooks.test.tsx`
- [ ] 3.4 Port `src/snapshot.ts` (`useSnapshotTool`); verify `test/snapshot.test.tsx` covers forced hints, stray arguments, live result and no browser call on re-render

## 4. Server, hydration and timing

- [ ] 4.1 Port the "hooks without a provider and on the server" block (`renderToString`, `hydrateRoot`, `createRoot`) into `test/hooks.test.tsx`; verify it passes with no console warnings
- [ ] 4.2 Port `test/hooks-timing.test.tsx` (lane timing, same-commit swap order, StrictMode, useId format, `getServerSnapshot` under hydrateRoot); verify it passes on react-dom 19.2.8 and names the version in its describe title

## 5. Declarative forms

- [ ] 5.1 Port `src/jsx/index.ts` (module augmentation, `useAgentSubmit` recording on `useRegistry().activity`); verify `test/jsx.test.tsx` covers every `declarative-forms` requirement including the feed entry under a plain provider

## 6. Surface and docs

- [ ] 6.1 Write `src/index.ts` (own exports plus re-exports of model-context) and `README.md` (install, quick start, lifecycle in plain words, declarative forms; wording rules applied); verify `bun run build`, `bun run typecheck` and `bun run test` pass and every spec requirement name appears in a test title
