// The activity feed, owned by the registry (`registry.activity`): one entry per
// call the registry routes, opened when the call starts and closed when it
// settles, whether `execute` ran or the registry answered on its own (a
// validation rejection, an inactive scope, a released tool). An entry carries
// the tool name, a short summary of the arguments, the outcome, the duration,
// the ids a wrapper marked as touched and how a confirmation was answered; a
// wrapper addresses an entry through the `activityId` the registry puts on the
// execute context. The snapshot is a frozen array replaced on every change, so
// an external-store subscriber sees a new reference per change.
import { stableStringify } from "./schema";

export type AgentActivityStatus = "running" | "ok" | "error";

export interface AgentActivityEntry {
  /** `act_<n>`, unique per page load. */
  id: string;
  /** Full name of the tool as registered. */
  tool: string;
  /** `invocationId` a wrapper linked onto the call; `null` without one or when the call bypassed the wrapper. */
  invocationId: string | null;
  /** Arguments as sorted-key JSON, cut to `maxArgsChars`. */
  args: string;
  status: AgentActivityStatus;
  /** `error.code` of a structured failure, the thrown error's name, or `null` while running / on success. */
  code: string | null;
  message: string | null;
  /** Epoch milliseconds. */
  startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
  /** Ids marked as touched during this call, in order, without duplicates; linked by a wrapper. */
  touched: readonly string[];
  /** How a confirmation was answered, `pending` while the dialog is open, `null` when the tool never asked. */
  confirmation:
    "confirmed" | "declined" | "timed_out" | "unhosted" | "pending" | null;
}

export interface AgentPresence {
  status: "idle" | "working";
  /** Name of the tool that started most recently among those still running; `null` when idle. */
  tool: string | null;
  inFlight: number;
}

export const IDLE_PRESENCE: AgentPresence = Object.freeze({
  status: "idle",
  tool: null,
  inFlight: 0,
});

export const EMPTY_ACTIVITY: readonly AgentActivityEntry[] = Object.freeze([]);

export interface ActivityStoreOptions {
  /** Settled entries kept; the oldest are dropped first (default 100). */
  maxEntries?: number;
  /** Characters kept of the argument summary (default 240). */
  maxArgsChars?: number;
}

/** The read side of the feed: what a page subscribes to. */
export interface ActivityFeed {
  /** Every entry still kept, oldest first; a frozen array replaced on change. */
  getSnapshot(): readonly AgentActivityEntry[];
  /** Derived from the running entries: `working` with the most recently started tool, or `idle`. */
  getPresence(): AgentPresence;
  subscribe(listener: () => void): () => void;
}

export interface ActivityStore extends ActivityFeed {
  /** Opens a running entry for a call; the registry does this for every call it routes. */
  begin(tool: string, args: unknown): AgentActivityEntry;
  /** Links the call to the invocation id a wrapper assigned, for `touched` correlation. */
  link(id: string, invocationId: string): void;
  /** Closes the entry with the result the caller receives; `{ ok: false }` and `{ isError: true }` count as errors. */
  settle(id: string, result: unknown): void;
  /** Closes the entry with a thrown value: the error's name (or `EXECUTE_FAILED`) and its message. */
  fail(id: string, error: unknown): void;
  touched(invocationId: string, tool: string, ids: readonly string[]): void;
  confirmation(
    id: string,
    outcome: NonNullable<AgentActivityEntry["confirmation"]>,
  ): void;
  /** Drops every entry, running ones included; a later settle of one of them is a no-op. */
  clear(): void;
}

let entryCounter = 0;

const now = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

