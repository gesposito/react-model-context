import {
  createTranscript,
  describeTool,
  parseSchema,
  unwrapResult,
} from "./transcript.js";
import type {
  DriveOptions,
  Step,
  Transcript,
  TranscriptCall,
  TranscriptEvent,
  WebmcpEventName,
  WebmcpLike,
  WebmcpTool,
} from "./types.js";

/** Every event the driver subscribes to, in the order the browser fires them. */
const EVENTS: readonly WebmcpEventName[] = [
  "toolsadded",
  "toolsremoved",
  "toolinvoked",
  "toolresponded",
];

/**
 * DevTools reports `Completed`, `Canceled` or `Error`. Only the two failures
 * are read as one, so a browser or a fake that spells success differently
 * still leaves the transcript ok.
 */
const FAILED_STATUS = new Set(["error", "canceled", "cancelled", "failed"]);

/** How much of an event's output the transcript keeps; the full result is on the call. */
const EVENT_OUTPUT_CHARS = 200;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object";

const stringOr = (value: unknown, fallback: string | null): string | null =>
  typeof value === "string" ? value : fallback;

/** `payload.tools` as names, for `toolsadded` and `toolsremoved`. */
const eventToolNames = (payload: unknown): string[] => {
  const tools = isRecord(payload) ? payload["tools"] : undefined;
  if (!Array.isArray(tools)) return [];
  return tools.map((tool) =>
    isRecord(tool) ? (stringOr(tool["name"], "") ?? "") : "",
  );
};

/** The tool name on a `toolinvoked` call or the `call` of a `toolresponded` result. */
const eventToolName = (payload: unknown): string | null => {
  if (!isRecord(payload)) return null;
  const direct = payload["tool"];
  if (isRecord(direct)) return stringOr(direct["name"], null);
  const call = payload["call"];
  if (isRecord(call) && isRecord(call["tool"]))
    return stringOr((call["tool"] as Record<string, unknown>)["name"], null);
  return null;
};

const eventId = (payload: unknown): string | number | null => {
  const id = isRecord(payload) ? payload["id"] : undefined;
  return typeof id === "string" || typeof id === "number" ? id : null;
};

/** Long outputs are cut here; the whole result is already on the matching call. */
const shortOutput = (value: unknown): unknown =>
  typeof value === "string" && value.length > EVENT_OUTPUT_CHARS
    ? `${value.slice(0, EVENT_OUTPUT_CHARS)}…`
    : value;

/** Reads one RFC 6901 JSON pointer, and returns undefined where the path runs out. */
export const readPointer = (value: unknown, pointer: string): unknown => {
  if (pointer === "") return value;
  if (!pointer.startsWith("/")) return undefined;
  let current = value;
  for (const raw of pointer.slice(1).split("/")) {
    const token = raw.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(current)) {
      const index = Number(token);
      current =
        Number.isInteger(index) && index >= 0 ? current[index] : undefined;
    } else if (isRecord(current) && Object.hasOwn(current, token)) {
      current = current[token];
    } else {
      return undefined;
    }
  }
  return current;
};

/** Structural equality, so an `expect` can name an object or an array as well as a scalar. */
export const deepEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!isRecord(a) || !isRecord(b) || Array.isArray(a) !== Array.isArray(b))
    return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(
    (key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]),
  );
};

/** True when a tool's parsed schema has an `as` property of its own. */
const schemaDeclaresAs = (schema: unknown): boolean => {
  if (!isRecord(schema)) return false;
  const properties = schema["properties"];
  return isRecord(properties) && Object.hasOwn(properties, "as");
};

/**
 * The actor goes in only when the tool's schema declares `as`, so a schema with
 * `additionalProperties: false` is never broken by it, and an actor the caller
 * wrote into the input wins over the one on the command line.
 */
const withActor = (
  input: Readonly<Record<string, unknown>>,
  schema: unknown,
  actor: string | undefined,
): Record<string, unknown> => {
  if (
    actor === undefined ||
    Object.hasOwn(input, "as") ||
    !schemaDeclaresAs(schema)
  )
    return { ...input };
  return { ...input, as: actor };
};

const callFailed = (status: string | null, errorText: string | null): boolean =>
  (errorText !== null && errorText !== "") ||
  (status !== null && FAILED_STATUS.has(status.toLowerCase()));

const errorTextOf = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

