// The hook surface on top of the registry. Render is pure: only names and a
// content fingerprint are computed. Closures are published to refs in a
// layout effect; registration happens in a passive effect and is released in
// its cleanup, so StrictMode's setup -> cleanup -> setup and a same-commit
// handoff between two components cost no browser calls (the registry defers
// the abort). All hooks are no-ops on the server: effects never run there and
// every external-store snapshot starts as 'unknown'.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  confirmWithoutHost,
  fingerprintOf,
  type AcquireOptions,
  type ArgsOf,
  type ConfirmationInput,
  type ConfirmationResult,
  type ExecuteContext,
  type JsonSchema,
  type ToolAnnotations,
  type ToolDefinition,
  type ToolHandle,
  type ToolStatus,
  type UpdateOptions,
} from "model-context";
import { joinToolName, useHost, useScope, type ToolHost } from "./context";

/** Second argument of a hook-registered tool's `execute`. */
export interface ToolExecuteContext extends ExecuteContext {
  /**
   * Resolves after the next React commit that contains the updates queued
   * before the call (a heuristic: updates on another lane may commit
   * separately). Safe to await even when that commit unmounts the tool's
   * owner: the registry drains in-flight calls before it aborts.
   */
  commit(): Promise<void>;
  /** Marks the elements this call changed, for highlighting via `useTouched()`. */
  touched(ids: readonly string[]): void;
  /**
   * Asks the human in the page through the collaboration layer's confirmation
   * host. Resolves `{ confirmed: false, reason: 'awaiting_user_confirmation' }`
   * when nothing above the tool can ask, or when the wait times out; the tool
   * should then answer rather than hold the call open.
   */
  confirm(request: ConfirmationInput): Promise<ConfirmationResult>;
  invocationId: string;
}

/** A tool as written in a component; `execute` is called with the latest committed closure. */
export interface WebMCPToolDefinition<S extends JsonSchema | undefined = JsonSchema | undefined> {
  /** `[A-Za-z0-9_.-]{1,128}` after the <ToolScope> prefix and the optional instance suffix. */
  name: string;
  title?: string;
  description: string;
  inputSchema?: S;
  annotations?: ToolAnnotations;
  /** Secure origins allowed to see the tool; defaults to the nearest <ToolScope exposedTo>. */
  exposedTo?: string[];
  execute(args: ArgsOf<S>, ctx: ToolExecuteContext): unknown;
  /** Maps a thrown error to the value returned to the agent; default `{ ok: false, error: { code, message } }`. */
  onError?(error: unknown, args: ArgsOf<S>): unknown;
}

export interface WebMCPToolOptions {
  /** `false` releases the registration, or gates execute with SCOPE_INACTIVE when sticky. Combined with the scope's `enabled`. */
  enabled?: boolean;
  /** Abort in-flight executions on unmount and unregister at once (skips the drain). Default false. */
  cancelOnUnmount?: boolean;
  /** Keep the browser registration while disabled. Defaults to the scope's value, then to the registry's client default. */
  sticky?: boolean;
  /** Append a sanitised `useId()` suffix so several instances of one component coexist. */
  unique?: boolean;
  /** Validate `args` against `inputSchema` before execute (default true). */
  validateInput?: boolean;
  /** Label used in dev warnings (a component name). */
  owner?: string;
}

export interface ToolRegistration {
  /** The full name as registered (scope prefix and instance suffix applied). */
  name: string;
  status: ToolStatus;
  error: unknown;
  registered: boolean;
}

const useIsomorphicLayoutEffect = typeof document !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Makes any string a valid tool name: characters outside `[A-Za-z0-9_.-]`
 * become `_` and the result is cut at 128. React 19.2's `useId()` (`_r_0_`)
 * passes unchanged; older formats (`:r0:`, `«r0»`) and an `identifierPrefix`
 * such as `app:` are rewritten.
 */
export function sanitizeToolName(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_.-]/g, "_");
  return cleaned.length > 128 ? cleaned.slice(0, 128) : cleaned;
}

/** A sanitised `useId()`, usable as a tool-name suffix. */
export function useToolId(): string {
  return sanitizeToolName(useId());
}

// ---- shared pieces ---------------------------------------------------------

const noopUnsubscribe = () => {};

/** A `useSyncExternalStore` source over a handle created in an effect. */
function useHandleStore() {
  const ref = useRef<{ handle: ToolHandle | null; listeners: Set<() => void>; unsubscribe: () => void }>(null);
  if (ref.current === null) ref.current = { handle: null, listeners: new Set(), unsubscribe: noopUnsubscribe };
  const state = ref.current;
  const notify = () => {
    for (const listener of [...state.listeners]) listener();
  };
  const subscribe = useCallback(
    (listener: () => void) => {
      state.listeners.add(listener);
      return () => {
        state.listeners.delete(listener);
      };
    },
    [state],
  );
  const attach = (handle: ToolHandle) => {
    state.unsubscribe();
    state.handle = handle;
    state.unsubscribe = handle.subscribe(notify);
    notify();
    return () => {
      if (state.handle !== handle) return;
      state.unsubscribe();
      state.unsubscribe = noopUnsubscribe;
      state.handle = null;
      notify();
    };
  };
  return { state, subscribe, attach };
}

const serverStatus = (): ToolStatus => "unknown";
const serverError = (): unknown => null;

type Enriched = (args: unknown, ctx: ExecuteContext) => unknown;

