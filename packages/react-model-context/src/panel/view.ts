// The consumer-side view of the tool set behind `useToolsView` and the panel:
// what the browser lists (`getTools()`, refreshed on `toolchange` where the
// client fires it and on every registry change elsewhere) merged with the
// registry's own mirror, which also knows about tools that are pending,
// disabled, blocked or in error. Tools keep the order of their first live
// sighting. The console runs tools through `executeTool`, the same path an
// agent uses.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type {
  ClientKind,
  ExecuteToolInput,
  ModelContextLike,
  RegisteredToolLike,
  Registry,
  ToolStatus,
} from "model-context";
import { useRegistry } from "../context";

/** `app` for a hook, `auto` for a derived tool, `browser` for a tool registered outside this registry (a `<form toolname>`, another script). */
export type ToolViewSource = "app" | "auto" | "browser";

export interface ToolView {
  name: string;
  description: string;
  /** The registry's status, or `registered` for a tool only the browser lists. */
  status: ToolStatus;
  readOnly: boolean;
  /** `consequentialHint` as the browser echoes it (Chrome 153+); false where the client drops it. */
  consequential: boolean;
  /** The registry's `enabled` switch; a sticky tool is still listed by the browser while it is false. Browser-only tools are always true. */
  enabled: boolean;
  source: ToolViewSource;
  /** Epoch ms of the first live sighting; 0 while the browser has never listed the tool. */
  firstSeenAt: number;
  /** Present in the browser's `getTools()` list right now. */
  live: boolean;
  /** The browser's descriptor, needed to call `executeTool`; null while not live. */
  raw: RegisteredToolLike | null;
}

export interface ToolsView {
  /** Live tools first in first-sighting order, then the rest by first sighting and name. */
  tools: ToolView[];
  /** Tools the browser lists right now. */
  liveCount: number;
  /** Epoch ms when the live count last changed; 0 before the first read. */
  changedAt: number;
}

const EMPTY: ToolsView = { tools: [], liveCount: 0, changedAt: 0 };

/** The registry notifies synchronously; the browser's list settles a macrotask later. */
const SETTLE_MS = 20;

const asArray = (
  value: RegisteredToolLike[] | Promise<RegisteredToolLike[]>,
): Promise<RegisteredToolLike[]> =>
  Promise.resolve(value).then((tools) => (Array.isArray(tools) ? tools : []));

const compareNames = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

/**
 * The tool set as a consumer sees it, for `registry` or the nearest
 * <ModelContextProvider>'s registry without one. Server render and the first
 * client render see the empty view; the browser's list is read in an effect
 * and again 20 ms after every registry notification, support change and
 * `toolchange` event.
 */
