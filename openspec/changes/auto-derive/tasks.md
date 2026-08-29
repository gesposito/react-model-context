Estimate: 14 h

## 1. Package scaffold

- [x] 1.1 Create `packages/model-context-auto` (package.json with workspace dep on `model-context`, tsup config, vitest + jsdom config, `build:standalone` script) and verify `bun run build` produces `dist/index.js`, `dist/index.d.ts` and `dist/standalone.global.js` (test/build.test.ts reads the files and checks the IIFE has no `import`)
- [x] 1.2 Add the `./auto` subpath to `packages/react-model-context` (exports map, tsup entry, workspace dep on `model-context-auto`) and verify `bun run typecheck` passes across the workspace

## 2. DOM and React internals helpers

- [x] 2.1 Port `dom.ts` (`nameOf`, `isSensitive`, `isIgnored`, `isShown`, `slug`, `singular`, `setValue`, `pressKey`, `doubleClick`, `until`) and verify test/dom.test.ts covers accessible names (aria-label, labelledby, label[for], text, placeholder), sensitivity and the native value setter
- [x] 2.2 Port `react-internals.ts` (`fiberOf`, `propsOf`, `currentFiber`, `ownerOf`, `collectionOf`, `recordOf`, `renderingComponentOf`) and verify test/react-internals.test.tsx finds the collection through a real React 19 render and through hand-made expandos

## 3. Engine

- [x] 3.1 Port scanning and the page model (list, entry, bulk, buttons, filters) and verify test/engine.test.tsx "four tools from an empty list, seven once a row exists" with stable descriptors
- [x] 3.2 Port snapshot, diff, counts, `maxResultItems` and the typed failures and verify test/engine.test.tsx covers the result shape, the cap and every `AutoErrorCode`
- [x] 3.3 Port the intents (list, add, button, filter, set, edit, delete) with targeting, filter switching and restore, bulk set and serialised execution, and verify test/engine.test.tsx runs the canonical scenario, the hidden-row edit, ambiguous/not_found/unsupported and two concurrent adds
- [x] 3.4 Port opt-out, claims (`isClaimed`, overridden/returns), prefix, `onTool`, `discover: "controls"` and lifecycle (`stop()` drain, `rescan()`, observer coalescing) and verify test/engine.test.tsx and test/engine-lifecycle.test.tsx
- [x] 3.5 Implement the growth guard (element-keyed button intents, digit-normalised slug skip, `maxTools` with one warning and `capped`, two-scan `gone` release) and verify test/engine-guard.test.tsx reproduces the live-count toggle (one tool, zero budget changes), the page_1/page_2 case, the cap and the dialog button returning unchanged
- [x] 3.6 Verify client parity in test/engine-presets.test.tsx (chrome152, chrome153, chatgpt presets register the same sorted names)

## 4. React wrapper

- [x] 4.1 Port `<AutoTools>` (children unchanged, `subtree`, `root`, `prefix`, `discover`, `maxResultItems`, `onTool` read live, `registry` resolution) and verify test/auto-tools.test.tsx covers no-wrapper render, subtree precedence over root, prop restarts and the server render emitting children only
- [x] 4.2 Verify overrides and sharing in test/auto-tools.test.tsx: a `useWebMCPTool` of the same name wins and hands back on unmount, the default registry is shared without a provider, StrictMode counts one registration per tool, and a derived call lands in the registry's activity feed

## 5. HUD and standalone

- [x] 5.1 Port `hud.ts` (`mountHud`, `mountHudFor`, `HUD_TAG`, `UNSUPPORTED_MESSAGE`, body wait, microtask updates, dismiss) and verify test/hud.test.ts covers the client label, the count line, per-tool lines, dismiss keeping tools and a throwing render not breaking notifications
- [x] 5.2 Port `standalone.ts` (options from `currentScript`, boot, `window.__webmcpAuto` v2, re-injection, `stop()`, unsupported path) and verify test/standalone.test.ts covers every scenario of the `auto-standalone` spec, including the bookmarklet appending a script element
- [ ] 5.3 Add the `hud` prop to `<AutoTools>` and verify test/auto-tools.test.tsx covers one panel under StrictMode, the unsupported→list switch and the refused-panel warning

## 6. Docs

- [ ] 6.1 Write the README sections "Auto mode", "Authored tools replace derived ones by name" and "Standalone bundle and bookmarklet" for `model-context-auto` and `react-model-context/auto` (props tables, limits, the guard's rules, the flag name `chrome://flags/#enable-webmcp-testing`) and verify test/readme.test.ts finds the bookmarklet and the props table rows
