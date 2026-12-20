// Browser bundle entry: the `/auto.js` script tag and the bookmarklet. Creates a
// registry on the page's own `document.modelContext`, starts the deriver on the
// document (or on the `data-root` subtree) and mounts the status panel. Built by
// `bun run build:standalone` into dist/standalone.global.js, an IIFE with no
// imports and no bundled React, because the deriver reads the page's own
// react-dom through its per-element expandos. A second injection is a no-op that
// bumps `reinjections`; `window.__webmcpAuto.stop()` undoes everything, after
// which the next injection starts afresh.
//
// Options come from the injecting <script>'s data attributes, read through
// `document.currentScript`; it is null when the code runs from DevTools, so
// every option has a default:
//   data-prefix    prepended to every tool name (default: none)
//   data-discover  "lists" (default) or "controls"
//   data-root      CSS selector of the subtree to derive from (default: the document)
//   data-hud       "off" skips the status panel
//   data-mode      "opt-out" (default), or "opt-in" to derive only what data-webmcp="derive" marks
//
// Without a model context nothing is registered; the panel and a console warning
// say so, the warning covering the `data-hud="off"` case. No exception leaves
// this script.
import { createRegistry, type Registry } from "model-context";
import {
  startAutoTools,
  type AutoDiscover,
  type AutoMode,
  type AutoToolInfo,
  type AutoToolsController,
  type StartAutoToolsOptions,
} from "./engine";
import { UNSUPPORTED_MESSAGE, mountHudFor, type HudController } from "./hud";

export interface StandaloneApi {
  /** False once `stop()` ran. */
  alive: boolean;
  /** Injections of the script after the first while alive. */
  reinjections: number;
  /** Version of this API object's shape. */
  version: number;
  /** Derived tools with their registry status; empty without a model context. */
  tools(): AutoToolInfo[];
  /** Removes the panel, releases every derived tool and disposes the registry. */
  stop(): void;
  registry: Registry;
}

interface StandaloneOptions {
  prefix: string;
  discover: AutoDiscover;
  root: Element | Document;
  hud: boolean;
  mode: AutoMode;
}

const NAMESPACE = "__webmcpAuto";
const API_VERSION = 2;
const LOG_PREFIX = "[model-context-auto]";

const querySafe = (selector: string): Element | null => {
  try {
    return document.querySelector(selector);
  } catch {
    return null;
  }
};

/** An unknown mode is a typo worth saying out loud, unlike an unknown discover value. */
const readMode = (value: string | undefined): AutoMode => {
  if (value === undefined || value === "opt-out") return "opt-out";
  if (value === "opt-in") return "opt-in";
  console.warn(
    `${LOG_PREFIX} data-mode "${value}" is not a mode (opt-out, opt-in); deriving in opt-out mode`,
  );
  return "opt-out";
};

const readOptions = (): StandaloneOptions => {
  const data: DOMStringMap = document.currentScript?.dataset ?? {};
  const root = data.root ? querySafe(data.root) : null;
  if (data.root && !root)
    console.warn(
      `${LOG_PREFIX} data-root "${data.root}" matched nothing; using the document`,
    );
  return {
    prefix: data.prefix ?? "",
    discover: data.discover === "controls" ? "controls" : "lists",
    root: root ?? document,
    hud: data.hud !== "off",
    mode: readMode(data.mode),
  };
};

const boot = (): StandaloneApi => {
  const options = readOptions();
  // Dev warnings stay on: a script dropped onto an arbitrary page wants to hear
  // about a Permissions-Policy block or the ChatGPT change budget.
  const registry = createRegistry({ dev: true });
  const supported = registry.getModelContext() !== undefined;

  let controller: AutoToolsController | null = null;
  if (supported) {
    const startOptions: StartAutoToolsOptions = {
      registry,
      root: options.root,
      discover: options.discover,
      mode: options.mode,
    };
    if (options.prefix) startOptions.prefix = options.prefix;
    controller = startAutoTools(startOptions);
  } else {
    console.warn(`${LOG_PREFIX} ${UNSUPPORTED_MESSAGE}`);
  }
  let stopped = false;
  const tools = (): AutoToolInfo[] =>
    controller && !stopped ? controller.tools() : [];

  // A panel the page refuses (a strict CSP, a claimed tag) is a warning; the tools stay.
  const hud: HudController | null = options.hud
    ? mountHudFor(registry, tools, LOG_PREFIX, options.mode)
    : null;

  const api: StandaloneApi = {
    alive: true,
    reinjections: 0,
    version: API_VERSION,
    tools,
    stop: () => {
      if (stopped) return;
      stopped = true;
      api.alive = false;
      hud?.remove();
      controller?.stop();
      registry.dispose();
    },
    registry,
  };
  return api;
};

const globalWindow = window as unknown as Record<
  string,
  StandaloneApi | undefined
>;
const previous = globalWindow[NAMESPACE];

if (previous && previous.alive) {
  previous.reinjections += 1;
} else {
  try {
    const api = boot();
    Object.defineProperty(window, NAMESPACE, {
      value: api,
      configurable: true,
      enumerable: false,
      writable: true,
    });
  } catch (error) {
    console.warn(
      `${LOG_PREFIX} did not start: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
