// A behavioural fake of `document.modelContext` for tests. Each preset pins one
// client shape observed on a real client: Chrome 150, 152, 153 and the ChatGPT
// desktop preload shim. Every row of `PROFILES` is an observed fact, so adding a
// new client version is one row. The `polyfill` preset is the exception: it is
// the in-page polyfill a page installs for itself, Chrome 152's row plus the
// marker `detectClient` reads.
import { POLYFILL_MARKER } from "../detect";
import {
  TOOL_NAME_PATTERN,
  type ExecuteToolInput,
  type ExecuteToolOptions,
  type GetToolsOptions,
  type ModelContextLike,
  type RegisteredToolLike,
  type RegisterToolOptions,
  type ToolAnnotations,
  type ToolDefinition,
} from "../types";

export type FakePreset =
  "chrome150" | "chrome152" | "chrome153" | "chatgpt" | "polyfill";

export const FAKE_PRESETS: readonly FakePreset[] = [
  "chrome150",
  "chrome152",
  "chrome153",
  "chatgpt",
  "polyfill",
];

export interface FakeChatGPTOptions {
  /** Observed tool-set changes the host tolerates per document before it disables WebMCP (default 10). */
  maxChanges?: number;
  /** Descriptor bytes of the current tool set the host tolerates (default 65,536). */
  maxDescriptorBytes?: number;
  /** Cap on one agent-side call, the host's CDP evaluate timeout (default 20,000 ms). */
  callTimeoutMs?: number;
}

export interface FakeModelContextOptions {
  /** Client shape to emulate. Default `chrome152`. */
  preset?: FakePreset;
  /** `deny` models `Permissions-Policy: tools=()`: every registration fails with NotAllowedError. */
  policy?: "allow" | "deny";
  /** Origin reported on registered tools. Defaults to `location.origin` when available. */
  origin?: string;
  chatgpt?: FakeChatGPTOptions;
}

export interface FakeRegisterCall {
  name: string;
  tool: ToolDefinition<any>;
  options: RegisterToolOptions | undefined;
}

export interface FakeAbortCall {
  name: string;
  reason: unknown;
}

export interface FakeExecuteCall {
  name: string;
  args: unknown;
}

export interface FakeToolchange {
  /** Sorted tool names at the moment the event was dispatched. */
  tools: string[];
}

export interface FakeBudget {
  /**
   * Observations (`observeTools()` or an agent-path `executeTool`) whose tool
   * set differed from the previous observation. Registrations between two
   * observations collapse into at most one change.
   */
  changes: number;
  /** UTF-8 size of the descriptors of the tool set at the last observation. */
  descriptorBytes: number;
  /** True once the host has cut the page off; stays true until a new fake is created. */
  disabled: boolean;
  reason: string | null;
}

export interface ChatGPTShimExtras {
  codexGetTools(): Array<RegisteredToolLike & { registrationId: string }>;
  codexExecuteTool(
    tool: { name: string; registrationId?: string },
    input: string,
  ): Promise<string>;
}

export type FakeModelContextObject = ModelContextLike &
  Partial<ChatGPTShimExtras> & {
    ontoolchange?: ((event: Event) => void) | null;
  };

export interface FakeModelContext {
  preset: FakePreset;
  modelContext: FakeModelContextObject;
  /** Defines `modelContext` on `target` (default `document`). Returns `uninstall`. */
  install(target?: object): () => void;
  uninstall(): void;
  /** Current registrations in `getTools()` shape, synchronously, sorted by name. */
  tools(): RegisteredToolLike[];
  /**
   * The host's list path: what the site-tools popover or the agent's tool
   * listing sees right now. On the ChatGPT preset each call is one observation
   * against `budget`; on the Chrome presets it is `tools()`.
   */
  observeTools(): RegisteredToolLike[];
  /**
   * Calls the tool the way a page-side caller would on Chrome (JSON string in,
   * JSON string out) or the agent path would on ChatGPT (one `observeTools()`
   * first, then `codexExecuteTool` with the listed registrationId, under the
   * host's call cap and budget cut-off). Resolves with the parsed result.
   */
  executeTool(
    name: string,
    args?: Record<string, unknown>,
    options?: ExecuteToolOptions,
  ): Promise<unknown>;
  calls: {
    register: FakeRegisterCall[];
    abort: FakeAbortCall[];
    execute: FakeExecuteCall[];
    toolchange: FakeToolchange[];
  };
  /** Ordered, human-readable trace of everything the fake did. */
  log: string[];
  /** Waits three macrotask turns so acks and toolchange events land. */
  settle(): Promise<void>;
  /** ChatGPT host-side limiter state; inert on the Chrome presets. */
  budget: FakeBudget;
}

