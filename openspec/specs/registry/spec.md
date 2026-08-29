# registry Specification

## Purpose
The registry owns every browser registration on a page: holders acquire a tool name and release it, and the registry decides when `registerTool` and the abort actually run, what an agent call receives, and how failures reach the agent as data.

## Requirements

### Requirement: Acquire registers a closed descriptor and routes calls
The registry SHALL register a tool on the first live holder of its name, SHALL register an object `inputSchema` with `additionalProperties: false` when the schema does not state it, and SHALL hand the holder's `execute` the parsed arguments.

#### Scenario: Object schema without additionalProperties
- **GIVEN** a registry over a Chrome 152 fake
- **WHEN** a holder acquires a tool whose object schema omits `additionalProperties`
- **THEN** `registerTool` is called once with `additionalProperties: false` on the schema, and executing the tool with `{ "id": "a" }` hands `execute` `{ id: "a" }`

### Requirement: Same-tick re-acquire costs no browser call
When a name is released and re-acquired with an equal fingerprint before the release's microtask runs, the registry SHALL cancel the pending abort and repoint `execute` at the new holder.

#### Scenario: StrictMode remount with an equal fingerprint
- **WHEN** a holder acquires, releases and a new holder acquires the same name and fingerprint in one tick
- **THEN** the fake records one `registerTool` and zero aborts, and a later call reaches the second holder's `execute`

#### Scenario: StrictMode remount with a different fingerprint
- **WHEN** the re-acquire in the same tick carries a different fingerprint
- **THEN** the first registration is aborted and a second `registerTool` is issued in that tick

### Requirement: Release defers the abort by a microtask
A release with no execution in flight SHALL abort the registration on a microtask by default; `deferRelease: false` SHALL abort synchronously.

#### Scenario: Release alone
- **WHEN** the only holder of a name releases
- **THEN** the abort has not run synchronously and has run after one microtask

#### Scenario: deferRelease false
- **GIVEN** `createRegistry({ deferRelease: false })`
- **WHEN** a holder releases and a different holder acquires the name
- **THEN** the fake records register, abort, register in that order

### Requirement: Drain before abort
When a released registration still has executions in flight, the registry SHALL NOT abort until the last one settles, and SHALL then abort in a macrotask so a Chrome 149-152 page-side caller receives its result.

#### Scenario: Release during an in-flight execution
- **WHEN** the holder releases while an `executeTool` call is pending on a Chrome 152 fake
- **THEN** the caller resolves with the tool's result and the abort runs in a later macrotask

#### Scenario: Self-releasing execute
- **WHEN** `execute` releases its own holder before returning
- **THEN** the caller still receives the result

#### Scenario: Re-acquire during the drain
- **WHEN** an equal-fingerprint holder acquires the name while the drain is pending
- **THEN** the registration is kept, the pending abort is cancelled and no browser call is made

#### Scenario: Call arriving in the drain window
- **WHEN** a call arrives after the release and before the abort
- **THEN** it answers `{ ok: false, error: { code: "TOOL_RELEASED" } }` and does not extend the drain

#### Scenario: Dispose during a drain
- **WHEN** `dispose()` runs while a call is in flight
- **THEN** the caller resolves and the abort runs afterwards

### Requirement: Same-tick handoff between holders
When one holder releases a name and another acquires it with the same fingerprint in the same tick, the registry SHALL hand the registration over without any browser call.

#### Scenario: Handoff
- **WHEN** holder A releases and holder B acquires the same descriptor in one tick
- **THEN** the fake records one register and zero aborts, and calls reach B

### Requirement: A second live holder waits in a queue
A second live holder of a registered name SHALL be reported `blocked`, a dev warning SHALL name both owners once, and the waiter SHALL register when the name frees up; a waiter with an equal fingerprint SHALL take the registration over without a browser call.

#### Scenario: Different descriptor waits
- **WHEN** two holders with different fingerprints acquire one name
- **THEN** the second's status is `blocked`, the warning names both `owner`s once, and after the first releases the second is registered

#### Scenario: Equal descriptor takes over
- **WHEN** the waiter's fingerprint equals the active registration's and the first holder releases
- **THEN** the waiter's status becomes `registered` with no abort and no register

#### Scenario: Waiter released before it registers
- **WHEN** a waiter releases while still queued
- **THEN** the browser is never called for it and later waiters are not blocked by it

### Requirement: cancelOnUnmount aborts at once
With `cancelOnUnmount: true` a release SHALL abort the registration synchronously and SHALL abort the `signal` of in-flight executions.

