// The registry that owns every browser registration. One AbortController per
// `registerTool` call, never reused; holders (an effect, a plain caller)
// acquire a name and release it, and the registry decides when the browser is
// actually called:
//
// - release() defers the abort to a microtask so that a re-acquire of the same
//   name and fingerprint in the same tick (a StrictMode remount, a same-commit
//   route handoff) cancels it and repoints the execute handler: zero browser
//   calls.
// - a released registration with executions in flight is drained first; the
//   abort runs in a macrotask after the last execution settles, because Chrome
//   149-152 rejects a page-side executeTool caller whose tool unregisters
//   before its result is committed (one microtask after execute settles).
//   Registrations released while a drain is pending abort together with it
//   (for at most JOIN_DRAIN_MAX_MS), so a scope that empties from inside one
//   of its own executions costs the host a single tool-set change.
// - cancelOnUnmount skips both: the unmount signal fires and the abort runs
//   synchronously.
// - a second live holder of a name waits in a queue and registers when the
//   name frees up; a waiter with the same fingerprint takes over without a
//   browser call.
// - every call the registry routes is an entry in its activity feed
//   (`registry.activity`), whether `execute` ran or the registry answered on
//   its own, so a feed reader sees every caller of its tools alike.
import {
  createActivityStore,
  type ActivityStore,
  type ActivityStoreOptions,
} from "./activity";
import {
  type ClientKind,
  createSupportStore,
  detectClient,
  findModelContext,
  type SupportStore,
} from "./detect";
import {
  fingerprintOf,
  lintTool,
  utf8ByteLength,
  validate,
  withClosedObject,
} from "./schema";
import type {
  ExecuteContext,
  ModelContextLike,
  RegisterToolOptions,
  ToolDefinition,
} from "./types";

export type AdapterKind = "auto" | "chrome-native" | "chatgpt-shim" | "none";

export type ToolStatus =
  | "unknown"
  | "unsupported"
  | "pending"
  | "registered"
  | "disabled"
  | "blocked"
  | "error"
  | "released";

export type ToolErrorCode =
  "SCOPE_INACTIVE" | "TOOL_RELEASED" | "INVALID_INPUT" | "EXECUTE_FAILED";

/** Structured failure returned to the agent instead of throwing (a throw surfaces as UnknownError). */
export interface ToolFailure {
  ok: false;
  error: {
    code: ToolErrorCode | (string & {});
    message: string;
    issues?: unknown;
  };
}

export interface AcquireOptions {
  /**
   * Content fingerprint of the agent-visible descriptor. Defaults to a stable
   * stringify of name, title, description, inputSchema, annotations and
   * exposedTo. A holder can take over a released registration with an equal
   * fingerprint without a browser call.
   */
  fingerprint?: string;
  /** Abort in-flight executions on release and unregister at once (skips the drain and the deferral). */
  cancelOnUnmount?: boolean;
  /**
   * Keep the browser registration while `enabled` is false and answer
   * `SCOPE_INACTIVE` at execute time. Defaults to true on the ChatGPT shim,
   * which cuts the page off after 10 tool-set changes.
   */
  sticky?: boolean;
  /** `false` releases the registration (non-sticky) or gates execute (sticky). Default true. */
  enabled?: boolean;
  /** Secure origins allowed to see the tool; passed to `registerTool` untouched. */
  exposedTo?: string[];
  /** Validate `args` against `inputSchema` before execute (default true). */
  validateInput?: boolean;
  /** Label used in dev warnings (a component name). */
  owner?: string;
  /** Who holds the name; `auto` lets application code (`app`) win a collision check. */
  source?: "app" | "auto";
  /** Maps a thrown error to the value returned to the agent; default `{ ok: false, error: { code, message } }`. */
  onError?: (error: unknown, args: unknown) => unknown;
}

export type UpdateOptions = Pick<
  AcquireOptions,
  "fingerprint" | "enabled" | "exposedTo" | "onError" | "validateInput"
>;

export interface ToolHandle {
  readonly name: string;
  readonly status: ToolStatus;
  readonly error: unknown;
  readonly fingerprint: string;
  /**
   * Replaces the definition. An equal fingerprint only repoints `execute`
   * (no browser call); a different one unregisters and registers anew.
   */
  update(def: ToolDefinition<any>, options?: UpdateOptions): void;
  release(): void;
  /** Notified on every status change. */
  subscribe(listener: () => void): () => void;
}