interface Profile {
  registerReturnsPromise: boolean;
  /** When the host acknowledges a registration (the moment the Promise resolves). */
  ack: "microtask" | "macrotask";
  /** A signal that is already aborted when passed to registerTool. */
  preAborted: "warn" | "reject";
  getToolsAsync: boolean;
  toolchange: boolean;
  executeInput: "json-string" | "object";
  /** Second argument handed to a tool's execute. */
  executeContext: "none" | "signal" | "shim";
  /** What the caller receives when execute throws or rejects. */
  executeFailure: "unknown-error" | "original";
  /** Chrome <= 152: unregistering rejects page-side callers whose result is not yet committed. */
  cancelPendingOnUnregister: boolean;
  shape: "chrome" | "chatgpt";
  echoConsequentialHint: boolean;
}

const CHROME_152: Profile = {
  registerReturnsPromise: true,
  ack: "microtask",
  preAborted: "reject",
  getToolsAsync: true,
  toolchange: true,
  executeInput: "json-string",
  executeContext: "none",
  executeFailure: "unknown-error",
  cancelPendingOnUnregister: true,
  shape: "chrome",
  echoConsequentialHint: false,
};

const PROFILES: Record<FakePreset, Profile> = {
  chrome150: {
    registerReturnsPromise: false,
    ack: "microtask",
    preAborted: "warn",
    getToolsAsync: false,
    toolchange: true,
    executeInput: "json-string",
    executeContext: "none",
    executeFailure: "unknown-error",
    cancelPendingOnUnregister: true,
    shape: "chrome",
    echoConsequentialHint: false,
  },
  chrome152: CHROME_152,
  chrome153: {
    registerReturnsPromise: true,
    ack: "microtask",
    preAborted: "reject",
    getToolsAsync: true,
    toolchange: true,
    executeInput: "json-string",
    executeContext: "signal",
    executeFailure: "unknown-error",
    cancelPendingOnUnregister: false,
    shape: "chrome",
    echoConsequentialHint: true,
  },
  chatgpt: {
    registerReturnsPromise: true,
    ack: "macrotask",
    preAborted: "reject",
    getToolsAsync: true,
    toolchange: false,
    executeInput: "object",
    executeContext: "shim",
    executeFailure: "original",
    cancelPendingOnUnregister: false,
    shape: "chatgpt",
    echoConsequentialHint: false,
  },
  // The in-page polyfill emulates Chrome 152 exactly; the same object keeps the
  // two from drifting apart. Only the marker on the context tells them apart.
  polyfill: CHROME_152,
};

interface PendingCall {
  done: boolean;
  cancel(): void;
}

interface Registration {
  name: string;
  tool: ToolDefinition<any>;
  schemaJson: string | undefined;
  registrationId: string;
  /** Rejects the still-pending registerTool Promise; null once acknowledged. */
  rejectAck: ((reason: unknown) => void) | null;
  pending: Set<PendingCall>;
}

const DISABLED_MESSAGE =
  "WebMCP is disabled for this page because the site's WebMCP configuration exceeds supported limits";
const TRANSIENT_MESSAGE =
  "The operation failed for an unknown transient reason.";
const THREW_MESSAGE =
  "Tool was executed but the invocation failed. For example, the script function threw an error.";

const domException = (name: string, message: string): DOMException =>
  new DOMException(message, name);
const unknownError = (message: string): DOMException =>
  domException("UnknownError", message);

const errorName = (error: unknown): string =>
  error !== null && typeof error === "object" && "name" in error
    ? String(error.name)
    : String(error);

const compareNames = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

const utf8Length = (text: string): number =>
  new TextEncoder().encode(text).length;

const isAbortSignalLike = (value: unknown): value is AbortSignal =>
  value !== null &&
  typeof value === "object" &&
  "aborted" in value &&
  typeof (value as AbortSignal).addEventListener === "function";

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

