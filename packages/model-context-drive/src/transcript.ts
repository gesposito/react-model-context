import type { Transcript, TranscriptTool, WebmcpTool } from "./types.js";

/** Parse when the text is JSON, and keep the text when it is not. */
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

/** The `text` of an MCP content envelope, or null for anything else. */
const contentText = (value: unknown): string | null => {
  if (value === null || typeof value !== "object") return null;
  const content = (value as { content?: unknown }).content;
  if (!Array.isArray(content)) return null;
  const first = content[0] as { text?: unknown } | undefined;
  return typeof first?.text === "string" ? first.text : null;
};

/**
 * Chrome 152 reports `inputSchema` as a JSON string where later builds report
 * an object. The transcript carries the object either way, so a reader never
 * has to know which browser produced it.
 */
export function parseSchema(raw: unknown): unknown {
  if (typeof raw !== "string") return raw ?? null;
  return parseJson(raw);
}

/**
 * A tool result arrives inside up to two wrappers: the browser stringifies the
 * output, and MCP wraps the payload in `{ content: [{ text }] }` whose text is
 * itself the tool's JSON. Peel whichever layers are present and pass anything
 * else through untouched.
 */
export function unwrapResult(raw: unknown): unknown {
  const value = typeof raw === "string" ? parseJson(raw) : raw;
  const text = contentText(value);
  return text === null ? value : parseJson(text);
}

/** One tool as the transcript records it. */
export function describeTool(tool: WebmcpTool): TranscriptTool {
  return {
    name: tool.name,
    description: tool.description ?? null,
    inputSchema: parseSchema(tool.inputSchema),
    annotations: tool.annotations ?? null,
  };
}

/** An empty transcript for a drive that has not run a step yet. */
export function createTranscript(
  options: { url?: string; browser?: string | null } = {},
): Transcript {
  return {
    url: options.url ?? "",
    browser: options.browser ?? null,
    tools: [],
    calls: [],
    events: [],
    checks: [],
    consoleErrors: [],
    ok: true,
  };
}
