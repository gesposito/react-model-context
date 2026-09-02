# react-model-context

WebMCP (`document.modelContext`) tools for React 19. A tool is registered when
the component that owns it mounts and unregistered when it unmounts, with the
timing details of real browsers handled for you: StrictMode double effects cost
one browser call, a same-commit route swap costs none, in-flight calls are
drained before a tool is unregistered (Chrome 152 would otherwise reject the
caller), and the ChatGPT desktop client's tool-set change budget is respected by
default.

Built on [`model-context`](../model-context), the framework-free core, which is
re-exported here. React 19 peer dependency, ESM only, `'use client'` on both
entry points.

## Install

Nothing is published to npm yet. From a checkout of this repository:

```bash
bun install
bun run build                    # builds every package into its dist/
cd packages/react-model-context && bun link
```

Then, in the consuming project:

```bash
bun link react-model-context     # or: bun pm pack here and install the tarball
```

Four entry points.

| Import | Contents |
| --- | --- |
| `react-model-context` | provider, hooks, `<Tool>`, `<ToolScope>`, `useSnapshotTool`, the collaboration layer, plus every export of `model-context` |
| `react-model-context/jsx` | the `toolname` attribute types for declarative forms and `useAgentSubmit` |
| `react-model-context/panel` | `<AgentPanel>`, `mountAgentPanel`, `useToolsView` and the catalog types |
| `react-model-context/auto` | `<AutoTools>`, plus the engine surface of [`model-context-auto`](../model-context-auto) |

## Quick start

```tsx
"use client";
import { useState } from "react";
import { defineSchema, useWebMCPTool } from "react-model-context";

const moveCardSchema = defineSchema<{ cardId: string; column: "todo" | "doing" | "done" }>({
  type: "object",
  properties: {
    cardId: { type: "string", description: "Id of the card to move" },
    column: { type: "string", enum: ["todo", "doing", "done"] },
  },
  required: ["cardId", "column"],
  additionalProperties: false,
});

export function Board() {
  const [cards, setCards] = useState(initialCards);

  const { status } = useWebMCPTool({
    name: "move_card",
    description: "Moves a card to another column of the board.",
    inputSchema: moveCardSchema,
    // args is typed from the schema: { cardId: string; column: "todo" | "doing" | "done" }
    execute: async ({ cardId, column }, ctx) => {
      setCards((previous) => previous.map((card) => (card.id === cardId ? { ...card, column } : card)));
      await ctx.commit(); // resolves after React has committed the update
      ctx.touched([cardId]); // lets the UI highlight what the agent changed
      return { ok: true, cardId, column };
    },
  });

  return <BoardView cards={cards} agentStatus={status} />;
}
```

`status` is `'unknown'` during server render and hydration, then one of
`'registered' | 'pending' | 'disabled' | 'blocked' | 'released' | 'unsupported' | 'error'`.
No provider is required: without one the hooks share a module-default registry
over `document.modelContext`. Wrap a tree in `<ModelContextProvider>` to share
one registry explicitly, to inject a `modelContext` in tests, or to turn dev
warnings off.

Everything a registry routes lands in `registry.activity`, one entry per call,
**shared in the tab by every caller of its tools**.

### More of the surface

- `useWebMCPTools(defs, options?)` registers a list, diffed by name: only tools
  whose descriptor changed are re-registered.
- `<Tool name="ping" description="Pings" execute={fn} />` is `useWebMCPTool` as
  a component; `<ToolScope prefix="board" enabled={selection.size > 0}>`
  prefixes every name below it (`board.ping`) and enables or disables them all.
- `useSnapshotTool(name, getSnapshot, options)` registers the read-only "what is
  on screen" tool, always annotated `readOnlyHint` and `untrustedContentHint`.
- `useModelContextSupport()` returns `{ status, client, supported, declarative }`.
- `useTouched()` reads the marker the last call published through `ctx.touched`.
- `useToolId()` and `unique: true` append a sanitised `useId()` suffix, so two
  instances of one component can both register.
- `useRegistry()` returns the registry in force; `getDefaultRegistry()` is the
  one used outside a provider.

