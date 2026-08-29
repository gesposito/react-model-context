# react-provider Specification

## Purpose
The provider gives a React tree its registry and the two pieces of a tool call that only React can supply: a promise that resolves after the next commit and a record of which elements the call touched.

## Requirements

### Requirement: Provider supplies a registry
`<ModelContextProvider>` SHALL share the `registry` it is given, or create one from `modelContext`, `adapter`, `dev`, `warn` and `activity` read at creation; a later change of `dev`, `warn` or `activity` SHALL NOT rebuild it.

#### Scenario: Injected fake
- **WHEN** a tree renders under `<ModelContextProvider modelContext={fake.modelContext}>`
- **THEN** tools below register on that fake and not on `document.modelContext`

#### Scenario: Shared registry
- **WHEN** a registry created with `createRegistry` is passed as `registry`
- **THEN** `useRegistry()` below returns that same object

### Requirement: Hooks work without a provider
Outside any provider, hooks SHALL use a module-default registry over `document.modelContext`, `ctx.commit()` SHALL resolve after a macrotask and touched markers SHALL be kept per host.

#### Scenario: No provider
- **WHEN** a component using `useWebMCPTool` renders with no provider and the fake installed on `document`
- **THEN** the fake records the registration and `getDefaultRegistry().getSnapshot()` lists the tool

### Requirement: ctx.commit resolves after the next commit
Inside a provider `ctx.commit()` SHALL resolve after the React commit that contains the state updates queued before the call; after the provider unmounts it SHALL resolve after a macrotask.

#### Scenario: State visible after commit
- **WHEN** a tool sets state and awaits `ctx.commit()`, then reads the DOM
- **THEN** the DOM shows the updated state before the tool returns

#### Scenario: Tool unmounts its owner
- **WHEN** a tool's state update unmounts the component that registered it and the tool awaits `ctx.commit()`
- **THEN** the promise resolves, the caller receives the result, and the abort lands afterwards

### Requirement: Touched markers
`ctx.touched(ids)` SHALL publish `{ tool, invocationId, ids, at }` readable through `useTouched()`, which SHALL return `null` on the server and before any call.

#### Scenario: Marker after a call
- **WHEN** a tool calls `ctx.touched(["n1"])`
- **THEN** a component using `useTouched()` re-renders with a marker whose `ids` are `["n1"]` and whose `tool` is the tool's full name

### Requirement: Invocation ids
Every call through the hooks SHALL receive a unique `invocationId` (`inv_<n>`) on its execute context.

#### Scenario: Two calls
- **WHEN** a tool is executed twice
- **THEN** the two `ctx.invocationId` values differ

### Requirement: Provider does not dispose a registry it created
Unmounting the provider SHALL NOT call `dispose()`; holders release themselves and the support poll stops when the last interested caller withdraws.

#### Scenario: Unmount
- **WHEN** a provider with one registered tool unmounts
- **THEN** the tool is aborted through its holder's release, and no timer remains
