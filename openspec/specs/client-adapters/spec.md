# client-adapters Specification

## Purpose
Client adapters find the page's model context, classify which client provides it (Chrome native, the ChatGPT desktop shim, a polyfill, none), report support to the page and encode the facts the registry adapts to per client.

## Requirements

### Requirement: Client detection
`detectClient(value)` SHALL return `none` when `value` has no `registerTool` function, `polyfill` when it carries the polyfill marker (`POLYFILL_MARKER`, an own property under a well-known symbol that the fake's `polyfill` preset sets) whatever its shape, `chatgpt-shim` when it exposes `codexGetTools` and is not an `EventTarget`, `chrome-native` when it is an `EventTarget`, and `polyfill` otherwise, in that order.

#### Scenario: Four shapes
- **WHEN** `detectClient` is given `undefined`, a plain object with `registerTool`, an `EventTarget` with `registerTool`, and a frozen object with `registerTool` and `codexGetTools`
- **THEN** it returns `none`, `polyfill`, `chrome-native` and `chatgpt-shim`

#### Scenario: Shim marker wins over shape
- **WHEN** an `EventTarget` also exposes `codexGetTools`
- **THEN** it is classified `chrome-native`, because only a non-EventTarget carries the shim marker

#### Scenario: Polyfill marker wins over shape
- **WHEN** an `EventTarget` with `registerTool` carries `POLYFILL_MARKER`, and separately when the fake's `polyfill` preset is installed as `document.modelContext`
- **THEN** both are classified `polyfill`, and `chrome152` installed the same way is still `chrome-native`

### Requirement: Finding the context
`findModelContext()` SHALL prefer `document.modelContext`, fall back to `navigator.modelContext`, and return `undefined` outside a browser; `originAgentClusterState()` SHALL return `window.originAgentCluster` only when it is a boolean; `supportsDeclarativeTools()` SHALL be true when `SubmitEvent.prototype.respondWith` exists.

#### Scenario: Document over navigator
- **WHEN** both `document.modelContext` and `navigator.modelContext` are installed
- **THEN** the document's is returned; with only the navigator's installed, that one is returned

#### Scenario: Origin-agent-cluster getter
- **WHEN** `window.originAgentCluster` is `true`, `false` and absent
- **THEN** the function returns `true`, `false` and `undefined`

### Requirement: Support store
The support store SHALL report `{ status: "unknown", client: "unknown", supported: false }` until `start()` or `check()` runs and as the server snapshot; SHALL report `available` with the client kind once a context is found; SHALL poll every 500 ms up to 20 times only when the context is absent at the first check; SHALL settle on `unavailable` after the last failed poll; SHALL stop the poll when the last interested caller withdraws while still `unknown`, and resume on the next `start()`.

#### Scenario: Unknown until start
- **WHEN** a store is created over an installed context and `start()` has not run
- **THEN** the snapshot is `unknown`; after `start()` it is `available` with `client: "chrome-native"`

#### Scenario: Poll schedule
- **WHEN** the context is absent at the first check and appears 1,200 ms later
- **THEN** the store polled at 500 ms and 1,000 ms and reports `available` at the 1,500 ms poll

#### Scenario: Exhausted poll
- **WHEN** 20 polls fail
- **THEN** the snapshot is `unavailable` and no timer remains

#### Scenario: Refcounted interest
- **WHEN** the only caller withdraws while the status is `unknown`, then a new caller starts
- **THEN** the poll stops on withdraw and a fresh poll begins on the next start

### Requirement: Per-client execute context
The registry SHALL pass through `ctx.signal` where the client provides one (Chrome 153) and provide a never-aborting signal where it does not (Chrome 149-152, the ChatGPT shim's `{ requestUserInteraction }` context).

#### Scenario: Chrome 153 versus the shim
- **WHEN** a tool is executed on the chrome153 preset and on the chatgpt preset
- **THEN** `ctx.signal` is the client's signal on chrome153 and a never-aborting signal on chatgpt

### Requirement: Adapter option
`createRegistry({ adapter })` SHALL accept `auto` (detect from the context object), a forced kind reported as `registry.client`, and `none`, under which no registration is attempted even when a context exists.

#### Scenario: Forced and none
- **WHEN** a registry is created with `adapter: "chatgpt-shim"` over a Chrome fake, and another with `adapter: "none"`
- **THEN** the first reports `client === "chatgpt-shim"` and defaults holders to sticky, the second registers nothing and reports `client === "none"`

### Requirement: ChatGPT shim facts the registry applies
On the `chatgpt-shim` client the registry SHALL default holders to sticky, SHALL count tool-set changes and warn at 6 and at 10, SHALL warn when descriptors exceed 65,536 bytes, and SHALL document that calls are capped near 20 s so long-running tools return a structured result before the cap.

#### Scenario: Sticky default
- **WHEN** a holder without an explicit `sticky` is disabled on the chatgpt preset
- **THEN** the registration stays and calls answer `SCOPE_INACTIVE`

#### Scenario: Chrome is not budgeted
- **WHEN** eleven tool-set changes happen on the chrome152 preset in dev
- **THEN** no budget warning is emitted
