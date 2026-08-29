# agent-presence Specification

## Purpose
Presence and activity hooks let any component show what the agent has called and whether it is busy, reading the registry-owned feed with or without a collaboration provider.

## Requirements

### Requirement: Feed resolution
`useAgentActivity()` and `useAgentPresence()` SHALL read the nearest `AgentProvider`'s feed, else the nearest `ModelContextProvider`'s registry feed, else the module default's; `useRegistryActivity(registry?)` and `useRegistryPresence(registry?)` SHALL read the named registry's feed when given.

#### Scenario: Named registry
- **WHEN** `useRegistryActivity(r)` renders under a different provider
- **THEN** it returns `r.activity.getSnapshot()`

#### Scenario: Fallback to the nearest registry
- **WHEN** `useAgentActivity()` renders under a plain `<ModelContextProvider>` after a tool call
- **THEN** it returns that call's entry with `invocationId: null`

### Requirement: Activity entries
`useAgentActivity()` SHALL return every entry the feed holds, oldest first, as the frozen array the store publishes (replaced on change, safe to memoise on), covering hook tools, declarative forms and derived tools alike.

#### Scenario: Re-render on change
- **WHEN** a tool call starts and settles
- **THEN** the component re-renders twice and the final entry reads `status: "ok"`

### Requirement: Presence
`useAgentPresence()` SHALL be `{ status: "working", tool, inFlight }` while a call is in flight and `{ status: "idle", tool: null, inFlight: 0 }` otherwise.

#### Scenario: In flight
- **WHEN** a tool's `execute` is awaiting a deferred promise
- **THEN** presence reads `working` with the tool's full name, then `idle` after it resolves

### Requirement: Retention through the hooks
`maxEntries` and `maxArgsChars` set on the provider or the registry SHALL be observable through `useAgentActivity()`.

#### Scenario: Cut arguments
- **GIVEN** `<AgentProvider maxArgsChars={8}>`
- **WHEN** a tool is called with a long argument object
- **THEN** the entry's `args` is at most 8 characters and ends with an ellipsis

### Requirement: Server and outside a provider
The hooks SHALL return an empty array and the idle presence on the server and, outside any provider, the module default registry's feed.

#### Scenario: Server
- **WHEN** a component using both hooks renders with `renderToString`
- **THEN** it renders an empty list and `idle`
