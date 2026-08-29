# model-context-auto

Derives a WebMCP tool set from what a React page renders, and registers it
through a [`model-context`](../model-context) registry: the engine, the status
HUD and the standalone script-tag bundle. React 19 is read, never imported —
the deriver goes through react-dom's own per-element expandos, so nothing here
depends on React.

For a React tree, `react-model-context/auto` wraps this engine in an
`<AutoTools>` component.

## Install

Nothing is published to npm yet. From a checkout of this repository:

```bash
bun install
bun run build                    # builds every package into its dist/
cd packages/model-context-auto && bun link
```

## Auto mode

```ts
import { createRegistry } from "model-context";
import { startAutoTools } from "model-context-auto";

const registry = createRegistry();
const auto = startAutoTools({ registry });
// auto.tools()  -> what was derived, with its registry status
// auto.rescan() -> re-derive now
// auto.stop()   -> release everything
```

The deriver walks the rendered page and React's fiber tree and recognises one
pattern: a `<ul>`/`<ol>` whose `<li>` rows are rendered by a component receiving
a record object (`id`, `_id`, `key` or `uuid`) that is also an element of an
array prop on an ancestor component — plus the controls around it. From a
TodoMVC it derives four tools from an empty list and seven once a row exists:

| Tool | Derived from |
| --- | --- |
| `list_<items>` | the array prop behind the list; read-only, returns every record with `visible` |
| `add_<item>` | the first text-like field outside the list with a React `onKeyDown`, or one in a form with `onSubmit` |
| one tool per page-level button | `button` / `[role=button]` outside the list with a React `onClick`; same-named buttons collapse into the first in DOM order |
| `set_filter` | the hash links (`a[href^="#"]`) outside the list, as an enum of their slugs |
| `set_<item>_<flag>` | the row's toggle checkbox and the record's first boolean field |
| `edit_<item>` | the row's double-click trigger and the app's own edit flow |
| `delete_<item>` | the row's remove button |

Every result carries a before/after diff, counts and the current snapshot:
`{ ok: true, action, diff: { added, removed, changed, truncated }, counts: { before, after }, filter, <items>, truncated, total }`.
Failures are typed and never thrown: `{ ok: false, error: { code, message } }`
with `code` one of `unavailable`, `not_found`, `ambiguous`, `invalid_args`,
`no_effect`, `unsupported`, `not_rendered` or `internal`, carrying the same
snapshot fields. Calls run one at a time, in arrival order. A row the current
filter hides is reached by switching the filter and restoring it afterwards
(`filterSwitched` says so).

| Option | Meaning | Default |
| --- | --- | --- |
| `registry` | registry to register through | required |
| `root` | element or document to derive from | the document |
| `prefix` | prepended to every derived tool name | none |
| `discover` | `lists`, or `controls` to skip the list and per-row tools and keep the entry, buttons and filters | `lists` |
| `mode` | `opt-out`, or `opt-in` to derive only what `data-webmcp="derive"` marks | `opt-out` |
| `maxResultItems` | cap on items in any list carried by a result; `truncated: true` marks a cut | 50 |
| `maxTools` | cap on the tools the engine holds; further controls are reported as `capped` | 64 |
| `onTool` | inspects each derived definition before registration: `false` skips it, a definition replaces it | none |

Its limits: it understands list-shaped pages (a TodoMVC works, a spreadsheet
does not), per-row tools appear only once a row is rendered, the names are
heuristic slugs, it reads React 19 fiber internals and may need updating with
React, and it exposes whatever text the page shows — every derived tool carries
`untrustedContentHint`, the list tool `readOnlyHint`, and button and delete
tools `consequentialHint`. Password-like fields (`type=password`, credential
autocompletes, names matching password/secret/token/otp/cvv/card/iban/ssn/pin)
are never driven or read. Mark subtrees `data-webmcp="ignore"` to keep them out:
the derived tools are released while the attribute is there and return when it
goes. Use it for a demo or a first pass, then replace the tools that matter with
authored ones.

### Marking the page

What the page marks, the deriver reads. The vocabulary is the same in React and
in the standalone bundle, it survives a server render, and it can follow page
state (`data-webmcp={busy ? "ignore" : undefined}`); every attribute of it is
watched, so a change re-scans in the next task and a new name or description
updates the descriptor in place, as one tool-set change.

