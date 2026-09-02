# model-context

The framework-free core of WebMCP (`document.modelContext`) for the web: a tool
registry that owns every browser registration, the client facts it adapts to,
a change budget, an activity feed and a behavioural test double. No runtime
dependencies, ESM only, no React.

Everything else in this repository is built on it: the React bindings, the
agent panel and the auto deriver all acquire their tools from one registry, so
their calls land in one activity feed, **shared in the tab by every caller of
its tools**.

## Install

Nothing is published to npm yet. From a checkout of this repository:

```bash
bun install
bun run --filter model-context build
```

Then, in the consuming project:

```bash
bun link model-context           # after `bun link` inside packages/model-context
# or: bun pm pack, then install the tarball
```

## Quick start

```ts
import { createRegistry, defineSchema, type ArgsOf } from "model-context";

const registry = createRegistry();

const schema = defineSchema<{ cardId: string; column: string }>({
  type: "object",
  properties: { cardId: { type: "string" }, column: { type: "string" } },
  required: ["cardId", "column"],
});

const handle = registry.acquire({
  name: "move_card",
  description: "Move a card to another column.",
  inputSchema: schema,
  annotations: { readOnlyHint: false },
  execute: (args: ArgsOf<typeof schema>) => moveCard(args.cardId, args.column),
});

handle.status; // 'pending' -> 'registered'
handle.release(); // unregisters, drain-safe
```

`registry.activity.getSnapshot()` is the feed: one entry per call the registry
routed. `registry.budget` is what a ChatGPT-style host has observed.
`registry.support` reports whether a model context exists on this page.

## Lifecycle, in plain words

1. **Acquiring is not registering.** `acquire` computes a fingerprint of the
   agent-visible descriptor (name, title, description, schema, annotations,
   `exposedTo`) and decides what the browser sees. `execute` is looked up per
   call, so repointing it is free and never touches the browser.
2. **A same-tick remount costs nothing.** Release schedules the abort on a
   microtask; a re-acquire of the same name and fingerprint in that tick
   cancels it and repoints `execute`. One `registerTool`, zero aborts, zero
   `toolchange` events, and no unhandled `AbortError` (Chrome 151+ rejects the
   pending `registerTool` promise when its signal aborts; the registry
   swallows its own).
3. **Handing a name over is free.** A holder that releases and another that
   acquires the same descriptor in the same tick swap places without a browser
   call. A second live holder of one name waits with status `blocked` and
   registers when the first releases.
4. **Drain before abort (Chrome 152).** Chrome 149-152 reject a page-side
   `executeTool` caller with `UnknownError` when the tool unregisters before
   the result is delivered, even if `execute` already returned. So while a
   released registration still has calls in flight, nothing happens; when the
   last one settles, the abort runs in a macrotask. A tool that releases its
   own holder still answers. Tools released while that drain is pending abort
   in the same task as the drained one (waiting at most 2 s), so a scope that
   empties from inside its own execute costs the host one tool-set change, not
   two. Pass `cancelOnUnmount: true` to skip the drain and abort `ctx.signal`
   at once.
5. **Failures are data.** A throwing `execute` reaches the agent as an opaque
   `UnknownError` on Chrome and as the bare thrown message on the ChatGPT shim
   (observed 2026-08-27), so the wrapper returns
   `{ ok: false, error: { code, message } }` instead; invalid arguments return
   `INVALID_INPUT` with issues, a disabled sticky holder returns
   `SCOPE_INACTIVE`, a released tool returns `TOOL_RELEASED`. `onError` maps
   the thrown value.
6. **Sticky holders on ChatGPT.** The ChatGPT desktop client disables WebMCP
   for a page after 10 observed tool-set changes (or 64 KB of descriptors). A
   change is counted per agent turn whose tool set differs from the previous
   turn's, not per registration: 11 registrations between two turns cost one
   change and did not cut the page off (observed 2026-08-27). On that client
   `enabled: false` keeps the browser registration and answers
   `SCOPE_INACTIVE` instead of unregistering; set `sticky` to choose either
   behaviour anywhere.
7. **Change budget.** The registry counts one change per macrotask, however
   many registrations it contains, and warns in development at the 6th and
   10th change and above 64 KB. Read it from `registry.budget`, whose numbers
   and limits (`CHANGE_BUDGET`) a consumer can build its own guard on. The
   live host counts more coarsely (one change per agent turn, observed
   2026-08-27), so the registry's number is an upper bound on what the host
   has seen.
8. **Collisions and bad descriptors before the browser.** Two live holders of
   one name are detected in the registry, and a dev warning names both owners.
   Invalid names (`^[A-Za-z0-9_.-]{1,128}$`) and empty descriptions fail with
   status `error` without a browser call.
9. **No context yet is a state, not an error.** Holders acquired before a
   model context exists are `unsupported` and register when one appears; the
   support store polls every 500 ms up to 20 times (an extension shim is
   injected after load) and then settles on `unavailable`. Its snapshot is
   `unknown` until `start()` runs, so a server render and the hydration that
   follows agree.

