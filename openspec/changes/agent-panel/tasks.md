Estimate: 11 h

## 1. Subpath scaffold

- [x] 1.1 Add `src/panel/` with `index.ts`, the tsup entry and the `./panel` export in `packages/react-model-context` and verify `bun run build` emits `dist/panel/index.js` and `.d.ts` (test/panel-build.test.ts imports the built entry)

## 2. View model and helpers

- [x] 2.1 Port `view.ts` (`useToolsView`, `executeRegisteredTool`, `describeClient`, `useClientKind`) and verify test/panel-view.test.tsx covers first-sighting order, disabled and sticky-off tools, `changedAt`, the string-vs-object payload and the no-retry rule
- [x] 2.2 Port `budget.ts` (`useChangeBudget`, `summarizeCauses`), `hotkey.ts`, `use-media.ts`, `format.ts` and verify test/panel-helpers.test.ts covers provenance attribution, hotkey parsing/matching/formatting per platform, `isTypingTarget`, media fallback without `matchMedia` and the formatters

## 3. The panel

- [ ] 3.1 Port `styles.ts` and the host/portal mount (`HOST_TAG`, open shadow root, StrictMode single host, server render empty, `data-state`/`data-placement`) and verify test/panel.test.tsx "mounts one host", "leaves exactly one host under StrictMode", "renders nothing on the server"
- [ ] 3.2 Port open state (default by width, `defaultOpen`, controlled `open`, edge tab, collapse, `onOpenChange`), the hotkey with focus in/back and the Escape rule, and verify test/panel.test.tsx covers each scenario of the `agent-panel` spec's Open state and Hotkey requirements
- [ ] 3.3 Port the bottom sheet, the peek (once per `changedAt`, cancelled by a dialog) and the closed-box pointer-events rule, and verify test/panel.test.tsx "peeks below 1200px … not again for the same change" and "closed, the panel's box takes no pointer events"
- [ ] 3.4 Port the head, client line, budget meter with provenance, tool rows with states and reasons, the sticky-off rule and group folding, and verify test/panel.test.tsx covers provenance, sticky-off under `not right now`, and folding on the chatgpt preset
- [ ] 3.5 Port the console (`showConsole`, samples, `executeRegisteredTool`, `describeResult`, polyfill offer) and verify test/panel.test.tsx "runs a live tool from the console", "offers the in-page polyfill" and the describeResult line
- [ ] 3.6 Port activity and presence (`showActivity`, last eight, confirmation outcome under a provider only) and verify test/panel.test.tsx "lists the registry's calls … without an AgentProvider, and with one", "lists a call to a derived tool", "shows a confirmation on an entry only under an AgentProvider"
- [ ] 3.7 Port theme and layout tokens, `placement`, `title`, `zIndex`, `registry`, reduced motion, and verify test/panel.test.tsx "sets the theme as custom properties on the host and honours placement, title, zIndex and showConsole"

## 4. Catalog

- [ ] 4.1 Port `indexCatalog` (groups in order, undeclared keys, ungrouped, badges from annotations, note > hint > status, withheld, `withheldNote`, `ungroupedTitle`, tags) and verify test/panel-catalog.test.tsx covers every scenario of the `panel-catalog` spec

## 5. Vanilla mount

- [ ] 5.1 Add `mount.tsx` with `mountAgentPanel(host, options)` (`createRoot`, `update`, `unmount`, selector or element host) and verify test/panel-mount.test.tsx mounts from a script, updates `defaultOpen`, and unmounts cleanly

## 6. Docs

- [ ] 6.1 Write the README "Panel" section (props table, catalog example, theme/layout tables, `data-state`/`data-placement`, `useToolsView`, `mountAgentPanel`) and verify test/readme.test.ts finds the props table rows and the catalog example
