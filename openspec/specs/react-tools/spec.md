# react-tools Specification

## Purpose
The hooks and components register a tool for the lifetime of a component so that rendering stays pure, the agent always calls the latest closure, and React's lifecycle (StrictMode, same-commit swaps, Suspense, hidden trees, hydration) costs nothing at the browser.

## Requirements

### Requirement: Render is pure and execute sees the latest closure
`useWebMCPTool` SHALL register in a passive effect and release in its cleanup; a re-render with an equal descriptor SHALL cost no browser call; `execute` SHALL read the latest committed closure.

#### Scenario: Re-render with equal definition
- **WHEN** a component re-renders three times with the same tool and new inline `execute` closures
- **THEN** the fake records one register and a call reaches the closure from the last commit

#### Scenario: State committed after a click
- **WHEN** a click updates state and the tool is executed afterwards
- **THEN** `execute` sees the updated state without any re-registration

### Requirement: Descriptor changes re-register
A change of `name`, `title`, `description`, `inputSchema`, `annotations` or `exposedTo` SHALL abort the registration and register anew; nothing else SHALL.

#### Scenario: Changed description
- **WHEN** the description prop changes
- **THEN** the fake records an abort and a second register with the new description

### Requirement: StrictMode costs nothing
Under `<StrictMode>` a mount SHALL cost one `registerTool`, no abort and no unhandled rejection; unmount SHALL release the tool.

#### Scenario: StrictMode mount
- **WHEN** a tool component mounts under StrictMode on the chrome152 preset
- **THEN** `fake.calls.register` has one entry, `fake.calls.abort` is empty and the test's unhandled-rejection trap is empty; after unmount one abort is recorded

### Requirement: Same-commit handoff
When one component unmounts and another mounts the same tool in one commit, the registration SHALL be handed over with no browser call.

#### Scenario: Route swap
- **WHEN** a parent swaps child A for child B, both registering `move_card` with equal descriptors
- **THEN** no abort and no second register are recorded and calls reach B

### Requirement: Tool scopes
`<ToolScope prefix enabled sticky exposedTo>` SHALL prefix every tool below (nested scopes join with `.`; a prefix ending in `.`, `_` or `-` joins as is), SHALL combine `enabled` with enclosing scopes, SHALL pass `sticky` and `exposedTo` down as defaults, and `enabled={false}` SHALL release tools on Chrome and answer `SCOPE_INACTIVE` on the sticky ChatGPT shim.

#### Scenario: Nested names
- **WHEN** `<Tool name="add">` renders under `<ToolScope prefix="board"><ToolScope prefix="notes">`
- **THEN** the registered name is `board.notes.add`

#### Scenario: Disabled scope per client
- **WHEN** a scope flips to `enabled={false}` on chrome152 and on chatgpt
- **THEN** chrome152 records an abort, while chatgpt keeps the registration and a call answers `SCOPE_INACTIVE`

#### Scenario: Explicit sticky on Chrome
- **WHEN** `<ToolScope sticky enabled={false}>` renders on chrome152
- **THEN** the tool stays registered and answers `SCOPE_INACTIVE`

### Requirement: Hidden and suspended trees
A tool under `<Activity mode="hidden">` SHALL be released and SHALL register again when shown; a Suspense boundary that re-suspends SHALL keep the registration.

#### Scenario: Activity hidden
- **WHEN** the tool's subtree switches to `mode="hidden"` and back
- **THEN** one abort and a second register are recorded

#### Scenario: Suspense re-suspends
- **WHEN** a sibling suspends again after the tool mounted
- **THEN** no abort is recorded

### Requirement: Lists of tools
`useWebMCPTools(defs)` SHALL diff by scoped name across commits: removed names release, changed descriptors re-register, the rest is untouched; the returned `status` SHALL be the worst across the set; a later duplicate name SHALL replace an earlier one.

#### Scenario: Diff
- **WHEN** a list of three tools re-renders with one removed, one description changed and one unchanged
- **THEN** the fake records one abort for the removed, one abort plus one register for the changed, and nothing for the unchanged

