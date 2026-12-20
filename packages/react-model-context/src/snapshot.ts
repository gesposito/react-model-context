// `useSnapshotTool`: the one read-only "what is on screen" tool the agent
// calls first. The result is whatever `getSnapshot()` returns at call time
// (the latest committed closure), and the descriptor always carries
// `readOnlyHint` and `untrustedContentHint`, because a snapshot relays text
// the human typed.
import { useMemo } from "react";
import type { JsonSchema, ToolAnnotations } from "model-context";
import {
  useWebMCPTool,
  type ToolRegistration,
  type WebMCPToolDefinition,
  type WebMCPToolOptions,
} from "./hooks";

export interface SnapshotToolOptions extends Pick<
  WebMCPToolOptions,
  "enabled" | "sticky" | "owner"
> {
  description: string;
  title?: string;
  /** Merged under the forced `readOnlyHint: true` and `untrustedContentHint: true`. */
  annotations?: ToolAnnotations;
  exposedTo?: string[];
}

/** Accepts `{}` and ignores stray members, so an agent that sends arguments still gets the snapshot. */
const SNAPSHOT_INPUT_SCHEMA: JsonSchema = Object.freeze({
  type: "object",
  properties: {},
  additionalProperties: true,
});

/**
 * Registers a read-only tool named `name` (under the enclosing <ToolScope>
 * prefix, if any) whose result is `getSnapshot()`. Re-renders never touch the
 * browser; only `description`, `title`, `annotations` and `exposedTo` do.
 */
export function useSnapshotTool<T>(
  name: string,
  getSnapshot: () => T,
  options: SnapshotToolOptions,
): ToolRegistration {
  const { description, title, annotations, exposedTo, enabled, sticky, owner } =
    options;
  const mergedAnnotations = useMemo<ToolAnnotations>(
    () => ({ ...annotations, readOnlyHint: true, untrustedContentHint: true }),
    [annotations],
  );
  const def: WebMCPToolDefinition<JsonSchema> = {
    name,
    description,
    inputSchema: SNAPSHOT_INPUT_SCHEMA,
    annotations: mergedAnnotations,
    execute: () => getSnapshot(),
  };
  if (title !== undefined) def.title = title;
  if (exposedTo !== undefined) def.exposedTo = exposedTo;
  const toolOptions: WebMCPToolOptions = {};
  if (enabled !== undefined) toolOptions.enabled = enabled;
  if (sticky !== undefined) toolOptions.sticky = sticky;
  if (owner !== undefined) toolOptions.owner = owner;
  return useWebMCPTool(def, toolOptions);
}
