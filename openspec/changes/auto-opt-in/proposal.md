## Why

Auto mode is opt-out: everything eligible under the root is derived, and the only controls are `data-webmcp="ignore"` on a subtree, `subtree`/`root` for the region, `discover: "controls"`, and `onTool` — which the standalone bundle, the one a page without React would use, cannot reach. A real application wants the opposite defaults available: derive only what the page marks, give a marked control the name and description its author wants, decide which buttons count as consequential, and keep the browser's own declarative tools (`<form toolname>`) from being derived a second time. All of that belongs in markup, because markup works the same in React and in the standalone bundle, survives server rendering, and can follow page state (`data-webmcp={busy ? "ignore" : undefined}`).

## What Changes

- A `mode` option (`"opt-out"` default, `"opt-in"`) on `startAutoTools`, `<AutoTools mode>` and `data-mode` on the standalone script. In opt-in mode only controls whose nearest `[data-webmcp]` ancestor-or-self says `derive` are candidates; unmarked controls are neither derived nor reported.
- `data-webmcp="derive"` joins `ignore`; the nearest marker wins, so `derive` re-includes inside an ignored subtree and `ignore` excludes inside a derived one, in both modes.
- Per-control overrides read at scan time: `data-webmcp-name` (exact tool name, prefix still applied), `data-webmcp-item` on the list (the singular noun for `list_*`, `add_*`, `set_*`, `edit_*`, `delete_*`), `data-webmcp-description`, `data-webmcp-consequential="true|false"`, and `data-webmcp-sensitive` (never read or driven). An explicit name is not subject to digit folding and, under the cap, a named button outranks an unnamed one.
- Controls inside a `<form toolname>` are skipped: that form is already a tool through the browser's declarative API.
- The observer watches the whole `data-webmcp*` vocabulary, so every marker and override is live; a changed name or description updates the descriptor (one tool-set change).
- `<AutoScope derive|ignore>` in `react-model-context/auto`: a `display: contents` wrapper carrying the attribute, for apps that prefer a component to an attribute.

## Non-goals

- Reusing the browser's `toolname`/`tooldescription` attributes on non-form elements; the vocabulary stays under `data-webmcp-*` so a future Chrome honouring those attributes elsewhere cannot collide with it.
- A per-engine scope attribute for overlapping roots: instances are expected to use disjoint `subtree`s and a `prefix` each; overlapping roots keep today's behaviour (the registry queues the duplicate with one warning).
- Changing which page patterns the engine recognises (still one list, one entry field, buttons, filters per instance).

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `auto-engine`: opt-out requirement gains `derive`; new requirements for opt-in mode, markup naming and description, annotation and sensitivity overrides, declarative-form exclusion, and live markup.
- `auto-react`: `mode` follows the engine; `<AutoScope>` added.
- `auto-standalone`: `data-mode` read from the script tag.

## Impact

- `packages/model-context-auto/src/{dom,engine,standalone,hud}.ts`, tests `test/engine-markup.test.tsx` (new), `test/engine-opt-in.test.tsx` (new), `test/standalone.test.ts`; `packages/react-model-context/src/auto/index.ts` and `test/auto-tools.test.tsx`; both READMEs.
- Applies after `auto-settlement-and-cap` is archived: both edit `engine.ts`'s admission code, and the named-button rule sits on top of its priority order.
- The site re-vendors on its next `bun run sync-packages`; nothing in it uses auto mode yet.