### Requirement: Instance-unique names
`unique: true` SHALL append a sanitised `useId()` suffix so two instances of one component coexist; `sanitizeToolName` SHALL rewrite every `useId` format (`_r_0_`, `:r0:`, `«r0»`, an `identifierPrefix`) into `[A-Za-z0-9_.-]{1,128}`; `useToolId()` SHALL return that sanitised id.

#### Scenario: Two instances
- **WHEN** two instances of a `unique` tool component mount
- **THEN** two distinct names are registered and both match the tool-name pattern

### Requirement: Tool component
`<Tool>` SHALL register one tool with the definition and options given as props and render nothing.

#### Scenario: JSX tool
- **WHEN** `<Tool name="ping" description="Pings" execute={fn} />` mounts
- **THEN** `ping` is registered and the component's output is empty

### Requirement: Collisions are reported, not thrown
When two live components register one name, the second SHALL report `blocked` and a dev warning SHALL name both `owner`s; it SHALL take over when the first unmounts.

#### Scenario: Two owners
- **WHEN** components with `owner: "A"` and `owner: "B"` register `dup`
- **THEN** B's registration reads `blocked`, the warning contains `A` and `B`, and after A unmounts B reads `registered`

### Requirement: Validation, onError and cancelOnUnmount through the hook
The hook SHALL pass `validateInput`, `onError` and `cancelOnUnmount` to the registry so that invalid input answers `INVALID_INPUT`, thrown errors map through `onError`, and `cancelOnUnmount` aborts `ctx.signal` at unmount and unregisters at once.

#### Scenario: cancelOnUnmount
- **WHEN** a `cancelOnUnmount` tool unmounts during a call
- **THEN** the call's `ctx.signal` is aborted and the abort is recorded in the same tick

### Requirement: Execute context extras
A hook-registered tool's `execute` SHALL receive `{ signal, invocationId, commit, touched, confirm }`; without a collaboration provider `confirm` SHALL resolve `{ confirmed: false, reason: "awaiting_user_confirmation" }`.

#### Scenario: Confirm without a provider
- **WHEN** a tool under a plain `<ModelContextProvider>` calls `ctx.confirm({ title: "Clear?" })`
- **THEN** it resolves declined with reason `awaiting_user_confirmation`

### Requirement: Snapshot tool
`useSnapshotTool(name, getSnapshot, options)` SHALL register a tool whose result is `getSnapshot()` at call time, with `readOnlyHint: true` and `untrustedContentHint: true` always set, an input schema that accepts `{}` and ignores stray members, joined under the enclosing scope; re-renders SHALL NOT touch the browser.

#### Scenario: Live snapshot
- **WHEN** state changes after registration and the tool is called with `{ "stray": 1 }`
- **THEN** the result is the current state and the registered annotations carry both hints

### Requirement: Support hook
`useModelContextSupport()` SHALL read `status: "unknown"` on the server, during hydration and on the first client render, SHALL detect after the mount effect (polling 500 ms x 20 while the context is absent), and SHALL report `declarative` from `SubmitEvent.prototype.respondWith`.

#### Scenario: First render then detection
- **WHEN** a component renders in `createRoot` with the fake installed
- **THEN** the first render reads `unknown` and the next reads `available` with the client kind

### Requirement: Server render and hydration
`renderToString` of a tree with tools SHALL emit no warnings and call nothing on the browser; `hydrateRoot` SHALL read `unknown` during hydration and flip after mount with no hydration mismatch.

#### Scenario: Hydrate
- **WHEN** server markup of a tool component is hydrated with the fake installed
- **THEN** no mismatch warning is logged, `registerTool` runs once after mount and the status flips to `available`

### Requirement: React timing assumptions are verified
The test suite SHALL verify, against the installed React, that: a default-lane mount has a microtask between layout setup and passive setup while `flushSync` and discrete-event mounts have none; a same-commit swap runs the outgoing passive cleanup before the incoming passive setup; StrictMode runs setup, cleanup, setup with no microtask between; `useId()` output satisfies the tool-name pattern after sanitising; `useSyncExternalStore` reads `getServerSnapshot` only under `hydrateRoot`.

#### Scenario: Same-commit swap order
- **WHEN** child A is replaced by child B in one commit
- **THEN** A's passive cleanup is observed before B's passive setup