## Lifecycle, in plain words

1. **Render is pure.** Rendering only computes the tool's full name and a
   fingerprint of the agent-visible descriptor (name, title, description,
   schema, annotations, `exposedTo`). Registration happens in a passive effect
   and `execute` is published to a ref on every commit, so the agent always
   calls your latest closure and a re-render never touches the browser.
2. **StrictMode costs nothing.** React 19 runs setup, cleanup, setup back to
   back. The cleanup schedules the abort on a microtask; the second setup, with
   the same name and fingerprint, cancels it. One `registerTool`, zero aborts,
   zero `toolchange` events and no unhandled `AbortError`.
3. **Unmount unregisters.** Conditional rendering, route changes,
   `<Activity mode="hidden">` and `enabled={false}` all release the tool. A
   sibling that mounts the same tool in the same commit takes the registration
   over without a browser call, because React runs every passive cleanup of a
   commit before any passive setup of it.
4. **Drain before abort (Chrome 152).** Chrome 149-152 reject a page-side
   `executeTool` caller with `UnknownError` when the tool unregisters before the
   result is delivered, even if `execute` already returned. So while a released
   registration still has calls in flight nothing happens; when the last one
   settles, the abort runs in a macrotask. A tool that unmounts its own owner
   and awaits `ctx.commit()` still answers. Pass `cancelOnUnmount: true` to skip
   the drain and abort `ctx.signal` at once.
5. **Failures are data.** A throwing `execute` reaches the agent as an opaque
   `UnknownError` on Chrome and as the bare thrown message on the ChatGPT shim,
   so the wrapper returns `{ ok: false, error: { code, message } }` instead;
   invalid arguments return `INVALID_INPUT` with issues, a disabled sticky scope
   returns `SCOPE_INACTIVE`, a released tool returns `TOOL_RELEASED`. `onError`
   maps the thrown value.
6. **Sticky scopes on ChatGPT.** That client disables WebMCP for a page after 10
   observed tool-set changes (or 64 KB of descriptors), so `enabled={false}`
   keeps the browser registration there and answers `SCOPE_INACTIVE` instead of
   unregistering. Set `sticky` on a tool or a scope to choose either behaviour
   anywhere.
7. **Collisions before the browser.** Two live components claiming one name are
   detected in the registry: the second reads `'blocked'` and a dev warning names
   both `owner`s; it registers when the first unmounts. Nothing throws.
8. **The provider owns `ctx.commit()`.** A call queues a resolver and schedules
   a state update on the provider, so the promise resolves after the React commit
   that contains the updates the tool queued just before it. Outside a provider
   it resolves after a macrotask.
9. **SSR and hydration.** Every hook is a no-op on the server and reads
   `'unknown'` during hydration; detection flips after the mount effect, with a
   500 ms x 20 poll only when no `modelContext` exists at mount (an extension
   shim is injected after load). No hydration mismatch.

## Declarative forms

Chrome registers a `<form toolname>` as a tool on its own: the agent fills the
fields and submits the form, and the page answers through
`event.respondWith(promise)`. The ChatGPT client does not read these attributes,
so a declarative form is progressive enhancement; expose the same action as an
imperative tool if it must exist there too.

```tsx
"use client";
import { useAgentSubmit } from "react-model-context/jsx"; // also adds the attribute types

export function TimerForm() {
  const onSubmit = useAgentSubmit(async (form) => {
    const minutes = Number(new FormData(form).get("minutes"));
    startTimer(minutes);
    return { ok: true, minutes };
  });
  return (
    <form toolname="start_timer" tooldescription="Starts the phase timer." onSubmit={onSubmit}>
      <input name="minutes" type="number" toolparamdescription="Minutes on the clock" />
      <button type="submit">Start</button>
    </form>
  );
}
```

- Importing `react-model-context/jsx` types `toolname`, `tooltitle`,
  `tooldescription` and `toolautosubmit` on `<form>` and `toolparamtitle` /
  `toolparamdescription` on `<input>`, `<select>` and `<textarea>`. Write
  `toolautosubmit=""` to let the agent press the button itself; leave it out to
  keep the final click with the human.