export interface Claim {
  owner: string;
  source: "app" | "auto";
  status: ToolStatus;
}

export interface ChangeBudget {
  /** Tool-set changes a ChatGPT-style host would have observed (coalesced per macrotask). */
  changes: number;
  /** UTF-8 size of the current tool set as the host serialises it. */
  descriptorBytes: number;
  warnAt: number;
  limit: number;
  byteLimit: number;
}

export const CHANGE_BUDGET = Object.freeze({
  warnAt: 6,
  limit: 10,
  byteLimit: 65_536,
});

export interface RegistryOptions {
  /** The context to use, or a resolver called on every lookup. Defaults to `document.modelContext ?? navigator.modelContext`. */
  modelContext?: ModelContextLike | (() => ModelContextLike | undefined);
  /** Force a client kind; `auto` detects from the context object. `none` disables registration. */
  adapter?: AdapterKind;
  /** Emit dev warnings. Defaults to `process.env.NODE_ENV !== 'production'`. */
  dev?: boolean;
  /** Sink for dev warnings (default `console.warn`). */
  warn?: (message: string) => void;
  /**
   * Defer the abort of a released registration by a microtask so a same-tick
   * re-acquire costs nothing (default true). `false` degrades to
   * register -> abort -> register, still correct on every client.
   */
  deferRelease?: boolean;
  pollIntervalMs?: number;
  pollAttempts?: number;
  /** Sizes the activity feed: entries kept (default 100) and characters kept of each argument summary (default 240). */
  activity?: ActivityStoreOptions;
}

export interface RegistrySnapshotEntry {
  name: string;
  status: ToolStatus;
  description: string;
  readOnly: boolean;
  /** The holder's `enabled` switch; a sticky holder stays `registered` while it is false and answers SCOPE_INACTIVE. */
  enabled: boolean;
  owner: string;
  source: "app" | "auto";
}

/**
 * What the registry hands a holder's `execute`: the signal (combined with the
 * unmount signal under `cancelOnUnmount`) and the id of the feed entry opened
 * for the call, for a wrapper that links more onto it.
 */
export interface RegistryExecuteContext extends ExecuteContext {
  activityId: string;
}

export interface Registry {
  acquire(def: ToolDefinition<any>, options?: AcquireOptions): ToolHandle;
  /** Live holders of `name` (registered, pending, waiting or disabled), oldest first. */
  claims(name: string): Claim[];
  /** True when any live holder claims `name`; `source` narrows to holders of that kind. */
  isClaimed(name: string, source?: "app" | "auto"): boolean;
  readonly support: SupportStore;
  /** Client kind of the current context (`none` when absent or adapter `none`). */
  readonly client: ClientKind;
  readonly budget: ChangeBudget;
  getModelContext(): ModelContextLike | undefined;
  /** Mirror of the registry's tools for consumers; referentially stable between changes. */
  getSnapshot(): readonly RegistrySnapshotEntry[];
  subscribe(listener: () => void): () => void;
  /** One entry per call routed through this registry, every caller of its tools alike. */
  readonly activity: ActivityStore;
  /** Releases every holder, stops the poll and clears the activity feed. */
  dispose(): void;
}

// ---- internals ------------------------------------------------------------

interface Registration {
  name: string;
  fingerprint: string;
  controller: AbortController;
  status: "pending" | "registered";
  /** The holder whose `execute` answers calls; null once released. */
  holder: Holder | null;
  /** Descriptor of the last attached holder, for tool-set accounting after release. */
  def: ToolDefinition<any>;
  released: boolean;
  inFlight: number;
  /** Cancels a deferred abort (microtask or macrotask) when a holder re-attaches. */
  cancelAbort: (() => void) | null;
}

interface Holder {
  id: number;
  name: string;
  def: ToolDefinition<any>;
  fingerprint: string;
  options: AcquireOptions;
  status: ToolStatus;
  error: unknown;
  enabled: boolean;
  released: boolean;
  registration: Registration | null;
  /** Aborted on release/disable when `cancelOnUnmount`; replaced afterwards. */
  unmount: AbortController;
  /** Withdraws this holder's interest in the support poll while it is parked; null otherwise. */
  withdraw: (() => void) | null;
  listeners: Set<() => void>;
}

