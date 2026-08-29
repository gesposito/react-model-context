## Context

`packages/model-context-auto/src/engine.ts` keeps one `reconcile()` (line ~1190) that loops over every intent, asks `registry.isClaimed(name, "app")`, then `ignoredNow(intent)` — `closest('[data-webmcp="ignore"]')` on the intent's element — and acquires or releases accordingly. It runs from `refresh()` (scan → learn → reconcile) and from `registry.subscribe(scheduleReconcile)` in a microtask. Admission under `maxTools` happens inside `learn` as intents are produced, in `learnCore` order (list, entry, page buttons, filters) followed by the per-row tools, so whoever comes first fills the cap.

Measured on Chrome for Testing 153 (`--enable-features=WebMCP`, synthetic pages, medians of five): boot scan 6.4 / 7.3 / 8.8 / 12 ms at 20 / 100 / 500 / 2,000 controls; post-boot settlement 4.6 ms at 64 tools, 28 ms at 131, ~428 ms at 506 (`maxTools: 4096`); registering 506 tools straight on `document.modelContext` costs 6.3 ms, so the engine's reconcile passes are the cost. At 500 controls with the default cap the registered kinds are `list 1, add 1, button 62`.

## Goals / Non-Goals

**Goals:**
- Settlement cost linear in the number of registry notifications, with no DOM reads on that path.
- The structural tools survive the cap on any page; buttons are what gets capped.
- No public API change; every existing scenario of `auto-engine` still passes.

**Non-Goals:**
- Changing what the MutationObserver watches, the HUD's update cadence, or the default cap of 64.
- Making `maxTools` count only buttons (the archived open question): every intent still counts.

## Decisions

**D1. Two reconcile entry points, one loop.** `reconcile(full: boolean)`: the registry-notification path calls `reconcile(false)`, which computes `overridden` from `registry.isClaimed` and keeps each intent's last known `ignored` flag; the scan path calls `reconcile(true)`, which recomputes `ignored` from the DOM. The flag lives on the intent (`intent.ignored`), set only by full passes. Alternative considered: coalescing notification reconciles to one per macrotask — rejected, it would break the microtask answer to an authored claim that "Authored tools replace derived ones by name" relies on, and it does not remove the DOM walk, only spreads it.

**D2. Admission by priority after candidate collection.** `learn` first collects every candidate for the scan into a list tagged with its kind, then admits in priority order — `list`, `add`, `filter`, `set`/`edit`/`delete`, `button` (document order) — until `intents.size` reaches `maxTools`; the rest go to `withheldCapped`. Because the whole candidate set is known per scan, a page button admitted in an earlier scan is released (`reason: "capped"`, handle released in the same reconcile) when a higher-priority candidate needs its slot, and re-admitted with its stored descriptor when a slot frees. Element-keyed button intents and digit folding are untouched. Alternative considered: reserving a fixed number of slots for structure — rejected, the structural set is at most six tools and the priority order makes the reservation implicit.

**D3. Yielding counts as one tool-set change per scan.** Releases and acquisitions from one scan happen inside one `reconcile(true)` call in one task, so the registry's per-task coalescing reports one change (the "A late list takes a button's slot" scenario asserts it on the fake).

**Public API surface:** unchanged. `StartAutoToolsOptions`, `AutoToolsController`, `AutoToolInfo` keep their shapes; `tools()` keeps reporting capped buttons with `reason: "capped"`.

**Modules:** all in `packages/model-context-auto/src/engine.ts` (the engine owns admission and reconcile); tests in `packages/model-context-auto/test/`.

## Risks / Trade-offs

- [A subtree ignored between scans is not honoured until the next scan] → already true today for the DOM part; the observer's `data-webmcp` attribute filter triggers that scan in the same task, so the window is one `setTimeout(0)`.
- [A button flickers out when a list mounts late] → intended and reported as `capped`; the list, entry and row tools are the reason derived mode exists.
- [Order of buttons changes which ones survive] → document order is the stable, explainable rule, and it matches the previous discovery order for buttons until the cap binds. Under a full cap the two differ, and the difference is churn an incumbent used to be spared: measured with `maxTools: 2` holding `bravo` and `charlie`, prepending a button releases `charlie` as capped and acquires `alpha` — one tool-set change on the change-budget client — and removing that button again costs a second, where discovery order kept the incumbents, capped the newcomer and spent nothing. A page that prepends a page-level control per render pays that on every scan.

## Deviation

**2026-08-29 — D2 keeps the capped candidates in `intents`, not in `withheldCapped`.**
D2 asks for a button to be "re-admitted with its stored descriptor when a slot
frees", and `withheldCapped` held only `{ name, kind }`, so it could not store
one; re-deriving instead would hand a renamed control a new tool and break
"Name stability for a control whose accessible name changes". The capped
candidates therefore stay in `intents` with `admitted: false` — the record that
already holds the descriptor, the anchor and the element key — and `tools()`
reports them from there with `reason: "capped"`. `withheldCapped` is gone;
`withheldGone` is unchanged. Everything D2 specifies otherwise holds: the scan
collects every candidate before any slot is handed out, the order is list,
entry, filter, per-row tools, buttons by document order, and a yielded button is
acquired again byte-identically.

**2026-08-29 — what the deviation costs, and what pays for it.**
Keeping every candidate in `intents` moved two loops from `maxTools` to the
number of controls on the page, which measured worse than the code this change
replaces: the scan asked `[...buttonIntents.values()].find` and
`[...intents.values()].some` per new button (a boot scan of 2,000 React buttons
went from 40 ms to 160 ms in jsdom), and D1's notification pass walked every
candidate (2,000 `isClaimed` lookups per notification instead of 64). Both are
indexes now — `named`, a count per tool name, and `variants`, the button intent
per digit-folded slug — and the notification pass walks the slots (`admitted`)
instead of the candidates, which is what "settlement linear in the number of
notifications" asked for: at the default cap it costs 64 claim lookups per
notification whatever the page renders. A full pass reads the opt-out subtree
for the slots too — `admit` runs before it, so a candidate handed a slot by this
scan is walked on this pass, and a candidate the cap turned away reports
`capped` without a second `closest()` walk of its own. Measured again in jsdom
at the default cap, medians of five: a boot scan of 500 React buttons costs
18.4 ms before the change and 19.1 ms after, 2,000 buttons 42.0 ms and 41.3 ms,
and a rescan of 2,000 buttons 18.6 ms and 11.5 ms. The spec's "Registry
notifications cost no DOM work" says the slots rather than "its intents", and
D2's collection pass is unchanged.