## Clients

| | Chrome 150 | Chrome 151 | Chrome 152 | Chrome 153 | ChatGPT desktop shim |
| --- | --- | --- | --- | --- | --- |
| `registerTool` returns | `undefined`; throws synchronously on bad input | Promise; rejects `AbortError` when the signal aborts before the ack | Promise | Promise | Promise (acks in a macrotask) |
| `getTools()` returns | array | Promise | Promise; `inputSchema` is a JSON string | Promise | Promise; `inputSchema` is a JSON string, descriptors carry `origin` and `pageUrl` (observed 2026-08-27) |
| `execute(args, ctx)` | `ctx` undefined | `ctx` undefined | `ctx` undefined | `ctx.signal` is the client's signal | `ctx` is `{ requestUserInteraction }`, no `signal` (observed 2026-08-27) |
| Abort while a page-side call is pending | caller rejects `UnknownError` | same | same | caller resolves | caller resolves |
| `toolchange` | yes, async, one per change | yes | yes | yes | none; the host re-probes on its own |
| Limits | | | | | 10 tool-set changes (counted per agent turn, not per registration) or 64 KB of descriptors, then the page is cut off; calls are capped near 20 s, after which the model sees a timeout while `execute` runs on to completion (observed 2026-08-27) |

The registry passes `ctx.signal` through where the client provides one and a
never-aborting signal where it does not, and always adds `ctx.activityId`, the
id of this call's entry in `registry.activity`. Everything in this table was
observed on the real client; the fake in `model-context/testing` reproduces
each column.

## Testing with the fake

```ts
import { createFakeModelContext } from "model-context/testing";
import { createRegistry } from "model-context";

const fake = createFakeModelContext({ preset: "chrome152" }); // chrome150 | chrome152 | chrome153 | chatgpt | polyfill
const registry = createRegistry({ modelContext: fake.modelContext });

registry.acquire(moveCard);
await fake.settle();

expect(fake.calls.register).toHaveLength(1);
expect(fake.calls.abort).toHaveLength(0);
await expect(fake.executeTool("move_card", { cardId: "c1", column: "done" })).resolves.toMatchObject({ ok: true });
```

The `polyfill` preset is Chrome 152's row plus a marker under a well-known
symbol (`POLYFILL_MARKER`, an own non-enumerable property of the context):
`detectClient` reads that marker before the shape, so a context that emulates
Chrome and drives tools exactly as `chrome152` does still reports itself as
`polyfill`. It is what a page installs when it offers an in-page polyfill.

`fake.install()` puts the fake on `document.modelContext` for the duration of a
test and returns `uninstall`. The fake reproduces each client's `registerTool`
shape (sync throw, promise, macrotask ack), the Chrome 152 caller rejection on
abort, `toolchange` dispatch, ChatGPT's change budget and byte limit
(`fake.budget`, counted the way the live host counts, observed 2026-08-27: one
change per observation — `fake.observeTools()` or an agent-path
`fake.executeTool()` — whose tool set differs from the previous one, never per
registration), the shim's rejection with the original error on a throwing
`execute` (Chrome presets keep `UnknownError`), and `policy: 'deny'` for
Permissions-Policy blocks. `fake.log` is a readable timeline; `fake.calls`
holds every register, abort, execute and toolchange.

## Security stance

- **Annotations pass through untouched.** Set `readOnlyHint: true` on anything
  that only reads (the dev lint warns on `get_`/`list_`/`search_` names without
  it) and `readOnlyHint: false` on anything that writes: the ChatGPT Site tools
  popover counts "N read, M write" from explicit values only and leaves an
  unannotated tool out of both (observed 2026-08-27). Set
  `untrustedContentHint` on anything that returns user-authored text, and
  `consequentialHint` on destructive actions (echoed by Chrome 153+).
- **Withheld capabilities are a feature.** A tool that is not registered
  cannot be called; acquire the tools a screen can safely offer and no more,
  and release them when it goes away.
- **Results are data.** Nothing returned by a tool is executed; `undefined`
  becomes `null` (the ChatGPT shim reports it as the string `"null"`, observed
  2026-08-27); object schemas are registered with `additionalProperties: false`
  when you leave it out, and arguments are validated against the schema before
  `execute` runs (the browser validates nothing on the imperative path).
- **Descriptors are budgeted.** Names over 128 characters fail before the
  browser is called; descriptions over 500 (Chrome guidance) or 2,048
  characters (ChatGPT truncates), schemas over 16 KB and a tool set over 64 KB
  on the ChatGPT client are warned about in development, because that host
  enforces its limits silently.
- **The page is not a trust boundary.** In-page confirmation is page UI; the
  ChatGPT client asks the human before a write on its own (observed
  2026-08-27). Serve the page with `Permissions-Policy: tools=(self)`, and
  `allow="tools"` on an embedding iframe; a blocked registration is reported as
  `blocked` with a `NotAllowedError`, never thrown.

## License

MIT — see [LICENSE](LICENSE).