- `useAgentSubmit(handler, { onHumanSubmit?, onError? })` returns an `onSubmit`.
  For an agent submit (`nativeEvent.agentInvoked`) it calls `preventDefault()`,
  hands the agent a promise through `respondWith` before anything else, then
  runs `handler(form, event)` inside `startTransition` and resolves that promise
  with the handler's result (a thrown error becomes
  `{ ok: false, error: { code, message } }`). This order is the one that works
  in React 19: react-dom skips a function `action` once the event is prevented,
  and Chrome needs `respondWith` during dispatch. A human submit is not
  prevented, so a React `action` or a native submit proceeds, and
  `onHumanSubmit` runs for it.
- An agent submit opens an entry in the nearest registry's activity feed under
  the form's `toolname`, with the form fields as its arguments.
- `useModelContextSupport().declarative` reports whether the browser supports
  these forms (`SubmitEvent.prototype.respondWith`).

## Collaboration layer

The human and the agent work the same page. The registry already records every
call it routes, hooks or derived, in an activity feed (`registry.activity`):
what the agent called, with what, how it went, whether it is busy.
`<AgentProvider>` adds the human's side on top: `ctx.confirm` for a tool to
hand the person the final click, and the confirmation outcome, the invocation
id and the `ctx.touched()` ids linked onto each entry.

```tsx
"use client";
import { useState } from "react";
import {
  AgentProvider,
  ConfirmationHost,
  declined,
  useAgentActivity,
  useAgentPresence,
  useWebMCPTool,
} from "react-model-context";

export function App() {
  return (
    <AgentProvider>
      <Board />
      <ActivityDrawer />
      <ConfirmationHost />
    </AgentProvider>
  );
}

function Board() {
  const [notes, setNotes] = useState<Note[]>([]);

  useWebMCPTool({
    name: "board.clear_board",
    description: "Removes every note. Asks the human first.",
    annotations: { readOnlyHint: false, consequentialHint: true },
    execute: async (_args, ctx) => {
      const decision = await ctx.confirm({
        title: "Clear the board?",
        detail: `${notes.length} notes will be deleted.`,
      });
      if (!decision.confirmed) return declined(decision.reason); // { ok: false, error: { code: "DECLINED", reason } }
      setNotes([]);
      await ctx.commit();
      return { ok: true, removed: notes.length };
    },
  });

  return <BoardView notes={notes} />;
}

function ActivityDrawer() {
  const activity = useAgentActivity(); // every call, oldest first
  const presence = useAgentPresence(); // { status: "idle" | "working", tool, inFlight }
  return (
    <aside aria-busy={presence.status === "working"}>
      {activity.map((entry) => (
        <div key={entry.id}>
          {entry.tool}({entry.args}) → {entry.status} {entry.code ?? ""} {entry.durationMs ?? "…"} ms
          {entry.touched.length > 0 ? ` touched ${entry.touched.join(", ")}` : ""}
        </div>
      ))}
    </aside>
  );
}
```

- **`<AgentProvider>`** wraps the registry of the nearest `<ModelContextProvider>`
  or creates one (it takes the same `registry`, `modelContext`, `adapter`,
  `dev`, `warn` props). Browser registrations are unchanged: the wrapped view
  shares the one registration and the one feed, and the provider only links
  confirmations, invocation ids and touched ids onto it. `maxEntries` (100) and
  `maxArgsChars` (240) size the feed of a registry the provider creates
  (`createRegistry({ activity })` or `<ModelContextProvider activity>` size one
  you create); `confirmTimeoutMs` (15,000) is the confirmation wait.
