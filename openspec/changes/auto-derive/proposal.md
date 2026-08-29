## Why

An app that already renders a list, an entry field and buttons has tools in it. Auto mode derives them, so a React page gets a first WebMCP tool set from one import and one wrapper, no other app code, and a page nobody can edit gets one from a script tag or a bookmarklet. The prototype proved the mechanism (TodoMVC: four tools from an empty list, seven once a row exists), measured its limits against authored hooks on the current deployment (13 → 31 derived tools for 1 of 9 steps, against 9 → 11 for 8 of 9) and found the defect that must not be ported: a control named after the live tool count handed the deriver a new button on every registration, 21 → 569 tools.

## What Changes

- New package `model-context-auto`: the deriver engine (DOM plus react-dom's fiber and props expandos, read-only), the status HUD (`<rmc-auto-hud>`, shadow root), the standalone IIFE built to `dist/standalone.global.js` with the bookmarklet and `window.__webmcpAuto`.
- New subpath `react-model-context/auto`: `<AutoTools>` (children rendered unchanged, `subtree`, `hud`, `root`, `prefix`, `discover`, `maxResultItems`, `onTool`, `registry`) and a re-export of `startAutoTools`.
- New guard: a control keeps the tool it first produced when its accessible name changes, the set never grows past a cap, and a button tool whose control is gone is released after two scans.
- Authored tools replace derived ones by name; every derived tool carries `untrustedContentHint`; failures are typed, never thrown; every action result carries a before/after diff.

## Capabilities

### New Capabilities
- `auto-engine`: what the deriver recognises on a page, the tools it registers, their names, schemas, annotations, results and failures, opt-out and override behaviour, the growth guard, lifecycle.
- `auto-react`: the `<AutoTools>` wrapper and how it binds the engine to a React tree and the nearest registry.
- `auto-standalone`: the script-tag/bookmarklet bundle, its options, `window.__webmcpAuto`, and the HUD.

### Modified Capabilities
- none (consumes the registry's `acquire`/`release`, `isClaimed`, `subscribe`, `support`, `getModelContext`, `dispose`, `client` and React's `useRegistry` as `core-registry` and `react-bindings` define them).

## Impact

- New workspace package `packages/model-context-auto` depending on `model-context` (workspace); `react-model-context` gains a peer edge to it for the `./auto` subpath.
- Build adds a Bun IIFE step; the demo site copies the bundle to `/auto.js`.
- Tests: vitest + jsdom with hand-made fiber/props expandos and real React fixtures, on the chrome152, chrome153 and chatgpt fake presets.

## Non-goals

- Pages that are not list-shaped (spreadsheets, canvases, the current deployment's `<article>` notes): the engine derives click tools from their buttons and nothing else, by design.
- Intent-level names for buttons (a click tool says what the control is called, not what pressing it means).
- Bundling React into the standalone (it reads the page's own react-dom).
- The agent panel inside the HUD (the `agent-panel` change; the HUD stays a status pill).
- React versions other than 19 (the expando walk is verified on react-dom 19 only).
