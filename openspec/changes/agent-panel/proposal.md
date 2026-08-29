## Why

"What the agent can see" is the argument of every product in the demo: the live tool count, the scopes that are on and off with their reasons, what the page withholds, the change budget, and the agent's own calls. The prototype built it as the board's rail and then packaged it as `<AgentPanel>` so TodoMVC got the same view from one import; the Kickoff room and the Handoff tracker need it again. This change ports that panel as the `react-model-context/panel` subpath, with the fixes the prototype's review rounds found (a closed sheet intercepting clicks, the peek replaying on prop changes, sticky-disabled tools shown as live), and adds a vanilla mount for pages that have React on the page but no React tree to drop a component into.

## What Changes

- New subpath `react-model-context/panel`: `<AgentPanel>` rendered through a portal into the open shadow root of a `<rmc-agent-panel>` host; edge tab, hotkey `mod+.`, bottom sheet below 1200px with a peek on live-count changes; client line, change budget with provenance, grouped tools with badges and reasons, withheld list, a console that runs live tools through the browser, presence and recent calls from the registry's activity feed.
- `useToolsView(registry?)`: the view model (browser list merged with the registry's mirror, first-sighting order, `enabled` from the registry).
- `describeClient`, `executeRegisteredTool` (string payload for Chromium, object for the shim, never retried).
- New: `mountAgentPanel(host, options)` for non-React entry points, returning `{ update, unmount }`.
- The catalog contract a product hands the panel: groups, entries (badges, sample, note, tag), withheld, `ungroupedTitle`, `withheldNote`.

## Capabilities

### New Capabilities
- `agent-panel`: the panel's mounting, open state and toggles, sections, console, activity, theme and layout tokens, and the vanilla mount.
- `panel-catalog`: what a product tells the panel about its tools and how the panel renders it.

### Modified Capabilities
- none (consumes `useRegistry`, `useRegistryActivity`, `useRegistryPresence`, the `AgentContext` pending confirmation and `registry.budget`/`getSnapshot`/`client`/`support` as `core-registry`, `react-bindings` and `agent-collaboration` define them).

## Impact

- `packages/react-model-context`: new entry `src/panel/`, tsup entry, exports map, peer deps unchanged (react, react-dom).
- Tests: vitest + jsdom + Testing Library against the fake presets; `matchMedia` stubbed per test for the 1200px breakpoint.
- Products: a catalog module per product; theme tokens map onto each product's CSS variables.

## Non-goals

- A dialog inside the panel (confirmations stay in the page's own dialog; the panel shows the outcome).
- Bundling the panel into the standalone auto bundle (React is not bundled there; the HUD stays the standalone's status view).
- Persisting the open state across reloads (deferred; noted in design).
