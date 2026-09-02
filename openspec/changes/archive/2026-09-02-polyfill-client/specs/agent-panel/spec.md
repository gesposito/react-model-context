## MODIFIED Requirements

### Requirement: Console
With `showConsole` (default true) the panel SHALL offer every live, enabled tool of the page, seed its arguments from the catalog `sample` or the schema's required properties as empty strings, run it through `document.modelContext.executeTool` with the browser's own descriptor (a JSON string payload where the descriptor is Chromium's, an object for the shim), never retry with the other shape, and show the result as `describeResult(tool, result)` when defined, else a JSON summary; without a client it SHALL offer the in-page polyfill, which installs the fake's `polyfill` preset so that the client line then reads the polyfill and the console offers the page's tools.

#### Scenario: Run a tool from the console
- **WHEN** `board.add_notes` is run with the sample arguments
- **THEN** the fake's `executeTool` was called once with the registered descriptor and the result line reads the page's own words

#### Scenario: No client
- **WHEN** no model context exists
- **THEN** the console offers "Use the in-page polyfill" and no tool

#### Scenario: Polyfill installed
- **GIVEN** no model context exists and the page registers one tool
- **WHEN** the person uses "Use the in-page polyfill"
- **THEN** `document.modelContext` classifies as `polyfill`, the client line reads `polyfill`, and the console offers that tool