/** Wraps a definition's `execute` so calls read the latest closure and receive the React extras. */
function enrichedExecute(
  hostRef: { current: ToolHost },
  nameRef: { current: string },
  latest: () => WebMCPToolDefinition<any> | undefined,
): Enriched {
  return (args, ctx) => {
    const def = latest();
    if (!def) throw new Error(`Tool "${nameRef.current}" has no definition.`);
    const host = hostRef.current;
    const invocationId = host.nextInvocationId();
    const tool = nameRef.current;
    const execute = def.execute as (args: unknown, ctx: ToolExecuteContext) => unknown;
    // `confirm` arrives on the context when the collaboration layer wraps the registry.
    const confirm = (ctx as Partial<Pick<ToolExecuteContext, "confirm">>).confirm ?? confirmWithoutHost;
    return execute(args, {
      signal: ctx.signal,
      invocationId,
      commit: () => hostRef.current.commit(),
      touched: (ids) => hostRef.current.touched({ tool, invocationId, ids: [...ids], at: Date.now() }),
      confirm,
    });
  };
}

function descriptorFrom(name: string, def: WebMCPToolDefinition<any>, execute: Enriched): ToolDefinition<any> {
  const descriptor: ToolDefinition<any> = { name, description: def.description, execute };
  if (def.title !== undefined) descriptor.title = def.title;
  if (def.inputSchema !== undefined) descriptor.inputSchema = def.inputSchema;
  if (def.annotations !== undefined) descriptor.annotations = def.annotations;
  return descriptor;
}

// ---- useWebMCPTool ---------------------------------------------------------

/**
 * Registers one tool for the lifetime of the component. Re-renders never
 * re-register: only a change of the agent-visible descriptor (name, title,
 * description, inputSchema, annotations, exposedTo) does, through
 * `handle.update`, which aborts and registers anew.
 */
export function useWebMCPTool<S extends JsonSchema | undefined = undefined>(
  def: WebMCPToolDefinition<S>,
  options: WebMCPToolOptions = {},
): ToolRegistration {
  const host = useHost();
  const scope = useScope();
  const registry = host.registry;
  const reactId = useId();
  const name = joinToolName(scope.prefix, def.name) + (options.unique ? sanitizeToolName(reactId) : "");
  const exposedTo = def.exposedTo ?? scope.exposedTo;
  const fingerprint = useMemo(
    () =>
      fingerprintOf({
        name,
        title: def.title,
        description: def.description,
        inputSchema: def.inputSchema,
        annotations: def.annotations,
        exposedTo,
      }),
    [name, def.title, def.description, def.inputSchema, def.annotations, exposedTo],
  );
  const enabled = scope.enabled && options.enabled !== false;
  const sticky = options.sticky ?? scope.sticky;
  const cancelOnUnmount = options.cancelOnUnmount === true;
  const validateInput = options.validateInput !== false;
  const owner = options.owner;
  const hasOnError = typeof def.onError === "function";

  // Closures are published in a layout effect on every commit, so a call
  // arriving between commit and passive effects sees committed state.
  const latest = useRef({ def: def as WebMCPToolDefinition<any>, name, fingerprint, enabled, exposedTo, host });
  useIsomorphicLayoutEffect(() => {
    latest.current = { def, name, fingerprint, enabled, exposedTo, host };
  });

  const hostRef = useRef(host);
  const nameRef = useRef(name);
  const wrapped = useRef<{ execute: Enriched; onError: NonNullable<AcquireOptions["onError"]> }>(null);
  if (wrapped.current === null) {
    wrapped.current = {
      execute: enrichedExecute(hostRef, nameRef, () => latest.current.def),
      onError: (error, args) => latest.current.def.onError?.(error, args as ArgsOf<S>),
    };
  }
  const { state, subscribe, attach } = useHandleStore();

  useEffect(() => {
    hostRef.current = latest.current.host;
    nameRef.current = latest.current.name;
    const current = latest.current;
    const acquireOptions: AcquireOptions = {
      fingerprint: current.fingerprint,
      enabled: current.enabled,
      cancelOnUnmount,
      validateInput,
      source: "app",
    };
    if (sticky !== undefined) acquireOptions.sticky = sticky;
    if (current.exposedTo !== undefined) acquireOptions.exposedTo = current.exposedTo;
    if (owner !== undefined) acquireOptions.owner = owner;
    if (typeof current.def.onError === "function") acquireOptions.onError = wrapped.current!.onError;
    const handle = registry.acquire(descriptorFrom(current.name, current.def, wrapped.current!.execute), acquireOptions);
    const detach = attach(handle);
    return () => {
      detach();
      handle.release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- descriptor changes go through update() below
  }, [registry, name, sticky, cancelOnUnmount, validateInput, owner]);

  useEffect(() => {
    const handle = state.handle;
    if (!handle) return;
    hostRef.current = latest.current.host;
    nameRef.current = latest.current.name;
    const current = latest.current;
    const updateOptions: UpdateOptions = {
      fingerprint: current.fingerprint,
      enabled: current.enabled,
      exposedTo: current.exposedTo,
      onError: hasOnError ? wrapped.current!.onError : undefined,
    };
    handle.update(descriptorFrom(current.name, current.def, wrapped.current!.execute), updateOptions);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the deps are the values the update carries
  }, [state, host, fingerprint, enabled, hasOnError]);

  const status = useSyncExternalStore(subscribe, () => state.handle?.status ?? "unknown", serverStatus);
  const error = useSyncExternalStore(subscribe, () => state.handle?.error ?? null, serverError);
  return { name, status, error, registered: status === "registered" };
}
