Estimate: 5 h

## 1. Vocabulary and eligibility

- [x] 1.1 Add `MARKUP_ATTRIBUTES`, `markerOf`, `overridesOf` and the mode-aware `eligible(element, mode)` to `dom.ts`; make `isIgnored` and `isSensitive` follow them (nearest marker wins, `form[toolname]` excluded, `data-webmcp-sensitive` unioned); verify `test/dom.test.ts` "Opt-out with data-webmcp=ignore: Derive inside an ignored subtree", "Controls of a declarative tool form are left to the browser" and "Markup overrides annotations and sensitivity: A sensitive note field".
- [x] 1.2 Thread `mode` through `StartAutoToolsOptions` and every eligibility call in `engine.ts` (candidates, `ignoredNow`, pre-action checks); verify `test/engine-opt-in.test.tsx` "Opt-in mode derives only marked controls" (all three scenarios) and that the full existing suite stays green in opt-out mode.

## 2. Overrides

- [x] 2.1 Apply `data-webmcp-name`, `data-webmcp-item` and `data-webmcp-description` in `learn` with pattern validation and the one-per-element warning; mark named intents `explicit` so digit folding skips them and admission ranks them before unnamed buttons; verify `test/engine-markup.test.tsx` "Markup names and describes a derived tool" (all four scenarios).
- [x] 2.2 Apply `data-webmcp-consequential` to the annotations; verify `test/engine-markup.test.tsx` "Markup overrides annotations and sensitivity: A harmless button".
- [x] 2.3 Widen the observer's `attributeFilter` to `MARKUP_ATTRIBUTES` and update descriptors in place through `handle.update` (name change = release + acquire in one reconcile); verify `test/engine-markup.test.tsx` "Markup changes are live: Description edited in place" including the one-change assertion.

## 3. Surfaces

- [ ] 3.1 `standalone.ts` reads `data-mode` with the warning fallback and `hud.ts` prints the mode; verify `test/standalone.test.ts` "Options from the script tag: All five attributes" and "Unknown mode", then rebuild and verify `test/build.test.ts`.
- [ ] 3.2 `<AutoTools mode>` as an effect dependency and the `AutoScope` component in `react-model-context/auto`; verify `test/auto-tools.test.tsx` "Props follow the engine: Mode change" and "AutoScope marks a subtree: Scope around a toolbar" (server render emits the wrapper).
- [ ] 3.3 Document the vocabulary and the mode in both READMEs (a table of the six attributes, the multiple-instances rule: disjoint `subtree`s plus a `prefix` each); run `bun run test`, `bun run typecheck`, `bun run build`.
