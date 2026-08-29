# activity-feed Specification

## Purpose
The activity feed records one entry per call the registry routes, hooks and derived tools alike, so a page can show what the agent called, with what, how it went and whether it is busy.

## Requirements

### Requirement: One entry per routed call
Every call the registry routes SHALL open a `running` entry before anything else and close it with what the caller receives, whether `execute` ran or the registry answered on its own. An entry SHALL carry `id` (`act_<n>`, unique per page load), `tool`, `invocationId`, `args`, `status`, `code`, `message`, `startedAt`, `endedAt`, `durationMs`, `touched` and `confirmation`.

#### Scenario: Successful call
- **WHEN** a tool is executed with `{ id: "a" }` and returns `{ ok: true }`
- **THEN** the feed holds one entry with `status: "ok"`, `args: '{"id":"a"}'`, a numeric `durationMs` and `code: null`

#### Scenario: Registry-answered failures
- **WHEN** a call fails validation, hits a gated sticky tool, and reaches a released tool
- **THEN** three entries are settled with codes `INVALID_INPUT`, `SCOPE_INACTIVE` and `TOOL_RELEASED`

### Requirement: Thrown errors close the entry
A throw in `execute` SHALL close the entry with `status: "error"`, `code` = the error's name (or `EXECUTE_FAILED` for a plain `Error`) and its message, even when `onError` maps the value the caller receives.

#### Scenario: Mapped throw
- **WHEN** `execute` throws a `RangeError` and `onError` returns `{ ok: true }`
- **THEN** the caller receives `{ ok: true }` and the entry reads `status: "error", code: "RangeError"`

### Requirement: Structured failures are errors
A settled result of shape `{ ok: false, error: { code, message } }` or `{ isError: true }` SHALL be classified as an error entry with that code (or `EXECUTE_FAILED`).

#### Scenario: Declined result
- **WHEN** `execute` returns `{ ok: false, error: { code: "DECLINED", message: "no" } }`
- **THEN** the entry reads `status: "error", code: "DECLINED", message: "no"`

### Requirement: Presence
`getPresence()` SHALL be `{ status: "working", tool, inFlight }` with the most recently started running tool while any entry is running, and the frozen `IDLE_PRESENCE` otherwise.

#### Scenario: Two calls in flight
- **WHEN** tool `a` starts, then tool `b` starts, then `a` settles
- **THEN** presence reads `working`, `tool: "b"`, `inFlight: 1`, and `idle` after `b` settles

### Requirement: Retention
The store SHALL keep at most `maxEntries` (default 100) entries, dropping the oldest settled ones first and never a running one, and SHALL cut the argument summary at `maxArgsChars` (default 240) with an ellipsis; unserialisable arguments SHALL fall back to `String(args)`.

#### Scenario: Overflow
- **GIVEN** `createRegistry({ activity: { maxEntries: 3, maxArgsChars: 10 } })`
- **WHEN** four calls settle and one stays running
- **THEN** the feed holds the running entry and the three newest settled ones, each `args` at most 10 characters

### Requirement: Links a wrapper adds
`link(id, invocationId)` SHALL set the entry's invocation id; `touched(invocationId, tool, ids)` SHALL merge ids without duplicates onto the entry with that invocation id, or else the latest running entry of that tool; `confirmation(id, outcome)` SHALL set `confirmation`; the registry SHALL hand `execute` a context carrying `activityId` so a wrapper can address the entry.

#### Scenario: Touched by invocation
- **WHEN** an entry is linked to `inv_1` and `touched("inv_1", "t", ["a", "b", "a"])` runs
- **THEN** the entry's `touched` is `["a", "b"]`

#### Scenario: activityId on the context
- **WHEN** a tool is executed
- **THEN** its `ctx.activityId` equals the id of the running entry

### Requirement: Snapshot semantics
`getSnapshot()` SHALL return a frozen array replaced on every change, entries SHALL be frozen, and a subscriber that throws SHALL NOT unwind the tool call publishing to it (the error surfaces on its own task).

#### Scenario: Throwing subscriber
- **WHEN** a subscriber throws during a call
- **THEN** the caller still receives its result and the throw is reported asynchronously

### Requirement: Clear
`clear()` SHALL drop every entry, running ones included, and a later settle of a dropped entry SHALL be a no-op; `registry.dispose()` SHALL clear the feed.

#### Scenario: Clear during a call
- **WHEN** `clear()` runs while a call is in flight and the call then settles
- **THEN** the feed stays empty
