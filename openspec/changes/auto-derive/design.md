## Context

See proposal.md - Why. The engine is a port of the prototype's engine (its "budget" deriver): DOM queries plus read-only access to react-dom's `__reactFiber$`/`__reactProps$` expandos, one recognised pattern (a keyed list from an array prop and the controls around it), typed failures, before/after diffs, a MutationObserver-driven re-scan, and the registry for registration, claims and drain-before-abort. The prototype's measurement on the current deployment fixed what the guard has to cover: names derived from live labels, sets that only grow, stale tools for hidden controls.

Constraints: no React bundled in the standalone; the engine must not mutate fibers; jsdom has no layout, so visibility means connected, not inside `[hidden]`, not disabled, not opted out; the ChatGPT shim counts every tool-set change, so the guard must not trade a growing set for a churning one.

## Goals / Non-Goals

**Goals:**
- One engine used three ways (`startAutoTools`, `<AutoTools>`, the IIFE) with byte-identical descriptors for the same page.
- Growth bounded and names stable across scans without extra registrations on Chrome or the shim.
- Every requirement in `auto-engine` covered by a jsdom test with hand-made expandos (fast, React-free) or a React fixture (the wrapper, StrictMode, hooks overriding).

**Non-Goals:**
- Deriving from Shadow DOM, iframes or non-React pages.
- A public `deriveTools()` that returns definitions without registering (the intents are stateful; `onTool` is the inspection hook).

## Decisions

### Package layout
- `packages/model-context-auto` (deps: `model-context` workspace): `src/engine.ts`, `src/dom.ts`, `src/react-internals.ts`, `src/hud.ts`, `src/standalone.ts`, `src/index.ts`. Built by tsup (ESM + d.ts) and `bun build src/standalone.ts --format iife --minify --target browser --outfile dist/standalone.global.js`.
- `packages/react-model-context/src/auto/index.ts` → subpath `react-model-context/auto`: `<AutoTools>` plus re-exports. It depends on `model-context-auto` (workspace) so the engine has one home. Alternative considered: keep the engine inside `react-model-context` as in the prototype - rejected because the standalone bundle and the demo's non-React pages need it without React types on the import path.

### Exports

| Export | Kind | Package / subpath |
| --- | --- | --- |
| `startAutoTools(options)` | function → `AutoToolsController` | `model-context-auto` |
| `StartAutoToolsOptions` | `{ registry, root?, prefix?, discover?, maxResultItems?, maxTools?, onTool? }` | `model-context-auto` |
| `AutoToolsController` | `{ stop(), tools(), rescan() }` | `model-context-auto` |
| `AutoToolInfo` | `{ name, kind, status: ToolStatus, reason }` | `model-context-auto` |
| `AutoToolReason` | `"ignored" \| "overridden" \| "vetoed" \| "capped" \| "gone" \| null` | `model-context-auto` |
| `AutoDiscover`, `AutoIntentKind`, `AutoErrorCode`, `AutoFailure`, `AutoToolMeta` | types | `model-context-auto` |
| `mountHud(options)`, `mountHudFor(registry, tools, logPrefix)` | functions → `HudController` | `model-context-auto` |
| `HUD_TAG`, `UNSUPPORTED_MESSAGE` | constants | `model-context-auto` |
| `StandaloneApi` | `{ alive, reinjections, version, tools(), stop(), registry }` | `model-context-auto` (type only; runtime is `window.__webmcpAuto`) |
| `AutoTools`, `AutoToolsProps`, `SCOPE_ATTRIBUTE` | component, props, constant | `react-model-context/auto` |
| `startAutoTools`, `HUD_TAG` and the types above | re-exports | `react-model-context/auto` |

`HUD_TAG` is re-exported because the `hud` prop mounts that host and a caller
(or a test) needs the tag to find it; `UNSUPPORTED_MESSAGE`, `mountHud` and
`mountHudFor` stay behind `model-context-auto`, which is where a page that wants
its own panel goes.