interface ChromeImpl {
  registerTool(
    tool: ToolDefinition<any>,
    options?: RegisterToolOptions,
  ): void | Promise<void>;
  getTools(
    options?: GetToolsOptions,
  ): RegisteredToolLike[] | Promise<RegisteredToolLike[]>;
  executeTool(
    tool: RegisteredToolLike,
    input: ExecuteToolInput,
    options?: ExecuteToolOptions,
  ): Promise<string | null>;
}

/** Chromium's ModelContext: an EventTarget with a `toolchange` event and an `ontoolchange` handler attribute. */
class FakeChromeModelContext extends EventTarget implements ModelContextLike {
  #handler: ((event: Event) => void) | null = null;
  readonly #impl: ChromeImpl;

  constructor(impl: ChromeImpl) {
    super();
    this.#impl = impl;
  }

  registerTool(
    tool: ToolDefinition<any>,
    options?: RegisterToolOptions,
  ): void | Promise<void> {
    return this.#impl.registerTool(tool, options);
  }

  getTools(
    options?: GetToolsOptions,
  ): RegisteredToolLike[] | Promise<RegisteredToolLike[]> {
    return this.#impl.getTools(options);
  }

  executeTool(
    tool: RegisteredToolLike,
    input: ExecuteToolInput,
    options?: ExecuteToolOptions,
  ): Promise<string | null> {
    return this.#impl.executeTool(tool, input, options);
  }

  get ontoolchange(): ((event: Event) => void) | null {
    return this.#handler;
  }

