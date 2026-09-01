## Why

The panel's console offers "Use the in-page polyfill" when a page has no client; it installs the testing fake with the `chrome152` preset. `detectClient` classifies that fake as `chrome-native`, because the preset is an `EventTarget` like Chrome's own context, so the status pill and the client line then read Chrome while the demo site's runbook and its pill promise **polyfill** (seen on the live site, 2026-09-01). A judge on a browser without WebMCP is told they are on Chrome.

## What Changes

- A `polyfill` preset for `createFakeModelContext`: the `chrome152` profile plus a marker under a well-known symbol, so the context behaves like Chrome 152 and reports itself as a polyfill.
- `detectClient` reads the marker first: a context carrying it is `polyfill` whatever its shape; the four existing shapes classify as before.
- The panel's polyfill install uses the `polyfill` preset; the client line then reads the polyfill (`describeClient("polyfill")`) and the head's short label follows.
- READMEs: the preset in the fake's preset list, the marker in the detection notes, the panel's polyfill line.

## Non-goals

- Changing how the registry adapts to a polyfill: the adapter is chosen by the context's shape, so the `polyfill` preset drives tools exactly as `chrome152` does.
- A polyfill that emulates the ChatGPT shim, or one backed by a real agent.
- The demo site's pill: it already has a `polyfill` state and shows the library's answer once re-vendored.

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `testing-fake`: "Presets" gains `polyfill`, the chrome152 profile plus the marker.
- `client-adapters`: "Client detection" checks the polyfill marker before the shape.
- `agent-panel`: "Console" installs the `polyfill` preset and the client line then reads the polyfill.

## Impact

- `packages/model-context`: `src/detect.ts` (the marker, checked first), `src/testing/fake.ts` (the preset), `README.md`.
- `packages/react-model-context`: `src/panel/panel.tsx` (the install call), `README.md`.
- The demo site re-vendors afterwards; no site code changes.
