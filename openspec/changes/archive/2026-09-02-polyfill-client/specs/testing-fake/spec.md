## MODIFIED Requirements

### Requirement: Presets
`createFakeModelContext({ preset })` SHALL accept `chrome150`, `chrome152`, `chrome153`, `chatgpt` and `polyfill` (default `chrome152`), each pinning: whether `registerTool` returns a Promise, when the host acknowledges (microtask or macrotask), how a pre-aborted signal is treated, whether `getTools` is async, whether `toolchange` fires, the `executeTool` input shape, the second argument of `execute`, how a throwing `execute` surfaces, and whether unregistering cancels pending page-side callers. The `polyfill` preset SHALL pin every one of those as `chrome152` does and SHALL additionally carry the polyfill marker `detectClient` reads, as an own property of the context.

#### Scenario: registerTool and getTools shapes
- **WHEN** a tool is registered on each preset
- **THEN** chrome150 returns `undefined` from `registerTool` and an array from `getTools()`; the others return Promises, with chatgpt acknowledging in a macrotask

#### Scenario: Polyfill preset is chrome152 with a marker
- **WHEN** a tool is registered on the `polyfill` preset and `getTools()` is read
- **THEN** `registerTool` returned a Promise, `toolchange` fired, the descriptor carries `inputSchema` as a JSON string as on chrome152, and `detectClient` on the context returns `polyfill`