/** Sorted-key JSON of `args`, cut with an ellipsis; unserialisable input falls back to `String()`. */
export function summarizeArgs(args: unknown, maxChars: number): string {
  let text: string;
  try {
    text = args === undefined ? "" : stableStringify(args);
  } catch {
    text = String(args);
  }
  return text.length > maxChars
    ? `${text.slice(0, Math.max(0, maxChars - 1))}…`
    : text;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object";

/**
 * Reads the outcome of a settled result: `{ ok: false, error: { code } }` (the
 * registry's failure shape) and `{ isError: true }` (the MCP shape) are errors.
 */
export function classifyResult(result: unknown): {
  status: "ok" | "error";
  code: string | null;
  message: string | null;
} {
  if (isObject(result)) {
    if (result.ok === false) {
      const error = isObject(result.error) ? result.error : {};
      return {
        status: "error",
        code: typeof error.code === "string" ? error.code : "EXECUTE_FAILED",
        message: typeof error.message === "string" ? error.message : null,
      };
    }
    if (result.isError === true) {
      return {
        status: "error",
        code: "EXECUTE_FAILED",
        message: typeof result.message === "string" ? result.message : null,
      };
    }
  }
  return { status: "ok", code: null, message: null };
}

/** Mirrors the registry's mapping of a thrown value: the error's name unless it is the plain `Error`. */
export function classifyThrown(error: unknown): {
  code: string;
  message: string;
} {
  const name =
    isObject(error) && typeof error.name === "string" ? error.name : "";
  const message =
    isObject(error) && typeof error.message === "string"
      ? error.message
      : String(error);
  return {
    code: name !== "" && name !== "Error" ? name : "EXECUTE_FAILED",
    message,
  };
}

export function createActivityStore(
  options: ActivityStoreOptions = {},
): ActivityStore {
  const maxEntries = Math.max(1, options.maxEntries ?? 100);
  const maxArgsChars = Math.max(1, options.maxArgsChars ?? 240);
  const listeners = new Set<() => void>();
  const clocks = new Map<string, number>();
  let entries: readonly AgentActivityEntry[] = EMPTY_ACTIVITY;
  let presence: AgentPresence = IDLE_PRESENCE;

  const computePresence = (): AgentPresence => {
    const running = entries.filter((entry) => entry.status === "running");
    if (running.length === 0) return IDLE_PRESENCE;
    return Object.freeze({
      status: "working",
      tool: running[running.length - 1]!.tool,
      inFlight: running.length,
    });
  };

  const publish = (next: readonly AgentActivityEntry[]): void => {
    entries = Object.freeze(next);
    presence = computePresence();
    // A subscriber that throws must not unwind the tool call publishing to it;
    // its error surfaces on its own task instead.
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        queueMicrotask(() => {
          throw error;
        });
      }
    }
  };

  const patch = (id: string, changes: Partial<AgentActivityEntry>): void => {
    const index = entries.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    const next = [...entries];
    next[index] = Object.freeze({ ...entries[index]!, ...changes });
    publish(next);
  };

  // The cap counts settled entries: a running entry is never dropped, so a feed
  // with calls in flight holds those on top of the `maxEntries` newest settled.
  const trim = (list: AgentActivityEntry[]): AgentActivityEntry[] => {
    let settled = list.reduce(
      (count, entry) => (entry.status === "running" ? count : count + 1),
      0,
    );
    while (settled > maxEntries) {
      const index = list.findIndex((entry) => entry.status !== "running");
      if (index < 0) break;
      list.splice(index, 1);
      settled -= 1;
    }
    return list;
  };

  const close = (
    id: string,
    status: "ok" | "error",
    code: string | null,
    message: string | null,
  ): void => {
    const index = entries.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    const started = clocks.get(id);
    clocks.delete(id);
    const endedAt = Date.now();
    const durationMs =
      started === undefined
        ? null
        : Math.max(0, Math.round((now() - started) * 1000) / 1000);
    const next = [...entries];
    next[index] = Object.freeze({
      ...entries[index]!,
      status,
      code,
      message,
      endedAt,
      durationMs,
    });
    // The entry just became droppable, so the cap is applied here as well.
    publish(trim(next));
  };

  return {
    begin(tool, args) {
      entryCounter += 1;
      const entry: AgentActivityEntry = Object.freeze({
        id: `act_${entryCounter}`,
        tool,
        invocationId: null,
        args: summarizeArgs(args, maxArgsChars),
        status: "running",
        code: null,
        message: null,
        startedAt: Date.now(),
        endedAt: null,
        durationMs: null,
        touched: Object.freeze([]),
        confirmation: null,
      });
      clocks.set(entry.id, now());
      publish(trim([...entries, entry]));
      return entry;
    },
    link(id, invocationId) {
      patch(id, { invocationId });
    },
    settle(id, result) {
      const outcome = classifyResult(result);
      close(id, outcome.status, outcome.code, outcome.message);
    },
    fail(id, error) {
      const outcome = classifyThrown(error);
      close(id, "error", outcome.code, outcome.message);
    },
    touched(invocationId, tool, ids) {
      const byInvocation = entries.find(
        (entry) => entry.invocationId === invocationId,
      );
      const target =
        byInvocation ??
        [...entries]
          .reverse()
          .find((entry) => entry.tool === tool && entry.status === "running");
      if (!target) return;
      const merged = [...target.touched];
      for (const id of ids) if (!merged.includes(id)) merged.push(id);
      patch(target.id, { touched: Object.freeze(merged) });
    },
    confirmation(id, outcome) {
      patch(id, { confirmation: outcome });
    },
    clear() {
      clocks.clear();
      if (entries.length === 0) return;
      publish([]);
    },
    getSnapshot: () => entries,
    getPresence: () => presence,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
