## Context

See proposal.md - Why. The prototype's panel component (1,027 lines) plus its view, budget, hotkey, media, format and styles modules are the source; the prototype's board panel configuration shows how a product maps tokens and builds a catalog. The panel reads three stores: the registry (snapshot, budget, client, support), the browser's `getTools()` (the only source of truth for what is live, refreshed on `toolchange` where Chrome fires it), and the registry's activity feed (owned by the core, so derived calls appear without a provider).

## Goals / Non-Goals

**Goals:**
- Same panel for every product with a catalog module per product and tokens mapped to the product's CSS variables.
- Correct on both clients: Chrome unregisters scoped tools, the shim keeps them listed while off.
- No layout dependency on the host page beyond `--rmc-top`/`--rmc-bottom`.

**Non-Goals:**
- Reading the DOM of the page (the panel knows tools, not UI).
- A design system; the styles stay in one template string inside the shadow root.

## Decisions

- **Portal into an open shadow root** (`createPortal` into a container under `host.attachShadow({ mode: "open" })`) rather than an iframe: React context (registry, agent stores) reaches the panel, tests can query `shadowRoot`, and the page's CSS cannot leak in. Alternative: closed shadow root - rejected, tests and product QA drivers need to read it.
- **View model in `useToolsView`**: merge `getTools()` (debounced 20 ms after registry notifications, support changes and `toolchange`) with `registry.getSnapshot()`; the browser list decides `live`, the registry decides `status`, `enabled`, `source`. First-sighting order is kept in a ref map pruned when a tool leaves.
- **Budget attribution in `useChangeBudget`**: diff the snapshot's in-tool-set names on every notification, read `registry.budget` 30 ms later and once a second as a backstop (the registry coalesces per macrotask and does not notify on the count alone); the cause is the single catalog group touched, `mount` for the first change, `tools` otherwise.
- **Hotkey parsing** in `hotkey.ts` (`parseHotkey`, `matchesHotkey`, `formatHotkey`, `isApplePlatform` via `userAgentData.platform` then `navigator.platform`, `isTypingTarget`).
- **Media and clock** via `useSyncExternalStore` (`NARROW_QUERY = "(max-width: 1199px)"`, a tall query for the console's default open state, one shared ticker per period); server and jsdom without `matchMedia` agree on `false`.
- **Pointer events**: `pointer-events: none` on the closed box and the sheet, `auto` on the edge tab; `data-state` drives it in the stylesheet (the fix from the prototype's review).
- **Peek**: keyed on `view.changedAt`; a ref remembers the last peeked stamp so resize, `peekOnChange` and re-renders do not replay; cancelled when a confirmation is pending or was answered since the change.
- **Console execution** through `executeRegisteredTool(context, descriptor, input)`: JSON string when the descriptor is Chromium's (`window` in the descriptor and a string schema), object for the shim; no retry.
- **`mountAgentPanel`** in the same subpath: `createRoot(container).render(<AgentPanel {...options} />)` on a container the caller does not see; `update` re-renders with new options, `unmount` unmounts the root. It needs react and react-dom on the page (peer deps), which is why the standalone auto bundle keeps the HUD instead. Alternative considered: a React-free panel - rejected for the deadline; the vanilla mount covers TodoMVC-style pages that already ship React.
- **Persisted open state** is deferred: `defaultOpen` and the product's own `localStorage` cover it in one line.

### Exports

| Export | Kind | Subpath |
| --- | --- | --- |
| `AgentPanel` | component | `react-model-context/panel` |
| `AgentPanelProps` | `{ open?, defaultOpen?, onOpenChange?, hotkey?, placement?, title?, catalog?, theme?, layout?, peekOnChange?, showConsole?, showActivity?, zIndex?, registry?, describeResult? }` | `react-model-context/panel` |
| `PanelCatalog`, `PanelCatalogGroup`, `PanelCatalogEntry`, `PanelWithheld`, `PanelBadge` | types | `react-model-context/panel` |
| `PanelTheme`, `PanelLayout` | types | `react-model-context/panel` |
| `mountAgentPanel(host, options)` | function → `{ update(options), unmount() }` | `react-model-context/panel` |
| `useToolsView(registry?)` | hook → `ToolsView` | `react-model-context/panel` |
| `ToolsView`, `ToolView`, `ToolViewSource` | types | `react-model-context/panel` |
| `describeClient(client)` | function → `ClientDescription` | `react-model-context/panel` |
| `executeRegisteredTool(context, tool, input)` | function | `react-model-context/panel` |
| `HOST_TAG` (`"rmc-agent-panel"`) | constant | `react-model-context/panel` |

Internal modules: `panel.tsx`, `view.ts`, `budget.ts`, `hotkey.ts`, `use-media.ts`, `format.ts`, `styles.ts`, `mount.tsx`.

## Risks / Trade-offs

- [`color-mix` and `:host` custom properties unsupported in an old browser] → the demo targets Chrome 152+; defaults are plain hex before the derived tones.
- [Chrome 152 does not echo `consequentialHint`] → the badge comes from the catalog where it matters; the view reports `consequential: false` honestly.
- [The 20 ms and 30 ms debounces make tests timing-sensitive] → tests use the fake's `settle()` and fake timers where the delay is the subject.
- [Products with their own bottom strip collide with the sheet] → `layout.bottom` per product (the board passes 66/204 px).

## Migration Plan

Greenfield. Products mount `<AgentPanel catalog theme layout describeResult />` inside their providers; TodoMVC-style pages call `mountAgentPanel`.

## Deviations

- 2026-08-29 — **The provenance line names a group by its title, not by its key.** The budget requirement illustrates the line as `mount · vote · selection ×2`, which reads as group keys, while its scenario pins `mount · phase · vote` for the vote group, whose title is `phase · vote`. `indexCatalog().groupOf` returns the title, which satisfies the scenario and matches the heading the panel already shows for that group; a group an entry names but the catalog does not declare is titled after its key, so both readings agree there.
