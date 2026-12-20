// Client detection and the support store. Detection reads the polyfill marker
// first and is duck-typed on `registerTool` for the rest; the kind names which
// client answers, and only the ChatGPT shim changes the limits and quirks the
// registry applies. The store is shaped for an external-store subscription: its
// snapshot stays 'unknown' until `start()` runs from a mount effect, so a server
// render and the hydration that follows see the same value.
import type { ModelContextLike } from "./types";

export type ClientKind = "chrome-native" | "chatgpt-shim" | "polyfill" | "none";

export type SupportStatus = "unknown" | "available" | "unavailable";

export interface SupportSnapshot {
  status: SupportStatus;
  /** `unknown` until detection ran. */
  client: ClientKind | "unknown";
  supported: boolean;
}

const hasRegisterTool = (value: unknown): value is ModelContextLike =>
  value !== null &&
  (typeof value === "object" || typeof value === "function") &&
  typeof (value as { registerTool?: unknown }).registerTool === "function";

const isEventTarget = (value: object): boolean =>
  typeof EventTarget !== "undefined" && value instanceof EventTarget;

/**
 * Marks a context as an in-page polyfill whatever its shape. A polyfill that
 * emulates Chrome is an EventTarget like Chrome's own context, so the shape
 * alone cannot tell the two apart; the marker can. `Symbol.for` keeps it one
 * key across two copies of this package in the same page.
 */
export const POLYFILL_MARKER: unique symbol = Symbol.for(
  "model-context.polyfill",
);

/**
 * Classifies a `modelContext` object. A context carrying `POLYFILL_MARKER` is
 * a polyfill however it is shaped. The ChatGPT desktop shim comes next: a
 * frozen plain object exposing `codexGetTools` and no events. A Chromium
 * ModelContext is an EventTarget. Anything else with `registerTool` is
 * treated as a polyfill too.
 */
export function detectClient(modelContext: unknown): ClientKind {
  if (!hasRegisterTool(modelContext)) return "none";
  const target = modelContext as object;
  if (POLYFILL_MARKER in target) return "polyfill";
  if ("codexGetTools" in target && !isEventTarget(target))
    return "chatgpt-shim";
  if (isEventTarget(target)) return "chrome-native";
  return "polyfill";
}

/**
 * Finds the page's model context: `document.modelContext` (Chrome 150+, the
 * ChatGPT shim) with `navigator.modelContext` (Chrome 149) as fallback.
 * Returns `undefined` outside a browser.
 */
export function findModelContext(): ModelContextLike | undefined {
  if (typeof document !== "undefined") {
    const fromDocument = (document as { modelContext?: unknown }).modelContext;
    if (hasRegisterTool(fromDocument)) return fromDocument;
  }
  if (typeof navigator !== "undefined") {
    const fromNavigator = (navigator as { modelContext?: unknown })
      .modelContext;
    if (hasRegisterTool(fromNavigator)) return fromNavigator;
  }
  return undefined;
}

/**
 * `window.originAgentCluster` as the page reports it: `true` when the page is
 * origin-keyed (required by the ChatGPT shim and by Chrome), `false` when the
 * page opted out (`Origin-Agent-Cluster: ?0` or `document.domain`), `undefined`
 * where the getter does not exist.
 */
export function originAgentClusterState(): boolean | undefined {
  if (typeof window === "undefined") return undefined;
  const value = (window as { originAgentCluster?: unknown }).originAgentCluster;
  return typeof value === "boolean" ? value : undefined;
}

/** `true` when `SubmitEvent.prototype.respondWith` exists (Chrome's declarative tool forms). */
export function supportsDeclarativeTools(): boolean {
  return (
    typeof SubmitEvent !== "undefined" && "respondWith" in SubmitEvent.prototype
  );
}

export const SERVER_SUPPORT_SNAPSHOT: SupportSnapshot = Object.freeze({
  status: "unknown",
  client: "unknown",
  supported: false,
});

export interface SupportStoreOptions {
  /** Resolves the model context on every check. Defaults to `findModelContext`. */
  resolve?: () => ModelContextLike | undefined;
  /** Delay between polls when the context is absent at the first check (default 500 ms). */
  pollIntervalMs?: number;
  /** Number of polls before giving up (default 20). */
  pollAttempts?: number;
}

export interface SupportStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): SupportSnapshot;
  getServerSnapshot(): SupportSnapshot;
  /**
   * Runs the first check and, when the context is absent, starts the poll.
   * Idempotent; returns a function that withdraws this caller's interest (the
   * poll stops when nobody is interested and the status is still unknown).
   */
  start(): () => void;
  /** Re-checks immediately; returns the snapshot. Never starts a poll. */
  check(): SupportSnapshot;
  /** Stops a running poll; the snapshot keeps its value. */
  stop(): void;
}

/**
 * Creates the support store. The snapshot is `'unknown'` until `start()` or
 * `check()` runs; a mount effect calls `start()`. When the context is missing
 * at the first check, the store polls `pollAttempts` times every
 * `pollIntervalMs` (500 ms x 20, long enough for an extension to inject a shim
 * after load) and settles on `'unavailable'`.
 */
export function createSupportStore(
  options: SupportStoreOptions = {},
): SupportStore {
  const resolve = options.resolve ?? findModelContext;
  const pollIntervalMs = options.pollIntervalMs ?? 500;
  const pollAttempts = options.pollAttempts ?? 20;
  const listeners = new Set<() => void>();
  let snapshot: SupportSnapshot = SERVER_SUPPORT_SNAPSHOT;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempts = 0;
  let interested = 0;

  const publish = (next: SupportSnapshot): void => {
    if (next.status === snapshot.status && next.client === snapshot.client)
      return;
    snapshot = Object.freeze(next);
    for (const listener of [...listeners]) listener();
  };

  const stop = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const probe = (): boolean => {
    const context = resolve();
    if (!context) return false;
    publish({
      status: "available",
      client: detectClient(context),
      supported: true,
    });
    return true;
  };

  const poll = (): void => {
    timer = null;
    if (probe()) return;
    attempts += 1;
    if (attempts >= pollAttempts) {
      publish({ status: "unavailable", client: "none", supported: false });
      return;
    }
    timer = setTimeout(poll, pollIntervalMs);
  };

  const check = (): SupportSnapshot => {
    probe();
    return snapshot;
  };

  const start = (): (() => void) => {
    interested += 1;
    let active = true;
    if (snapshot.status !== "available" && timer === null && !probe()) {
      if (attempts >= pollAttempts)
        publish({ status: "unavailable", client: "none", supported: false });
      else if (snapshot.status === "unknown")
        timer = setTimeout(poll, pollIntervalMs);
    }
    return () => {
      if (!active) return;
      active = false;
      interested -= 1;
      if (interested === 0 && snapshot.status === "unknown") stop();
    };
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => SERVER_SUPPORT_SNAPSHOT,
    start,
    check,
    stop,
  };
}