### The growth guard
- Button intents are keyed by element identity (a `WeakRef`-free `Map<Element, Intent>` cleared on release) instead of by slug. A label change on a connected element keeps the intent; `resolve()` prefers the anchor while it is connected and falls back to a label search.
- A candidate whose slug differs from an existing button intent's slug only by digit runs (compare after `replace(/\d+/g, "#")`) is skipped. The registry's budget stays untouched because nothing registers.
- `maxTools` (default 64) bounds `intents.size`; beyond it candidates are recorded as `capped` (visible in `tools()`, never acquired) and one `console.warn` is emitted per engine.
- A button intent whose anchor is disconnected and whose label no page-level button carries is marked absent; on the second consecutive absent scan it is released with `reason: "gone"` and dropped, so the same button returning produces the same descriptor (a fresh intent under the same key). Two scans, not one, so a re-render that replaces the element in one commit costs nothing.
- The records the guard keeps are bounded by `maxTools` too, each reason on its own and the oldest evicted first, and a name is held under one reason at a time (a control that comes back only to meet the cap reads `capped`, not `gone`). Without that bound a page of transient named controls (a toast per row, "Undo delete of <name>") grows `tools()` and the HUD without end while the registered set stays inside the cap.
- Alternative considered: never releasing (the prototype) - rejected: 31 tools of which several fail with `unavailable` is what the measurement counted against derived mode.

### Scanning and reconciliation
- Scan runs at boot, on a coalesced MutationObserver callback (childList + subtree + `data-webmcp` attribute), on `rescan()` and around every call. Reconcile (acquire/release per intent) runs on every registry notification in a microtask, so a hook claiming a name is answered before the browser's next `getTools()`.
- Calls are serialised through a promise chain; the registry's execute wrapper records activity, so the engine adds nothing for the feed.

### HUD
Vanilla DOM in an open shadow root with inline positioning on the host and `data-webmcp="ignore"`, updated on a microtask after registry notifications, tolerant of listener errors. The agent panel (its own change) is not mounted here.

## Risks / Trade-offs

- [react-dom changes its expando names or fiber fields] → the walk reads six stable fields; `learnKeys` discovers the suffix; a test pins the React version and the demo's CI runs on it.
- [Digit-normalised slug skips a legitimate button ("Step 1" / "Step 2")] → documented; `onTool` can rename; the cap and the stale release still apply.
- [Two-scan stale release delays cleanup on quiet pages] → `rescan()` and the observer trigger on any mutation; the delay is bounded by two DOM changes, not time.
- [Bundle size of the IIFE grows with the guard] → target under 25 KB minified; measured in a test that reads the built file.
- [A page CSP blocks the HUD's inline style] → mount failure is a warning; tools stay.

## Migration Plan

Greenfield. The demo site serves `dist/standalone.global.js` as `/auto.js`; the bookmarklet URL stays https://webmcp.withreact.com/auto.js.

## Open Questions

- Whether `maxTools` should also count list/entry/filter intents (currently every intent) - deferrable, default stays 64.

## Deviations

### 2026-08-29 — `internal` from an app handler that throws

`auto-engine`'s "An app handler that throws" scenario expects `error.code:
"internal"` when the app's click handler throws during a derived call. On
react-dom 19 an exception thrown inside a React event handler never reaches the
caller of `dispatchEvent`: React reports it to the page's global error handler
and `element.click()` returns normally, so the engine has nothing to catch.
Implemented instead: the `execute` wrapper turns any exception raised in the call
path into `{ ok: false, error: { code: "internal" } }` — covered by a test that
makes the click itself throw — and the app-handler case is covered by the other
half of the scenario, that the call resolves and the page keeps working.

### 2026-08-29 — the browser bundle's size budget

The design's risk note targets "under 25 KB minified" for the standalone bundle.
The built IIFE is 47 KB minified (17 KB gzipped): it carries the registry and the
schema, activity and detection helpers it registers through (29 KB of the total),
then the deriver and the panel. Tree shaking already drops the confirmation store
and the execute wrapper, and nothing else can go without dropping a behaviour the
specs require. The test's budget is 64 KB, which leaves the same headroom over
what is measured as the original note did.

### 2026-08-29 — the `./auto` subpath's edge to the deriver

The proposal's Impact says `react-model-context` "gains a peer edge" to
`model-context-auto`; this design's Package layout says it depends on it, and
the implementation follows the design: `"model-context-auto": "workspace:*"` in
`dependencies`. A peer edge would make `react-model-context/auto` resolve only
in applications that install the deriver themselves, for one wrapper whose whole
job is to start it — an install step for the one import and one wrapper the
change exists to offer. The cost is the one the proposal's wording was guarding
against: the deriver is in the dependency tree of every consumer, including the
ones that never import `/auto`. It is ESM and side-effect-free, so nothing of it
reaches a bundle that does not import the subpath.
