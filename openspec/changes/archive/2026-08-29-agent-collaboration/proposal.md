## Why

The human and the agent work the same page, so the page needs the human's side of a tool call: a way for a tool to hand the person the final click and receive their reason, and a way for the page to show what the agent is doing. The registry already records every call; this change adds confirmation and the React hooks that read the feed and link the human's answers onto it.

## What Changes

- Adds to `model-context` (framework-free): the confirmation store (`createConfirmationStore`, `declined()`, `DECLINED_BY_USER`, `DEFAULT_CONFIRM_TIMEOUT_MS`, request/outcome types) and `wrapRegistry` (a registry view that wraps every `execute`).
- Adds to `react-model-context`: `AgentProvider`, `ConfirmationHost`, `useConfirmationRequest`, `useAgentActivity`, `useAgentPresence`, `useRegistryActivity`, `useRegistryPresence`, `AgentContext`.
- `ctx.confirm` becomes real: under an `AgentProvider` it queues a request answered in the page, and the outcome, the invocation id and the `ctx.touched()` ids are linked onto the feed entry the registry opened for the call.

## Capabilities

### New Capabilities
- `collaboration-layer`: `AgentProvider` composition, `ctx.confirm` and its outcomes, `declined()`, `ConfirmationHost`, the links onto feed entries, browser cost and server behaviour.
- `agent-presence`: the hooks that read activity and presence from the nearest provider, the nearest registry or a named registry.

### Modified Capabilities
None.

## Non-goals

- The agent panel (`agent-panel`) that renders the feed and the tool catalog.
- App-specific dialogs (the current deployment's decline-first dialog with a 400 ms arming delay stays app code; `ConfirmationHost` is the plain default).
- A platform trust boundary: the ChatGPT client asks the human before a write on its own; `ctx.confirm` is page UI for destructive tools.

## Impact

- `model-context` gains `src/confirmation.ts` (completing the file `react-bindings` started) and `src/wrap-registry.ts`; new exports on both packages.
- `react-model-context` gains `src/agent/provider.tsx`; `index.ts` re-exports the layer.
- No change to browser registrations: a tree with and without an `AgentProvider` costs the same at the browser.
