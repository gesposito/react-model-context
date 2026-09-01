Estimate: 1.5 h

## 1. model-context

- [ ] 1.1 `src/detect.ts`: `POLYFILL_MARKER` (`Symbol.for("model-context.polyfill")`, exported at the root) and the marker check first in `detectClient`; verify `test/detect.test.ts`: "Four shapes" unchanged, "Polyfill marker wins over shape" (an `EventTarget` with the marker → `polyfill`; chrome152 installed → `chrome-native`) — 0.5 h
- [ ] 1.2 `src/testing/fake.ts`: the `polyfill` preset (chrome152 profile; the marker as an own non-enumerable property of the context; `FAKE_PRESETS` lists it); verify `test/fake.test.ts`: "Polyfill preset is chrome152 with a marker" (Promise from `registerTool`, `toolchange`, JSON-string `inputSchema`, `detectClient` → `polyfill`) and the existing preset suite still passes; README preset list updated — 0.5 h

## 2. react-model-context

- [ ] 2.1 `src/panel/panel.tsx`: the console installs `preset: "polyfill"`; verify `test/panel.test.tsx`: "Polyfill installed" (no context, one page tool, press "Use the in-page polyfill" → `detectClient(document.modelContext)` is `polyfill`, the client line reads `polyfill`, the console offers the tool) beside "offers the in-page polyfill when no client is present"; README panel section names the preset — 0.5 h
