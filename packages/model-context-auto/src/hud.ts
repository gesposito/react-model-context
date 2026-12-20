// The status panel: a small dark pill in the page's bottom-right corner naming
// the detected client and listing the derived tools, or saying that WebMCP is
// off in this browser. It renders into the shadow root of a `<rmc-auto-hud>`
// host with its own stylesheet, so the page's CSS never reaches it and its own
// markup (a list, a button) stays outside the deriver's queries, which do not
// cross shadow boundaries. The host also carries data-webmcp="ignore" for the
// same reason.
import type { ClientKind, Registry } from "model-context";
import type { AutoMode, AutoToolInfo } from "./engine";

export const HUD_TAG = "rmc-auto-hud";

export const UNSUPPORTED_MESSAGE =
  "WebMCP is not enabled in this browser: Chrome 152+ with chrome://flags/#enable-webmcp-testing, or an origin-trial token";

export interface HudOptions {
  registry: Registry;
  /** Derived tools to list; absent when the deriver did not start. */
  tools?: () => AutoToolInfo[];
  /**
   * Shown in place of the client and tool lines while the registry has no model
   * context. A context arriving later switches the same panel to the tool list.
   */
  message?: string;
  /** The deriver's mode, shown next to the title; absent when the caller has none. */
  mode?: AutoMode;
}

export interface HudController {
  readonly host: HTMLElement;
  /** Re-reads the registry and the tool list into the panel. */
  update(): void;
  /** Removes the panel and stops listening; the tools stay registered. */
  remove(): void;
}

const TITLE = "model-context-auto";

const CLIENT_LABELS: Record<ClientKind, string> = {
  "chrome-native": "Chrome WebMCP",
  "chatgpt-shim": "ChatGPT shim",
  polyfill: "polyfill",
  none: "none",
};

// Positioning lives on the host as inline style, which page stylesheets cannot
// beat without !important; everything else lives in the shadow root.
const HOST_STYLE =
  "position:fixed;right:16px;bottom:16px;z-index:2147483647;display:block;margin:0;padding:0";

const STYLE = `
:host { all: initial; }
.panel {
  box-sizing: border-box;
  max-width: 320px;
  max-height: 50vh;
  overflow: auto;
  padding: 10px 14px;
  border-radius: 14px;
  background: #111827;
  color: #e5e7eb;
  font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}
.head { display: flex; align-items: center; gap: 12px; }
.title { font-weight: 600; color: #ffffff; white-space: nowrap; }
.dismiss {
  margin-left: auto;
  padding: 0 2px;
  border: 0;
  background: none;
  color: #9ca3af;
  font: inherit;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.dismiss:hover, .dismiss:focus-visible { color: #ffffff; outline: none; }
.line { margin-top: 2px; }
.muted { color: #9ca3af; }
ul { margin: 6px 0 0; padding: 0; list-style: none; }
li { white-space: nowrap; }
`;

const pluralise = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/**
 * Mounts one panel that follows the registry's support state: the unsupported
 * message until a model context is there, the tool list from then on. The panel
 * is a convenience; a page that refuses it (a strict CSP on inline styles, an
 * element already claiming the tag) keeps its tools, so a mount failure is a
 * console warning under `logPrefix` and a null return.
 */
export function mountHudFor(
  registry: Registry,
  tools: () => AutoToolInfo[],
  logPrefix: string,
  mode?: AutoMode,
): HudController | null {
  try {
    return mountHud({ registry, tools, message: UNSUPPORTED_MESSAGE, mode });
  } catch (error) {
    console.warn(`${logPrefix} HUD not mounted:`, error);
    return null;
  }
}

