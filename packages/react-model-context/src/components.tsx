// Render-nothing components over the hooks: <Tool> for a tool declared in
// JSX and <ToolScope> for a name prefix shared by a subtree, with an enable
// switch that releases (Chrome) or gates (sticky, ChatGPT) every tool below.
import { useMemo, type ReactNode } from "react";
import type { JsonSchema } from "model-context";
import {
  joinToolName,
  ScopeContext,
  useScope,
  type ScopeValue,
} from "./context";
import {
  useWebMCPTool,
  type WebMCPToolDefinition,
  type WebMCPToolOptions,
} from "./hooks";

export type ToolProps<S extends JsonSchema | undefined = undefined> =
  WebMCPToolDefinition<S> & WebMCPToolOptions;

/** Registers one tool while mounted; renders nothing. */
export function Tool<S extends JsonSchema | undefined = undefined>(
  props: ToolProps<S>,
): null {
  const {
    enabled,
    cancelOnUnmount,
    sticky,
    unique,
    validateInput,
    owner,
    ...def
  } = props;
  const options: WebMCPToolOptions = {};
  if (enabled !== undefined) options.enabled = enabled;
  if (cancelOnUnmount !== undefined) options.cancelOnUnmount = cancelOnUnmount;
  if (sticky !== undefined) options.sticky = sticky;
  if (unique !== undefined) options.unique = unique;
  if (validateInput !== undefined) options.validateInput = validateInput;
  if (owner !== undefined) options.owner = owner;
  useWebMCPTool(def as WebMCPToolDefinition<S>, options);
  return null;
}

export interface ToolScopeProps {
  /** Prepended to every tool name below, joined with `.` (nested scopes concatenate). */
  prefix?: string;
  /** `false` disables every tool below; combined with enclosing scopes. Default true. */
  enabled?: boolean;
  /**
   * Keep tools registered while disabled and answer SCOPE_INACTIVE at execute
   * time. Inherited from the enclosing scope; when unset everywhere the registry
   * picks sticky on the ChatGPT shim (10-change limiter) and releasing elsewhere.
   */
  sticky?: boolean;
  /** Default `exposedTo` for tools below. */
  exposedTo?: string[];
  children?: ReactNode;
}

export function ToolScope({
  prefix = "",
  enabled = true,
  sticky,
  exposedTo,
  children,
}: ToolScopeProps) {
  const parent = useScope();
  const value = useMemo<ScopeValue>(
    () => ({
      prefix: joinToolName(parent.prefix, prefix),
      enabled: parent.enabled && enabled,
      sticky: sticky ?? parent.sticky,
      exposedTo: exposedTo ?? parent.exposedTo,
    }),
    [parent, prefix, enabled, sticky, exposedTo],
  );
  return (
    <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>
  );
}