  set ontoolchange(handler: ((event: Event) => void) | null) {
    if (this.#handler) this.removeEventListener("toolchange", this.#handler);
    this.#handler = handler ?? null;
    if (this.#handler) this.addEventListener("toolchange", this.#handler);
  }

  get [Symbol.toStringTag](): string {
    return "ModelContext";
  }
}

export function createFakeModelContext(
  options: FakeModelContextOptions = {},
): FakeModelContext {
  const preset = options.preset ?? "chrome152";
  const profile = PROFILES[preset];
  const policy = options.policy ?? "allow";
  const origin =
    options.origin ??
    (typeof location !== "undefined"
      ? location.origin
      : "https://placeholder.test");
  const chatgpt = {
    maxChanges: 10,
    maxDescriptorBytes: 65_536,
    callTimeoutMs: 20_000,
    ...options.chatgpt,
  };

  const registry = new Map<string, Registration>();
  const log: string[] = [];
  const calls: FakeModelContext["calls"] = {
    register: [],
    abort: [],
    execute: [],
    toolchange: [],
  };
  const budget: FakeBudget = {
    changes: 0,
    descriptorBytes: 0,
    disabled: false,
    reason: null,
  };
  let nextRegistrationId = 1;
  let lastObserved = "[]";

  const names = (): string[] => [...registry.keys()].sort(compareNames);
  const sortedRegistrations = (): Registration[] =>
    names().map((name) => registry.get(name)!);

  // ---- registration -------------------------------------------------------

  function prepare(tool: unknown, opts: unknown): Registration {
    if (!isPlainObject(tool))
      throw new TypeError("registerTool: argument 1 is not an object.");
    const { name, description, execute, inputSchema } = tool as Partial<
      ToolDefinition<any>
    >;
    if (typeof name !== "string")
      throw new TypeError(
        "registerTool: required member 'name' is not a string.",
      );
    if (typeof description !== "string") {
      throw new TypeError(
        "registerTool: required member 'description' is not a string.",
      );
    }
    if (typeof execute !== "function") {
      throw new TypeError(
        "registerTool: required member 'execute' is not a function.",
      );
    }
    if (inputSchema !== undefined && !isPlainObject(inputSchema)) {
      throw new TypeError("registerTool: 'inputSchema' is not an object.");
    }
    if (opts !== undefined && !isPlainObject(opts))
      throw new TypeError("registerTool: argument 2 is not an object.");
    const signal = (opts as RegisterToolOptions | undefined)?.signal;
    if (signal !== undefined && !isAbortSignalLike(signal)) {
      throw new TypeError("registerTool: 'signal' is not an AbortSignal.");
    }
    let schemaJson: string | undefined;
    if (inputSchema !== undefined) {
      try {
        schemaJson = JSON.stringify(inputSchema);
      } catch (error) {
        throw new TypeError(
          `registerTool: 'inputSchema' is not serialisable (${errorName(error)}).`,
        );
      }
    }
    if (policy === "deny") {
      throw domException(
        "NotAllowedError",
        'Access to the feature "tools" is disallowed by permissions policy.',
      );
    }
    if (!TOOL_NAME_PATTERN.test(name)) {
      throw new TypeError(
        `registerTool: invalid tool name ${JSON.stringify(name)}.`,
      );
    }
    if (description === "")
      throw domException("InvalidStateError", "Description is required.");
    const exposedTo = (opts as RegisterToolOptions | undefined)?.exposedTo;
    if (profile.shape === "chrome" && exposedTo?.includes("*")) {
      throw domException(
        "SecurityError",
        "Only secure origins are allowed in the exposedTo list.",
      );
    }
    if (registry.has(name)) {
      throw domException(
        "InvalidStateError",
        profile.shape === "chatgpt"
          ? `WebMCP tool ${JSON.stringify(name)} is already registered.`
          : "Duplicate tool name",
      );
    }
    return {
      name,
      tool: tool as unknown as ToolDefinition<any>,
      schemaJson,
      registrationId: `placeholder-registration-${nextRegistrationId++}`,
      rejectAck: null,
      pending: new Set(),
    };
  }

  function add(reg: Registration, signal: AbortSignal | undefined): void {
    registry.set(reg.name, reg);
    if (signal)
      signal.addEventListener("abort", () => unregister(reg, signal.reason), {
        once: true,
      });
    onMutation();
  }

  function unregister(reg: Registration, reason: unknown): void {
    registry.delete(reg.name);
    calls.abort.push({ name: reg.name, reason });
    log.push(`abort ${reg.name}`);
    reg.rejectAck?.(reason);
    if (profile.cancelPendingOnUnregister) {
      for (const call of [...reg.pending]) call.cancel();
    }
    onMutation();
  }

  function registerTool(
    tool: ToolDefinition<any>,
    opts?: RegisterToolOptions,
  ): void | Promise<void> {
    const name = isPlainObject(tool) ? String(tool.name) : String(tool);
    calls.register.push({ name, tool, options: opts });
    log.push(`register ${name}`);

    if (!profile.registerReturnsPromise) {
      let reg: Registration;
      try {
        reg = prepare(tool, opts);
      } catch (error) {
        log.push(`register-throw ${name} ${errorName(error)}`);
        throw error;
      }
      if (opts?.signal?.aborted) {
        // Chrome 149/150: console warning, no throw, tool not registered.
        log.push(`register-ignored ${name} pre-aborted`);
        return undefined;
      }
      add(reg, opts?.signal);
      log.push(`registered ${name}`);
      return undefined;
    }

    return new Promise<void>((resolve, reject) => {
      let reg: Registration;
      try {
        reg = prepare(tool, opts);
      } catch (error) {
        log.push(`register-rejected ${name} ${errorName(error)}`);
        reject(error);
        return;
      }
      const signal = opts?.signal;
      if (signal?.aborted) {
        log.push(
          `register-rejected ${name} ${errorName(signal.reason)} pre-aborted`,
        );
        reject(signal.reason);
        return;
      }
      add(reg, signal);
      reg.rejectAck = (reason) => {
        reg.rejectAck = null;
        log.push(`register-rejected ${name} ${errorName(reason)}`);
        reject(reason);
      };
      const ack = () => {
        if (reg.rejectAck === null) return;
        reg.rejectAck = null;
        log.push(`registered ${name}`);
        resolve();
      };
      if (profile.ack === "microtask") queueMicrotask(ack);
      else setTimeout(ack, 0);
    });
  }

  // ---- mutation observers -------------------------------------------------

  // Chrome dispatches `toolchange` per mutation. The ChatGPT shim has no event:
  // its host only notices a mutation the next time it lists the tools, so a
  // registration on its own touches no counter.
  function onMutation(): void {
    if (profile.toolchange) setTimeout(dispatchToolchange, 0);
  }

  let eventTarget: EventTarget | null = null;

  function dispatchToolchange(): void {
    const snapshot = names();
    calls.toolchange.push({ tools: snapshot });
    log.push(`toolchange [${snapshot.join(",")}]`);
    eventTarget?.dispatchEvent(new Event("toolchange"));
  }

  // ---- listing ------------------------------------------------------------

  function echoAnnotations(
    annotations: ToolAnnotations | undefined,
  ): ToolAnnotations | null {
    if (profile.shape === "chatgpt")
      return annotations ? { ...annotations } : null;
    if (!annotations) return null;
    const echoed: ToolAnnotations = {
      readOnlyHint: annotations.readOnlyHint === true,
      untrustedContentHint: annotations.untrustedContentHint === true,
    };
    if (profile.echoConsequentialHint)
      echoed.consequentialHint = annotations.consequentialHint === true;
    return echoed;
  }

  function toRegistered(reg: Registration): RegisteredToolLike {
    if (profile.shape === "chrome") {
      const listed: RegisteredToolLike = {
        name: reg.name,
        title: reg.tool.title ?? "",
        description: reg.tool.description,
        origin,
        annotations: echoAnnotations(reg.tool.annotations),
      };
      if (reg.schemaJson !== undefined) listed.inputSchema = reg.schemaJson;
      if (typeof window !== "undefined") listed.window = window;
      return listed;
    }
    const listed: RegisteredToolLike = {
      name: reg.name,
      description: reg.tool.description,
      inputSchema: reg.schemaJson ?? null,
      origin,
      pageUrl: typeof location !== "undefined" ? location.href : origin,
    };
    if (reg.tool.title !== undefined) listed.title = reg.tool.title;
    const annotations = echoAnnotations(reg.tool.annotations);
    if (annotations) listed.annotations = annotations;
    return listed;
  }

  function tools(): RegisteredToolLike[] {
    return sortedRegistrations().map(toRegistered);
  }

  function getTools(): RegisteredToolLike[] | Promise<RegisteredToolLike[]> {
    const list = tools();
    return profile.getToolsAsync ? Promise.resolve(list) : list;
  }

  function codexGetTools(): Array<
    RegisteredToolLike & { registrationId: string }
  > {
    return sortedRegistrations().map((reg) => ({
      ...toRegistered(reg),
      registrationId: reg.registrationId,
    }));
  }

  // The ChatGPT host lists the page's tools once per agent turn (and whenever
  // the site-tools popover opens) and counts a listing whose tool set differs
  // from the previous listing as one change against a per-document budget.
  // Past the budget the agent path is cut off; the list path keeps answering.
  function recordObservation(): void {
    if (budget.disabled) return;
    const descriptors = sortedRegistrations().map((reg) => ({
      name: reg.name,
      description: reg.tool.description,
      inputSchema: reg.schemaJson ?? null,
    }));
    const serialized = JSON.stringify(descriptors);
    if (serialized === lastObserved) return;
    lastObserved = serialized;
    budget.changes += 1;
    budget.descriptorBytes = utf8Length(serialized);
    log.push(`chatgpt-change ${budget.changes} ${budget.descriptorBytes}B`);
    if (budget.changes > chatgpt.maxChanges) {
      budget.disabled = true;
      budget.reason = `tool-set changes exceeded ${chatgpt.maxChanges}`;
    } else if (budget.descriptorBytes > chatgpt.maxDescriptorBytes) {
      budget.disabled = true;
      budget.reason = `descriptor bytes exceeded ${chatgpt.maxDescriptorBytes}`;
    }
    if (budget.disabled) log.push(`chatgpt-disabled ${budget.reason}`);
  }

  function observeTools(): RegisteredToolLike[] {
    return profile.shape === "chrome" ? tools() : observeChatGPT();
  }

  function observeChatGPT(): Array<
    RegisteredToolLike & { registrationId: string }
  > {
    log.push(`observe [${names().join(",")}]`);
    recordObservation();
    return codexGetTools();
  }

  // ---- execution ----------------------------------------------------------

  function serializeResult(result: unknown): string | null {
    if (profile.shape === "chatgpt") {
      const value = result === undefined ? null : result;
      let serialized: string | undefined;
      try {
        serialized = JSON.stringify(value);
      } catch {
        serialized = undefined;
      }
      if (serialized === undefined)
        throw new Error("WebMCP tool result is not JSON-serializable.");
      return serialized;
    }
    if (result === undefined) return null;
    const serialized = JSON.stringify(result);
    return serialized === undefined ? null : serialized;
  }

  function invoke(
    name: string,
    args: unknown,
    callerSignal: AbortSignal | undefined,
    resolve: (value: string | null) => void,
    reject: (reason: unknown) => void,
  ): void {
    const reg = registry.get(name);
    if (!reg) {
      reject(
        profile.shape === "chrome"
          ? unknownError(TRANSIENT_MESSAGE)
          : new Error(`WebMCP tool not found: ${JSON.stringify(name)}`),
      );
      return;
    }
    calls.execute.push({ name, args });
    log.push(`execute ${name}`);

    const pending: PendingCall = {
      done: false,
      cancel() {
        if (pending.done) return;
        pending.done = true;
        reg.pending.delete(pending);
        log.push(`caller-rejected ${name} UnknownError`);
        reject(unknownError(TRANSIENT_MESSAGE));
      },
    };
    reg.pending.add(pending);
    const finish = (deliver: () => void): void => {
      reg.pending.delete(pending);
      if (pending.done) return;
      pending.done = true;
      deliver();
    };

    if (callerSignal) {
      const onCallerAbort = () =>
        finish(() => {
          log.push(`caller-aborted ${name}`);
          reject(callerSignal.reason);
        });
      if (callerSignal.aborted) {
        onCallerAbort();
        return;
      }
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }

    const execute = reg.tool.execute as (
      args: unknown,
      ctx?: unknown,
    ) => unknown;
    let outcome: Promise<unknown>;
    try {
      if (profile.executeContext === "none")
        outcome = Promise.resolve(execute(args));
      else if (profile.executeContext === "signal") {
        outcome = Promise.resolve(
          execute(args, { signal: new AbortController().signal }),
        );
      } else {
        outcome = Promise.resolve(
          execute(args, {
            async requestUserInteraction() {
              throw new Error(
                "requestUserInteraction is not supported by the Codex WebMCP shim.",
              );
            },
          }),
        );
      }
    } catch (error) {
      outcome = Promise.reject(error);
    }

    // The result crosses to the host and back; the caller sees it one microtask
    // after settle. Chrome <= 152 rejects the caller if the registration is
    // aborted before that hop (see PendingCall.cancel). Chrome replaces a
    // failure with a generic UnknownError; the ChatGPT shim forwards it as is.
    outcome.then(
      (result) => {
        log.push(`executed ${name}`);
        queueMicrotask(() =>
          finish(() => {
            try {
              resolve(serializeResult(result));
            } catch (error) {
              reject(error);
            }
          }),
        );
      },
      (error) => {
        log.push(`execute-failed ${name} ${errorName(error)}`);
        const surfaced =
          profile.executeFailure === "original"
            ? error
            : unknownError(THREW_MESSAGE);
        queueMicrotask(() => finish(() => reject(surfaced)));
      },
    );
  }

  function executeToolChrome(
    tool: RegisteredToolLike,
    input: ExecuteToolInput,
    opts?: ExecuteToolOptions,
  ): Promise<string | null> {
    return new Promise((resolve, reject) => {
      if (!isPlainObject(tool) || typeof tool.name !== "string") {
        reject(
          new TypeError("executeTool: argument 1 is not a RegisteredTool."),
        );
        return;
      }
      if (input === undefined) {
        reject(
          new TypeError(
            "executeTool: 2 arguments required, but only 1 present.",
          ),
        );
        return;
      }
      if (typeof input !== "string") {
        reject(unknownError("Failed to parse input arguments"));
        return;
      }
      let args: unknown;
      try {
        args = JSON.parse(input);
      } catch {
        reject(unknownError("Failed to parse input arguments"));
        return;
      }
      invoke(tool.name, args, opts?.signal, resolve, reject);
    });
  }

  function executeToolChatGPT(
    tool: RegisteredToolLike,
    input: ExecuteToolInput,
  ): Promise<string | null> {
    return new Promise((resolve, reject) => {
      if (!isPlainObject(input)) {
        reject(new Error("WebMCP executeTool requires an object input."));
        return;
      }
      let args: unknown;
      try {
        const serialized = JSON.stringify(input);
        if (serialized === undefined) throw new Error();
        args = JSON.parse(serialized);
      } catch {
        reject(
          new Error(
            "WebMCP executeTool requires a JSON-serializable object input.",
          ),
        );
        return;
      }
      invoke(String(tool?.name), args, undefined, resolve, reject);
    });
  }

  function codexExecuteTool(
    tool: { name: string; registrationId?: string },
    input: string,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      let args: unknown;
      try {
        if (typeof input !== "string") throw new Error();
        args = JSON.parse(input);
      } catch {
        reject(
          new Error("WebMCP executeTool requires a JSON-stringified input."),
        );
        return;
      }
      if (!isPlainObject(args)) {
        reject(new Error("WebMCP executeTool requires an object input."));
        return;
      }
      const name = String(tool?.name);
      const reg = registry.get(name);
      if (reg && reg.registrationId !== tool.registrationId) {
        reject(
          new Error(
            `WebMCP tool ${JSON.stringify(name)} is stale. Call fetchTools() again.`,
          ),
        );
        return;
      }
      invoke(
        name,
        args,
        undefined,
        (value) => resolve(value ?? "null"),
        reject,
      );
    });
  }