export function mountHud(options: HudOptions): HudController {
  const { registry, tools, message, mode } = options;
  const doc = document;

  const host = doc.createElement(HUD_TAG);
  host.setAttribute("data-webmcp", "ignore");
  host.style.cssText = HOST_STYLE;
  const shadow = host.attachShadow({ mode: "open" });

  const style = doc.createElement("style");
  style.textContent = STYLE;

  const panel = doc.createElement("div");
  panel.className = "panel";
  panel.setAttribute("role", "status");
  panel.setAttribute("aria-label", TITLE);

  const head = doc.createElement("div");
  head.className = "head";
  const title = doc.createElement("span");
  title.className = "title";
  title.textContent = TITLE;
  const dismiss = doc.createElement("button");
  dismiss.type = "button";
  dismiss.className = "dismiss";
  dismiss.textContent = "×";
  dismiss.setAttribute("aria-label", "Dismiss");
  dismiss.title = "Dismiss (tools stay registered)";
  head.append(title);
  if (mode) {
    const label = doc.createElement("span");
    label.className = "muted";
    label.textContent = mode;
    head.append(label);
  }
  head.append(dismiss);

  const client = doc.createElement("div");
  client.className = "line";
  const count = doc.createElement("div");
  count.className = "line";
  const list = doc.createElement("ul");
  const note = doc.createElement("div");
  note.className = "line";
  note.textContent = message ?? "";

  panel.append(head);
  shadow.append(style, panel);

  const renderLine = (
    parent: HTMLElement,
    text: string,
    muted: string,
  ): void => {
    parent.textContent = "";
    parent.append(doc.createTextNode(text));
    if (muted) {
      const span = doc.createElement("span");
      span.className = "muted";
      span.textContent = ` ${muted}`;
      parent.append(span);
    }
  };

  const render = (): void => {
    // One host for the whole life of the panel: a model context arriving after
    // the mount swaps the message for the tool list in place.
    const unsupported =
      message !== undefined && registry.getModelContext() === undefined;
    const body = unsupported ? [note] : [client, count, list];
    if (panel.lastElementChild !== body[body.length - 1]) {
      while (panel.lastElementChild !== null && panel.lastElementChild !== head)
        panel.lastElementChild.remove();
      panel.append(...body);
    }
    if (unsupported) return;
    renderLine(client, "client:", CLIENT_LABELS[registry.client]);
    const infos = tools ? tools() : [];
    const registered = infos.filter(
      (info) => info.status === "registered",
    ).length;
    const hint =
      infos.length === 0 ? "(nothing derived from this page yet)" : "";
    renderLine(count, `${pluralise(registered, "tool")} registered`, hint);
    list.textContent = "";
    for (const info of infos) {
      const item = doc.createElement("li");
      let detail = info.kind;
      if (info.status !== "registered")
        detail += ` · ${info.status}${info.reason ? ` (${info.reason})` : ""}`;
      renderLine(item, info.name, detail);
      list.append(item);
    }
  };

  // A listener that throws would stop the registry's notification loop before
  // the deriver's own listener runs; the panel is never worth that.
  const update = (): void => {
    try {
      render();
    } catch {
      // The panel is cosmetic; a rendering failure changes nothing else.
    }
  };

  let removed = false;
  let updateQueued = false;
  const scheduleUpdate = (): void => {
    if (updateQueued || removed) return;
    updateQueued = true;
    queueMicrotask(() => {
      updateQueued = false;
      if (!removed) update();
    });
  };
  // The tool set moves the panel's list; the support state moves which face it
  // shows, and a page that gains a model context with nothing registered yet
  // changes only the second.
  const unsubscribeTools = registry.subscribe(scheduleUpdate);
  const unsubscribeSupport = registry.support.subscribe(scheduleUpdate);

  const mount = (): void => {
    if (removed || host.isConnected) return;
    (doc.body ?? doc.documentElement).append(host);
  };
  // A script in <head> runs before <body> exists; the panel waits for it.
  if (doc.body) mount();
  else doc.addEventListener("DOMContentLoaded", mount, { once: true });

  const remove = (): void => {
    if (removed) return;
    removed = true;
    unsubscribeTools();
    unsubscribeSupport();
    doc.removeEventListener("DOMContentLoaded", mount);
    host.remove();
  };
  dismiss.addEventListener("click", remove);

  update();
  return { host, update, remove };
}