| Attribute | On | Meaning |
| --- | --- | --- |
| `data-webmcp` | any element | `ignore` keeps the subtree out, `derive` brings it back; the nearest of the two wins |
| `data-webmcp-name` | a button, the entry field, a filter link | the tool's name, `prefix` still in front of it; a name that is not a tool name warns once and leaves the derived slug |
| `data-webmcp-item` | the `<ul>`/`<ol>` | the singular noun `list_*`, `add_*`, `set_*`, `edit_*` and `delete_*` are built from |
| `data-webmcp-description` | a button, the entry field, a filter link | replaces the generated description |
| `data-webmcp-consequential` | a button, a row's remove control | `true` or `false` for the tool's `consequentialHint` |
| `data-webmcp-sensitive` | a field | present: never read, never driven, never derived as the entry field |

`mode: "opt-in"` turns the default around: a control is a candidate only while
the nearest `data-webmcp` above it says `derive`, and an unmarked control is
neither derived nor reported in `tools()`. `mode: "opt-out"`, the default,
derives every eligible control and keeps `ignore` as the way out. In both modes
the controls of a `<form toolname>` are left alone: the browser's declarative
API publishes that form as a tool already.

A name the markup chose is the author's: it is not folded into an existing tool
whose slug differs from it only in its digits, and under `maxTools` a named
button takes a slot before the buttons the scan named itself.

Several engines on one page want disjoint `root`s (`subtree` in React) and a
`prefix` each. Roots that overlap derive the same control twice under the same
name, which the registry queues with one warning.

### The guard on a growing tool set

A page that renames its own controls, or renders a control per page number, used
to hand the deriver a new tool on every scan. Four rules bound the set:

- A control keeps the tool it first produced when its accessible name changes.
  Button tools are keyed by the element they came from, not by their label, so a
  button labelled "WebMCP on · 21 tools" keeps `webmcp_on_21_tools` when it
  becomes "· 22 tools", and the registry counts no tool-set change.
- A candidate whose slug differs from an existing button tool's slug only in its
  digit runs is skipped: with `page_1_of_5` derived, a "Page 2 of 5" button
  registers nothing. It takes over the existing tool when the element that tool
  came from is gone.
- `maxTools` (64 by default) bounds what the engine holds, and the slots go out
  in a fixed order whatever the scan found first: the list tool, the entry tool,
  `set_filter`, the per-row tools, then page-level buttons in document order — so
  a page of hundreds of buttons still gets the tools that make derived mode worth
  having. Candidates that find no slot are reported by `tools()` as
  `{ status: "released", reason: "capped" }` — the `maxTools` nearest the cut, so
  a page of hundreds of buttons does not put a line each in the report and in the
  status panel — and one warning is written to the console. A button holding a
  slot yields it when a list, an entry field or a per-row tool appears in a later
  scan, and is acquired again with the same descriptor once a slot frees.
- A button tool whose element is gone, and whose name no page-level button
  carries, is released with `reason: "gone"` after two consecutive scans — two,
  so that a re-render replacing the element in one commit costs nothing. The same
  button coming back registers the same descriptor again. `tools()` reports the
  newest `maxTools` of these released records and no more, so a page whose
  controls come and went forever (a toast per row, an "Undo delete of …" per
  deletion) grows neither the tool set nor the report. A list, an entry field or
  a set of filter links that unmounts is released the same way and on the same
  two scans, and the slots it gives back go to the candidates the cap had turned
  away — a tool that outlived its target would otherwise answer for something the
  page no longer renders.

### Cost

A scan is linear in the controls it walks and runs at most once per task,
however many mutations the page made in it. Measured on Chrome for Testing 153
(`--enable-features=WebMCP`) against synthetic pages, medians of five runs:

| Page | Boot scan |
| --- | --- |
| 20 controls | 6.4 ms |
| 100 controls | 7.3 ms |
| 500 controls | 8.8 ms |
| 2,000 controls | 12 ms |

Those runs predate the admission rules above, which keep a record per candidate
rather than per registered tool. What keeps the shape is that the scan looks its
candidates up by name and by digit-folded slug instead of searching them, and
reads the opt-out subtree for the candidates holding a slot. In jsdom over
React-rendered buttons at the default cap, medians of five: a boot scan of 2,000
buttons costs 41 ms against 42 ms for the same page before those rules, and a
later rescan 11 ms against 19 ms.

