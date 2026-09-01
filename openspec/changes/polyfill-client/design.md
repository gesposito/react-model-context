## Context

`detectClient` (packages/model-context/src/detect.ts) classifies by shape: `codexGetTools` without `EventTarget` is the shim, an `EventTarget` is Chrome, anything else with `registerTool` is a polyfill. The fake's Chrome presets are `EventTarget`s so `toolchange` works; the panel installs `chrome152` as its polyfill (packages/react-model-context/src/panel/panel.tsx). Nothing branches on the kind except `describeClient` in the panel's view; the registry chooses its adapter by shape (`AdapterKind`). See proposal.md for the symptom.

## Goals / Non-Goals

**Goals:**
- A polyfill installed by the panel reads as a polyfill everywhere the kind is shown, and drives tools exactly as chrome152 does.
- Nothing changes for the four existing presets or for a page's own plain-object polyfill.

**Non-Goals:**
- Any change to adaptation, budgets or execute-context handling.

## Public API

- `model-context`: `export const POLYFILL_MARKER: unique symbol` (`Symbol.for("model-context.polyfill")`), from `src/detect.ts`, re-exported at the package root; `detectClient` signature unchanged.
- `model-context/testing`: `FakePreset` gains `"polyfill"`; `FAKE_PRESETS` lists it; `createFakeModelContext({ preset: "polyfill" })`.
- `react-model-context/panel`: no API change; the console's install call uses the new preset.

## Decisions

**D1. A marker, not a shape.** The polyfill must fire `toolchange` and behave as Chrome so scopes, forms and the drain-before-abort path work the same; only its label differs. Classifying by a marker keeps the shape, and so the registry's adapter, untouched. Alternative: a non-`EventTarget` preset, which would read as a polyfill by the existing fallthrough but would change behaviour under it.

**D2. `Symbol.for`, own and non-enumerable.** A page can hold two copies of the package (the demo site's vendored one and a bundle's own); `Symbol.for` makes the marker one key across them. Non-enumerable so `Object.keys` and JSON views of the context do not change.

**D3. Marker before shim before shape.** The order lives in `detect.ts` with the kinds; the marker check is one `in` test and costs nothing for real clients.

**D4. Modules.** The marker and the check live in `model-context/src/detect.ts` because classification is the client adapters' job; the preset lives in `model-context/src/testing/fake.ts` because the fake is what gets installed; the panel only changes the preset name it passes.

## Risks / Trade-offs

- [Something enables Chrome-only behaviour on `detectClient() === "chrome-native"`] → nothing does today (grep); the task adds a test that the polyfill preset registers, lists and executes as chrome152.
- [A page's own polyfill without the marker] → still `polyfill` by the fallthrough when it is not an `EventTarget`; an `EventTarget` polyfill without the marker reads as Chrome, as today.
