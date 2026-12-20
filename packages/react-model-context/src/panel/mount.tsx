// The panel for a page that has react and react-dom but no React tree to
// place a component in: one root of its own on a container the caller does
// not see, rendered with the options it was given and re-rendered by
// `update`. Everything else the panel needs it reads for itself (the module
// default registry, or the one in `options`), so a page mounts it from a
// script tag.
import { createRoot } from "react-dom/client";
import { AgentPanel, type AgentPanelProps } from "./panel";

/**
 * Renders <AgentPanel> under `host` (an element or a selector for one).
 * `unmount()` takes the panel and its host element out of the page again.
 */
export function mountAgentPanel(
  host: Element | string,
  options: AgentPanelProps = {},
): { update(options: AgentPanelProps): void; unmount(): void } {
  const target = typeof host === "string" ? document.querySelector(host) : host;
  if (!target)
    throw new Error(
      `mountAgentPanel: no element matches ${typeof host === "string" ? host : "the given host"}.`,
    );
  const container = document.createElement("div");
  container.setAttribute("data-webmcp", "ignore");
  target.append(container);
  const root = createRoot(container);
  root.render(<AgentPanel {...options} />);
  let mounted = true;
  return {
    update(next: AgentPanelProps): void {
      if (mounted) root.render(<AgentPanel {...next} />);
    },
    unmount(): void {
      if (!mounted) return;
      mounted = false;
      root.unmount();
      container.remove();
    },
  };
}
