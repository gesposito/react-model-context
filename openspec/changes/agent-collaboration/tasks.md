Estimate: 10 h

## 1. Core additions

- [x] 1.1 Complete `model-context/src/confirmation.ts` (store, `declined`, constants, types) and export it; verify `model-context/test/confirmation.test.ts` covers confirm, typed decline, default reason, timeout, unhosted, dispose and the `declined()` messages
- [x] 1.2 Add `model-context/src/wrap-registry.ts` and export `wrapRegistry`; verify `model-context/test/wrap-registry.test.ts` covers the "Shared feed" scenario and delegation of every member

## 2. Provider and bridge

- [x] 2.1 Port `react-model-context/src/agent/provider.tsx` (`AgentContext`, `AgentBridge` with the invocation handshake, `AgentProvider` composition); verify `test/agent.test.tsx` covers the composition scenarios and the "Linked entry" / "Unlinked entry" scenarios
- [ ] 2.2 Port `ConfirmationHost`, `DefaultConfirmationDialog` and `useConfirmationRequest`; verify the `ctx.confirm` block of `test/agent.test.tsx` (confirm, typed decline, default reason, timeout, no host, no provider, custom render, unmount)

## 3. Hooks

- [ ] 3.1 Port `useAgentActivity`, `useAgentPresence`, `useRegistryActivity`, `useRegistryPresence` with `useFeed` resolution; verify `test/presence.test.tsx` covers every `agent-presence` requirement (named registry, fallback, re-render on change, in-flight presence, retention, server)
- [ ] 3.2 Add the browser-cost and server cases (StrictMode under the provider, lint once, `renderToString`, call-cap timeout) to `test/agent.test.tsx`; verify they pass on the chrome152 and chatgpt presets

## 4. Surface and docs

- [ ] 4.1 Export the layer from `react-model-context/src/index.ts` and write the "Collaboration layer" README section (wording rules applied; `ctx.confirm` reserved for destructive tools); verify `bun run build`, `bun run typecheck` and `bun run test` pass in both packages and every spec requirement name appears in a test title
