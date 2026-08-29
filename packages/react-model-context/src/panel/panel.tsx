// The tool-set panel, a drop-in for any React tree. <AgentPanel> portals into
// the open shadow root of a <rmc-agent-panel> host appended to document.body,
// so React context reaches it (the nearest <ModelContextProvider>'s registry
// or the module default) while the page's CSS does not and the panel's stays
// inside. Server render emits nothing: the host is created in a mount effect,
// so hydration sees no difference. The panel is toggled by an edge tab, a
// hotkey (`mod+.`), the collapse button in its head and, below 1200px,
// Escape.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatHotkey, hasCommandModifier, isApplePlatform, isTypingTarget, matchesHotkey, parseHotkey } from "./hotkey";
import { HOST_TAG, hostStyle, STYLE } from "./styles";
import { matchesMedia, NARROW_QUERY, useNarrow } from "./use-media";

export interface AgentPanelProps {
  /** Controlled open state; pair with `onOpenChange`. */
  open?: boolean;
  /** Initial state when uncontrolled, read once at mount; default open from 1200px of viewport width, closed below. */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Keyboard toggle, `mod+.` by default (Command on Apple platforms, Control elsewhere); `false` disables it. */
  hotkey?: string | false;
  /** Edge the panel slides from at 1200px and above; below it is a bottom sheet regardless. */
  placement?: "right" | "left";
  title?: string;
}

const DEFAULT_TITLE = "What the agent can see";
const DEFAULT_HOTKEY = "mod+.";
const DEFAULT_Z_INDEX = 2147483000;

interface Mount {
  host: HTMLElement;
  container: HTMLElement;
  initialOpen: boolean;
}

export function AgentPanel(props: AgentPanelProps): ReactNode {
  const {
    open: openProp,
    defaultOpen,
    onOpenChange,
    hotkey = DEFAULT_HOTKEY,
    placement = "right",
    title = DEFAULT_TITLE,
  } = props;
  const narrow = useNarrow();

  const [mount, setMount] = useState<Mount | null>(null);
  const [ready, setReady] = useState(false);
  const [internalOpen, setInternalOpen] = useState<boolean | null>(null);
  const controlled = openProp !== undefined;
  const isOpen = controlled ? openProp : (internalOpen ?? mount?.initialOpen ?? false);

  const latest = useRef({ isOpen, onOpenChange, defaultOpen });
  useEffect(() => {
    latest.current = { isOpen, onOpenChange, defaultOpen };
  });

  const bodyRef = useRef<HTMLElement>(null);
  const focusOnOpen = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);

  const setOpen = useCallback(
    (next: boolean) => {
      if (!controlled) setInternalOpen(next);
      latest.current.onOpenChange?.(next);
    },
    [controlled],
  );

  // The host, its shadow root and the portal's container, for the lifetime of the component. `defaultOpen` is read here.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const host = document.createElement(HOST_TAG);
    host.setAttribute("data-webmcp", "ignore");
    host.style.cssText = hostStyle(DEFAULT_Z_INDEX);
    const shadow = host.attachShadow({ mode: "open" });
    const container = document.createElement("div");
    shadow.append(container);
    document.body.append(host);
    const initialOpen = latest.current.defaultOpen ?? !matchesMedia(NARROW_QUERY);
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

  const parsedHotkey = useMemo(() => (hotkey === false ? null : parseHotkey(hotkey)), [hotkey]);
  const apple = isApplePlatform();
  const hotkeyLabel = parsedHotkey ? formatHotkey(parsedHotkey, apple) : "";

  useEffect(() => {
    if (!mount || !parsedHotkey) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matchesHotkey(event, parsedHotkey, apple)) return;
      const target = typeof event.composedPath === "function" ? event.composedPath()[0] : event.target;
      if (!hasCommandModifier(parsedHotkey) && isTypingTarget(target)) return;
      event.preventDefault();
      const next = !latest.current.isOpen;
      if (next) {
        // The host stands for its shadow tree in `document.activeElement`; the tab inside is the element to go back to.
        const active =
          document.activeElement === mount.host ? (mount.host.shadowRoot?.activeElement ?? null) : document.activeElement;
        returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
        focusOnOpen.current = true;
      }
      setOpen(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mount, parsedHotkey, apple, setOpen]);

  useEffect(() => {
    if (!mount || !narrow) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (latest.current.isOpen) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mount, narrow, setOpen]);

  // Focus moves into the panel when the hotkey opened it and goes back where it was when the panel closes; focus on
  // the edge tab (a keyboard toggle) stays there.
  useEffect(() => {
    if (!mount) return;
    if (isOpen) {
      if (!focusOnOpen.current) return;
      focusOnOpen.current = false;
      bodyRef.current?.focus({ preventScroll: true });
      return;
    }
    const previous = returnFocus.current;
    returnFocus.current = null;
    if (document.activeElement !== mount.host) return;
    const inside = mount.host.shadowRoot?.activeElement ?? null;
    if (inside !== null && !bodyRef.current?.contains(inside)) return;
    if (previous && previous.isConnected) previous.focus({ preventScroll: true });
    else mount.host.blur();
  }, [mount, isOpen]);

  if (!mount) return null;

  const tabTitle = hotkeyLabel ? `${title} (${hotkeyLabel})` : title;

  return createPortal(
    <>
      <style>{STYLE}</style>
      <div className="rmc-root" data-placement={placement} data-open={isOpen ? "" : undefined} data-ready={ready ? "" : undefined}>
        <button
          type="button"
          className="rmc-tab"
          onClick={() => setOpen(!isOpen)}
          aria-expanded={isOpen}
          aria-controls="rmc-body"
          aria-label={title}
          title={tabTitle}
        >
          <Eye />
        </button>
        <div className="rmc-panel">
          <section id="rmc-body" className="rmc-body" ref={bodyRef} tabIndex={-1} aria-label={title} inert={!isOpen}>
            <div className="rmc-section rmc-head">
              <div className="rmc-title-row">
                <h3 className="rmc-title">
                  <Eye />
                  {title}
                </h3>
                {hotkeyLabel ? (
                  <kbd className="rmc-kbd" title="Toggle the panel">
                    {hotkeyLabel}
                  </kbd>
                ) : null}
                <button type="button" className="rmc-collapse" onClick={() => setOpen(false)} aria-label="Collapse the panel">
                  <Chevron d="M9 6l6 6-6 6" />
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </>,
    mount.container,
  );
}

const Eye = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const Chevron = ({ d }: { d: string }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
);
