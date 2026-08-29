# collaboration-layer Specification

## Purpose
The collaboration layer lets a tool hand the human the final decision inside the page and links the human's answer, the invocation id and the touched elements onto the call's activity entry, without changing what the browser sees.

## Requirements

### Requirement: AgentProvider composes with the registry provider
`<AgentProvider>` inside a `<ModelContextProvider>` SHALL wrap that provider's registry; given `registry` or `modelContext`, or with no provider above, it SHALL render a `<ModelContextProvider>` with the same props; `maxEntries` and `maxArgsChars` SHALL size the feed of a registry it creates; `confirmTimeoutMs` SHALL set the default confirmation wait.

#### Scenario: Shares an outer registry
- **WHEN** `<AgentProvider>` renders under `<ModelContextProvider registry={r}>`
- **THEN** `useRegistry()` below the agent provider resolves to a view over `r` whose `activity` is `r.activity`

#### Scenario: Creates its own
- **WHEN** `<AgentProvider modelContext={fake.modelContext} maxEntries={2}>` renders alone
- **THEN** tools below register on the fake and the feed keeps at most two entries

### Requirement: ctx.confirm outcomes
`ctx.confirm({ title, detail?, timeoutMs? })` SHALL resolve `{ confirmed: true }` when the human confirms; `{ confirmed: false, reason }` with the typed reason when they decline, or `declined_by_user` when no reason is typed; `{ confirmed: false, reason: "awaiting_user_confirmation" }` when the timeout passes (default 15,000 ms), when no host is mounted, or when no `AgentProvider` exists; open requests SHALL be declined when the provider unmounts.

#### Scenario: Confirm
- **WHEN** a tool awaits `ctx.confirm` and the human presses Confirm in the default host
- **THEN** the promise resolves `{ confirmed: true }` and the tool's result reaches the caller

#### Scenario: Decline with a reason
- **WHEN** the human types `not yet` and presses Decline
- **THEN** the promise resolves `{ confirmed: false, reason: "not yet" }`

#### Scenario: Timeout under the call cap
- **GIVEN** `confirmTimeoutMs: 50`
- **WHEN** nobody answers
- **THEN** the promise resolves declined with `awaiting_user_confirmation` after 50 ms and the tool returns before a 20 s call cap

#### Scenario: No host mounted
- **WHEN** a tool under an `AgentProvider` without a `ConfirmationHost` calls `ctx.confirm`
- **THEN** it resolves declined at once with `awaiting_user_confirmation`

#### Scenario: Provider unmounts
- **WHEN** the provider unmounts while a request is open
- **THEN** the request resolves declined

### Requirement: declined() builds the agent-facing result
`declined(reason?)` SHALL return `{ ok: false, error: { code: "DECLINED", message, reason } }` where the message reads "The human declined this action: <reason>" or, for `awaiting_user_confirmation`, that no confirmation was given in time.

#### Scenario: Reason relayed
- **WHEN** a tool returns `declined("not yet")`
- **THEN** the caller receives `code: "DECLINED"`, `reason: "not yet"` and a message containing `not yet`

### Requirement: ConfirmationHost
`<ConfirmationHost>` SHALL render the oldest open request in a native `<dialog>` opened with `showModal()` with the title, the detail, the asking tool's name, a reason field, and Decline / Confirm buttons; Escape SHALL decline with the typed reason; `render` SHALL replace the default dialog; `useConfirmationRequest()` SHALL expose the request anywhere and mounting it SHALL count as a host.

#### Scenario: Default dialog
- **WHEN** a request is open
- **THEN** the document contains a `dialog[data-agent-confirmation]` with the title, the tool name and two buttons

#### Scenario: Custom rendering
- **WHEN** a component calls `useConfirmationRequest()` and invokes `request.decline("later")`
- **THEN** the tool receives `{ confirmed: false, reason: "later" }`

### Requirement: Links onto the feed entry
Each call SHALL appear once on the registry's own feed; under an `AgentProvider` the entry SHALL carry the hooks' `invocationId`, the ids passed to `ctx.touched()`, and `confirmation` reading `pending` while the dialog is open then `confirmed`, `declined`, `timed_out` or `unhosted`; without a provider those fields SHALL stay `null` / empty.

#### Scenario: Linked entry
- **WHEN** a tool confirms, touches `["n1"]` and returns under an `AgentProvider`
- **THEN** the single feed entry has a non-null `invocationId`, `touched: ["n1"]` and `confirmation: "confirmed"`

#### Scenario: Unlinked entry
- **WHEN** the same tool runs under a plain `<ModelContextProvider>`
- **THEN** the entry has `invocationId: null`, `touched: []`, `confirmation: null`

### Requirement: No browser cost
An `AgentProvider` SHALL NOT change browser registrations: under StrictMode a tool below it costs one `registerTool` and no abort, `useTouched()` keeps working, and lint warnings surface once per tool.

#### Scenario: StrictMode under the provider
- **WHEN** a tool mounts under `<StrictMode><AgentProvider>`
- **THEN** the fake records one register, zero aborts, and each lint warning once

### Requirement: Server behaviour
On the server the layer SHALL render an empty feed, an idle presence and no request; outside a provider the hooks SHALL return the same empty values.

#### Scenario: renderToString
- **WHEN** a tree with `AgentProvider`, `ConfirmationHost` and the activity hooks is rendered to a string
- **THEN** no error is thrown, the feed is `[]`, presence is idle and no dialog is rendered

### Requirement: wrapRegistry delegates everything
`wrapRegistry(base, wrap)` SHALL return a registry whose `acquire` and `update` wrap `execute` and whose every other member (`claims`, `isClaimed`, `support`, `client`, `budget`, `activity`, `getModelContext`, `getSnapshot`, `subscribe`, `dispose`) delegates to `base`.

#### Scenario: Shared feed
- **WHEN** a tool acquired through the wrapped view is executed
- **THEN** `base.activity.getSnapshot()` holds the entry and `base.getSnapshot()` lists the tool
