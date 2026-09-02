# agent-panel Specification

## Purpose
A drop-in panel that shows what the agent can see on this page - the live tool set, its scopes and reasons, what is withheld, the change budget and the agent's calls - and lets a person run a tool the way an agent does.

## Requirements

### Requirement: Host and isolation
`<AgentPanel>` SHALL render through a portal into the open shadow root of one `<rmc-agent-panel>` host appended to `document.body` in a mount effect; server rendering SHALL emit nothing; React StrictMode SHALL leave exactly one host, removed on unmount; the page's CSS SHALL not reach the panel and the panel's SHALL not leave the shadow root.

#### Scenario: One host under StrictMode
- **WHEN** the panel mounts under StrictMode and unmounts
- **THEN** one host existed while mounted and none remains

#### Scenario: Server render
- **WHEN** rendered to a string
- **THEN** the output is empty

### Requirement: Open state
The panel SHALL be open by default at 1200px of viewport width and above and closed below; `defaultOpen` SHALL override that once at mount; `open` with `onOpenChange` SHALL control it, the panel only reporting the requested state; the edge tab and the collapse button SHALL toggle it; the host SHALL carry `data-state` (`open`, `closed`, `peek`) and `data-placement` (`right`, `left`, `sheet`).

#### Scenario: Controlled panel
- **GIVEN** `open={false}` and an `onOpenChange` spy
- **WHEN** the edge tab is clicked
- **THEN** the spy receives `true` and the host still reads `data-state="closed"`

### Requirement: Hotkey
The panel SHALL toggle on `hotkey` (default `mod+.`; `mod` is Command on Apple platforms and Control elsewhere; `"ctrl+shift+a"` style, case-insensitive; `false` disables); opening by hotkey SHALL move focus into the panel and closing SHALL return it; a combo without Control or Command SHALL be ignored while typing in a field.

#### Scenario: Hotkey on Apple
- **GIVEN** an Apple platform
- **WHEN** `Meta+.` is pressed
- **THEN** the panel opens and its body has focus
- **AND WHEN** it is pressed again
- **THEN** the panel closes and focus returns to the previous element

#### Scenario: Bare key while typing
- **GIVEN** `hotkey="k"` and focus in a text field
- **WHEN** `k` is pressed
- **THEN** the panel does not toggle

### Requirement: Bottom sheet below 1200px
Below 1200px the panel SHALL be a bottom sheet regardless of `placement`; Escape SHALL close it there and nowhere else; when the live count changes it SHALL peek for `peekOnChange` ms (default 2500; 0 disables) once per change, not again for the same change after a resize or a prop change, and not while a confirmation dialog is pending or was answered since the change.

#### Scenario: Peek once per change
- **GIVEN** 1024px and the panel closed
- **WHEN** a tool registers
- **THEN** `data-state` reads `peek`, then `closed` after the delay
- **AND WHEN** `peekOnChange` changes with no new tool
- **THEN** the sheet does not peek again

### Requirement: A closed panel takes no pointer events
While closed (and not peeking) the panel's box SHALL not intercept clicks on the page beneath it; only the edge tab stays interactive.

#### Scenario: Click through a closed sheet
- **GIVEN** 1024px and the panel closed
- **WHEN** an element under the sheet's area is clicked
- **THEN** the element receives the click

### Requirement: Head, client line and budget
The panel SHALL show the live tool count (the edge tab shows it too and pops on every change while collapsed), the client line from `describeClient` (`chrome-native · Chrome 152`, the shim, the polyfill, or `no client`), and the change budget as the registry counts it with its warn and limit ticks and a provenance line attributing each change to the catalog group of the names that entered or left (`mount · vote · selection ×2`, `tools` when several).

#### Scenario: Provenance line
- **WHEN** the vote scope's two tools register after mount
- **THEN** the budget reads `2 / 10` and the provenance `mount · phase · vote`

### Requirement: Tool rows and states
Each tool SHALL render with its name split into namespace and method, its badges, and a state: live, `not right now` with a reason, or `never`; a tool whose registry `enabled` switch is off SHALL be listed under `not right now` with `scope off` even while the browser still lists it (sticky scope on the ChatGPT client), out of its group's count and out of the console; a group none of whose tools is on SHALL fold into `not right now`.

#### Scenario: Sticky tool that is off
- **GIVEN** the chatgpt preset and a scoped tool disabled
- **WHEN** the panel renders
- **THEN** the tool appears under `not right now` with `scope off`, the group count excludes it and the console does not offer it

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

### Requirement: Activity and presence
With `showActivity` (default true) the panel SHALL show the presence line and the last eight calls from the registry's activity feed - hook and derived calls alike, with or without an `<AgentProvider>` - and, only under an `<AgentProvider>`, the confirmation outcome linked to an entry; a pending confirmation SHALL not open a dialog in the panel.

#### Scenario: Derived call without a provider
- **WHEN** a derived tool is executed through the fake
- **THEN** the activity list shows it with source `auto`

### Requirement: Theme and layout tokens
Every `theme` key SHALL be set on the host as its `--rmc-*` custom property (`bg`, `surface`, `ink`, `muted`, `line`, `accent`, `agent`, `danger`, `font`, `mono`, `radius`, `bg2`, `ink2`, `line2`, `accentInk`, `agentInk`, `agentTint`, `info`, `infoTint`, `dangerTint`, `fontDisplay`, `shadow`) and every `layout` key as `--rmc-width`, `--rmc-top`, `--rmc-bottom`, `--rmc-sheet-height` (numbers as pixels); defaults SHALL render light and dark through `prefers-color-scheme` inside the shadow root; `placement`, `title`, `zIndex`, `registry` SHALL be honoured; transitions SHALL be off under `prefers-reduced-motion`.

#### Scenario: Tokens on the host
- **WHEN** `theme={{ accent: "var(--accent)" }}` and `layout={{ top: 64 }}` are passed
- **THEN** the host style has `--rmc-accent: var(--accent)` and `--rmc-top: 64px`

### Requirement: useToolsView
`useToolsView(registry?)` SHALL return `{ tools, liveCount, changedAt }`: the browser's `getTools()` list (re-read 20 ms after every registry notification, support change and `toolchange` event) merged with the registry's snapshot; each tool with `name`, `description`, `status`, `readOnly`, `consequential`, `enabled`, `source` (`app`, `auto`, `browser`), `firstSeenAt`, `live`, `raw`; live tools first in first-sighting order; `changedAt` updated only when `liveCount` changes; server render and first client render SHALL see the empty view.

#### Scenario: Disabled tool stays in the view
- **WHEN** a registered tool is disabled through its handle
- **THEN** the view lists it with `live: false` and `status: "disabled"`

### Requirement: Vanilla mount
`mountAgentPanel(host, options)` SHALL render the panel for a page that has react-dom available but no React tree to place a component in: `host` is an element or a selector, `options` are the `AgentPanelProps` plus `registry`; it SHALL return `{ update(options), unmount() }`, and `unmount()` SHALL remove the host.

#### Scenario: Mount from a script
- **WHEN** `mountAgentPanel(document.body, { registry, defaultOpen: true })` runs
- **THEN** one `rmc-agent-panel` host exists showing the registry's tools
- **AND WHEN** `unmount()` runs
- **THEN** no host remains
