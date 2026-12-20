// React context for the registry, the tool host (commit/touched plumbing
// behind ExecuteContext) and <ToolScope>. Every hook works without a
// provider: a module-level default registry is created on first use and the
// host falls back to a macrotask `commit()`.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  createRegistry,
  type ActivityStoreOptions,
  type AdapterKind,
  type ModelContextLike,
  type Registry,
} from "model-context";

/** Recorded by `ctx.touched(ids)`: which elements the last tool call changed. */
export interface TouchedMarker {
  tool: string;
  invocationId: string;
  ids: readonly string[];
  at: number;
}

/**
 * What `useWebMCPTool` needs from its surroundings: the registry and the
 * pieces of ExecuteContext that only a React tree can provide.
 */
export interface ToolHost {
  registry: Registry;
  /** Resolves after the next React commit (see `ModelContextProvider`). */
  commit(): Promise<void>;
  touched(marker: TouchedMarker): void;
  subscribeTouched(listener: () => void): () => void;
  getTouched(): TouchedMarker | null;
  nextInvocationId(): string;
}

export interface ScopeValue {
  /** Joined prefix of every enclosing <ToolScope>; empty at the root. */
  prefix: string;
  enabled: boolean;
  /** `undefined` leaves the choice to the registry (sticky on the ChatGPT shim). */
  sticky: boolean | undefined;
  exposedTo: string[] | undefined;
}

export const ROOT_SCOPE: ScopeValue = Object.freeze({
  prefix: "",
  enabled: true,
  sticky: undefined,
  exposedTo: undefined,
});

export const ScopeContext = createContext<ScopeValue>(ROOT_SCOPE);

/**
 * Joins a scope prefix and a tool name with `.`; a prefix ending in `.`,
 * `_` or `-` is used as-is. Either side may be empty.
 */
export function joinToolName(prefix: string, name: string): string {
  if (prefix === "") return name;
  if (name === "") return prefix;
  return /[._-]$/.test(prefix) ? prefix + name : `${prefix}.${name}`;
}

// ---- default host (no provider) -------------------------------------------

let defaultRegistry: Registry | null = null;
let invocationCounter = 0;

/** The registry used by hooks rendered outside a <ModelContextProvider>. */
export function getDefaultRegistry(): Registry {
  if (defaultRegistry === null) defaultRegistry = createRegistry();
  return defaultRegistry;
}

const nextInvocationId = (): string => {
  invocationCounter += 1;
  return `inv_${invocationCounter}`;
};

const macrotask = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

let fallbackHost: ToolHost | null = null;

/**
 * Host used outside a provider. `commit()` cannot observe React commits from
 * here, so it resolves after a macrotask (React commits default-lane work in a
 * scheduler task); `touched` markers are kept per host.
 */
function getFallbackHost(): ToolHost {
  if (fallbackHost === null) {
    const store = createTouchedStore();
    fallbackHost = {
      get registry() {
        return getDefaultRegistry();
      },
      commit: macrotask,
      touched: store.set,
      subscribeTouched: store.subscribe,
      getTouched: store.get,
      nextInvocationId,
    };
  }
  return fallbackHost;
}

function createTouchedStore() {
  const listeners = new Set<() => void>();
  let marker: TouchedMarker | null = null;
  return {
    get: () => marker,
    set: (next: TouchedMarker) => {
      marker = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const HostContext = createContext<ToolHost | null>(null);

export function useHost(): ToolHost {
  return useContext(HostContext) ?? getFallbackHost();
}

/** The registry of the nearest <ModelContextProvider>, or the module default without one. */
export function useRegistry(): Registry {
  return useHost().registry;
}

export function useScope(): ScopeValue {
  return useContext(ScopeContext);
}

// ---- provider --------------------------------------------------------------

export interface ModelContextProviderProps {
  /** A registry to share; takes precedence over the other registry options. */
  registry?: Registry;
  /** The `modelContext` object (or resolver) for a registry created by the provider; tests inject a fake here. */
  modelContext?: ModelContextLike | (() => ModelContextLike | undefined);
  adapter?: AdapterKind;
  /** Emit dev warnings; read when the registry is created. */
  dev?: boolean;
  /** Sink for dev warnings; read when the registry is created. */
  warn?: (message: string) => void;
  /** Sizes the activity feed of a registry created by the provider (`maxEntries`, `maxArgsChars`); read when the registry is created. */
  activity?: ActivityStoreOptions;
  children?: ReactNode;
}

const bump = (count: number): number => count + 1;

/**
 * Supplies the registry and implements `ctx.commit()`: a call queues a
 * resolver and schedules a state update on the provider; React batches that
 * update with the ones the tool queued just before, so the provider's
 * deps-less effect runs after the commit that contains them and resolves the
 * queue. The provider does not dispose a registry it created: holders release
 * themselves and the support poll is refcounted, so nothing is left running.
 */
export function ModelContextProvider({
  registry: registryProp,
  modelContext,
  adapter,
  dev,
  warn,
  activity,
  children,
}: ModelContextProviderProps) {
  // `dev`, `warn` and `activity` are read when the registry is created; a
  // later change does not rebuild it.
  const registry = useMemo(() => {
    if (registryProp) return registryProp;
    const options: Parameters<typeof createRegistry>[0] = {};
    if (modelContext !== undefined) options.modelContext = modelContext;
    if (adapter !== undefined) options.adapter = adapter;
    if (dev !== undefined) options.dev = dev;
    if (warn !== undefined) options.warn = warn;
    if (activity !== undefined) options.activity = activity;
    return createRegistry(options);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see the comment above
  }, [registryProp, modelContext, adapter]);

  const pending = useRef<Array<() => void>>([]);
  const mounted = useRef(false);
  const [, requestCommit] = useReducer(bump, 0);

  const flush = () => {
    if (pending.current.length === 0) return;
    const resolvers = pending.current;
    pending.current = [];
    for (const resolve of resolvers) resolve();
  };

  // Deps-less on purpose: runs after every commit of the provider.
  useEffect(() => {
    flush();
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      flush();
    };
  }, []);

  const commit = useCallback((): Promise<void> => {
    if (!mounted.current) return macrotask();
    return new Promise<void>((resolve) => {
      pending.current.push(resolve);
      requestCommit();
    });
  }, []);

  const touchedStore = useMemo(createTouchedStore, []);

  const host = useMemo<ToolHost>(
    () => ({
      registry,
      commit,
      touched: touchedStore.set,
      subscribeTouched: touchedStore.subscribe,
      getTouched: touchedStore.get,
      nextInvocationId,
    }),
    [registry, commit, touchedStore],
  );

  return <HostContext.Provider value={host}>{children}</HostContext.Provider>;
}

const getServerTouched = (): TouchedMarker | null => null;

/** The marker recorded by the most recent `ctx.touched(ids)` call; `null` on the server and before any call. */
export function useTouched(): TouchedMarker | null {
  const host = useHost();
  return useSyncExternalStore(
    host.subscribeTouched,
    host.getTouched,
    getServerTouched,
  );
}
