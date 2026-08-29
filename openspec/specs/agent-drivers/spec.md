# agent-drivers Specification

## Purpose
A command-line driver that reaches a page's WebMCP tools from outside the tab through DevTools, so a coding agent or a QA run can list and call tools and keep a transcript of what happened.

## Requirements

### Requirement: Transcript shape
A drive SHALL produce a transcript `{ url, browser, tools, calls, events, consoleErrors, ok }` where `tools` lists `{ name, description, inputSchema, annotations }` with `inputSchema` parsed to an object when the browser returns a JSON string, `calls` lists `{ tool, input, status, ms, errorText, result }` with `result` unwrapped from a JSON string and from `{ content: [{ text }] }`, and `events` records `toolsadded`, `toolsremoved`, `toolinvoked`, `toolresponded` with a millisecond offset.

#### Scenario: Schema string is parsed
- **GIVEN** a stub `webmcp` whose tool carries `inputSchema` as a JSON string
- **WHEN** the driver lists tools
- **THEN** the transcript's `inputSchema` is the parsed object

#### Scenario: Result unwrapped
- **GIVEN** a stub whose `execute` resolves `{ status: "success", output: "{\"content\":[{\"text\":\"{\\\"ok\\\":true}\"}]}" }`
- **WHEN** the driver calls the tool
- **THEN** the call's `result` is `{ ok: true }` and `status` is `success`

### Requirement: Steps run in order and stop on a missing tool
`drive(webmcp, steps)` SHALL run steps sequentially (`list`, `call`, `wait`, `expect`); a `call` naming a tool the browser does not list SHALL record `{ missing: true }` and set `ok: false` without throwing; an `expect` step SHALL compare a JSON pointer of the last result to a value and set `ok: false` on mismatch.

#### Scenario: Missing tool
- **WHEN** steps call `item.claim` on a stub with no such tool
- **THEN** the transcript has one call with `missing: true` and `ok: false`

#### Scenario: Expect passes
- **GIVEN** a call whose result is `{ ok: true, item: { assignee: { kind: "machine" } } }`
- **WHEN** an `expect` step checks `/item/assignee/kind` equals `machine`
- **THEN** `ok` stays true

### Requirement: Machine actor by default
`mcd call` and `run` SHALL add `as: <actor>` to the input of every call when `--as <actor>` is given (default none), so a product that accepts a machine actor names the caller.

#### Scenario: --as adds the actor
- **WHEN** `mcd call <url> item.claim '{"id":"t4"}' --as "Claude Code"` runs against a stub
- **THEN** the recorded input is `{ id: "t4", as: "Claude Code" }`

### Requirement: Commands and exit codes
`mcd list`, `mcd call`, `mcd watch` and `mcd run` SHALL print the transcript as JSON on stdout, human progress on stderr, and exit 0 when `ok` is true, 1 when a step failed, 2 when the browser could not be reached or `page.webmcp` is unavailable, naming `CHROME_PATH`/`--chrome` and the WebMCP feature flag in the message.

#### Scenario: Exit code on failure
- **WHEN** a `run` script's `expect` fails against a stub
- **THEN** the process exits 1 and stdout is the transcript

### Requirement: Watch reports events until interrupted
`mcd watch` SHALL print each `page.webmcp` event as one JSON line as it arrives until the process is interrupted, then print the transcript.

#### Scenario: Events stream
- **WHEN** the stub emits `toolsadded` then `toolinvoked`
- **THEN** two lines are printed in that order before the transcript
