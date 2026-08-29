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
  AutoToolInfo,
  AutoToolMeta,
  AutoToolReason,
  AutoToolsController,
  StartAutoToolsOptions,
} from "model-context-auto";

export interface AutoToolsProps extends Omit<StartAutoToolsOptions, "registry"> {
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
    if (maxResultItems !== undefined) options.maxResultItems = maxResultItems;
    if (maxTools !== undefined) options.maxTools = maxTools;
    const controller = startAutoTools(options);
    controllerRef.current = controller;
    return () => {
      controller.stop();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [registry, root, subtree, prefix, discover, maxResultItems, maxTools]);

  useEffect(() => {
    if (!hud) return;
    const tools = (): ReturnType<AutoToolsController["tools"]> => controllerRef.current?.tools() ?? [];
    let panel: HudController | null = null;
    let supported: boolean | null = null;
    // One panel for the component's lifetime; a support change (the context
    // arriving after mount) swaps the message for the list, and a panel the
    // user dismissed stays dismissed.
    const mount = (): void => {
      if (panel !== null && !panel.host.isConnected) return;
      const present = registry.getModelContext() !== undefined;
      if (panel !== null && present === supported) return;
      panel?.remove();
      supported = present;
      panel = mountHudFor(registry, tools, LOG_PREFIX);
    };
    mount();
    const unsubscribe = registry.support.subscribe(mount);
    return () => {
      unsubscribe();
      panel?.remove();
    };
  }, [registry, hud]);

  if (subtree) return createElement("div", { ref: scopeRef, style: SCOPE_STYLE, [SCOPE_ATTRIBUTE]: "" }, children);
  return children ?? null;
}