#### Scenario: In-flight execution
- **WHEN** a `cancelOnUnmount` holder releases during an execution
- **THEN** the execution's `ctx.signal` is aborted and the registration is aborted in the same tick

#### Scenario: StrictMode
- **WHEN** a `cancelOnUnmount` holder is acquired, released and re-acquired in one tick
- **THEN** the fake records two registers and one abort

### Requirement: Every execution receives a signal
`execute` SHALL receive `ctx.signal` on every client; where the client provides none, it SHALL be a signal that never aborts.

#### Scenario: Chrome 152 provides no context
- **WHEN** a tool is executed on the chrome152 preset
- **THEN** `ctx.signal` is an `AbortSignal` with `aborted === false`

### Requirement: Failures reach the agent as data
The registry SHALL never let a throw reach the host. A thrown value SHALL become `{ ok: false, error: { code, message } }` where `code` is the error's name (or `EXECUTE_FAILED` for a plain `Error`, a string or an unnamed object); an `undefined` result SHALL become `null`; `onError` SHALL map the thrown value, and a throwing `onError` SHALL be reported like the original failure.

#### Scenario: Thrown values
- **WHEN** `execute` throws a `RangeError`, a string, a plain `Error` and `{ name: "Custom" }` in four calls
- **THEN** the callers receive codes `RangeError`, `EXECUTE_FAILED`, `EXECUTE_FAILED` and `Custom` with the messages

#### Scenario: Results pass through
- **WHEN** `execute` returns `undefined`, `null`, `0`, `""`, `false` and `[]`
- **THEN** the callers receive `null`, `null`, `0`, `""`, `false` and `[]`

#### Scenario: onError
- **WHEN** `onError` returns `{ ok: false, handled: true }` for a throw, and in another call throws itself
- **THEN** the first caller receives the mapped value and the second a failure carrying the mapper's error

### Requirement: Input is validated before execute
With `validateInput` on (default) the registry SHALL validate the arguments against the closed schema and SHALL answer `INVALID_INPUT` with `issues` without calling `execute`.

#### Scenario: Missing required property
- **WHEN** a tool requiring `id` is called with `{}`
- **THEN** the result is `{ ok: false, error: { code: "INVALID_INPUT", issues: [...] } }` and `execute` did not run

### Requirement: Disabled holders and sticky gating
`enabled: false` SHALL release the registration unless the holder is sticky; a sticky holder SHALL keep its registration and answer `SCOPE_INACTIVE`. `sticky` SHALL default to true on the ChatGPT shim and false elsewhere; an explicit value SHALL be honoured on every client.

#### Scenario: Default per client
- **WHEN** a holder is updated to `enabled: false` on the chrome152 preset and on the chatgpt preset
- **THEN** the chrome152 registration is aborted, while the chatgpt registration stays and a call answers `{ ok: false, error: { code: "SCOPE_INACTIVE" } }`

#### Scenario: Explicit sticky
- **WHEN** `sticky: true` is given on chrome152 and `sticky: false` on chatgpt
- **THEN** the chrome152 tool stays registered while disabled and the chatgpt tool is released

#### Scenario: Re-enable
- **WHEN** a released (non-sticky) holder is updated back to `enabled: true`
- **THEN** it registers again

### Requirement: Update repoints or re-registers
`handle.update(def)` with an equal fingerprint SHALL only repoint `execute`; a different fingerprint SHALL abort and register anew, waiting for a drain in progress; an unchanged descriptor on a browser-refused holder SHALL NOT re-issue `registerTool`.

#### Scenario: Equal fingerprint
- **WHEN** a holder updates with the same descriptor and a new `execute`
- **THEN** no browser call is made and the next call reaches the new `execute`

#### Scenario: New fingerprint during a drain
- **WHEN** a holder updates its description while a call is in flight
- **THEN** the caller resolves, then the old registration aborts and the new one registers

#### Scenario: Blocked holder
- **WHEN** a holder refused with `NotAllowedError` is updated with an unchanged descriptor
- **THEN** `registerTool` is not called again; a new fingerprint or a disable/enable round trip retries

### Requirement: Registration failures are reported, never thrown
A `NotAllowedError` SHALL set status `blocked` and warn once about `Permissions-Policy: tools=(self)`; an `InvalidStateError` collision with a tool registered outside the registry SHALL set `blocked` and warn once; any other throw or rejection SHALL set `error`; an invalid name or an empty description SHALL set `error` before the browser is called; a released holder SHALL be re-acquirable after any of these.

#### Scenario: Permissions-Policy
- **GIVEN** a fake with `policy: "deny"`
- **WHEN** a holder acquires
- **THEN** its status is `blocked`, `error.name` is `NotAllowedError` and the warning mentions `Permissions-Policy`

