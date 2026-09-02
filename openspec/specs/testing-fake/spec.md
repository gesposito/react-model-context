# testing-fake Specification

## Purpose
The testing fake is a behavioural double of `document.modelContext` whose presets pin the shapes observed on real clients, so every package's tests run against Chrome 150, 152, 153 and the ChatGPT desktop shim without a browser.

## Requirements

### Requirement: Presets
`createFakeModelContext({ preset })` SHALL accept `chrome150`, `chrome152`, `chrome153`, `chatgpt` and `polyfill` (default `chrome152`), each pinning: whether `registerTool` returns a Promise, when the host acknowledges (microtask or macrotask), how a pre-aborted signal is treated, whether `getTools` is async, whether `toolchange` fires, the `executeTool` input shape, the second argument of `execute`, how a throwing `execute` surfaces, and whether unregistering cancels pending page-side callers. The `polyfill` preset SHALL pin every one of those as `chrome152` does and SHALL additionally carry the polyfill marker `detectClient` reads, as an own property of the context.

#### Scenario: registerTool and getTools shapes
- **WHEN** a tool is registered on each preset
- **THEN** chrome150 returns `undefined` from `registerTool` and an array from `getTools()`; the others return Promises, with chatgpt acknowledging in a macrotask

#### Scenario: Polyfill preset is chrome152 with a marker
- **WHEN** a tool is registered on the `polyfill` preset and `getTools()` is read
- **THEN** `registerTool` returned a Promise, `toolchange` fired, the descriptor carries `inputSchema` as a JSON string as on chrome152, and `detectClient` on the context returns `polyfill`

### Requirement: Registration rules
The fake SHALL list tools sorted by name with `inputSchema` as a JSON string; SHALL reject a duplicate name with `InvalidStateError`; SHALL throw `TypeError` on an invalid name and `InvalidStateError` on an empty description; SHALL throw `NotAllowedError` on every registration under `policy: "deny"`; SHALL throw `SecurityError` for `exposedTo: ["*"]` on the Chrome presets; and SHALL treat a pre-aborted signal as a warning (chrome150) or a rejection (others).

#### Scenario: Duplicate
- **WHEN** the same name is registered twice
- **THEN** the second call fails with a `DOMException` named `InvalidStateError`

#### Scenario: Policy deny
- **GIVEN** `policy: "deny"`
- **WHEN** any tool is registered
- **THEN** the call fails with `NotAllowedError`

### Requirement: Abort semantics
Aborting the registration signal SHALL remove the tool synchronously and record the abort; register, abort, register in one tick SHALL end with one live tool and no duplicate error; an abort before the ack SHALL reject the pending promise with the signal's reason and an abort after the ack SHALL leave it resolved.

#### Scenario: Abort before and after ack
- **WHEN** one registration is aborted before its microtask ack and another after
- **THEN** the first promise rejects with the abort reason and the second stays resolved

### Requirement: Execution semantics
`executeTool` SHALL hand `execute` parsed arguments; SHALL resolve with the client's result shape (a JSON string, `null` for `undefined` on Chrome, the string `"null"` on the chatgpt path); SHALL pass the client's second argument (`undefined`, `{ signal }` on chrome153, `{ requestUserInteraction }` on chatgpt); SHALL surface a throwing `execute` as `UnknownError` on Chrome and as the original error on chatgpt; SHALL reject a stale handle after abort; SHALL reject a caller whose own signal aborts with `AbortError` while `execute` keeps running; and SHALL reject a result that is not JSON-serialisable.

#### Scenario: Throw per client
- **WHEN** `execute` throws `new Error("boom")` on chrome152 and on chatgpt
- **THEN** the chrome152 caller rejects with `UnknownError` and the chatgpt caller rejects with the original `boom` error

### Requirement: Chrome 152 caller cancellation
On the chrome150 and chrome152 presets an abort while a page-side call is pending SHALL reject that caller with `UnknownError` even if `execute` completed, unless the abort lands in a macrotask after the result settled; the chrome153 preset SHALL keep in-flight callers and never abort `ctx.signal`; chrome153 SHALL echo `consequentialHint`.

#### Scenario: Drain-before-abort window
- **WHEN** a registration is aborted one microtask after `execute` settles, and another one macrotask after
- **THEN** the first caller rejects with `UnknownError` and the second resolves

#### Scenario: Chrome 153
- **WHEN** a registration is aborted during `execute` on chrome153
- **THEN** the caller resolves and `ctx.signal.aborted` is false

### Requirement: toolchange
On the Chrome presets the context SHALL be an `EventTarget` whose `toString` tag is `ModelContext`, with an `ontoolchange` handler attribute, dispatching `toolchange` asynchronously once per mutation, never coalesced; the chatgpt preset SHALL never dispatch it.

#### Scenario: Two mutations
- **WHEN** two tools are registered in one tick on chrome152
- **THEN** two `toolchange` events are dispatched after `settle()`

### Requirement: ChatGPT shim preset
The chatgpt context SHALL be a frozen plain object with `registerTool`, `getTools`, `executeTool`, `codexGetTools` and `codexExecuteTool` and no events; descriptors SHALL carry `origin` and `pageUrl`, and only `codexGetTools()` SHALL add `registrationId`; `codexExecuteTool` SHALL reject a stale `registrationId`; the page-side `executeTool` SHALL require an object input.

#### Scenario: Stale registration id
- **WHEN** a tool is re-registered and `codexExecuteTool` is called with the old `registrationId`
- **THEN** the call rejects with a message telling the caller to fetch the tools again

### Requirement: ChatGPT budget
On the chatgpt preset `fake.budget` SHALL count a change only when an observation (`observeTools()` or an agent-path `executeTool`) sees a tool set different from the previous one, never per registration; SHALL disable the agent path after more than `maxChanges` (default 10) changes or more than `maxDescriptorBytes` (default 65,536) bytes while the list path keeps answering; SHALL cap an agent-side call at `callTimeoutMs` (default 20,000) with a `TimeoutError` while the page promise runs on; on the Chrome presets `observeTools()` SHALL list the tools and leave the budget untouched.

#### Scenario: Registrations alone cost nothing
- **WHEN** eleven tools are registered between two observations
- **THEN** `budget.changes` is 1 and the page is not disabled

#### Scenario: Cut-off
- **WHEN** eleven observations each see a different tool set
- **THEN** `budget.disabled` is true, an agent-path `executeTool` rejects with the disabled message and `getTools()` still answers

#### Scenario: Call cap
- **GIVEN** `chatgpt: { callTimeoutMs: 50 }`
- **WHEN** an agent-path call runs 100 ms
- **THEN** the caller rejects with `TimeoutError` at 50 ms and `execute` still completes

### Requirement: Harness
`install(target?)` SHALL define `modelContext` on the target (default `document`) and return `uninstall`, which SHALL restore the previous descriptor; `settle()` SHALL wait three macrotasks so acks and events land; `calls` SHALL record every register, abort, execute and toolchange; `log` SHALL be an ordered readable trace.

#### Scenario: Install and restore
- **WHEN** `install()` runs over an existing `document.modelContext` and `uninstall()` follows
- **THEN** the previous object is back on `document`