Reading the markup is what the vocabulary above adds to that walk: a second
`closest` per candidate, for the `form[toolname]` a declarative tool owns, and
the six attributes of every button, of every filter link and of the sample row's
remove control on every scan — which is how a marker or a name the page computes
from state lands in the next task without polling. Its own run over the same
jsdom page, medians of five (absolutes from one machine, so the pair is what to
read): a boot scan of 2,000 buttons costs 19 ms with the vocabulary against 12 ms
without it, and a later rescan 18 ms against 10 ms; over 500 buttons, 4.9 ms
against 3.2 ms and 4.2 ms against 2.6 ms.

Settling after boot is the other half of the bill: the client acknowledges every
registration, and every acknowledgement notifies the registry. A notification
re-examines only the claims on the names holding a slot — no DOM, because
nothing the registry reports can change what the page renders, and no candidate
the cap turned away, because it holds nothing to release. `registry.isClaimed`
walks the registry's live holders rather than an index of names, so that pass
costs `maxTools` walks of the holders whatever the page renders. Re-reading the
opt-out subtree there instead, a `closest()` walk per intent per notification,
measured 4.6 ms at 64 tools, 28 ms at 131 and about 428 ms at 506 (with
`maxTools` raised to 4,096) — against the 6.3 ms it takes to register 506 tools
on `document.modelContext` directly.

## Authored tools replace derived ones by name

The derived tools are a floor under the ones an application writes. A tool
registered in the same registry with `source: "app"` — which is what
`react-model-context`'s hooks and components use — takes the name: the registry
serves the authored descriptor, the derived tool is released
(`{ status: "released", reason: "overridden" }` in `tools()`), and it returns
when the authored one is released. The other derived tools stay. Names are
compared after prefixes, so a `prefix` on the deriver and a scope prefix around
the authored tool have to agree.

## Standalone bundle and bookmarklet

The same deriver as a classic script for a page you cannot edit. React is not
bundled: it reads the page's own React through react-dom's fiber and props
expandos. `bun run build` (or `bun run build:standalone` alone) writes
`dist/standalone.global.js`, a minified IIFE with no imports; the demo site
serves it as https://webmcp.withreact.com/auto.js.

```html
<script src="https://webmcp.withreact.com/auto.js" data-prefix="todo_"></script>
```

Options are data attributes on the script tag, read from
`document.currentScript` (absent when the code runs from DevTools, so every
option has a default):

| Attribute | Value | Default |
| --- | --- | --- |
| `data-prefix` | prepended to every tool name | none |
| `data-discover` | `lists`, or `controls` to skip the list and keep the controls around it | `lists` |
| `data-root` | CSS selector of the subtree to derive from, resolved once at injection time | the document |
| `data-hud` | `off` skips the status panel | on |
| `data-mode` | `opt-out`, or `opt-in` to derive only what `data-webmcp="derive"` marks; an unknown value warns | `opt-out` |

The bookmarklet is the same script loaded on demand:

```
javascript:void((d=>{const s=d.createElement('script');s.src='https://webmcp.withreact.com/auto.js?'+Date.now();d.head.append(s)})(document))
```

On load the script creates its own registry on `document.modelContext`, starts
the deriver once per page (a second injection is a no-op that counts itself) and
mounts a status panel in the bottom-right corner: a `<rmc-auto-hud>` host with a
shadow root and its own styles, showing the mode it is deriving in, the detected
client, the live tool count and one line per tool. Without `document.modelContext` the panel and a console
warning say that WebMCP is not enabled in this browser (Chrome 152+ with
`chrome://flags/#enable-webmcp-testing`, or an origin-trial token) and nothing is
registered. `window.__webmcpAuto` exposes
`{ alive, reinjections, version, tools(), stop(), registry }`; `stop()` removes
the panel, releases every derived tool and disposes the registry. The panel's
dismiss button removes it and leaves the tools registered.

The limits are those of auto mode above: the deriver recognises the keyed
list-of-records shape and the controls around it on pages rendered by react-dom
19, and nothing else; on a page without that shape it derives at most one click
tool per page-level React button, or nothing, and the panel lists whatever it
found. Those button tools are click-level, not intent-level: they say what the
control is called, not what pressing it means.

## License

MIT — see [LICENSE](LICENSE).
