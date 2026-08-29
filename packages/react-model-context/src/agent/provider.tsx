// The collaboration layer: <AgentProvider> keeps a queue of confirmation
// requests, gives tools below it `ctx.confirm`, and links the confirmation
// outcome, the invocation id and the `ctx.touched()` ids onto the entry the
// registry's activity feed opened for the call. It composes with
// <ModelContextProvider> (it wraps the registry of the nearest one) or creates
// one from the same props. The feed itself belongs to the registry, so the
// activity hooks read it with or without a provider. Consumers read through
// useSyncExternalStore, so server render and hydration see an empty feed, an
// idle agent and no pending request.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  createConfirmationStore,
  wrapRegistry,
  type ActivityStore,
  type ConfirmationInput,
  type ConfirmationResult,
  type ConfirmationStore,
  type ExecuteContext,
  type RegistryExecuteContext,
} from "model-context";
import {
  HostContext,
  ModelContextProvider,
  useHost,
  type ModelContextProviderProps,
  type ToolHost,
} from "../context";

export interface AgentStores {
  /** The wrapped registry's feed, the same object as `registry.activity`. */
  activity: ActivityStore;
  confirmations: ConfirmationStore;
}

export const AgentContext = createContext<AgentStores | null>(null);

export interface AgentProviderProps extends ModelContextProviderProps {
  /** Activity entries kept (default 100) by the registry the provider creates; a shared registry keeps its own `activity` sizing. */
  maxEntries?: number;
  /** Characters kept of each entry's argument summary (default 240); read with `maxEntries`. */
  maxArgsChars?: number;
  /** Default wait for `ctx.confirm` (default 15,000 ms, under the ChatGPT client's ~20 s cap). */
  confirmTimeoutMs?: number;
}

/**
 * Wraps the nearest host: the registry adds `confirm` to the context a tool's
 * execute receives and reports the confirmation's outcome on the feed entry the
 * registry opened for the call (`ctx.activityId`); the host's
 * `nextInvocationId` links that entry to the invocation the hooks assign, so a
 * later `ctx.touched(ids)` lands on the right entry.
 */
function AgentBridge({ confirmations, children }: { confirmations: ConfirmationStore; children?: ReactNode }) {
  const inner = useHost();
  const activity = inner.registry.activity;
  const host = useMemo<ToolHost>(() => {
    // Set by the execute wrapper just before it calls into the hooks, which
    // ask for the invocation id synchronously; cleared right after.
    let awaitingInvocation: string | null = null;

    const registry = wrapRegistry(inner.registry, (tool, execute) => (args: unknown, ctx?: ExecuteContext) => {
      const entryId = (ctx as Partial<RegistryExecuteContext> | undefined)?.activityId ?? null;
      const confirm = (input: ConfirmationInput): Promise<ConfirmationResult> => {
        if (entryId !== null) activity.confirmation(entryId, "pending");
        const current =
          entryId === null ? undefined : activity.getSnapshot().find((candidate) => candidate.id === entryId);
        return confirmations.request(input, {
          tool,
          invocationId: current?.invocationId ?? null,
          onSettle: (outcome) => {
            if (entryId !== null) activity.confirmation(entryId, outcome);
          },
        });
      };
      awaitingInvocation = entryId;
      try {
        return execute(args, { ...ctx, signal: ctx?.signal, confirm } as ExecuteContext);
      } finally {
        awaitingInvocation = null;
      }
    });

    return {
      registry,
      commit: () => inner.commit(),
      touched: (marker) => {
        activity.touched(marker.invocationId, marker.tool, marker.ids);
        inner.touched(marker);
      },
      subscribeTouched: inner.subscribeTouched,
      getTouched: inner.getTouched,
      nextInvocationId: () => {
        const id = inner.nextInvocationId();
        if (awaitingInvocation !== null) {
          activity.link(awaitingInvocation, id);
          awaitingInvocation = null;
        }
        return id;
      },
    };
  }, [inner, activity, confirmations]);

  const stores = useMemo<AgentStores>(() => ({ activity, confirmations }), [activity, confirmations]);

  return (
    <HostContext.Provider value={host}>
      <AgentContext.Provider value={stores}>{children}</AgentContext.Provider>
    </HostContext.Provider>
  );
}

/**
 * Provides in-page confirmation to the tree below and links confirmations,
 * invocation ids and touched ids onto the registry's activity feed. Inside a
 * <ModelContextProvider> it shares that registry; given `registry` or
 * `modelContext`, or with no provider above, it renders one with the same
 * props, sizing its feed with `maxEntries` and `maxArgsChars`. Those and the
 * confirmation timeout are read when the registry and the store are created.
 */
export function AgentProvider({
  maxEntries,
  maxArgsChars,
  confirmTimeoutMs,
  registry,
  modelContext,
  adapter,
  dev,
  warn,
  activity,
  children,
}: AgentProviderProps) {
  const parent = useContext(HostContext);
  const [confirmations] = useState<ConfirmationStore>(() => {
    const confirmationOptions: Parameters<typeof createConfirmationStore>[0] = {};
    if (confirmTimeoutMs !== undefined) confirmationOptions.defaultTimeoutMs = confirmTimeoutMs;
    return createConfirmationStore(confirmationOptions);
  });

  useEffect(() => () => confirmations.dispose(), [confirmations]);

  const bridge = <AgentBridge confirmations={confirmations}>{children}</AgentBridge>;
  if (parent !== null && registry === undefined && modelContext === undefined) return bridge;

  const providerProps: ModelContextProviderProps = {};
  if (registry !== undefined) providerProps.registry = registry;
  if (modelContext !== undefined) providerProps.modelContext = modelContext;
  if (adapter !== undefined) providerProps.adapter = adapter;
  if (dev !== undefined) providerProps.dev = dev;
  if (warn !== undefined) providerProps.warn = warn;
  const activityOptions = { ...activity };
  if (maxEntries !== undefined) activityOptions.maxEntries = maxEntries;
  if (maxArgsChars !== undefined) activityOptions.maxArgsChars = maxArgsChars;
  if (Object.keys(activityOptions).length > 0) providerProps.activity = activityOptions;
  return <ModelContextProvider {...providerProps}>{bridge}</ModelContextProvider>;
}
