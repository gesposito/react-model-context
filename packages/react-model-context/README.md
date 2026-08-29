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
| `react-model-context` | provider, hooks, `<Tool>`, `<ToolScope>`, `useSnapshotTool`, plus every export of `model-context` |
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
