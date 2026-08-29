## Context

The registry (core-registry) opens one feed entry per call and hands `execute` a context with `activityId`; the hooks (react-bindings) assign an `invocationId` per call and expose `ctx.confirm` typed against `model-context/confirmation`. This change fills the gap: a confirmation store and a registry wrapper that put a real `confirm` on the context and link the outcome onto the right entry. See proposal.md for motivation, the two specs for behaviour.

## Goals / Non-Goals

**Goals:**
- Zero browser cost: wrapping happens at `acquire`/`update`, the registration is shared.
- Framework-free store and wrapper, so the panel, the auto deriver and plain callers can confirm too.
- Every outcome reaches the agent as data, inside the ChatGPT call cap.

**Non-Goals:**
- Styling the default dialog beyond a class name and labels.
- Multiple concurrent dialogs: the host shows the oldest open request; the rest wait in the queue.

## Decisions

### D1. Confirmation store in `model-context`
`src/confirmation.ts` (started by react-bindings) gains `createConfirmationStore`, `declined()`, `DECLINED_BY_USER`, `DEFAULT_CONFIRM_TIMEOUT_MS = 15_000`, `ConfirmationRequest`, `ConfirmationStore`, `ConfirmationOrigin`, `ConfirmationOutcome`, `DeclinedResult`. A request with zero attached hosts settles `unhosted` immediately; otherwise it queues with a timer and settles `timed_out` after `timeoutMs`. `attachHost()` is refcounted so any number of `useConfirmationRequest` hooks may be mounted. The 15 s default sits under the ChatGPT ~20 s cap on purpose.

### D2. `wrapRegistry` in `model-context`
`src/wrap-registry.ts`: a view whose `acquire` and `update` wrap `execute` through the given `ExecuteWrapper`; all other members delegate, `activity` included. Alternative considered: a second registry with its own registrations. Rejected: it would double the browser calls and split the feed.

### D3. `AgentBridge`
`AgentProvider` renders an `AgentBridge` that replaces the `HostContext` value with a host whose `registry` is `wrapRegistry(inner.registry, wrapper)`. The wrapper, per call: reads `ctx.activityId`, builds `confirm` (marks the entry `pending`, calls `store.request` with `onSettle` writing the outcome), sets a module-local `awaitingInvocation = activityId`, and calls `execute`. The hooks call `host.nextInvocationId()` synchronously at the start of `execute`; the bridge's `nextInvocationId` sees `awaitingInvocation`, links the entry, and clears it. `touched` on the bridge forwards to both `activity.touched` and the inner host. This handshake is synchronous by construction (no await between the wrapper's call and the hook's id request), which the "Linked entry" scenario checks.

### D4. Composition
`AgentProvider` renders the bridge alone when a `HostContext` exists and no `registry`/`modelContext` prop is given; otherwise it renders a `ModelContextProvider` with the forwarded props (`registry`, `modelContext`, `adapter`, `dev`, `warn`, `activity` merged with `maxEntries`/`maxArgsChars`) around the bridge. `AgentContext` exposes `{ activity, confirmations }` for the hooks and the host.

### D5. Default host
`ConfirmationHost` renders `DefaultConfirmationDialog` keyed by request id: a `<dialog>` opened in an effect with `showModal()` (falls back to `open = true` in jsdom), a `<form method="dialog">` whose submit confirms, a textarea for the reason, `onCancel` (Escape) declining with the typed reason. `render` replaces it entirely.

## Public API

| Export | Kind | Package / module |
| --- | --- | --- |
| `createConfirmationStore`, `declined`, `DECLINED_BY_USER`, `DEFAULT_CONFIRM_TIMEOUT_MS` | function, function, consts | model-context / confirmation |
| `ConfirmationRequest`, `ConfirmationStore`, `ConfirmationStoreOptions`, `ConfirmationOrigin`, `ConfirmationOutcome`, `DeclinedResult` | types | model-context / confirmation |
| `wrapRegistry` | function | model-context / wrap-registry |
| `ExecuteWrapper` | type | model-context / wrap-registry |
| `AgentProvider`, `ConfirmationHost`, `AgentContext` | components, context | react-model-context / agent/provider |
| `useAgentActivity`, `useAgentPresence`, `useRegistryActivity`, `useRegistryPresence`, `useConfirmationRequest` | hooks | react-model-context / agent/provider |
| `AgentProviderProps`, `AgentStores`, `ConfirmationHostProps` | types | react-model-context / agent/provider |

## Risks / Trade-offs

- [Two prompts for one action on ChatGPT, which asks in chat before writes] → README reserves `ctx.confirm` for destructive tools; the demo's catalog marks which tools confirm.
- [A human answering after the timeout] → the request is gone; the dialog closes on settle, so a late click cannot land.
- [jsdom lacks `showModal`] → the effect falls back to `open = true`; a scenario asserts the dialog is present, not modal.

## Migration Plan

None (greenfield).
