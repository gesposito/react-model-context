// Public surface of the deriver: the engine for any caller, the status HUD and
// the type of the object the browser bundle puts on `window`. React is never
// imported here; the React wrapper lives in `react-model-context/auto`.

export { startAutoTools } from "./engine";
export { HUD_TAG, UNSUPPORTED_MESSAGE, mountHud, mountHudFor } from "./hud";
export type { HudController, HudOptions } from "./hud";

// The `data-webmcp*` vocabulary a page marks its controls with, for callers
// that read the same markup the engine does.
export { MARKUP_ATTRIBUTES, markerOf, overridesOf } from "./dom";
export type { MarkupOverrides } from "./dom";

// The browser bundle's own entry runs on import; only its type is re-exported
// here, so importing this package never boots the standalone.
export type { StandaloneApi } from "./standalone";

export type {
  AutoDiscover,
  AutoErrorCode,
  AutoFailure,
  AutoIntentKind,
  AutoMode,
  AutoToolInfo,
  AutoToolMeta,
  AutoToolReason,
  AutoToolsController,
  StartAutoToolsOptions,
} from "./engine";