#### Scenario: Foreign collision
- **GIVEN** the fake already holds a tool registered outside the registry
- **WHEN** a holder acquires that name
- **THEN** its status is `blocked` and one collision warning is emitted

#### Scenario: Lint errors before the browser
- **WHEN** a holder acquires with name `"bad name"` or an empty description
- **THEN** its status is `error` with a `TypeError` and `registerTool` was not called

#### Scenario: Never-settling registerTool
- **WHEN** `registerTool` returns a thenable that never settles
- **THEN** the holder stays `pending` until it is released

### Requirement: Registration acknowledgement per client
A synchronous `registerTool` return SHALL mark the holder `registered` at once; a Promise SHALL mark it `registered` on resolve and `error`/`blocked` on reject; an `AbortError` caused by the registry's own abort SHALL be swallowed.

#### Scenario: Chrome 150 versus Chrome 152
- **WHEN** a holder acquires on the chrome150 preset and on the chrome152 preset
- **THEN** the chrome150 status is `registered` synchronously and the chrome152 status is `pending` then `registered` after the ack

#### Scenario: Own abort before the ack
- **WHEN** a `cancelOnUnmount` holder releases before the chrome152 ack
- **THEN** no unhandled rejection surfaces and the caller of a pending page-side call is rejected only on Chrome <= 152

### Requirement: Dev lint warnings once per name and code
Advisory lint issues SHALL be emitted through the `warn` sink once per tool name and issue code, only when `dev` is on.

#### Scenario: Repeated acquire
- **WHEN** a tool named `get_items` without `readOnlyHint` is acquired twice
- **THEN** the `read-only-hint` warning is emitted once

### Requirement: Claims expose holders by source
`claims(name)` SHALL list live holders oldest first with owner, source and status; `isClaimed(name, source?)` SHALL report whether any live holder (of that source) claims the name.

#### Scenario: App and auto sources
- **WHEN** an `app` holder and an `auto` holder claim one name
- **THEN** `claims` lists both and `isClaimed(name, "app")` is true after the auto holder releases

### Requirement: Snapshot mirrors the live holders
`getSnapshot()` SHALL return a frozen array, referentially stable between changes, with one entry per live holder carrying `name`, `status`, `description`, `readOnly`, `enabled`, `owner`, `source`, sorted by name; `subscribe` SHALL notify on every status change.

#### Scenario: Stability and churn
- **WHEN** nothing changes between two `getSnapshot()` calls, then a holder releases
- **THEN** the first two results are the same object and the third omits the released holder, matching the fake's `tools()`

### Requirement: Holders wait for a context
Without a model context a holder SHALL be `unsupported` and the registry SHALL poll through the support store; holders SHALL register when the context appears; after the poll is exhausted holders SHALL stay `unsupported`; `adapter: "none"` SHALL disable registration; a forced adapter SHALL be reported as `client`.

#### Scenario: Context appears at the third poll
- **WHEN** a holder acquires with no context and the context is installed after two polls
- **THEN** the holder registers and no timer is left running

#### Scenario: Last parked holder leaves
- **WHEN** the only parked holder releases
- **THEN** the poll stops

#### Scenario: Disabled while parked
- **WHEN** a parked holder is disabled before the context appears, then re-enabled after
- **THEN** it is not registered on arrival and registers on re-enable

### Requirement: Release is idempotent and stale handles are inert
Releasing a handle twice SHALL be a no-op, and a released handle's `update` or `release` SHALL NOT touch a successor holding the same name.

#### Scenario: Stale handle
- **WHEN** holder A is released twice and updated after holder B took the name
- **THEN** B's registration is unchanged

### Requirement: Dispose releases everything
`dispose()` SHALL release every holder, stop the support poll and clear the activity feed; a handle acquired after dispose SHALL be `released`.

#### Scenario: Dispose
- **WHEN** `dispose()` runs with three registered holders
- **THEN** three aborts are recorded, the feed is empty and a new `acquire` returns a `released` handle

### Requirement: Scale
The registry SHALL cost one `registerTool` per name and one observed change for N acquires in one tick, one register and one warning for N holders of one name, and its acquire/release cost SHALL grow linearly with the number of tools.

#### Scenario: 200 acquires in one tick
- **WHEN** 200 distinct tools are acquired in one tick
- **THEN** 200 registers and one budget change are recorded and registry notifications are bounded

#### Scenario: 200 holders of one name
- **WHEN** 200 holders acquire one name in one tick and release in order
- **THEN** one register and one warning are recorded and the registration is handed down the chain
