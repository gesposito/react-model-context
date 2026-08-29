# auto-standalone Specification

## Purpose
The deriver as a classic script for a page nobody can edit: one script tag or one bookmarklet registers derived tools on the page's own model context and shows a status panel.

## Requirements

### Requirement: One bundle, no imports, no React
The standalone bundle SHALL be a minified IIFE with no imports and no bundled React; it SHALL read the page's own react-dom through the fiber and props expandos.

#### Scenario: Bundle shape
- **WHEN** the bundle is built
- **THEN** the file contains no `import` or `require` and no copy of react-dom

### Requirement: Boot on load
On load the script SHALL create its own registry on `document.modelContext` with dev warnings on, start the engine once and expose `window.__webmcpAuto` as `{ alive, reinjections, version: 2, tools(), stop(), registry }`; no exception SHALL leave the script.

#### Scenario: Supported browser
- **GIVEN** a chrome152 fake and one React button "Clear completed"
- **WHEN** the script runs
- **THEN** `clear_completed` is registered, `alive` is true, `reinjections` is 0, `version` is 2 and `registry.client` is `chrome-native`

### Requirement: Re-injection and stop
A second injection while alive SHALL be a no-op that increments `reinjections`; `stop()` SHALL remove the panel, release every derived tool and dispose the registry, after which the next injection SHALL start afresh.

#### Scenario: Stop then inject again
- **WHEN** `stop()` runs and the script is injected again
- **THEN** the old object reports `alive: false`, the tools registered once more and one panel exists

### Requirement: Options from the script tag
The script SHALL read `data-prefix`, `data-discover` (`lists` default, `controls`), `data-root` (a CSS selector resolved once), `data-hud` (`off`) and `data-mode` (`opt-out` default, `opt-in`) from `document.currentScript`; an unknown `data-discover` SHALL fall back to `lists` and an unknown `data-mode` SHALL warn and fall back to `opt-out`; a `data-root` that matches nothing or is invalid SHALL warn and use the document; every option SHALL have a default when `currentScript` is null.

#### Scenario: All four attributes
- **GIVEN** `data-prefix="todo_" data-discover="controls" data-root="#app" data-hud="off"`
- **THEN** only `#app`'s tools register, named `todo_*`, and no panel exists

#### Scenario: Mode from the script tag
- **GIVEN** the four attributes above plus `data-mode="opt-in"` and one button inside `#app` marked `data-webmcp="derive"`
- **THEN** only that button's tool registers, named `todo_*`

#### Scenario: Unknown mode
- **GIVEN** `data-mode="whitelist"`
- **THEN** one console warning is emitted and the engine runs in opt-out mode

### Requirement: Without a model context
Without `document.modelContext` the script SHALL register nothing, show the unsupported message (naming Chrome 152+ with `chrome://flags/#enable-webmcp-testing` or an origin-trial token) in the panel and warn once on the console; with `data-hud="off"` the warning SHALL be the only sign.

#### Scenario: Unsupported browser
- **WHEN** the script runs with no model context
- **THEN** `tools()` is empty, `registry.client` is `none`, the panel text contains the message and `console.warn` was called once with it

### Requirement: The HUD
The panel SHALL be a `<rmc-auto-hud>` host with `data-webmcp="ignore"`, fixed bottom-right by inline style, an open shadow root with its own stylesheet, showing the title, the client label (`Chrome WebMCP`, `ChatGPT shim`, `polyfill`, `none`), the registered count and one line per tool with its kind and, when not registered, its status and reason; it SHALL update after every registry change, wait for `<body>` when injected from `<head>`, and its dismiss button SHALL remove it while the tools stay registered; a listener error inside it SHALL never stop the registry's notifications.

#### Scenario: Panel follows the tool set
- **WHEN** a second React button "Undo" is appended
- **THEN** the panel reads "2 tools registered" and lists `undo button`

#### Scenario: Dismiss keeps the tools
- **WHEN** the dismiss button is clicked
- **THEN** no host remains and the fake still lists `clear_completed`

### Requirement: Bookmarklet
The docs SHALL carry a bookmarklet that appends a script element loading the hosted bundle with a cache-busting query, equivalent to the script tag with default options.

#### Scenario: Bookmarklet text
- **WHEN** the README's bookmarklet is evaluated on a page with a fake context
- **THEN** a script element with the bundle URL is appended to `<head>`
