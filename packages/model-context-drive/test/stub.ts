import type {
  WebmcpEventName,
  WebmcpExecuteResult,
  WebmcpLike,
  WebmcpTool,
} from "../src/types.js";

export interface StubToolOptions {
  name: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: unknown;
  /** What `execute` resolves to; the default is a Chrome-shaped success. */
  result?: WebmcpExecuteResult | ((input: unknown) => WebmcpExecuteResult);
  /** When set, `execute` rejects with this instead of resolving. */
  rejects?: unknown;
}

/** A `page.webmcp` the suite drives instead of a browser. */
export interface StubWebmcp extends WebmcpLike {
  /** Fires one event at the driver's listeners, the way the browser would. */
  emit(event: WebmcpEventName, payload: unknown): void;
  /** Replaces the tool list, so a drive can see the page register or drop tools. */
  setTools(tools: readonly StubToolOptions[]): void;
  /** Every input the stub's tools were executed with, in order. */
  readonly inputs: unknown[];
  /** How many listeners are still subscribed, per event. */
  listenerCount(event: WebmcpEventName): number;
}

export const stubWebmcp = (
  tools: readonly StubToolOptions[] = [],
): StubWebmcp => {
  const listeners = new Map<WebmcpEventName, Set<(payload: unknown) => void>>();
  const inputs: unknown[] = [];
  const describe = (options: StubToolOptions): WebmcpTool => ({
    name: options.name,
    description: options.description ?? null,
    inputSchema: options.inputSchema,
    annotations: options.annotations,
    execute: async (input: unknown) => {
      inputs.push(input);
      if (options.rejects !== undefined) throw options.rejects;
      const result = options.result ?? {
        status: "Completed",
        output: JSON.stringify({ ok: true }),
      };
      return typeof result === "function" ? result(input) : result;
    },
  });
  let current = tools.map(describe);
  return {
    inputs,
    tools: () => current,
    setTools: (next) => {
      current = next.map(describe);
    },
    on: (event, listener) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
    },
    off: (event, listener) => {
      listeners.get(event)?.delete(listener);
    },
    emit: (event, payload) => {
      for (const listener of [...(listeners.get(event) ?? [])])
        listener(payload);
    },
    listenerCount: (event) => listeners.get(event)?.size ?? 0,
  };
};

/** A clock the drive reads instead of `Date.now`, so offsets are exact. */
export const stubClock = (): {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  advance: (ms: number) => void;
} => {
  let time = 0;
  const advance = (ms: number): void => {
    time += ms;
  };
  return {
    now: () => time,
    sleep: async (ms: number) => advance(ms),
    advance,
  };
};
