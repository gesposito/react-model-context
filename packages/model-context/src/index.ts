// Public surface of the framework-free core. The testing fake lives behind the
// `model-context/testing` subpath so it stays out of an application bundle.

export { TOOL_NAME_PATTERN } from "./types";
export type {
  ExecuteContext,
  ExecuteToolInput,
  ExecuteToolOptions,
  GetToolsOptions,
  JsonSchema,
  JsonValue,
  ModelContextLike,
  RegisteredToolLike,
  RegisterToolOptions,
  ToolAnnotations,
  ToolDefinition,
} from "./types";

export { CHANGE_BUDGET, createRegistry } from "./registry";
export type {
  AcquireOptions,
  AdapterKind,
  ChangeBudget,
  Claim,
  Registry,
  RegistryExecuteContext,
  RegistryOptions,
  RegistrySnapshotEntry,
  ToolErrorCode,
  ToolFailure,
  ToolHandle,
  ToolStatus,
  UpdateOptions,
} from "./registry";

export { wrapRegistry } from "./wrap-registry";
export type { ExecuteWrapper } from "./wrap-registry";

export {
  POLYFILL_MARKER,
  SERVER_SUPPORT_SNAPSHOT,
  createSupportStore,
  detectClient,
  findModelContext,
  originAgentClusterState,
  supportsDeclarativeTools,
} from "./detect";
export type {
  ClientKind,
  SupportSnapshot,
  SupportStatus,
  SupportStore,
  SupportStoreOptions,
} from "./detect";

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
} from "./schema";
export type {
  ArgsOf,
  FingerprintInput,
  LintIssue,
  TypedSchema,
  ValidationIssue,
  ValidationResult,
} from "./schema";

export {
  EMPTY_ACTIVITY,
  IDLE_PRESENCE,
  classifyResult,
  classifyThrown,
  createActivityStore,
  summarizeArgs,
} from "./activity";
export type {
  ActivityFeed,
  ActivityStore,
  ActivityStoreOptions,
  AgentActivityEntry,
  AgentActivityStatus,
  AgentPresence,
} from "./activity";

export {
  AWAITING_USER_CONFIRMATION,
  DECLINED_BY_USER,
  DEFAULT_CONFIRM_TIMEOUT_MS,
  confirmWithoutHost,
  createConfirmationStore,
  declined,
} from "./confirmation";
export type {
  ConfirmationInput,
  ConfirmationOrigin,
  ConfirmationOutcome,
  ConfirmationRequest,
  ConfirmationResult,
  ConfirmationStore,
  ConfirmationStoreOptions,
  DeclinedResult,
} from "./confirmation";