- **`useAgentActivity()`** returns one entry per call the registry routed,
  whether `execute` ran or the registry answered on its own (`INVALID_INPUT`,
  `SCOPE_INACTIVE`, `TOOL_RELEASED`): `tool`, `args` (sorted-key JSON, cut
  short), `status` (`running | ok | error`), `code` (the failure's `error.code`,
  the thrown error's name, `DECLINED`), `message`, `startedAt` / `endedAt` /
  `durationMs`, the ids passed to `ctx.touched()` and how a confirmation was
  answered (`pending | confirmed | declined | timed_out | unhosted`). Entries
  are frozen and the array is replaced on change, so it is safe to memoise on.
  The feed is **shared in the tab by every caller of its tools**. Server render
  and hydration see an empty array. Without an `<AgentProvider>` it reads the
  nearest registry's feed (the `<ModelContextProvider>`'s, or the module default
  the hooks use), where `invocationId` stays `null` and `touched` empty;
  `useRegistryActivity(registry?)` and `useRegistryPresence(registry?)` name the
  registry to read.
- **`useAgentPresence()`** is `{ status: "working", tool, inFlight }` while a
  call is in flight and `{ status: "idle", tool: null, inFlight: 0 }` otherwise.
- **`ctx.confirm({ title, detail?, timeoutMs? })`** inside `execute` queues a
  request and resolves `{ confirmed: true }` or `{ confirmed: false, reason }`.
  `<ConfirmationHost>` shows the oldest open request in a native `<dialog>`
  (opened with `showModal()`, which needs no user activation) with the title,
  the detail, the asking tool's name, a reason field and Decline / Confirm
  buttons; Escape declines with whatever reason has been typed. Pass `render` to
  draw your own, or read the request anywhere with `useConfirmationRequest()`
  (`request.confirm()` / `request.decline(reason)`), which counts as a host on
  its own. When nothing is mounted to show the request, or the human does not
  answer within `timeoutMs` (default 15 s, under the ChatGPT client's ~20 s cap
  per call), it resolves `{ confirmed: false, reason: "awaiting_user_confirmation" }`
  so the tool returns `declined(reason)` instead of hanging. The human can
  answer the dialog while the agent holds the call: on the ChatGPT client an
  Approve at 14 s returned normally (observed 2026-08-27). Without an
  `<AgentProvider>` `ctx.confirm` always declines with that reason, and an open
  request is declined when the provider unmounts.