export function useToolsView(registry?: Registry): ToolsView {
  const contextRegistry = useRegistry();
  const target = registry ?? contextRegistry;
  const [view, setView] = useState<ToolsView>(EMPTY);
  const browser = useRef<RegisteredToolLike[]>([]);
  const firstSeen = useRef(new Map<string, number>());
  const previous = useRef<ToolsView>(EMPTY);

  const rebuild = useCallback(() => {
    const now = Date.now();
    const entries = target.getSnapshot();
    const byName = new Map<string, ToolView>();
    for (const tool of browser.current) {
      if (!firstSeen.current.has(tool.name))
        firstSeen.current.set(tool.name, now);
      byName.set(tool.name, {
        name: tool.name,
        description: tool.description,
        status: "registered",
        readOnly: tool.annotations?.readOnlyHint === true,
        consequential: tool.annotations?.consequentialHint === true,
        enabled: true,
        source: "browser",
        firstSeenAt: firstSeen.current.get(tool.name)!,
        live: true,
        raw: tool,
      });
    }
    for (const entry of entries) {
      const seen = byName.get(entry.name);
      if (seen) {
        seen.source = entry.source;
        seen.status = entry.status;
        seen.readOnly = entry.readOnly;
        seen.enabled = entry.enabled;
        continue;
      }
      byName.set(entry.name, {
        name: entry.name,
        description: entry.description,
        status: entry.status,
        readOnly: entry.readOnly,
        consequential: false,
        enabled: entry.enabled,
        source: entry.source,
        firstSeenAt: firstSeen.current.get(entry.name) ?? 0,
        live: false,
        raw: null,
      });
    }
    for (const name of [...firstSeen.current.keys()]) {
      if (!byName.get(name)?.live) firstSeen.current.delete(name);
    }
    const tools = [...byName.values()].sort((a, b) => {
      if (a.live !== b.live) return a.live ? -1 : 1;
      return a.firstSeenAt - b.firstSeenAt || compareNames(a.name, b.name);
    });
    const liveCount = tools.filter((tool) => tool.live).length;
    const changedAt =
      liveCount === previous.current.liveCount
        ? previous.current.changedAt
        : now;
    const next = { tools, liveCount, changedAt };
    previous.current = next;
    setView(next);
  }, [target]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      const context = target.getModelContext();
      if (!context) {
        browser.current = [];
        rebuild();
        return;
      }
      let listed: RegisteredToolLike[] | Promise<RegisteredToolLike[]>;
      try {
        listed = context.getTools();
      } catch {
        rebuild();
        return;
      }
      asArray(listed).then(
        (tools) => {
          if (cancelled) return;
          browser.current = tools;
          rebuild();
        },
        () => {
          if (!cancelled) rebuild();
        },
      );
    };
    const schedule = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(refresh, SETTLE_MS);
    };
    const unsubscribeRegistry = target.subscribe(schedule);
    const unsubscribeSupport = target.support.subscribe(schedule);
    const context = target.getModelContext();
    const onToolChange = () => schedule();
    context?.addEventListener?.("toolchange", onToolChange);
    refresh();
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      unsubscribeRegistry();
      unsubscribeSupport();
      context?.removeEventListener?.("toolchange", onToolChange);
    };
  }, [target, rebuild]);

  return view;
}

/**
 * Calls a tool through the browser, the way an agent does. Chromium wants the
 * arguments as a JSON string (its `getTools()` entries carry `window` and a
 * string schema); the ChatGPT shim wants an object. Never retried with the
 * other shape: double-running a mutating tool is worse than a failed call.
 */
export async function executeRegisteredTool(
  context: ModelContextLike,
  tool: RegisteredToolLike,
  input: Record<string, unknown>,
): Promise<unknown> {
  const wantsString = "window" in tool && typeof tool.inputSchema === "string";
  const payload: ExecuteToolInput = wantsString ? JSON.stringify(input) : input;
  const result = await context.executeTool(tool, payload);
  if (typeof result !== "string") return result;
  try {
    return JSON.parse(result) as unknown;
  } catch {
    return result;
  }
}

export interface ClientDescription {
  /** The client kind and the browser: `chrome-native · Chrome 152`. */
  line1: string;
  /** How that client treats scopes. */
  line2: string;
  /** For a status pill: `Chrome 152 · native`; empty without a client. */
  short: string;
}

/** The client kind plus the browser's major version, for the panel's client line and a status pill. */
export function describeClient(
  client: ClientKind | "unknown",
): ClientDescription {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const chrome = /Chrome\/(\d+)/.exec(ua)?.[1];
  const chromeLabel = chrome ? `Chrome ${chrome}` : "Chrome";
  switch (client) {
    case "chrome-native":
      return {
        line1: `chrome-native · ${chromeLabel}`,
        line2: "scopes unregister on disable · drain before abort",
        short: `${chromeLabel} · native`,
      };
    case "chatgpt-shim":
      return {
        line1: "chatgpt-shim · ChatGPT",
        line2: "scopes sticky · SCOPE_INACTIVE while off",
        short: "ChatGPT · shim",
      };
    case "polyfill":
      return {
        line1: "polyfill",
        line2: "scopes unregister on disable",
        short: "polyfill",
      };
    default:
      return {
        line1: "no client",
        line2: "nothing registers until one appears",
        short: "",
      };
  }
}

const serverClient = (): ClientKind | "unknown" => "unknown";

/** `registry.client`, re-read when support changes; `unknown` on the server. */
export function useClientKind(registry: Registry): ClientKind | "unknown" {
  return useSyncExternalStore(
    registry.support.subscribe,
    () => registry.client,
    serverClient,
  );
}
