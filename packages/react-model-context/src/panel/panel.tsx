// The tool-set panel, a drop-in for any React tree. <AgentPanel> portals into
// the open shadow root of a <rmc-agent-panel> host appended to document.body,
// so React context reaches it (the nearest <ModelContextProvider>'s registry
// or the module default) while the page's CSS does not and the panel's stays
// inside. Server render emits nothing: the host is created in a mount effect,
// so hydration sees no difference.
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HOST_TAG, hostStyle, STYLE } from "./styles";
import { matchesMedia, NARROW_QUERY, useNarrow } from "./use-media";

export interface AgentPanelProps {
  /** Edge the panel slides from at 1200px and above; below it is a bottom sheet regardless. */
  placement?: "right" | "left";
  title?: string;
}

const DEFAULT_TITLE = "What the agent can see";
const DEFAULT_Z_INDEX = 2147483000;

interface Mount {
  host: HTMLElement;
  container: HTMLElement;
  initialOpen: boolean;
}

export function AgentPanel(props: AgentPanelProps): ReactNode {
  const { placement = "right", title = DEFAULT_TITLE } = props;
  const narrow = useNarrow();

  const [mount, setMount] = useState<Mount | null>(null);
  const [ready, setReady] = useState(false);
  const isOpen = mount?.initialOpen ?? false;

  // The host, its shadow root and the portal's container, for the lifetime of the component.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const host = document.createElement(HOST_TAG);
    host.setAttribute("data-webmcp", "ignore");
    host.style.cssText = hostStyle(DEFAULT_Z_INDEX);
    const shadow = host.attachShadow({ mode: "open" });
    const container = document.createElement("div");
    shadow.append(container);
    document.body.append(host);
    const initialOpen = !matchesMedia(NARROW_QUERY);
    setMount({ host, container, initialOpen });
    return () => {
      host.remove();
      setMount(null);
    };
  }, []);

  // Transitions start after the first frame, so the initial state is painted without a slide.
  useEffect(() => {
    if (!mount) return;
    setReady(false);
    const hasRaf = typeof requestAnimationFrame === "function";
    const frame = (cb: () => void): number => (hasRaf ? requestAnimationFrame(cb) : (setTimeout(cb, 16) as unknown as number));
    const cancel = (id: number): void => (hasRaf ? cancelAnimationFrame(id) : clearTimeout(id));
    let inner: number | null = null;
    const outer = frame(() => {
      inner = frame(() => setReady(true));
    });
    return () => {
      cancel(outer);
      if (inner !== null) cancel(inner);
    };
  }, [mount]);

  useEffect(() => {
    if (!mount) return;
    mount.host.setAttribute("data-state", isOpen ? "open" : "closed");
    mount.host.setAttribute("data-placement", narrow ? "sheet" : placement);
  }, [mount, isOpen, narrow, placement]);

  if (!mount) return null;

  return createPortal(
    <>
      <style>{STYLE}</style>
      <div className="rmc-root" data-placement={placement} data-open={isOpen ? "" : undefined} data-ready={ready ? "" : undefined}>
        <div className="rmc-panel">
          <section id="rmc-body" className="rmc-body" tabIndex={-1} aria-label={title} inert={!isOpen} />
        </div>
      </div>
    </>,
    mount.container,
  );
}
