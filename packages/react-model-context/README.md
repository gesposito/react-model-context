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

Two entry points; `./panel` and `./auto` arrive with later changes.

| Import | Contents |
| --- | --- |
| `react-model-context` | provider, hooks, `<Tool>`, `<ToolScope>`, `useSnapshotTool`, the collaboration layer, plus every export of `model-context` |
| `react-model-context/jsx` | the `toolname` attribute types for declarative forms and `useAgentSubmit` |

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
