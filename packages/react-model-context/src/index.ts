// Public surface of the React bindings. The framework-free core is re-exported
// here as well, so an application that renders tools imports one package.

export { AWAITING_USER_CONFIRMATION, CHANGE_BUDGET, confirmWithoutHost, createRegistry, TOOL_NAME_PATTERN } from "model-context";
export type {
  AcquireOptions,
  AdapterKind,
  ChangeBudget,
  Claim,
  ConfirmationInput,
  ConfirmationResult,
  ExecuteContext,
  ExecuteToolInput,
  ExecuteToolOptions,
  GetToolsOptions,
  JsonSchema,
  JsonValue,
  ModelContextLike,
  RegisteredToolLike,
  Registry,
  RegistryExecuteContext,
  RegistryOptions,
  RegistrySnapshotEntry,
  RegisterToolOptions,
  ToolAnnotations,
  ToolDefinition,
  ToolErrorCode,
  ToolFailure,
  ToolHandle,
  ToolStatus,
  UpdateOptions,
} from "model-context";

export {
  SERVER_SUPPORT_SNAPSHOT,
  createSupportStore,
  detectClient,
  findModelContext,
  originAgentClusterState,
  supportsDeclarativeTools,
} from "model-context";
export type { ClientKind, SupportSnapshot, SupportStatus, SupportStore, SupportStoreOptions } from "model-context";

export {
  DESCRIPTOR_LIMITS,
  defineSchema,
  descriptorBytes,
  fingerprintOf,
  lintTool,
  stableStringify,
  utf8ByteLength,
  validate,
  withClosedObject,
} from "model-context";
export type {
  ArgsOf,
  FingerprintInput,
  LintIssue,
  TypedSchema,
  ValidationIssue,
  ValidationResult,
} from "model-context";

export {
  EMPTY_ACTIVITY,
  IDLE_PRESENCE,
  classifyResult,
  classifyThrown,
  createActivityStore,
  summarizeArgs,
} from "model-context";
export type {
  ActivityFeed,
  ActivityStore,
  ActivityStoreOptions,
  AgentActivityEntry,
  AgentActivityStatus,
  AgentPresence,
} from "model-context";

export { getDefaultRegistry, joinToolName, ModelContextProvider, useRegistry, useTouched } from "./context";
export type { ModelContextProviderProps, ScopeValue, ToolHost, TouchedMarker } from "./context";
export { sanitizeToolName, useModelContextSupport, useToolId, useWebMCPTool, useWebMCPTools } from "./hooks";
export type {
  ModelContextSupport,
  ToolExecuteContext,
  ToolRegistration,
  ToolsRegistration,
  WebMCPToolDefinition,
  WebMCPToolOptions,
} from "./hooks";
export { Tool, ToolScope } from "./components";
export type { ToolProps, ToolScopeProps } from "./components";
export { useSnapshotTool } from "./snapshot";
export type { SnapshotToolOptions } from "./snapshot";
