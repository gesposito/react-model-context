// The `react-model-context/auto` subpath: the deriver bound to a React tree.
// The engine itself lives in `model-context-auto` so the browser bundle and
// pages without React can use it without React on the import path; this entry
// adds the wrapper component and re-exports the engine's surface.
//
// Client-only: the component's effects are the only thing that touches the DOM,
// so a server render emits the children (plus the `subtree` wrapper) and
// nothing else, and hydration sees no difference.
import { createElement, useEffect, useRef, type ReactNode } from "react";
import type { Registry } from "model-context";
import {
  mountHudFor,
  startAutoTools,
  type AutoToolsController,
  type HudController,
  type StartAutoToolsOptions,
} from "model-context-auto";
import { useRegistry } from "../context";

export { HUD_TAG, startAutoTools } from "model-context-auto";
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
} from "model-context-auto";

export interface AutoToolsProps extends Omit<
  StartAutoToolsOptions,
  "registry"
> {
  /**
   * Registry to register through; authored tools in the same registry override
   * derived ones by name. Defaults to the nearest <ModelContextProvider>'s
   * registry, or the module default without one (the same one the hooks use).
   */
  registry?: Registry;
  /** Rendered unchanged: no wrapper element unless `subtree` is set. */
  children?: ReactNode;
  /**
   * Wraps the children in a `<div style="display:contents" data-rmc-auto-scope>`
   * and derives from that element only, so the rest of the page stays out.
   * Takes precedence over `root`.
   */
  subtree?: boolean;
  /**
   * Mounts the status panel of the standalone bundle (a `<rmc-auto-hud>` host
   * with a shadow root in the page's bottom-right corner) for the lifetime of
   * the component. Without a model context the panel says that WebMCP is off in
   * this browser and switches to the tool list once one appears.
   */
  hud?: boolean;
}

const LOG_PREFIX = "[react-model-context/auto]";

/** Marks the `subtree` wrapper; `display: contents` keeps it out of layout. */
export const SCOPE_ATTRIBUTE = "data-rmc-auto-scope";

const SCOPE_STYLE = Object.freeze({ display: "contents" });

/**
 * Starts the deriver on mount and stops it on unmount; renders its children.
 * A StrictMode remount (stop then start in one tick) re-acquires the same
 * descriptors, which the registry serves without a browser call.
 */
export function AutoTools(props: AutoToolsProps): ReactNode {
  const {
    registry: registryProp,
    root,
    prefix,
    discover,
    mode,
    maxResultItems,
    maxTools,
    onTool,
    children,
    subtree = false,
    hud = false,
  } = props;
  const contextRegistry = useRegistry();
  const registry = registryProp ?? contextRegistry;

  // The engine reads the current callback through the ref, so a new `onTool`
  // identity on every render does not restart it.
  const onToolRef = useRef(onTool);
  useEffect(() => {
    onToolRef.current = onTool;
  }, [onTool]);

  const scopeRef = useRef<HTMLDivElement>(null);
  // The panel reads the tool list through this ref, so a restart of the deriver
  // (a prop change) shows up in the panel without remounting it.
  const controllerRef = useRef<AutoToolsController | null>(null);

  useEffect(() => {
    const options: StartAutoToolsOptions = {
      registry,
      onTool: (def, meta) => onToolRef.current?.(def, meta),
    };
    // The wrapper element is committed before this effect runs, so the ref is set.
    const scope = subtree ? scopeRef.current : null;
    if (scope !== null) options.root = scope;
    else if (root !== undefined) options.root = root;
    if (prefix !== undefined) options.prefix = prefix;
    if (discover !== undefined) options.discover = discover;
    if (mode !== undefined) options.mode = mode;
    if (maxResultItems !== undefined) options.maxResultItems = maxResultItems;
    if (maxTools !== undefined) options.maxTools = maxTools;
    const controller = startAutoTools(options);
    controllerRef.current = controller;
    return () => {
      controller.stop();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [
    registry,
    root,
    subtree,
    prefix,
    discover,
    mode,
    maxResultItems,
    maxTools,
  ]);

  useEffect(() => {
    if (!hud) return;
    const tools = (): ReturnType<AutoToolsController["tools"]> =>
      controllerRef.current?.tools() ?? [];
    // One host for the component's lifetime: the panel itself swaps the
    // unsupported message for the tool list when a model context arrives, so
    // the mount is attempted once and a page that refuses it is warned once.
    const panel: HudController | null = mountHudFor(
      registry,
      tools,
      LOG_PREFIX,
      mode,
    );
    return () => panel?.remove();
  }, [registry, hud, mode]);

  if (subtree)
    return createElement(
      "div",
      { ref: scopeRef, style: SCOPE_STYLE, [SCOPE_ATTRIBUTE]: "" },
      children,
    );
  return children ?? null;
}

/**
 * Marks a subtree for the deriver, for apps that would rather write a component
 * than an attribute: exactly one of `derive` and `ignore`. The nearest marker
 * wins, so a `derive` scope inside an `ignore` one is derived from again, and in
 * `mode="opt-in"` a `derive` scope is what makes its controls candidates at all.
 */
export type AutoScopeProps = { children?: ReactNode } & (
  { derive: true; ignore?: never } | { ignore: true; derive?: never }
);

/**
 * The wrapper `subtree` uses, carrying the marker instead: a `display: contents`
 * element the browser lays out as if it were not there, emitted by a server
 * render as well, so the markers are in the HTML before any effect runs.
 * A scope that carries neither prop — which only a caller without the types can
 * write — marks nothing, and the nearest marker above it keeps deciding.
 */
export function AutoScope(props: AutoScopeProps): ReactNode {
  const { children, derive, ignore } = props as {
    children?: ReactNode;
    derive?: boolean;
    ignore?: boolean;
  };
  const marker = derive ? "derive" : ignore ? "ignore" : undefined;
  return createElement(
    "div",
    { style: SCOPE_STYLE, "data-webmcp": marker },
    children,
  );
}