/** Resolves once the signal aborts, or immediately when it already has. */
const untilAborted = (signal: AbortSignal): Promise<void> =>
  signal.aborted
    ? Promise.resolve()
    : new Promise((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );

/**
 * Runs `steps` against anything that looks like `page.webmcp` and returns the
 * transcript of what happened. Nothing here touches a browser, so the contract
 * is checked against a stub.
 */
export async function drive(
  webmcp: WebmcpLike,
  steps: readonly Step[],
  options: DriveOptions = {},
): Promise<Transcript> {
  const now = options.now ?? (() => Date.now());
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const progress = options.onProgress ?? (() => {});
  const started = now();
  const at = (): number => Math.max(0, Math.round(now() - started));
  const transcript = createTranscript({
    url: options.url,
    browser: options.browser,
  });

  const record = (event: TranscriptEvent): void => {
    transcript.events.push(event);
    options.onEvent?.(event);
  };
  const listeners = new Map<WebmcpEventName, (payload: unknown) => void>();
  for (const type of EVENTS) {
    const listener = (payload: unknown): void => {
      if (type === "toolsadded" || type === "toolsremoved") {
        record({ at: at(), type, tools: eventToolNames(payload) });
        return;
      }
      const base = {
        at: at(),
        type,
        id: eventId(payload),
        tool: eventToolName(payload),
      };
      if (type === "toolinvoked") {
        record({
          ...base,
          input: isRecord(payload) ? payload["input"] : undefined,
        });
        return;
      }
      record({
        ...base,
        status: isRecord(payload) ? stringOr(payload["status"], null) : null,
        output: shortOutput(isRecord(payload) ? payload["output"] : undefined),
        errorText: isRecord(payload)
          ? stringOr(payload["errorText"], null)
          : null,
      });
    };
    listeners.set(type, listener);
    webmcp.on(type, listener);
  }

  const listTools = (): readonly WebmcpTool[] => webmcp.tools();
  let lastResult: unknown;

  try {
    for (const step of steps) {
      if ("list" in step) {
        transcript.tools = listTools().map(describeTool);
        progress(
          `${transcript.tools.length} tools: ${transcript.tools.map((tool) => tool.name).join(", ")}`,
        );
        continue;
      }

      if ("wait" in step) {
        progress(`wait ${step.wait} ms`);
        await sleep(step.wait);
        continue;
      }

      if ("expect" in step) {
        const actual = readPointer(lastResult, step.expect);
        const ok = deepEqual(actual, step.equals);
        transcript.checks.push({
          pointer: step.expect,
          equals: step.equals,
          actual,
          ok,
        });
        if (!ok) transcript.ok = false;
        progress(
          `expect ${step.expect} = ${JSON.stringify(step.equals)} ${ok ? "ok" : `FAILED, found ${JSON.stringify(actual)}`}`,
        );
        continue;
      }

      const tool = listTools().find(
        (candidate) => candidate.name === step.call,
      );
      const input = step.input ?? {};
      if (tool === undefined) {
        transcript.calls.push({
          tool: step.call,
          input: { ...input },
          status: null,
          ms: 0,
          errorText: null,
          result: null,
          missing: true,
        });
        transcript.ok = false;
        lastResult = null;
        progress(`call ${step.call} FAILED: the page does not list that tool`);
        continue;
      }

      const sent = withActor(input, parseSchema(tool.inputSchema), options.as);
      const startedCall = at();
      const call: TranscriptCall = {
        tool: step.call,
        input: sent,
        status: null,
        ms: 0,
        errorText: null,
        result: null,
      };
      try {
        const raw = await tool.execute(sent);
        call.status = stringOr(raw.status, null);
        call.errorText = stringOr(raw.errorText, null);
        call.result = unwrapResult(raw.output);
      } catch (error) {
        call.status = "Error";
        call.errorText = errorTextOf(error);
      }
      call.ms = at() - startedCall;
      transcript.calls.push(call);
      lastResult = call.result;
      const failed = callFailed(call.status, call.errorText);
      if (failed) transcript.ok = false;
      progress(
        `call ${step.call} ${failed ? `FAILED: ${call.errorText ?? call.status}` : `${call.status ?? "done"} (${call.ms} ms)`}`,
      );
    }

    if (options.until !== undefined) await untilAborted(options.until);
  } finally {
    if (webmcp.off !== undefined)
      for (const [type, listener] of listeners) webmcp.off(type, listener);
    transcript.consoleErrors = [...(options.consoleErrors ?? [])];
  }

  return transcript;
}