interface NameEntry {
  active: Registration | null;
  queue: Holder[];
}

const NEVER_ABORTED = new AbortController().signal;

/** How long an abort waits for a drain in progress before it runs on its own. */
const JOIN_DRAIN_MAX_MS = 2000;

const isAbortSignal = (value: unknown): value is AbortSignal =>
  value !== null &&
  typeof value === "object" &&
  "aborted" in value &&
  typeof (value as AbortSignal).addEventListener === "function";

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  value !== null &&
  typeof value === "object" &&
  typeof (value as PromiseLike<unknown>).then === "function";

const errorName = (error: unknown): string =>
  error !== null && typeof error === "object" && "name" in error
    ? String(error.name)
    : "";

const errorMessage = (error: unknown): string => {
  if (
    error !== null &&
    typeof error === "object" &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }
  return typeof error === "string" ? error : String(error);
};

const compareNames = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

const combineSignals = (a: AbortSignal, b: AbortSignal): AbortSignal => {
  const any = (AbortSignal as { any?: (signals: AbortSignal[]) => AbortSignal })
    .any;
  if (typeof any === "function") return any.call(AbortSignal, [a, b]);
  const controller = new AbortController();
  for (const signal of [a, b]) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener("abort", () => controller.abort(signal.reason), {
      once: true,
    });
  }
  return controller.signal;
};

declare const process: { env: { NODE_ENV?: string } };

// Written as the plain member expression so bundlers substitute it; in an
// unbundled browser the ReferenceError is caught and warnings stay off.
const isDevEnvironment = (): boolean => {
  try {
    return process.env.NODE_ENV !== "production";
  } catch {
    return false;
  }
};

const failure = (
  code: ToolErrorCode,
  message: string,
  issues?: unknown,
): ToolFailure =>
  issues === undefined
    ? { ok: false, error: { code, message } }
    : { ok: false, error: { code, message, issues } };

