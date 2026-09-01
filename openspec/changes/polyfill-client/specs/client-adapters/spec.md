## MODIFIED Requirements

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
