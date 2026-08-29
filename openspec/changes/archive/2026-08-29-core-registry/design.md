## Context

Greenfield workspace. The prototype proved the registry design against four real clients (657 tests); this change ports the framework-free half of it into `packages/model-context` and stands up the workspace the other packages build on. See proposal.md for motivation and the six specs for behaviour.

## Goals / Non-Goals

**Goals:**
- One registry implementation shared by React, the auto deriver, the panel and plain scripts.
- Zero runtime dependencies; ESM only; works unbundled in a browser (no `process` access that throws).
- A test double faithful enough that every other package's tests run on it.

**Non-Goals:**
- Anything that imports React (`react-bindings`, `agent-collaboration`).
- The confirmation store (`agent-collaboration` adds `src/confirmation.ts` to this package later).
- Publishing, versioning, changelogs.

## Decisions

### D1. Workspace bootstrap
- Root: `package.json` (`private`, `workspaces: ["packages/*"]`, scripts `build`/`test`/`typecheck` via `bun run --filter`, `spec` = `openspec validate --all --strict`), `tsconfig.base.json` (ES2022, `moduleResolution: Bundler`, `jsx: react-jsx`, `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `isolatedModules`, `noEmit`), `.gitignore` (`node_modules`, `dist`, `.vercel`).
- Per package: `tsup.config.ts` (ESM, `dts`, `sourcemap`, `splitting`, `treeshake: false`, `target: es2022`), `vitest.config.ts` (jsdom, `test/setup.ts` with the `IS_REACT_ACT_ENVIRONMENT` flag and the unhandled-rejection trap attributing rejections to the failing test), `tsconfig.json` extending the base.
- Alternative considered: `bun test` (the Bun template's suggestion). Rejected: the timing tests depend on jsdom + React's act environment under vitest, which the prototype validated; Bun's runner has no jsdom environment switch.
- `react-model-context` depends on `model-context` with `workspace:*`; tsup marks it `external` so consumers get one copy.

### D2. Package layout of `model-context`
```
src/types.ts          browser-facing types, TOOL_NAME_PATTERN
src/schema.ts         stableStringify, fingerprintOf, descriptorBytes, withClosedObject, validate, lintTool, defineSchema
src/detect.ts         detectClient, findModelContext, originAgentClusterState, supportsDeclarativeTools, createSupportStore
src/activity.ts       createActivityStore, classifyResult, classifyThrown, summarizeArgs
src/registry.ts       createRegistry, CHANGE_BUDGET
src/index.ts          public surface
src/testing/fake.ts   createFakeModelContext, FAKE_PRESETS
src/testing/index.ts  subpath `model-context/testing`
```
`exports`: `.` and `./testing`. No `use client` directive anywhere in this package.

### D3. Registry internals (ported as designed)
- Holder vs Registration: a holder is one `acquire` call; a registration is one `registerTool` call with its own `AbortController`, never reused. One name has at most one active registration and a FIFO queue of waiting holders.
- Release schedules the abort in three ways: `now` (`cancelOnUnmount`), `microtask` (default, cancellable by a same-tick re-acquire), `macrotask` (after the last in-flight execution settles). Aborts released while another registration drains join that drain (`joinedAborts`, flushed when the drain ends, or by a 2,000 ms timer).
- Execute wrapper order: open the feed entry → released? `TOOL_RELEASED` → disabled? `SCOPE_INACTIVE` → validate → `execute(args, { signal, activityId })` → settle; a throw runs `onError` and reports the failure; the `finally` decrements `inFlight` and schedules the macrotask abort when the registration is released.
- Budget observation is coalesced with one `setTimeout(0)` per macrotask and serialises the same descriptor the ChatGPT host serialises (name, description, closed schema JSON), so the count is an upper bound of the host's.
- Sticky defaults from `registry.client` at the time of the decision, so a shim injected after load flips later holders to sticky.

### D4. Activity feed lives in the core
The feed is owned by the registry (`registry.activity`) rather than by a React provider, so derived tools, declarative forms and plain-script callers show up in the same feed. Wrappers address an entry through `ctx.activityId`. Alternative (provider-owned feed) was the prototype's first design and was replaced for exactly this reason.

### D5. Fake as a profile table
One implementation, four profiles (`PROFILES` in `fake.ts`); each row is an observed fact with a note naming the client and date. Adding Chrome 154 is one row. The ChatGPT budget is counted on observations, not registrations, because that is how the live host behaved (2026-08-27).

### D6. Dev warnings
Emitted through `options.warn` (default `console.warn`), prefixed `[model-context]`, deduplicated by key (`lint:<name>:<code>`, `policy:<name>`, `collision:<name>`, `queue:<name>:<a>:<b>`). `dev` defaults to `process.env.NODE_ENV !== "production"` read inside a try/catch so an unbundled browser stays quiet.

## Public API

| Export | Kind | Module |
| --- | --- | --- |
| `createRegistry(options?)`, `CHANGE_BUDGET` | function, const | registry |
| `Registry`, `RegistryOptions`, `AcquireOptions`, `UpdateOptions`, `ToolHandle`, `ToolStatus`, `ToolErrorCode`, `ToolFailure`, `Claim`, `ChangeBudget`, `AdapterKind`, `RegistrySnapshotEntry`, `RegistryExecuteContext` | types | registry |
| `detectClient`, `findModelContext`, `originAgentClusterState`, `supportsDeclarativeTools`, `createSupportStore`, `SERVER_SUPPORT_SNAPSHOT` | functions, const | detect |
| `ClientKind`, `SupportStatus`, `SupportSnapshot`, `SupportStore`, `SupportStoreOptions` | types | detect |
| `defineSchema`, `stableStringify`, `utf8ByteLength`, `fingerprintOf`, `descriptorBytes`, `withClosedObject`, `validate`, `lintTool`, `DESCRIPTOR_LIMITS` | functions, const | schema |
| `TypedSchema`, `ArgsOf`, `FingerprintInput`, `ValidationIssue`, `ValidationResult`, `LintIssue` | types | schema |
| `createActivityStore`, `classifyResult`, `classifyThrown`, `summarizeArgs`, `EMPTY_ACTIVITY`, `IDLE_PRESENCE` | functions, consts | activity |
| `ActivityFeed`, `ActivityStore`, `ActivityStoreOptions`, `AgentActivityEntry`, `AgentActivityStatus`, `AgentPresence` | types | activity |
| `TOOL_NAME_PATTERN` | const | types |
| `ToolDefinition`, `ToolAnnotations`, `ExecuteContext`, `RegisterToolOptions`, `GetToolsOptions`, `ExecuteToolOptions`, `ExecuteToolInput`, `RegisteredToolLike`, `ModelContextLike`, `JsonSchema`, `JsonValue` | types | types |
| `createFakeModelContext`, `FAKE_PRESETS` | function, const | testing |
| `FakeModelContext`, `FakeModelContextOptions`, `FakePreset`, `FakeBudget`, `FakeChatGPTOptions`, `FakeRegisterCall`, `FakeAbortCall`, `FakeExecuteCall`, `FakeToolchange`, `FakeModelContextObject` | types | testing |

`AgentActivityEntry.confirmation` is typed as `"confirmed" | "declined" | "timed_out" | "unhosted" | "pending" | null` here; `agent-collaboration` reuses the union rather than redefining it.

## Risks / Trade-offs

- [The budget counter over-counts relative to the live host, which counts per agent turn] → documented as an upper bound; warnings are dev-only and name the host behaviour.
- [`setTimeout`-based deferrals interact with fake timers in consumers' tests] → `fake.settle()` and the tests use real timers except where the schedule is the subject.
- [Porting function by function is slower than copying] → the tests are the port's checklist; each task lands with its test file.

## Migration Plan

Greenfield: no migration. The prototype stays untouched and keeps serving the current deployment until the demo repo replaces it.

## Deviations

- **2026-08-29 — the activity feed's `maxEntries` counts settled entries.** The
  `activity-feed` Retention requirement asks for "at most `maxEntries` entries,
  dropping the oldest settled ones first and never a running one", while its
  Overflow scenario asks that a feed with `maxEntries: 3` hold four entries (the
  running one plus the three newest settled). Both cannot hold at once, so the
  cap is applied to the settled entries: a running entry is never dropped and
  never counted against the cap, which satisfies the scenario and keeps the
  requirement's ordering rule ("oldest settled first, never a running one"). A
  feed with calls in flight can therefore hold more than `maxEntries` entries
  for as long as those calls run.
