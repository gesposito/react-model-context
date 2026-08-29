## Why

Measuring `startAutoTools` on Chrome for Testing 153 (synthetic pages of 20–2,000 controls) showed the scan itself is cheap and linear — 6.4 ms at 20 controls, 12 ms at 2,000 — but two things scale badly on a page with many controls:

- **Settlement after boot is quadratic in the tool count.** Every `registerTool` promise that resolves notifies the registry, and every notification runs a full reconcile over every intent, including `ignoredNow()`, a DOM `closest()` walk per intent. At the default cap that costs 4.6 ms; at 131 tools 28 ms; at 506 tools ~428 ms of main-thread work after the page rendered. A registry notification can only change what the registry knows (claims); it can never change the DOM, so that walk is wasted on that path.
- **The cap fills in discovery order.** `learn` admits the list, the entry field, then page buttons, then filters and the per-row tools; on a button-heavy page (≥ ~250 controls) the buttons take every slot and the structural tools that make derived mode useful never register: at 500 controls the set is `list 1, add 1, button 62`, with no `set_filter`, `set_*`, `edit_*` or `delete_*`.

## What Changes

- Reconcile splits into two paths: the registry-notification path re-examines only claims (`registry.isClaimed` for each name holding a slot under the cap) and touches no DOM; the scan path (boot, `rescan()`, the observer, around every call) keeps the full check including the ignore subtree. The microtask timing of the notification path is unchanged, so an authored hook claiming a derived name is still answered before the browser's next `getTools()`.
- Admission under `maxTools` follows a fixed priority instead of discovery order: list, entry (`add_*`), `set_filter`, the per-row tools, then page-level buttons by document order. A page button already holding a slot yields it (`reason: "capped"`) when a structural intent later needs one; the element-keyed name stability of buttons is otherwise unchanged.
- The archived `auto-derive` design is not edited; this change carries the measured numbers and resolves its open question: every intent still counts against the cap, priority decides which survive it.

## Non-goals

- Observing `characterData` or `aria-label` mutations so a relabelled control re-derives; the observer's filter stays `childList` + `data-webmcp` (a relabel keeps its tool by design, the name only goes stale).
- Re-rendering the HUD less often; it is a dev aid and is off in the measured builds.
- Any new option on `StartAutoToolsOptions` or `<AutoTools>`; the fixes are internal.

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `auto-engine`: "Bounded growth" gains the admission priority; a new requirement states that registry notifications cost no DOM work and keep the microtask answer to an authored claim.

## Impact

- `packages/model-context-auto/src/engine.ts` (`learn`/admission order, `reconcile` split); tests `test/engine-guard.test.tsx` (priority scenarios) and new `test/engine-settlement.test.tsx`.
- No public API change; no change to `react-model-context/auto`, the HUD or the standalone bundle beyond rebuilding it.
- The site (`withreact`) re-vendors on its next `bun run sync-packages`; nothing there depends on the changed behaviour.
