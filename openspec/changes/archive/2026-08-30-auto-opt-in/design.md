## Context

`dom.ts` exposes `IGNORE_SELECTOR = '[data-webmcp="ignore"]'`, `isIgnored(element)` (`closest`) and `isSensitive(field)` (type, autocomplete and name heuristics); `engine.ts` calls them from `scan` (candidates), from `ignoredNow` (the full reconcile path) and before each action, and its observer filters attributes to `data-webmcp`. Names come from `slug(label)` in `dom.ts` (NFKD, snake_case, 40 chars) and the list family from a pluraliser over the record's inferred noun. Annotations are fixed per kind (`consequentialHint` on buttons and delete). The React wrapper passes its props to `startAutoTools` and restarts on a dependency change; the standalone reads four `data-*` attributes from `document.currentScript`.

One engine models one list and one entry field and scopes every query to its root, so several `<AutoTools>` instances coexist when their `subtree`s are disjoint; overlapping roots duplicate names, which the registry queues with one warning. Nothing changes there.

## Goals / Non-Goals

**Goals:**
- One attribute vocabulary, identical in React and in the standalone bundle, that opts a page in or out at any granularity and lets the author name, describe and annotate a derived tool.
- Every marker live through the existing observer; no polling.
- No duplicate of a browser-declarative tool.

**Non-Goals:**
- A scope id binding a control to one of several overlapping engines.
- Reading `toolname`/`tooldescription` from non-form elements.
- New recognised page patterns.

## Decisions

**D1. Nearest marker wins, resolved once per candidate per scan.** `markerOf(element)` = `closest("[data-webmcp]")?.getAttribute("data-webmcp")` (`"ignore"`, `"derive"` or none). Eligibility is `marker !== "ignore"` in opt-out mode and `marker === "derive"` in opt-in mode. `isIgnored` becomes `!eligible(element)`, so every existing call site (candidates, `ignoredNow`, pre-action checks) follows the mode for free. Alternative considered: separate allow and deny selectors combined by specificity — rejected, "nearest wins" is what authors expect from nested markup and needs one `closest`.

**D2. Overrides are read from the element that produced the intent, at scan time.** `overridesOf(element)` returns `{ name, description, consequential, sensitive }` from the `data-webmcp-*` attributes; the list's noun comes from `data-webmcp-item` on the list element. `learn` applies them when building the definition: name → `prefix + name` after `TOOL_NAME_PATTERN` validation (invalid → one warning per element, slug fallback), description → replaces the generated text, consequential → `annotations.consequentialHint`. A named button gets `explicit: true` on its intent: skipped by the digit-folding check and ordered before unnamed buttons in the admission priority that `auto-settlement-and-cap` introduces.

**D3. Sensitivity is a union.** `isSensitive(field)` returns true when the heuristics match or `data-webmcp-sensitive` is present; sensitive fields are excluded from entry derivation and from `recordOf` text reads (their values never reach a snapshot).

**D4. Declarative forms are an ignore marker.** `eligible` also returns false inside `form[toolname]` (`closest("form[toolname]")`), in both modes; this is the only place the browser's attribute is read, and only on forms.

**D5. Live updates go through `handle.update`.** A scan that finds a changed name or description for an element-keyed intent calls `intent.handle.update(def)` — a new fingerprint, one tool-set change — instead of release + acquire; a changed name changes the registry entry's name, so it is a release of the old name and an acquire of the new one inside the same reconcile (still one change per task). The observer's `attributeFilter` lists the six attributes.

**D6. Standalone and React surfaces.** `standalone.ts` reads `data-mode` next to the other four attributes; `hud.ts` prints the mode in its header line. `auto/index.ts` adds `mode` to `AutoToolsProps` (an effect dependency, so a change restarts the engine) and exports `AutoScope` (`{ derive?: true; ignore?: true; children }`, exactly one of the two), rendering the `display: contents` wrapper with the attribute — the same wrapper `subtree` uses, so server rendering emits it unchanged.

**Public API surface:** `StartAutoToolsOptions.mode?: "opt-out" | "opt-in"`; `AutoToolsProps.mode`; new export `AutoScope` and `AutoScopeProps` from `react-model-context/auto`; new exports `markerOf`, `overridesOf` and the constant `MARKUP_ATTRIBUTES` from `model-context-auto` (the HUD and tests use them). `AutoToolInfo` is unchanged.

**Modules:** vocabulary and readers in `packages/model-context-auto/src/dom.ts` (DOM-only helpers live there); mode and overrides applied in `engine.ts`; `data-mode` in `standalone.ts`; `AutoScope` in `packages/react-model-context/src/auto/index.ts` (the React package owns components).

## Risks / Trade-offs

- [Six observed attributes instead of one] → attribute mutations are rare and already coalesce to one scan per task; no cost on the settlement path.
- [Authors name two controls the same] → the registry's queue reports the second as `blocked` with the owners named; the HUD shows it.
- [`data-webmcp-item` on a list whose rows carry a different noun in props] → the attribute wins; that is the point of it.
- [A React app toggling `data-webmcp` on every render] → each toggle is a scan; documented as a marker to set from state, not from render count.