- **`declined(reason)`** builds the `{ ok: false, error: { code: "DECLINED",
  message, reason } }` result; the agent reads the human's reason and can try
  something else (ChatGPT relayed a `not yet` word for word: "The confirmation
  was declined with the reason: `not yet`", observed 2026-08-27).
- **The store and the registry view are framework-free.** `createConfirmationStore()`
  and `wrapRegistry(base, wrap)` live in `model-context` and are re-exported
  here, so a panel, a deriver or a plain caller can queue and answer the same
  requests; `AgentContext` exposes `{ activity, confirmations }` to a component
  that wants both stores directly.

In-page confirmation is page UI, not a platform trust boundary: the ChatGPT
client asks the human in chat before a write on its own, whether or not the
tool sets `consequentialHint` (observed 2026-08-27), so reserve `ctx.confirm`
for destructive tools to avoid two prompts for one action.

## Panel

```tsx
import { AgentPanel } from "react-model-context/panel";

<AgentProvider>
  <App />
  <AgentPanel />
</AgentProvider>;
```

"What the agent can see", packaged: the live tool count and the client line,
the tool-set change budget with its warn and limit ticks and a provenance
line (`mount · vote · selection ×2`), the tools grouped with their badges and
states (live, `not right now` with a reason, `never` for the capabilities the
page withholds), a console that runs any live tool through
`document.modelContext.executeTool` the way an agent does, and the agent's
presence and its last eight calls from the registry's activity feed: every
hook or derived call, with the confirmation outcomes an `<AgentProvider>`
links. Drop it into a React tree: it reads the nearest
`<ModelContextProvider>`'s registry (or the module default) and the nearest
`<AgentProvider>`'s pending confirmation when there is one. A pending
confirmation is shown as the outcome on its row; the dialog stays the page's
own.

**Without a client.** Where nothing answers on the page, the console offers
**Use the in-page polyfill**: it installs the testing fake's `polyfill`
preset on `document.modelContext`, which drives tools exactly as `chrome152`
does and carries the marker `detectClient` reads. The client line and the
head's short label then read `polyfill`, and the console offers the page's
own tools.

It renders into the **open shadow root** of a `<rmc-agent-panel>` host
appended to `document.body` through a portal, so React context reaches it
while the page's CSS does not and the panel's stays inside. Server render
emits nothing; the host is created in a mount effect, so hydration sees no
difference. From 1200px of viewport width it slides in from the right (or
left) edge; below, it is a bottom sheet that **peeks** for 2.5 s whenever the
live count changes, so the count story survives on a laptop. It is toggled by
a persistent **edge tab** (the eye with the live count, which pops on every
change even while the panel is collapsed), the **hotkey** (`⌘.` on Apple
platforms, `Ctrl+.` elsewhere), the collapse button in its head and, below
1200px, Escape. Opening by hotkey moves focus into the panel; closing returns
it. Transitions take 240 ms with an ease-out and are off under
`prefers-reduced-motion`.

| Prop | Default | Meaning |
| --- | --- | --- |
| `open` | | Controlled open state; pair with `onOpenChange`. |
| `defaultOpen` | open at ≥ 1200px, closed below | Initial state when uncontrolled, read once at mount. |
| `onOpenChange` | | Called with the requested state on every toggle. |
| `hotkey` | `"mod+."` | `mod` is Command on Apple platforms and Control elsewhere; `"ctrl+shift+a"` style, case-insensitive; `false` disables. A combo without Control/Command is ignored while typing in a field. |
| `placement` | `"right"` | `"right"` or `"left"`; a bottom sheet below 1200px regardless. |
| `title` | `"What the agent can see"` | Heading, tab label. |
| `catalog` | | What the page knows about its tools that the registry does not (below). |
| `theme` | | `--rmc-*` colour and font overrides (below). |
| `layout` | 372px, 0, 0, `min(72vh, 680px)` | `{ width, top, bottom, sheetHeight }`: the panel's width, its offsets from the viewport's top and bottom edges (a header, a footer), the sheet's height below 1200px; numbers are pixels. |
| `peekOnChange` | `2500` | Milliseconds the sheet stays visible after the live count changes below 1200px, once per change; `0` disables. |
| `showConsole` | `true` | The "Run a tool yourself" console. |
| `showActivity` | `true` | Presence and recent calls, from the registry's activity feed. |
| `zIndex` | `2147483000` | Stacking of the host layer. |
| `registry` | nearest provider's | A registry to read instead. |
| `describeResult` | | `(tool, result) => string \| undefined`: the console's result line in the page's own words (`2 items added`); `undefined` leaves the JSON summary. |

**Catalog.** Without one, every tool lists under `tools` with the badges the
browser reports (`read-only` from `readOnlyHint`, `consequential` from
`consequentialHint` where the client echoes it). With one:

```ts
const catalog: PanelCatalog = {
  groups: [
    { key: "core", title: "core" },
    { key: "vote", title: "phase · vote", hint: "vote phase" }, // the reason shown while none of its tools is live
  ],
  entries: [
    { name: "board.snapshot", group: "core", badges: ["read-only"], sample: {} },
    { name: "board.clear", group: "core", badges: ["asks-you", "destructive"], sample: {} },
    { name: "vote.cast", group: "vote", sample: { id: "n5", delta: 1 } },
    { name: "vote.tally", group: "vote", badges: ["read-only"], note: "after collecting" }, // per-tool reason
    { name: "selection.move", group: "selection", tag: "3 notes" }, // a chip ahead of the badges, for state the page knows
  ],
  withheld: [{ name: "board.decide", why: "deciding stays human" }],
  ungroupedTitle: "not in the catalog", // heading for tools the catalog does not name (default: this, or `tools` without entries)
  withheldNote: undefined, // a line under that heading in place of the withheld list, e.g. for derived tools
};
```

Groups render in order, each with its live count (or `appeared 12 s ago`
while it is new); a group key an entry names but `groups` does not declare
becomes a group titled after the key, and an entry without one joins the
ungrouped tools. A group none of whose tools is on folds into `not right
now`, each tool with its `note`, the group's `hint` or its registry status as
the reason. A tool whose `enabled` switch is off is off even where the
browser still lists it (a sticky scope on the ChatGPT client): out of its
group's count, out of the console, `scope off` as the fallback reason.
Badges are `read-only`, `asks-you`, `destructive`, `form`; `sample` seeds the
console (otherwise the schema's required properties, each as an empty
string). `withheld` lists what the page never registers under `never`;
`withheldNote` replaces that list with a sentence (derived mode: "nothing is
withheld: the deriver registers whatever it can click").

**Theme and layout.** Defaults look right on a neutral page in light and
dark (`prefers-color-scheme` inside the shadow root). Every value of either
becomes a custom property on the host, so it may reference the page's own
variables:

```tsx
<AgentPanel
  theme={{
    bg: "var(--bench)", surface: "var(--paper)", ink: "var(--ink)", muted: "var(--muted)", line: "var(--line)",
    accent: "var(--accent)", agent: "var(--agent)", danger: "var(--decline)",
    font: "var(--font-body-stack)", mono: "var(--font-mono-stack)", radius: "6px",
  }}
  layout={{ top: 64 }} // below a 64px header
/>
```

| Key | Property | Role |
| --- | --- | --- |
| `bg` `surface` `ink` `muted` `line` | `--rmc-bg` `--rmc-surface` `--rmc-ink` `--rmc-muted` `--rmc-line` | panel background, rows and fields, text, secondary text, hairlines |
| `accent` `agent` `danger` | `--rmc-accent` `--rmc-agent` `--rmc-danger` | budget segments and ok results; the agent (title icon, tab badge, running row); destructive badge, errors, the limit tick |
| `font` `mono` `radius` | `--rmc-font` `--rmc-mono` `--rmc-radius` | body and code faces, corner radius of rows and fields |
| `bg2` `ink2` `line2` `accentInk` `agentInk` `agentTint` `info` `infoTint` `dangerTint` `fontDisplay` `shadow` | `--rmc-bg-2` `--rmc-ink-2` `--rmc-line-2` `--rmc-accent-ink` `--rmc-agent-ink` `--rmc-agent-tint` `--rmc-info` `--rmc-info-tint` `--rmc-danger-tint` `--rmc-font-display` `--rmc-shadow` | secondary tones, derived from the ones above by default (`color-mix`); `info` is the "new tool" and form colour, `fontDisplay` the heading face |
| `layout.width` `layout.top` `layout.bottom` `layout.sheetHeight` | `--rmc-width` `--rmc-top` `--rmc-bottom` `--rmc-sheet-height` | the panel's box: 372px, 0, 0, `min(72vh, 680px)` |

The host carries `data-state="open" | "closed" | "peek"` and
`data-placement="right" | "left" | "sheet"` for tests and scripts;
everything else is inside `document.querySelector("rmc-agent-panel").shadowRoot`,
under `rmc-` prefixed classes. **`useToolsView(registry?)`** is the view
model behind it: `{ tools, liveCount, changedAt }`, each tool with `name`,
`description`, `status` (the registry's, or `registered` for a tool only the
browser lists), `readOnly`, `consequential`, `enabled` (the registry's
switch; a sticky tool is listed while it is off), `source` (`app`, `auto`,
`browser`), `firstSeenAt`, `live` and the browser's descriptor as `raw`, in
first-sighting order. `describeClient(registry.client)` gives the client line
(`{ line1, line2, short }`) for a status pill of your own, and
`executeRegisteredTool(context, tool, input)` is the console's call path (a
JSON string payload where the descriptor is Chromium's, an object for the
shim, never retried with the other shape).

**Without a React tree.** A page that has react and react-dom on it but
renders no component of its own mounts the panel from a script:

```ts
import { mountAgentPanel } from "react-model-context/panel";

const panel = mountAgentPanel(document.body, { registry, defaultOpen: true });
panel.update({ registry, placement: "left" }); // re-renders with new options
panel.unmount(); // takes the panel and its host off the page
```

`mountAgentPanel(host, options)` takes an element or a selector for one, and
the props above plus `registry`.

## Auto mode

```tsx
import { AutoTools } from "react-model-context/auto";

<AutoTools hud>
  <App />
</AutoTools>;
```

One import and one wrapper, no other app code. `<AutoTools>` renders its
children unchanged (a fragment, no wrapper element), then starts the deriver of
[`model-context-auto`](../model-context-auto) in a mount effect: it walks the
rendered page and the React fiber tree and registers `list_<items>` from an
array rendered as a list, `add_<item>` from the entry field, `set_filter` from
the filter links, `set_<item>_<flag>` from a boolean field, `edit_<item>` and
`delete_<item>` from the row's affordances, and one tool per page-level button.
It costs one browser call per tool under StrictMode and hands a name back to any
hook that claims it. Server rendering emits the children and nothing else; the
deriver and the panel start in effects.

| Prop | Meaning | Default |
| --- | --- | --- |
| `children` | rendered unchanged | none (renders nothing) |
| `subtree` | wrap the children in a `<div style="display:contents" data-rmc-auto-scope>` and derive from that element only; takes precedence over `root` | off |
| `hud` | mount the status panel of the standalone bundle for the lifetime of the component; without a model context it says WebMCP is off and switches to the tool list once one appears | off |
| `root` | element to derive from | the document |
| `prefix` | prepended to every derived tool name | none |
| `discover` | `lists`, or `controls` to skip the list and per-row tools and keep the controls around them | `lists` |
| `mode` | `opt-out`, or `opt-in` to derive only what `data-webmcp="derive"` marks | `opt-out` |
| `maxResultItems` | cap on items in any list carried by a result; `truncated: true` marks a cut | 50 |
| `maxTools` | cap on the tools the deriver holds; further controls are reported as `capped` | 64 |
| `onTool` | inspects each derived definition: `false` skips it, a definition replaces it | none |
| `registry` | registry to register through | the nearest `<ModelContextProvider>`'s, or the module default the hooks use |

A change of `root`, `prefix`, `discover`, `mode`, `maxResultItems` or `maxTools`
restarts the deriver; `onTool` is read live, so a new callback identity on every
render costs nothing.

Its limits are the deriver's: it understands list-shaped pages (a TodoMVC works,
a spreadsheet does not), per-row tools appear only once a row is rendered, the
names are heuristic slugs, it reads React 19 fiber internals and may need
updating with React, and it exposes whatever text the page shows — every derived
tool carries `untrustedContentHint`. Mark subtrees `data-webmcp="ignore"` to
keep them out; the derived tools disappear and return live. A tool set that
would otherwise grow without bound is held in check by four rules — a control
keeps the tool it first produced when its label changes, a name that differs
from an existing one only in its digits registers nothing, `maxTools` caps the
set, and a button whose control has been gone for two scans is released — all of
them documented in
[`model-context-auto`](../model-context-auto#the-guard-on-a-growing-tool-set).
Use it for a demo or a first pass, then replace the tools that matter with
`useWebMCPTool`. `<AgentPanel>` (above) lists every derived call without an
`<AgentProvider>`: the registry records its own activity feed.

### Marking the page

What the page marks, the deriver reads. The vocabulary is plain markup, so it is
the same here and in the standalone bundle, it survives a server render, and it
can follow state (`data-webmcp={busy ? "ignore" : undefined}`); every attribute
of it is watched, so a change re-scans in the next task and a new name or
description updates the descriptor in place, as one tool-set change.

| Attribute | On | Meaning |
| --- | --- | --- |
| `data-webmcp` | any element | `ignore` keeps the subtree out, `derive` brings it back; the nearest of the two wins |
| `data-webmcp-name` | a button, the entry field, a filter link | the tool's name, `prefix` still in front of it; a name that is not a tool name warns once and leaves the derived slug |
| `data-webmcp-item` | the `<ul>`/`<ol>` | the singular noun `list_*`, `add_*`, `set_*`, `edit_*` and `delete_*` are built from |
| `data-webmcp-description` | a button, the entry field, a filter link | replaces the generated description |
| `data-webmcp-consequential` | a button, a row's remove control | `true` or `false` for the tool's `consequentialHint` |
| `data-webmcp-sensitive` | a field | present: never read, never driven, never derived as the entry field |

`mode="opt-in"` turns the default around: a control is a candidate only while
the nearest `data-webmcp` above it says `derive`, and an unmarked control is
neither derived nor reported. `mode="opt-out"`, the default, derives every
eligible control and keeps `ignore` as the way out. In both modes the controls
of a `<form toolname>` are left alone: the browser's declarative API publishes
that form as a tool already.

`<AutoScope>` is the marker as a component, for a subtree that would rather not
carry an attribute: given exactly one of `derive` and `ignore` it renders a
`<div style="display:contents">` with `data-webmcp="derive"` or
`data-webmcp="ignore"`, on the server as well, and flipping the prop moves the
marker without remounting the children.

```tsx
import { AutoScope, AutoTools } from "react-model-context/auto";

<AutoTools mode="opt-in">
  <App />
  <AutoScope derive>
    <Toolbar /> {/* only these controls are derived */}
  </AutoScope>
</AutoTools>;
```

Several `<AutoTools>` on one page want disjoint `subtree`s and a `prefix` each.
Roots that overlap derive the same control twice under the same name, which the
registry queues with one warning.

### Authored tools replace derived ones by name

The derived tools are a floor under the ones you write. A `useWebMCPTool` (or
`<Tool>`) whose name matches a derived tool, in the same registry, takes the
name: the registry serves the authored descriptor, the derived tool is released
(`status: "released", reason: "overridden"` in `controller.tools()`), and it
returns when the authored one unmounts. The other derived tools stay. Names are
compared after prefixes, so a `<ToolScope prefix>` around the hook and a
`prefix` on `<AutoTools>` have to agree.

```tsx
import { defineSchema, useWebMCPTool } from "react-model-context";
import { AutoTools } from "react-model-context/auto";

const addTodoSchema = defineSchema<{ title: string }>({
  type: "object",
  properties: { title: { type: "string" } },
  required: ["title"],
  additionalProperties: false,
});

// Claims the name auto mode derives for the entry field, with a description
// and a result shape the derived tool cannot know.
function AddTodoTool({ onAdd }: { onAdd: (title: string) => void }) {
  useWebMCPTool({
    name: "add_todo",
    description: "Adds a todo. A title that already exists is rejected.",
    inputSchema: addTodoSchema,
    execute: ({ title }) => {
      onAdd(title);
      return { ok: true, title };
    },
  });
  return null;
}

<AutoTools>
  <App /> {/* derives add_todo, list_todos, set_todo_completed, ... */}
  <AddTodoTool onAdd={addTodo} /> {/* add_todo is this one; the rest stay derived */}
</AutoTools>;
```

### Standalone bundle and bookmarklet

The same deriver runs as a classic script on a page you cannot edit: a
`<script src=".../auto.js">` tag or a bookmarklet, with `data-prefix`,
`data-discover`, `data-root`, `data-hud` and `data-mode` attributes,
`window.__webmcpAuto` and the same status panel. It needs no React on the page's import path and is
built and documented in
[`model-context-auto`](../model-context-auto#standalone-bundle-and-bookmarklet).
Both need `document.modelContext`: Chrome 152+ with
`chrome://flags/#enable-webmcp-testing`, or an origin-trial token.

## Testing

Tests render against the fake in `model-context/testing`, which reproduces four
real clients (`chrome150`, `chrome152`, `chrome153`, `chatgpt`):

```tsx
const fake = createFakeModelContext({ preset: "chrome152" });
render(
  <ModelContextProvider modelContext={fake.modelContext}>
    <Board />
  </ModelContextProvider>,
);
await act(async () => fake.settle());
expect(fake.calls.register).toHaveLength(1);
await expect(fake.executeTool("move_card", { cardId: "c1", column: "done" })).resolves.toMatchObject({ ok: true });
```

`test/hooks-timing.test.tsx` pins the react-dom behaviour the hooks rely on
(passive-effect timing per lane, the same-commit swap order, the StrictMode
sequence, the `useId` format and when `getServerSnapshot` is read), so a React
upgrade that changes any of it fails loudly.

## License

MIT — see [LICENSE](LICENSE).
