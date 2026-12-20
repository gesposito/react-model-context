// Public surface of the React bindings: the provider, the hooks, the two
// render-nothing components and the snapshot tool. The framework-free core is
// re-exported here as well, so an application that renders tools imports one
// package; the declarative form attributes live behind `react-model-context/jsx`.

export {
  ModelContextProvider,
  getDefaultRegistry,
  joinToolName,
  useRegistry,
  useTouched,
} from "./context";
export type {
  ModelContextProviderProps,
  ScopeValue,
  ToolHost,
  TouchedMarker,
} from "./context";

export {
  sanitizeToolName,
  useModelContextSupport,
  useToolId,
  useWebMCPTool,
  useWebMCPTools,
} from "./hooks";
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

export {
  AgentContext,
  AgentProvider,
  ConfirmationHost,
  useAgentActivity,
  useAgentPresence,
  useConfirmationRequest,
  useRegistryActivity,
  useRegistryPresence,
} from "./agent/provider";
export type {
  AgentProviderProps,
  AgentStores,
  ConfirmationHostProps,
} from "./agent/provider";

// ---- re-exports of the framework-free core ---------------------------------

export {
  CHANGE_BUDGET,
  TOOL_NAME_PATTERN,
  createRegistry,
} from "model-context";
export type {
  AcquireOptions,
  AdapterKind,
  ChangeBudget,
  Claim,
  ExecuteContext,
  ExecuteToolInput,
  ExecuteToolOptions,
  GetToolsOptions,
  JsonSchema,
  JsonValue,
  ModelContextLike,
  RegisterToolOptions,
  RegisteredToolLike,
  Registry,
  RegistryExecuteContext,
  RegistryOptions,
  RegistrySnapshotEntry,
  ToolAnnotations,
  ToolDefinition,
  ToolErrorCode,
  ToolFailure,
  ToolHandle,
  ToolStatus,
  UpdateOptions,
} from "model-context";

export {
  AWAITING_USER_CONFIRMATION,
  DECLINED_BY_USER,
  DEFAULT_CONFIRM_TIMEOUT_MS,
  confirmWithoutHost,
  createConfirmationStore,
  declined,
} from "model-context";
export type {
  ConfirmationInput,
  ConfirmationOrigin,
  ConfirmationOutcome,
  ConfirmationRequest,
  ConfirmationResult,
  ConfirmationStore,
  ConfirmationStoreOptions,
  DeclinedResult,
} from "model-context";

export { wrapRegistry } from "model-context";
export type { ExecuteWrapper } from "model-context";

export {
  SERVER_SUPPORT_SNAPSHOT,
  createSupportStore,
  detectClient,
  findModelContext,
  originAgentClusterState,
  supportsDeclarativeTools,
} from "model-context";
export type {
  ClientKind,
  SupportSnapshot,
  SupportStatus,
  SupportStore,
  SupportStoreOptions,
} from "model-context";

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