  async function executeToolHelper(
    name: string,
    args: Record<string, unknown> = {},
    opts?: ExecuteToolOptions,
  ): Promise<unknown> {
    if (profile.shape === "chatgpt") {
      // The agent turn starts by listing the tools; that listing is what the
      // call below addresses, registrationId included.
      const observed = observeChatGPT();
      if (budget.disabled) throw new Error(DISABLED_MESSAGE);
      const listed = observed.find((tool) => tool.name === name);
      const handle = listed
        ? { name, registrationId: listed.registrationId }
        : { name };
      const call = codexExecuteTool(handle, JSON.stringify(args));
      call.catch(() => {});
      const raw = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            reject(
              domException(
                "TimeoutError",
                `WebMCP tool call timed out after ${chatgpt.callTimeoutMs} ms.`,
              ),
            ),
          chatgpt.callTimeoutMs,
        );
        call.then(
          (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          (error) => {
            clearTimeout(timer);
            reject(error);
          },
        );
      });
      return JSON.parse(raw);
    }
    const listed = (await getTools()).find((tool) => tool.name === name);
    const handle: RegisteredToolLike = listed ?? { name, description: "" };
    const raw = await executeToolChrome(handle, JSON.stringify(args), opts);
    return raw === null ? null : JSON.parse(raw);
  }

  // ---- context object -----------------------------------------------------

  let modelContext: FakeModelContextObject;
  if (profile.shape === "chrome") {
    const chrome = new FakeChromeModelContext({
      registerTool,
      getTools,
      executeTool: executeToolChrome,
    });
    eventTarget = chrome;
    modelContext = chrome;
  } else {
    modelContext = Object.freeze({
      codexExecuteTool,
      codexGetTools,
      executeTool: executeToolChatGPT,
      getTools,
      registerTool,
    });
  }
  if (preset === "polyfill") {
    // An own property so a `POLYFILL_MARKER in context` test sees it, and
    // non-enumerable so `Object.keys` and a JSON view of the context are the
    // same as on the Chrome presets.
    Object.defineProperty(modelContext, POLYFILL_MARKER, {
      value: true,
      enumerable: false,
    });
  }

  // ---- install ------------------------------------------------------------

  let installed: {
    target: object;
    previous: PropertyDescriptor | undefined;
  } | null = null;

  function uninstall(): void {
    if (!installed) return;
    const { target, previous } = installed;
    installed = null;
    if (previous) Object.defineProperty(target, "modelContext", previous);
    else delete (target as { modelContext?: unknown }).modelContext;
  }

  function install(target?: object): () => void {
    const host =
      target ?? (typeof document !== "undefined" ? document : undefined);
    if (!host)
      throw new TypeError(
        "install: no target given and no document in this environment.",
      );
    uninstall();
    installed = {
      target: host,
      previous: Object.getOwnPropertyDescriptor(host, "modelContext"),
    };
    Object.defineProperty(host, "modelContext", {
      value: modelContext,
      configurable: true,
      enumerable: false,
      writable: false,
    });
    return uninstall;
  }

  async function settle(): Promise<void> {
    for (let i = 0; i < 3; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return {
    preset,
    modelContext,
    install,
    uninstall,
    tools,
    observeTools,
    executeTool: executeToolHelper,
    calls,
    log,
    settle,
    budget,
  };
}
