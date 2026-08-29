// Public surface of the deriver: the engine for any caller, the status HUD and
// the type of the object the browser bundle puts on `window`. React is never
// imported here; the React wrapper lives in `react-model-context/auto`.

export { startAutoTools } from "./engine";
export type {
  AutoDiscover,
  AutoErrorCode,
  AutoFailure,
  AutoIntentKind,
  AutoToolInfo,
  AutoToolMeta,
  AutoToolReason,
  AutoToolsController,
  StartAutoToolsOptions,
} from "./engine";
