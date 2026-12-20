// Browser-facing types for the WebMCP `document.modelContext` surface.
// Two client shapes are covered: Chromium's native ModelContext (149+) and the
// ChatGPT desktop preload shim.

/** Tool names accepted by every client: 1-128 chars of `[A-Za-z0-9_.-]`. */
export const TOOL_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;

/** A JSON value as produced by `JSON.parse`. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** A JSON Schema document. Kept loose on purpose: the browser only serialises it. */
export type JsonSchema = Record<string, unknown>;

/**
 * Agent-facing hints. Chromium reflects `readOnlyHint` and `untrustedContentHint`
 * (plus `consequentialHint` from 153); the ChatGPT client surfaces only
 * `readOnlyHint`. Unknown members are ignored by every client.
 */
export interface ToolAnnotations {
  readOnlyHint?: boolean;
  untrustedContentHint?: boolean;
  consequentialHint?: boolean;
}

/**
 * Second argument of `execute`. Chrome 153+ passes `{ signal }` (not aborted
 * by unregistration); Chrome 149-152 pass `undefined`; the ChatGPT shim passes
 * an object without `signal`. The registry normalises all three to this shape
 * and hands `execute` a `RegistryExecuteContext`: this shape plus `activityId`,
 * the call's entry in `registry.activity`.
 */
export interface ExecuteContext {
  signal: AbortSignal;
}

/** The descriptor handed to `registerTool`. */
export interface ToolDefinition<Args = Record<string, unknown>> {
  name: string;
  title?: string;
  description: string;
  inputSchema?: JsonSchema;
  annotations?: ToolAnnotations;
  execute(args: Args, ctx?: ExecuteContext): unknown;
}

export interface RegisterToolOptions {
  signal?: AbortSignal;
  /** Secure origins allowed to see the tool. Ignored by the ChatGPT shim. */
  exposedTo?: string[];
}

export interface GetToolsOptions {
  fromOrigins?: string[];
}

export interface ExecuteToolOptions {
  signal?: AbortSignal;
}

/**
 * A tool as returned by `getTools()`. Chromium returns `inputSchema` as a JSON
 * string and includes `window`; the ChatGPT shim returns `inputSchema` as a JSON
 * string or `null`, adds `pageUrl` and has no `window`.
 */
export interface RegisteredToolLike {
  name: string;
  title?: string;
  description: string;
  inputSchema?: string | null;
  annotations?: ToolAnnotations | null;
  origin?: string;
  window?: Window;
  pageUrl?: string;
}

/** Input accepted by `executeTool`: a JSON string on Chromium, an object on the ChatGPT shim. */
export type ExecuteToolInput = string | Record<string, unknown>;

/**
 * The `document.modelContext` object, duck-typed so that both client shapes
 * and the testing fake satisfy it:
 * - Chrome 149-150: `registerTool` returns `undefined` and throws synchronously;
 *   Chrome 151+ and the ChatGPT shim return a Promise that rejects instead.
 * - `getTools` returns an array on Chrome 150 and a Promise on Chrome 152+ and
 *   the ChatGPT shim.
 * - `addEventListener` exists only where ModelContext is an EventTarget
 *   (Chromium); the ChatGPT shim is a frozen plain object with no events.
 */
export interface ModelContextLike {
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
  addEventListener?(
    type: "toolchange",
    listener: (event: Event) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener?(
    type: "toolchange",
    listener: (event: Event) => void,
    options?: boolean | EventListenerOptions,
  ): void;
}
