Estimate: 3 h

## 1. Settlement without DOM reads

- [x] 1.1 Add `ignored` to the intent record and split `reconcile(full)`: full passes recompute it from `ignoredNow`, notification passes (`scheduleReconcile`) reuse it; verify `test/engine-settlement.test.tsx` "Registry notifications cost no DOM work: Settlement reads no DOM" (spies on `Element.prototype.closest` and `Document.prototype.querySelectorAll` stay at zero across 40 fake resolutions).
- [x] 1.2 Keep the microtask answer to an authored claim and the scan-driven ignore path; verify `test/engine-settlement.test.tsx` "An authored claim is still answered before the next task" and "A subtree ignored after a notification is seen by the next scan".

## 2. Admission by priority

- [x] 2.1 Collect candidates per scan, then admit in the order list, add, filter, set/edit/delete, buttons (document order) until `maxTools`, leaving the rest as unadmitted intents that `tools()` reports as capped (see the design's Deviation); verify `test/engine-guard.test.tsx` "Bounded growth: Structure outranks buttons" and that the existing "The cap holds" and "Digits-only variant" cases still pass.
- [x] 2.2 Release a page button that loses its slot to a later structural candidate (`reason: "capped"`) and re-admit it when a slot frees, inside the scan's single reconcile; verify `test/engine-guard.test.tsx` "A late list takes a button's slot" including the one-change assertion on the fake's budget.

## 3. Docs and build

- [x] 3.1 Update the package README's growth-guard bullets under "Auto mode" (priority order, capped buttons) and add a "Cost" subsection there with the measured scan and settlement numbers; rebuild `dist/standalone.global.js` and verify `test/build.test.ts` (size under 64 KB) plus the full package suite with `bun run test`, `bun run typecheck`, `bun run build`.
