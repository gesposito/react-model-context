Estimate: 24 h

## 1. Workspace bootstrap

- [x] 1.1 Add `tsconfig.base.json`, `.gitignore`, root scripts (`build`, `test`, `typecheck`, `spec`) and `packages/model-context/package.json` (name, `exports` for `.` and `./testing`, `sideEffects: false`, scripts `build`/`test`/`typecheck`); verify `bun install` and `bun run typecheck` succeed on an empty `src/index.ts`
- [ ] 1.2 Add `tsup.config.ts`, `vitest.config.ts` (jsdom) and `test/setup.ts` (act flag + unhandled-rejection trap); verify a placeholder `test/smoke.test.ts` fails when a promise is left rejected and passes otherwise, then delete it

## 2. Types and schema helpers

- [ ] 2.1 Port `src/types.ts` (`TOOL_NAME_PATTERN`, browser-facing types with the per-client doc comments); verify `bun run typecheck`
- [ ] 2.2 Port `src/schema.ts` (`stableStringify`, `utf8ByteLength`, `fingerprintOf`, `descriptorBytes`, `withClosedObject`, `validate`, `lintTool`, `defineSchema`, `DESCRIPTOR_LIMITS`); verify `test/schema.test.ts` covers every `tool-schema` requirement, including the `expectTypeOf` scenario

## 3. Client detection and support store

- [ ] 3.1 Port `src/detect.ts` (`detectClient`, `findModelContext`, `originAgentClusterState`, `supportsDeclarativeTools`, `createSupportStore`, `SERVER_SUPPORT_SNAPSHOT`); verify `test/detect.test.ts` covers the `client-adapters` detection and support-store requirements with fake timers for the 500 ms x 20 schedule

## 4. Testing fake

- [ ] 4.1 Port `src/testing/fake.ts` profiles and registration rules (`prepare`, `add`, `unregister`, `registerTool`, policy deny, pre-aborted signals); verify `test/fake.test.ts` registration and abort scenarios pass on all four presets
- [ ] 4.2 Port execution (`invoke`, page-side and codex paths, caller cancellation on Chrome <= 152, chrome153 signal, chatgpt original-error surfacing) and `toolchange`; verify the execution, cancellation and toolchange scenarios in `test/fake.test.ts`
- [ ] 4.3 Port the ChatGPT budget (`recordObservation`, `observeTools`, agent-path `executeTool` with the call cap) and the harness (`install`/`uninstall`, `settle`, `calls`, `log`); verify the "ChatGPT shim preset" block of `test/fake.test.ts` and export `model-context/testing`

## 5. Activity feed

- [ ] 5.1 Port `src/activity.ts` (`createActivityStore`, `classifyResult`, `classifyThrown`, `summarizeArgs`, retention, links, throwing-subscriber isolation); verify a new `test/activity.test.ts` covers every `activity-feed` requirement that does not need the registry (retention, presence, links, clear, throwing subscriber)

## 6. Registry

- [ ] 6.1 Port `src/registry.ts` holders, registrations, `acquire`, `place`, `register` with ack handling, `detach` with microtask deferral, same-tick handoff and the name queue; verify the first half of `test/registry.test.ts` (register, StrictMode, release, handoff, queue, cancelOnUnmount, ctx.signal)
- [ ] 6.2 Port the execute wrapper (feed entry, `TOOL_RELEASED`, `SCOPE_INACTIVE`, validation, `onError`, failure mapping) and `update`; verify the failure, validation, update and "activity feed" blocks of `test/registry.test.ts` and the `activity-feed` scenarios that need a registry (`activityId`, registry-answered failures)
- [ ] 6.3 Port drain-before-abort, joined aborts with the 2 s flush, sticky gating and the change budget with its warnings; verify the "enabled / sticky" and "change budget" blocks of `test/registry.test.ts`
- [ ] 6.4 Port parking on the support store, `adapter` handling, `claims`/`isClaimed`, `getSnapshot`/`subscribe`, `dispose`; verify "registry without a context" in `test/registry.test.ts`
- [ ] 6.5 Port `test/registry-breaker.test.ts` (drain edge cases, pending-ack cases, 200-acquire scaling, sticky/non-sticky toggles, sync-throwing `registerTool`, support-store parking) and fix whatever it finds; verify all of it passes on every preset it enumerates

## 7. Surface and docs

- [ ] 7.1 Write `src/index.ts` matching the design's API table and `README.md` (install via `bun link`, lifecycle in plain words, clients table, testing with the fake, security stance, wording rules applied); verify `bun run build` emits `dist/index.js`, `dist/testing/index.js` and their `.d.ts`, and that `bun run test` reports every spec requirement name at least once in a test title