export function createRegistry(options: RegistryOptions = {}): Registry {
  const dev = options.dev ?? isDevEnvironment();
  const warn = options.warn ?? ((message: string) => console.warn(message));
  const deferRelease = options.deferRelease ?? true;
  const adapter = options.adapter ?? "auto";

  const resolveContext = (): ModelContextLike | undefined => {
    if (adapter === "none") return undefined;
    const source = options.modelContext;
    if (typeof source === "function") return source();
    return source ?? findModelContext();
  };

  const currentClient = (): ClientKind => {
    const context = resolveContext();
    if (!context || adapter === "none") return "none";
    return adapter === "auto" ? detectClient(context) : adapter;
  };

  const support = createSupportStore({
    resolve: resolveContext,
    pollIntervalMs: options.pollIntervalMs,
    pollAttempts: options.pollAttempts,
  });
  const activity = createActivityStore(options.activity);

  const names = new Map<string, NameEntry>();
  const holders = new Set<Holder>();
  const awaitingContext = new Set<Holder>();
  const registryListeners = new Set<() => void>();
  const warned = new Set<string>();
  let snapshot: readonly RegistrySnapshotEntry[] = Object.freeze([]);
  let snapshotStale = true;
  /** Counts the notifications sent, so a caller can tell whether its own change already reached the listeners. */
  let notifications = 0;
  let nextId = 1;
  let disposed = false;

  const warnOnce = (key: string, message: string): void => {
    if (!dev || warned.has(key)) return;
    warned.add(key);
    warn(`[model-context] ${message}`);
  };

  const entry = (name: string): NameEntry => {
    let found = names.get(name);
    if (!found) {
      found = { active: null, queue: [] };
      names.set(name, found);
    }
    return found;
  };

  const forget = (name: string): void => {
    const found = names.get(name);
    if (found && found.active === null && found.queue.length === 0)
      names.delete(name);
  };

  const notifyRegistry = (): void => {
    notifications += 1;
    snapshotStale = true;
    for (const listener of [...registryListeners]) listener();
  };

  const setStatus = (
    holder: Holder,
    status: ToolStatus,
    error: unknown = null,
  ): void => {
    if (holder.status === status && holder.error === error) return;
    holder.status = status;
    holder.error = error;
    for (const listener of [...holder.listeners]) listener();
    notifyRegistry();
  };

  const isSticky = (holder: Holder): boolean =>
    holder.options.sticky ?? currentClient() === "chatgpt-shim";

  const wantsRegistration = (holder: Holder): boolean =>
    holder.enabled || isSticky(holder);

  // ---- change budget (what a ChatGPT-style host observes) ------------------

  const budget: ChangeBudget = {
    changes: 0,
    descriptorBytes: 0,
    warnAt: CHANGE_BUDGET.warnAt,
    limit: CHANGE_BUDGET.limit,
    byteLimit: CHANGE_BUDGET.byteLimit,
  };
  let lastObserved = "[]";
  let probeScheduled = false;

  const observeToolSet = (): void => {
    probeScheduled = false;
    const descriptors = [...names.entries()]
      .filter(([, e]) => e.active !== null)
      .sort(([a], [b]) => compareNames(a, b))
      .map(([name, e]) => {
        const def = e.active!.def;
        return {
          name,
          description: def.description,
          inputSchema: def.inputSchema
            ? JSON.stringify(withClosedObject(def.inputSchema))
            : null,
        };
      });
    const serialized = JSON.stringify(descriptors);
    if (serialized === lastObserved) return;
    lastObserved = serialized;
    budget.changes += 1;
    budget.descriptorBytes = utf8ByteLength(serialized);
    if (!dev || currentClient() !== "chatgpt-shim") return;
    if (budget.changes === budget.warnAt) {
      warn(
        `[model-context] ${budget.changes} tool-set changes observed; the ChatGPT host disables WebMCP for this page after ${budget.limit}. Keep scopes sticky and avoid re-registering tools.`,
      );
    } else if (budget.changes === budget.limit) {
      warn(
        `[model-context] ${budget.changes} tool-set changes observed; the ChatGPT host cuts the page off after ${budget.limit}. Tools registered from here on are unlikely to be visible.`,
      );
    }
    if (budget.descriptorBytes > budget.byteLimit) {
      warn(
        `[model-context] tool descriptors total ${budget.descriptorBytes} bytes; the ChatGPT host disables WebMCP above ${budget.byteLimit}.`,
      );
    }
  };

  const scheduleObserve = (): void => {
    if (probeScheduled) return;
    probeScheduled = true;
    setTimeout(observeToolSet, 0);
  };

  // ---- execute wrapper ----------------------------------------------------

  // Every call opens a feed entry before anything else and closes it with
  // what the caller receives; a throw closes it with the thrown value, even
  // when `onError` maps that value into the result.
  const wrapExecute = (reg: Registration) => {
    return async (args: unknown, ctx?: ExecuteContext): Promise<unknown> => {
      const holder = reg.holder;
      reg.inFlight += 1;
      const entry = activity.begin(reg.name, args);
      const answer = (result: unknown): unknown => {
        activity.settle(entry.id, result);
        return result;
      };
      try {
        if (!holder || holder.released) {
          return answer(
            failure(
              "TOOL_RELEASED",
              `Tool "${reg.name}" is no longer available on this page.`,
            ),
          );
        }
        if (!holder.enabled) {
          return answer(
            failure(
              "SCOPE_INACTIVE",
              `Tool "${reg.name}" is inactive; the UI that provides it is not shown.`,
            ),
          );
        }
        if (holder.options.validateInput !== false && holder.def.inputSchema) {
          const result = validate(
            withClosedObject(holder.def.inputSchema),
            args,
          );
          if (!result.ok) {
            return answer(
              failure(
                "INVALID_INPUT",
                `Invalid input for tool "${reg.name}": ${result.issues.map((i) => `${i.path || "/"} ${i.message}`).join("; ")}`,
                result.issues,
              ),
            );
          }
        }
        const clientSignal = isAbortSignal(ctx?.signal)
          ? ctx.signal
          : NEVER_ABORTED;
        const signal = holder.options.cancelOnUnmount
          ? combineSignals(clientSignal, holder.unmount.signal)
          : clientSignal;
        const executeContext: RegistryExecuteContext = {
          signal,
          activityId: entry.id,
        };
        try {
          const result = await holder.def.execute(args, executeContext);
          return answer(result === undefined ? null : result);
        } catch (error) {
          activity.fail(entry.id, error);
          // A mapper that throws is reported like the original failure; nothing
          // thrown by page code may reach the host (it surfaces as UnknownError).
          let reported: unknown = error;
          if (holder.options.onError) {
            try {
              const mapped = await holder.options.onError(error, args);
              return mapped === undefined ? null : mapped;
            } catch (mapperError) {
              reported = mapperError;
            }
          }
          const name = errorName(reported);
          return failure(
            (name && name !== "Error"
              ? name
              : "EXECUTE_FAILED") as ToolErrorCode,
            errorMessage(reported),
          );
        }
      } finally {
        reg.inFlight -= 1;
        if (
          reg.inFlight === 0 &&
          reg.released &&
          !reg.controller.signal.aborted &&
          reg.cancelAbort === null
        ) {
          scheduleAbort(reg, "macrotask");
        }
      }
    };
  };

  // ---- registrations ------------------------------------------------------

  /** Whether some released registration is still answering a call. */
  const draining = (): boolean => {
    for (const e of names.values()) {
      if (e.active !== null && e.active.released && e.active.inFlight > 0)
        return true;
    }
    return false;
  };

  /** Released registrations whose abort waits for the drain in progress, so that both land in one task. */
  const joinedAborts = new Set<Registration>();
  let joinTimer: ReturnType<typeof setTimeout> | null = null;
  let flushingJoined = false;

  /** Runs the joined aborts and drops the cap timer; safe to call with nothing joined, which is how the timer is disarmed. */
  const flushJoinedAborts = (): void => {
    if (joinTimer !== null) {
      clearTimeout(joinTimer);
      joinTimer = null;
    }
    if (flushingJoined) return;
    flushingJoined = true;
    try {
      for (const reg of [...joinedAborts]) {
        joinedAborts.delete(reg);
        reg.cancelAbort = null;
        if (reg.released && reg.inFlight === 0) abortRegistration(reg);
      }
    } finally {
      flushingJoined = false;
    }
  };

  const abortRegistration = (reg: Registration): void => {
    reg.cancelAbort?.();
    reg.cancelAbort = null;
    if (reg.controller.signal.aborted) return;
    const e = entry(reg.name);
    if (e.active === reg) e.active = null;
    reg.controller.abort();
    if (reg.holder && reg.holder.registration === reg)
      reg.holder.registration = null;
    reg.holder = null;
    scheduleObserve();
    advance(reg.name);
    forget(reg.name);
    notifyRegistry();
    if (!draining()) flushJoinedAborts();
  };

  const scheduleAbort = (
    reg: Registration,
    when: "now" | "microtask" | "macrotask",
  ): void => {
    reg.cancelAbort?.();
    reg.cancelAbort = null;
    if (when === "now") {
      abortRegistration(reg);
      return;
    }
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      reg.cancelAbort = null;
      if (!reg.released || reg.inFlight !== 0) return;
      if (when === "microtask" && draining()) {
        // Released alongside a registration that is still answering a call
        // (a scope emptied from inside its own execute): the abort lands with
        // the drain's, in the same task.
        joinedAborts.add(reg);
        reg.cancelAbort = () => {
          joinedAborts.delete(reg);
        };
        joinTimer ??= setTimeout(flushJoinedAborts, JOIN_DRAIN_MAX_MS);
        return;
      }
      abortRegistration(reg);
    };
    reg.cancelAbort = () => {
      cancelled = true;
    };
    if (when === "microtask") queueMicrotask(run);
    else setTimeout(run, 0);
  };

  /** Marks every holder still queued behind a live registration of `name` as waiting. */
  const blockQueue = (name: string): void => {
    const e = names.get(name);
    if (!e) return;
    for (const waiting of e.queue) {
      if (!waiting.released) setStatus(waiting, "blocked");
    }
  };

  /** Repoints a registration at `holder` (a re-acquire or a same-fingerprint successor); no browser call. */
  const attach = (reg: Registration, holder: Holder): void => {
    reg.cancelAbort?.();
    reg.cancelAbort = null;
    reg.released = false;
    reg.holder = holder;
    reg.def = holder.def;
    holder.registration = reg;
    setStatus(holder, reg.status);
    blockQueue(reg.name);
    // The drain this registration was in ends here, without an abort.
    if (!draining()) flushJoinedAborts();
  };

  const buildDescriptor = (
    holder: Holder,
    reg: Registration,
  ): ToolDefinition<any> => {
    const def = holder.def;
    const descriptor: ToolDefinition<any> = {
      name: def.name,
      description: def.description,
      execute: wrapExecute(reg),
    };
    if (def.title !== undefined) descriptor.title = def.title;
    const schema = withClosedObject(def.inputSchema);
    if (schema !== undefined) descriptor.inputSchema = schema;
    if (def.annotations !== undefined) descriptor.annotations = def.annotations;
    return descriptor;
  };

  const register = (holder: Holder, context: ModelContextLike): void => {
    const e = entry(holder.name);
    const reg: Registration = {
      name: holder.name,
      fingerprint: holder.fingerprint,
      controller: new AbortController(),
      status: "pending",
      holder,
      def: holder.def,
      released: false,
      inFlight: 0,
      cancelAbort: null,
    };
    e.active = reg;
    holder.registration = reg;
    setStatus(holder, "pending");
    blockQueue(holder.name);

    const registerOptions: RegisterToolOptions = {
      signal: reg.controller.signal,
    };
    if (holder.options.exposedTo !== undefined)
      registerOptions.exposedTo = holder.options.exposedTo;

    const fail = (error: unknown): void => {
      if (reg.controller.signal.aborted) return;
      if (e.active === reg) e.active = null;
      const current = reg.holder;
      reg.holder = null;
      if (current && current.registration === reg) current.registration = null;
      const name = errorName(error);
      const status: ToolStatus =
        name === "NotAllowedError" || name === "InvalidStateError"
          ? "blocked"
          : "error";
      if (current && !current.released) setStatus(current, status, error);
      if (name === "NotAllowedError") {
        warnOnce(
          `policy:${holder.name}`,
          `registerTool("${holder.name}") was blocked by Permissions-Policy. Serve the page with "Permissions-Policy: tools=(self)" or allow="tools" on the embedding iframe.`,
        );
      } else if (name === "InvalidStateError") {
        warnOnce(
          `collision:${holder.name}`,
          `registerTool("${holder.name}") collided with a tool registered outside the registry (${errorMessage(error)}).`,
        );
      }
      // The name is free again: the next waiter gets its own attempt.
      advance(holder.name);
      forget(holder.name);
      notifyRegistry();
    };

    const succeed = (): void => {
      if (reg.controller.signal.aborted) return;
      reg.status = "registered";
      if (reg.holder && !reg.holder.released)
        setStatus(reg.holder, "registered");
      notifyRegistry();
    };

    let result: unknown;
    try {
      result = context.registerTool(
        buildDescriptor(holder, reg),
        registerOptions,
      );
    } catch (error) {
      fail(error);
      return;
    }
    scheduleObserve();
    if (!isThenable(result)) {
      succeed();
      return;
    }
    Promise.resolve(result).then(succeed, (error: unknown) => {
      // The registry's own abort rejects the pending promise with the signal's
      // reason (Chrome 151+, ChatGPT); nothing to report.
      if (reg.controller.signal.aborted && errorName(error) === "AbortError")
        return;
      fail(error);
    });
  };

  /** Registers the first live waiter of `name` when nothing is active. */
  const advance = (name: string): void => {
    const e = names.get(name);
    if (!e || e.active !== null) return;
    while (e.queue.length > 0) {
      const next = e.queue.shift()!;
      if (next.released || !wantsRegistration(next)) continue;
      const context = resolveContext();
      if (!context) {
        park(next);
        return;
      }
      register(next, context);
      return;
    }
  };

  /** Keeps a holder aside until a context shows up. */
  const park = (holder: Holder): void => {
    awaitingContext.add(holder);
    setStatus(holder, "unsupported");
    // The interest is withdrawn when the holder leaves the parking spot, so
    // the poll stops as soon as nobody waits for a context.
    holder.withdraw ??= support.start();
  };

  const unpark = (holder: Holder): void => {
    awaitingContext.delete(holder);
    holder.withdraw?.();
    holder.withdraw = null;
  };

  /** Finds a registration for a holder that wants one: take over, queue, or register. */
  const place = (holder: Holder): void => {
    const context = resolveContext();
    if (!context) {
      park(holder);
      return;
    }
    const e = entry(holder.name);
    const active = e.active;
    if (active) {
      if (active.released && active.fingerprint === holder.fingerprint) {
        attach(active, holder);
        return;
      }
      e.queue.push(holder);
      if (active.released) {
        // A different descriptor: abort the released registration at once, or
        // let the drain do it once the last execution settles.
        setStatus(holder, "pending");
        if (active.inFlight === 0) abortRegistration(active);
        return;
      }
      setStatus(holder, "blocked");
      const first = active.holder?.options.owner ?? "an unnamed holder";
      const second = holder.options.owner ?? "another unnamed holder";
      warnOnce(
        `queue:${holder.name}:${first}:${second}`,
        `Tool "${holder.name}" is already registered by ${first}; ${second} waits until it is released. Give one of them a different name (a scope prefix or a unique suffix).`,
      );
      return;
    }
    if (e.queue.length > 0) {
      e.queue.push(holder);
      setStatus(holder, "blocked");
      advance(holder.name);
      return;
    }
    register(holder, context);
  };

  /** Drops a holder's claim on its registration, queue slot or parking spot. */
  const detach = (holder: Holder): void => {
    unpark(holder);
    const e = names.get(holder.name);
    if (e) {
      const index = e.queue.indexOf(holder);
      if (index >= 0) e.queue.splice(index, 1);
    }
    const reg = holder.registration;
    holder.registration = null;
    if (holder.options.cancelOnUnmount) {
      holder.unmount.abort();
      holder.unmount = new AbortController();
    }
    if (!reg || reg.holder !== holder) {
      if (e && e.active === null) advance(holder.name);
      forget(holder.name);
      return;
    }
    const successor = e?.queue.find(
      (h) =>
        !h.released &&
        wantsRegistration(h) &&
        h.fingerprint === reg.fingerprint,
    );
    if (successor) {
      e!.queue.splice(e!.queue.indexOf(successor), 1);
      attach(reg, successor);
      return;
    }
    reg.holder = null;
    reg.released = true;
    if (holder.options.cancelOnUnmount) scheduleAbort(reg, "now");
    else if (reg.inFlight === 0)
      scheduleAbort(reg, deferRelease ? "microtask" : "now");
    // Otherwise the execute wrapper aborts in a macrotask after the last settle.
  };

  const isPlaced = (holder: Holder): boolean =>
    holder.registration !== null ||
    awaitingContext.has(holder) ||
    (names.get(holder.name)?.queue.includes(holder) ?? false);

  // ---- context arrival ----------------------------------------------------

  support.subscribe(() => {
    if (support.getSnapshot().status !== "available") return;
    const parked = [...awaitingContext];
    for (const holder of parked) {
      unpark(holder);
      if (!holder.released && wantsRegistration(holder)) place(holder);
    }
  });

  // ---- holders ------------------------------------------------------------

  const lintOrFail = (holder: Holder): boolean => {
    const issues = lintTool({
      ...holder.def,
      exposedTo: holder.options.exposedTo,
    });
    const fatal = issues.find((issue) => issue.level === "error");
    if (fatal) {
      setStatus(holder, "error", new TypeError(fatal.message));
      return false;
    }
    for (const issue of issues)
      warnOnce(`lint:${holder.name}:${issue.code}`, issue.message);
    return true;
  };

  const releaseHolder = (holder: Holder): void => {
    if (holder.released) return;
    holder.released = true;
    holders.delete(holder);
    detach(holder);
    setStatus(holder, "released");
  };

  const applyUpdate = (
    holder: Holder,
    def: ToolDefinition<any>,
    updateOptions: UpdateOptions,
  ): void => {
    if (holder.released) return;
    const nextOptions: AcquireOptions = { ...holder.options };
    for (const key of [
      "fingerprint",
      "enabled",
      "exposedTo",
      "onError",
      "validateInput",
    ] as const) {
      if (key in updateOptions)
        (nextOptions as Record<string, unknown>)[key] = updateOptions[key];
    }
    const nextFingerprint =
      nextOptions.fingerprint ??
      fingerprintOf({ ...def, exposedTo: nextOptions.exposedTo });
    const descriptorChanged =
      def.name !== holder.name || nextFingerprint !== holder.fingerprint;
    holder.def = def;
    holder.options = nextOptions;
    holder.enabled = nextOptions.enabled !== false;

    if (descriptorChanged) {
      const previousName = holder.name;
      detach(holder);
      holder.name = def.name;
      holder.fingerprint = nextFingerprint;
      forget(previousName);
      if (!lintOrFail(holder)) return;
      if (wantsRegistration(holder)) place(holder);
      else setStatus(holder, "disabled");
      return;
    }

    if (holder.status === "error") return;
    if (holder.registration) holder.registration.def = def;
    if (wantsRegistration(holder)) {
      if (holder.registration) setStatus(holder, holder.registration.status);
      // A holder the browser refused (Permissions-Policy, a foreign collision)
      // is not retried with an unchanged descriptor; a new fingerprint or a
      // disable/enable round trip is the explicit retry.
      else if (!isPlaced(holder) && holder.status !== "blocked") place(holder);
      return;
    }
    if (isPlaced(holder)) detach(holder);
    setStatus(holder, "disabled");
  };

  const updateHolder = (
    holder: Holder,
    def: ToolDefinition<any>,
    updateOptions: UpdateOptions,
  ): void => {
    const wasEnabled = holder.enabled;
    const sent = notifications;
    applyUpdate(holder, def, updateOptions);
    // The switch is part of the snapshot but not of the holder's status: a
    // sticky holder keeps `registered` across the flip and answers
    // SCOPE_INACTIVE, so `setStatus` returns early and the snapshot readers
    // would otherwise never hear that the scope went inactive.
    if (holder.enabled !== wasEnabled && notifications === sent)
      notifyRegistry();
  };

  const makeHandle = (holder: Holder): ToolHandle => ({
    get name() {
      return holder.name;
    },
    get status() {
      return holder.status;
    },
    get error() {
      return holder.error;
    },
    get fingerprint() {
      return holder.fingerprint;
    },
    subscribe(listener) {
      holder.listeners.add(listener);
      return () => {
        holder.listeners.delete(listener);
      };
    },
    update: (def, updateOptions = {}) =>
      updateHolder(holder, def, updateOptions),
    release: () => releaseHolder(holder),
  });

  const acquire = (
    def: ToolDefinition<any>,
    acquireOptions: AcquireOptions = {},
  ): ToolHandle => {
    const holder: Holder = {
      id: nextId++,
      name: def.name,
      def,
      fingerprint:
        acquireOptions.fingerprint ??
        fingerprintOf({ ...def, exposedTo: acquireOptions.exposedTo }),
      options: acquireOptions,
      status: "unknown",
      error: null,
      enabled: acquireOptions.enabled !== false,
      released: false,
      registration: null,
      unmount: new AbortController(),
      withdraw: null,
      listeners: new Set(),
    };
    const handle = makeHandle(holder);
    if (disposed) {
      holder.released = true;
      holder.status = "released";
      return handle;
    }
    holders.add(holder);
    if (!lintOrFail(holder)) return handle;
    if (wantsRegistration(holder)) place(holder);
    else setStatus(holder, "disabled");
    return handle;
  };

  const liveHolders = (name: string): Holder[] =>
    [...holders]
      .filter((h) => h.name === name && !h.released)
      .sort((a, b) => a.id - b.id);

  const buildSnapshot = (): readonly RegistrySnapshotEntry[] =>
    Object.freeze(
      [...holders]
        .filter((h) => !h.released)
        .sort((a, b) => compareNames(a.name, b.name) || a.id - b.id)
        .map((h) => ({
          name: h.name,
          status: h.status,
          description: h.def.description,
          readOnly: h.def.annotations?.readOnlyHint === true,
          enabled: h.enabled,
          owner: h.options.owner ?? "",
          source: h.options.source ?? "app",
        })),
    );

  return {
    acquire,
    claims(name) {
      return liveHolders(name).map((h) => ({
        owner: h.options.owner ?? "",
        source: h.options.source ?? "app",
        status: h.status,
      }));
    },
    isClaimed(name, source) {
      return liveHolders(name).some(
        (h) => source === undefined || (h.options.source ?? "app") === source,
      );
    },
    support,
    get client() {
      return currentClient();
    },
    get budget() {
      return { ...budget };
    },
    getModelContext: resolveContext,
    getSnapshot() {
      if (snapshotStale) {
        snapshot = buildSnapshot();
        snapshotStale = false;
      }
      return snapshot;
    },
    subscribe(listener) {
      registryListeners.add(listener);
      return () => {
        registryListeners.delete(listener);
      };
    },
    activity,
    dispose() {
      disposed = true;
      for (const holder of [...holders]) releaseHolder(holder);
      flushJoinedAborts();
      support.stop();
      activity.clear();
    },
  };
}
