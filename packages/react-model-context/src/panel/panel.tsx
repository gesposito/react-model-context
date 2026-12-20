// The tool-set panel: the live count and the client line, the change budget,
// the tools grouped with their badges and states, a console that runs them
// and the agent's activity, as a drop-in for any React tree. <AgentPanel> portals into
// the open shadow root of a <rmc-agent-panel> host appended to document.body,
// so React context reaches it (the nearest <ModelContextProvider>'s registry
// or the module default) while the page's CSS does not and the panel's stays
// inside. Server render emits nothing: the host is created in a mount effect,
// so hydration sees no difference. The panel is toggled by an edge tab, a
// hotkey (`mod+.`), the collapse button in its head and, below 1200px,
// Escape; there it is a bottom sheet that peeks for a moment whenever the
// live tool count changes.
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type {
  AgentActivityEntry,
  AgentPresence,
  ConfirmationRequest,
  RegisteredToolLike,
  Registry,
  ToolStatus,
} from "model-context";
import {
  AgentContext,
  useRegistryActivity,
  useRegistryPresence,
} from "../agent/provider";
import { useRegistry } from "../context";
import { summarizeCauses, useChangeBudget } from "./budget";
import { duration, ellipsis, relative, splitToolName } from "./format";
import {
  formatHotkey,
  hasCommandModifier,
  isApplePlatform,
  isTypingTarget,
  matchesHotkey,
  parseHotkey,
} from "./hotkey";
import { HOST_TAG, hostStyle, STYLE } from "./styles";
import {
  matchesMedia,
  NARROW_QUERY,
  useNarrow,
  useNow,
  useTall,
} from "./use-media";
import {
  describeClient,
  executeRegisteredTool,
  useClientKind,
  useToolsView,
  type ToolsView,
  type ToolView,
} from "./view";

export type PanelBadge = "read-only" | "asks-you" | "destructive" | "form";

export interface PanelCatalogGroup {
  key: string;
  title: string;
  /** Shown as the reason on the group's tools while none of them is live (`after step one`). */
  hint?: string;
}

export interface PanelCatalogEntry {
  /** The full name as registered. */
  name: string;
  /** Key of a `groups` entry; a key not declared there becomes a group titled after it, and no key joins the ungrouped tools. */
  group?: string;
  /** Badges drawn on the row; without them the row shows what the registry knows (read-only, consequential). */
  badges?: PanelBadge[];
  /** Sample arguments for the console; without them the schema's required properties, each as an empty string. */
  sample?: unknown;
  /** The reason shown while the tool is not live, ahead of the group's `hint` and the status. */
  note?: string;
  /** A free-text chip drawn ahead of the badges (`3 items`), for state the page knows and the registry does not. */
  tag?: string;
}

export interface PanelWithheld {
  name: string;
  why: string;
}

/** CSS custom property overrides, set on the host as `--rmc-*`; a value may reference the page's own variables. */
export interface PanelTheme {
  bg?: string;
  surface?: string;
  ink?: string;
  muted?: string;
  line?: string;
  accent?: string;
  agent?: string;
  danger?: string;
  font?: string;
  mono?: string;
  radius?: string | number;
  /** Secondary colours, derived from the ones above by default. */
  bg2?: string;
  ink2?: string;
  line2?: string;
  accentInk?: string;
  agentInk?: string;
  agentTint?: string;
  /** The "new tool" and form colour (blue by default). */
  info?: string;
  infoTint?: string;
  dangerTint?: string;
  /** Heading font; defaults to `font`. */
  fontDisplay?: string;
  shadow?: string;
}

/** The panel's box, set on the host as `--rmc-*` too; numbers are pixels. */
export interface PanelLayout {
  /** Width at 1200px and above; default 372px. */
  width?: string | number;
  /** Offsets from the viewport's top and bottom edges (a header, a footer); default 0. */
  top?: string | number;
  bottom?: string | number;
  /** Height of the bottom sheet below 1200px; default `min(72vh, 680px)`. */
  sheetHeight?: string | number;
}

const THEME_VARS: Record<keyof PanelTheme, string> = {
  bg: "--rmc-bg",
  surface: "--rmc-surface",
  ink: "--rmc-ink",
  muted: "--rmc-muted",
  line: "--rmc-line",
  accent: "--rmc-accent",
  agent: "--rmc-agent",
  danger: "--rmc-danger",
  font: "--rmc-font",
  mono: "--rmc-mono",
  radius: "--rmc-radius",
  bg2: "--rmc-bg-2",
  ink2: "--rmc-ink-2",
  line2: "--rmc-line-2",
  accentInk: "--rmc-accent-ink",
  agentInk: "--rmc-agent-ink",
  agentTint: "--rmc-agent-tint",
  info: "--rmc-info",
  infoTint: "--rmc-info-tint",
  dangerTint: "--rmc-danger-tint",
  fontDisplay: "--rmc-font-display",
  shadow: "--rmc-shadow",
};

const LAYOUT_VARS: Record<keyof PanelLayout, string> = {
  width: "--rmc-width",
  top: "--rmc-top",
  bottom: "--rmc-bottom",
  sheetHeight: "--rmc-sheet-height",
};

export interface PanelCatalog {
  /** Groups in display order. */
  groups?: PanelCatalogGroup[];
  entries?: PanelCatalogEntry[];
  /** Capabilities the page never registers, listed under `never` so the withheld pattern is visible. */
  withheld?: PanelWithheld[];
  /** Heading of the tools the catalog does not name; default `not in the catalog` when the catalog has entries, `tools` otherwise. */
  ungroupedTitle?: string;
  /** A line under the ungrouped heading in place of the withheld list (derived mode: "nothing is withheld: …"). */
  withheldNote?: string;
}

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
  catalog?: PanelCatalog;
  theme?: PanelTheme;
  layout?: PanelLayout;
  /** Milliseconds the sheet stays visible after the live count changes below 1200px; 0 disables the peek. Default 2500. */
  peekOnChange?: number;
  showConsole?: boolean;
  /** The activity list and presence line, from the registry's feed: every hook or derived call. */
  showActivity?: boolean;
  zIndex?: number;
  /** Registry to read; defaults to the nearest <ModelContextProvider>'s, or the module default without one. */
  registry?: Registry;
  /** A readable line for a console result (`2 items added`), consulted before the generic JSON summary; undefined falls back. */
  describeResult?: (tool: string, result: unknown) => string | undefined;
}

const DEFAULT_TITLE = "What the agent can see";
const DEFAULT_HOTKEY = "mod+.";
const DEFAULT_Z_INDEX = 2147483000;
const DEFAULT_PEEK_MS = 2500;
/** A tool is drawn as new for this long after its first live sighting, and a group reads `appeared N s ago` for as long. */
const NEW_MS = 30_000;
const FRESH_MS = 30_000;
/** How long the last budget segment stays highlighted. */
const LAST_SEGMENT_MS = 4000;
/** Calls listed in the activity section, newest first. */
const RECENT_ACTIVITY = 8;

interface Mount {
  host: HTMLElement;
  container: HTMLElement;
  initialOpen: boolean;
}

const noopSubscribe = (): (() => void) => () => {};
const getNoRequest = (): ConfirmationRequest | null => null;

/** Pending request of the nearest <AgentProvider> without counting as a host for it (the panel shows no dialog). */
function usePendingConfirmation(): ConfirmationRequest | null {
  const stores = useContext(AgentContext);
  return useSyncExternalStore(
    stores ? stores.confirmations.subscribe : noopSubscribe,
    stores ? stores.confirmations.getPending : getNoRequest,
    getNoRequest,
  );
}

export function AgentPanel(props: AgentPanelProps): ReactNode {
  const {
    open: openProp,
    defaultOpen,
    onOpenChange,
    hotkey = DEFAULT_HOTKEY,
    placement = "right",
    title = DEFAULT_TITLE,
    catalog,
    theme,
    layout,
    peekOnChange = DEFAULT_PEEK_MS,
    showConsole = true,
    showActivity = true,
    zIndex = DEFAULT_Z_INDEX,
    registry: registryProp,
    describeResult,
  } = props;
  const contextRegistry = useRegistry();
  const registry = registryProp ?? contextRegistry;
  const view = useToolsView(registry);
  const narrow = useNarrow();
  const pending = usePendingConfirmation();
  const activity = useRegistryActivity(registry);
  const presence = useRegistryPresence(registry);
  const index = useMemo(() => indexCatalog(catalog), [catalog]);

  const [mount, setMount] = useState<Mount | null>(null);
  const [ready, setReady] = useState(false);
  const [internalOpen, setInternalOpen] = useState<boolean | null>(null);
  const [peeking, setPeeking] = useState(false);
  const controlled = openProp !== undefined;
  const isOpen = controlled
    ? openProp
    : (internalOpen ?? mount?.initialOpen ?? false);
  const visible = isOpen || peeking;
  const dialogSinceChange =
    pending !== null ||
    activity.some(
      (entry) =>
        entry.confirmation !== null && entry.startedAt >= view.changedAt,
    );

  const latest = useRef({
    isOpen,
    peeking,
    dialogSinceChange,
    onOpenChange,
    defaultOpen,
    zIndex,
  });
  useEffect(() => {
    latest.current = {
      isOpen,
      peeking,
      dialogSinceChange,
      onOpenChange,
      defaultOpen,
      zIndex,
    };
  });

  const bodyRef = useRef<HTMLElement>(null);
  const focusOnOpen = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);

  const setOpen = useCallback(
    (next: boolean) => {
      setPeeking(false);
      if (!controlled) setInternalOpen(next);
      latest.current.onOpenChange?.(next);
    },
    [controlled],
  );

  // The host, its shadow root and the portal's container, for the lifetime of the component. `defaultOpen` and
  // `zIndex` are read here; a later `zIndex` is applied below.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const host = document.createElement(HOST_TAG);
    host.setAttribute("data-webmcp", "ignore");
    host.style.cssText = hostStyle(latest.current.zIndex);
    const shadow = host.attachShadow({ mode: "open" });
    const container = document.createElement("div");
    shadow.append(container);
    document.body.append(host);
    const initialOpen =
      latest.current.defaultOpen ?? !matchesMedia(NARROW_QUERY);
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
    const frame = (cb: () => void): number =>
      hasRaf
        ? requestAnimationFrame(cb)
        : (setTimeout(cb, 16) as unknown as number);
    const cancel = (id: number): void =>
      hasRaf ? cancelAnimationFrame(id) : clearTimeout(id);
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
    if (mount) mount.host.style.zIndex = String(zIndex);
  }, [mount, zIndex]);

  // Every theme and layout value is a custom property on the host, which wins over the stylesheet's defaults and
  // over its dark block; a value dropped from either prop is removed again.
  const styleKey = JSON.stringify([theme ?? null, layout ?? null]);
  useEffect(() => {
    if (!mount || (!theme && !layout)) return;
    const host = mount.host;
    const applied: string[] = [];
    const apply = (
      values: PanelTheme | PanelLayout | undefined,
      vars: Record<string, string | undefined>,
    ) => {
      for (const [key, value] of Object.entries(values ?? {}) as Array<
        [string, string | number | undefined]
      >) {
        const property = vars[key];
        if (!property || value === undefined || value === null) continue;
        host.style.setProperty(
          property,
          typeof value === "number" ? `${value}px` : value,
        );
        applied.push(property);
      }
    };
    apply(theme, THEME_VARS);
    apply(layout, LAYOUT_VARS);
    return () => {
      for (const property of applied) host.style.removeProperty(property);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- styleKey stands for the values of theme and layout
  }, [mount, styleKey]);

  useEffect(() => {
    if (!mount) return;
    mount.host.setAttribute(
      "data-state",
      isOpen ? "open" : peeking ? "peek" : "closed",
    );
    mount.host.setAttribute("data-placement", narrow ? "sheet" : placement);
  }, [mount, isOpen, peeking, narrow, placement]);

  // Below 1200px the sheet peeks once per tool count change, so the count story survives on a laptop; never while
  // a confirmation dialog is what the human is looking at, not once one has opened since that change, and not for
  // a change older than the peek itself, so a resize or a new `peekOnChange` does not replay it.
  const peekedAt = useRef(0);
  useEffect(() => {
    if (!mount || !narrow || peekOnChange <= 0 || view.changedAt === 0) return;
    if (peekedAt.current === view.changedAt) return;
    peekedAt.current = view.changedAt;
    const remaining = peekOnChange - (Date.now() - view.changedAt);
    if (
      remaining <= 0 ||
      latest.current.isOpen ||
      latest.current.dialogSinceChange
    )
      return;
    setPeeking(true);
    const timer = setTimeout(() => setPeeking(false), remaining);
    return () => {
      clearTimeout(timer);
      setPeeking(false);
    };
  }, [mount, narrow, view.changedAt, peekOnChange]);

  useEffect(() => {
    if (peeking && dialogSinceChange) setPeeking(false);
  }, [peeking, dialogSinceChange]);

  const parsedHotkey = useMemo(
    () => (hotkey === false ? null : parseHotkey(hotkey)),
    [hotkey],
  );
  const apple = isApplePlatform();
  const hotkeyLabel = parsedHotkey ? formatHotkey(parsedHotkey, apple) : "";

  useEffect(() => {
    if (!mount || !parsedHotkey) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matchesHotkey(event, parsedHotkey, apple))
        return;
      const target =
        typeof event.composedPath === "function"
          ? event.composedPath()[0]
          : event.target;
      if (!hasCommandModifier(parsedHotkey) && isTypingTarget(target)) return;
      event.preventDefault();
      const next = !latest.current.isOpen;
      if (next) {
        // The host stands for its shadow tree in `document.activeElement`; the tab inside is the element to go back to.
        const active =
          document.activeElement === mount.host
            ? (mount.host.shadowRoot?.activeElement ?? null)
            : document.activeElement;
        returnFocus.current =
          active instanceof HTMLElement && active !== document.body
            ? active
            : null;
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
      if (latest.current.peeking) setPeeking(false);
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
    if (previous && previous.isConnected)
      previous.focus({ preventScroll: true });
    else mount.host.blur();
  }, [mount, isOpen]);

  if (!mount) return null;

  const tabTitle = hotkeyLabel ? `${title} (${hotkeyLabel})` : title;

  return createPortal(
    <>
      <style>{STYLE}</style>
      <div
        className="rmc-root"
        data-placement={placement}
        data-open={visible ? "" : undefined}
        data-peek={peeking && !isOpen ? "" : undefined}
        data-ready={ready ? "" : undefined}
      >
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
          <span
            className="rmc-tab-count rmc-num"
            key={view.liveCount}
            aria-hidden="true"
          >
            {view.liveCount}
          </span>
        </button>
        <div className="rmc-panel">
          <section
            id="rmc-body"
            className="rmc-body"
            ref={bodyRef}
            tabIndex={-1}
            aria-label={title}
            inert={!visible}
          >
            <Head
              registry={registry}
              view={view}
              title={title}
              hotkeyLabel={hotkeyLabel}
              groupOf={index.groupOf}
              onCollapse={() => setOpen(false)}
            />
            <ToolList
              view={view}
              index={index}
              presence={presence}
              activity={activity}
            />
            {showActivity ? (
              <Activity activity={activity} presence={presence} />
            ) : null}
            {showConsole ? (
              <Console
                registry={registry}
                view={view}
                index={index}
                describeResult={describeResult}
              />
            ) : null}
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

// ---- catalog -----------------------------------------------------------------

interface CatalogIndex {
  groups: PanelCatalogGroup[];
  entries: Map<string, PanelCatalogEntry>;
  entriesByGroup: Map<string, PanelCatalogEntry[]>;
  withheld: PanelWithheld[];
  ungroupedTitle: string;
  withheldNote: string | undefined;
  /** Title of the group a name belongs to, the label the budget's provenance line attributes a change to. */
  groupOf(name: string): string | undefined;
}

function indexCatalog(catalog: PanelCatalog | undefined): CatalogIndex {
  const groups = [...(catalog?.groups ?? [])];
  const known = new Set(groups.map((group) => group.key));
  const entries = new Map<string, PanelCatalogEntry>();
  const entriesByGroup = new Map<string, PanelCatalogEntry[]>();
  for (const entry of catalog?.entries ?? []) {
    entries.set(entry.name, entry);
    if (entry.group === undefined) continue;
    if (!known.has(entry.group)) {
      known.add(entry.group);
      groups.push({ key: entry.group, title: entry.group });
    }
    const list = entriesByGroup.get(entry.group) ?? [];
    list.push(entry);
    entriesByGroup.set(entry.group, list);
  }
  const titles = new Map(groups.map((group) => [group.key, group.title]));
  return {
    groups,
    entries,
    entriesByGroup,
    withheld: catalog?.withheld ?? [],
    ungroupedTitle:
      catalog?.ungroupedTitle ??
      (entries.size > 0 ? "not in the catalog" : "tools"),
    withheldNote: catalog?.withheldNote,
    groupOf: (name) => {
      const group = entries.get(name)?.group;
      return group === undefined ? undefined : (titles.get(group) ?? group);
    },
  };
}

// ---- head ----------------------------------------------------------------------

function Head({
  registry,
  view,
  title,
  hotkeyLabel,
  groupOf,
  onCollapse,
}: {
  registry: Registry;
  view: ToolsView;
  title: string;
  hotkeyLabel: string;
  groupOf: (name: string) => string | undefined;
  onCollapse: () => void;
}) {
  const client = useClientKind(registry);
  const { budget, events } = useChangeBudget(registry, groupOf);
  const now = useNow(1000);
  const lastEvent = events[events.length - 1];
  const lastIsFresh =
    lastEvent !== undefined && now > 0 && now - lastEvent.at < LAST_SEGMENT_MS;
  const consumed = Math.min(budget.changes, budget.limit);
  const lines = describeClient(client);
  const chatgpt = client === "chatgpt-shim";
  const slots = Math.max(budget.limit, 1);

  return (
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
        <button
          type="button"
          className="rmc-collapse"
          onClick={onCollapse}
          aria-label="Collapse the panel"
        >
          <Chevron d="M9 6l6 6-6 6" />
        </button>
      </div>
      <div className="rmc-meta">
        <div className="rmc-big rmc-num" aria-live="polite">
          <span className="rmc-big-num" key={view.liveCount}>
            {view.liveCount}
          </span>
          <small>tools live</small>
        </div>
        <div className="rmc-client">
          <b>{lines.line1}</b>
          <br />
          {lines.line2}
        </div>
      </div>
      <div className="rmc-budget">
        <div className="rmc-budget-row">
          <span>Tool-set changes this session</span>
          <b className="rmc-num" aria-live="polite">
            {budget.changes} / {budget.limit}
          </b>
        </div>
        <div className="rmc-ticks" aria-hidden="true">
          {Array.from({ length: slots }, (_, i) => (
            <span
              key={i}
              className={
                i === budget.warnAt - 1
                  ? "rmc-tick"
                  : i === budget.limit - 1
                    ? "rmc-tick rmc-tick-rust"
                    : ""
              }
            />
          ))}
        </div>
        <div
          className="rmc-segs"
          role="img"
          aria-label={`${budget.changes} of ${budget.limit} tool-set changes used`}
        >
          {Array.from({ length: slots }, (_, i) => {
            const on = i < consumed;
            const last = on && i === consumed - 1 && lastIsFresh;
            return (
              <i
                key={`${i}-${last ? lastEvent?.n : ""}`}
                className={`rmc-seg ${on ? "rmc-seg-on" : ""} ${last ? "rmc-seg-last" : ""}`}
              />
            );
          })}
        </div>
        <div className="rmc-caption">
          warn at {budget.warnAt} · ChatGPT cuts the page off at {budget.limit}
          {chatgpt ? ", so scopes stay sticky here" : ""}
        </div>
        {events.length > 0 ? (
          <div className="rmc-provenance">{summarizeCauses(events)}</div>
        ) : null}
      </div>
    </div>
  );
}

// ---- tools ---------------------------------------------------------------------

type RowBadge = PanelBadge | "consequential";

const BADGE_CLASS: Record<RowBadge, string> = {
  "read-only": "rmc-badge-ro",
  "asks-you": "rmc-badge-ask",
  destructive: "rmc-badge-danger",
  form: "rmc-badge-form",
  consequential: "rmc-badge-consequential",
};

const BADGE_TEXT: Record<RowBadge, string> = {
  "read-only": "read-only",
  "asks-you": "asks you",
  destructive: "destructive",
  form: "form · you press start",
  consequential: "consequential",
};

/** The reason shown for a tool that is off, when neither its entry nor its group names one. */
const STATUS_REASON: Partial<Record<ToolStatus, string>> = {
  disabled: "scope off",
  unsupported: "no client",
  released: "released",
  unknown: "waiting",
};

/** A tool that belongs in its group's list: enabled and live, registering, or refused by the browser (shown with its status). */
const isOn = (tool: ToolView): boolean =>
  tool.enabled &&
  (tool.live ||
    tool.status === "pending" ||
    tool.status === "blocked" ||
    tool.status === "error");

/** The reason a tool is off when neither its entry nor its group names one: its switch, else its status. */
const offReason = (tool: ToolView): string =>
  tool.enabled ? (STATUS_REASON[tool.status] ?? tool.status) : "scope off";

/** Whether `element` can still scroll down, tracked through scroll, resize and content changes. */
function useMoreBelow(element: RefObject<HTMLElement | null>): boolean {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const list = element.current;
    if (!list) return;
    const measure = () =>
      setMore(list.scrollHeight - list.scrollTop - list.clientHeight > 8);
    list.addEventListener("scroll", measure, { passive: true });
    const resize =
      typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    resize?.observe(list);
    for (const child of list.children) resize?.observe(child);
    const mutations = new MutationObserver(() => {
      measure();
      for (const child of list.children) resize?.observe(child);
    });
    mutations.observe(list, { childList: true, subtree: true });
    measure();
    return () => {
      list.removeEventListener("scroll", measure);
      resize?.disconnect();
      mutations.disconnect();
    };
  }, [element]);
  return more;
}

function ToolName({ name }: { name: string }) {
  const { namespace, method } = splitToolName(name);
  return (
    <span className="rmc-tool-name">
      <em>{namespace}</em>
      {method}
    </span>
  );
}

function ToolList({
  view,
  index,
  presence,
  activity,
}: {
  view: ToolsView;
  index: CatalogIndex;
  presence: AgentPresence;
  activity: readonly AgentActivityEntry[];
}) {
  const now = useNow(presence.status === "working" ? 100 : 1000);
  const list = useRef<HTMLDivElement>(null);
  const more = useMoreBelow(list);
  const byName = useMemo(
    () => new Map(view.tools.map((tool) => [tool.name, tool])),
    [view.tools],
  );
  const runningSince = presence.tool
    ? ([...activity]
        .reverse()
        .find(
          (entry) => entry.tool === presence.tool && entry.status === "running",
        )?.startedAt ?? null)
    : null;
  const firstEver = view.tools.reduce(
    (min, tool) =>
      tool.firstSeenAt > 0 && tool.firstSeenAt < min ? tool.firstSeenAt : min,
    Infinity,
  );

  const renderRow = (tool: ToolView, off: string | null) => {
    const entry = index.entries.get(tool.name);
    const isNew = tool.live && now > 0 && now - tool.firstSeenAt < NEW_MS;
    const isNow = presence.tool === tool.name;
    const bad = tool.status === "blocked" || tool.status === "error";
    const className = [
      "rmc-tool",
      off ? "rmc-tool-off" : "",
      isNow ? "rmc-tool-now" : "",
      isNew && !isNow && !off ? "rmc-tool-new" : "",
      bad ? "rmc-tool-blocked" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const badges: RowBadge[] = entry?.badges ?? [
      ...(tool.readOnly ? (["read-only"] as const) : []),
      ...(tool.consequential ? (["consequential"] as const) : []),
    ];
    return (
      <li
        key={tool.name}
        className={className}
        title={bad ? `${tool.status}: registration failed` : tool.description}
        data-status={tool.status}
      >
        <ToolName name={tool.name} />
        {off ? (
          <span className="rmc-why">{off}</span>
        ) : (
          <span className="rmc-badges">
            {isNow && runningSince !== null && now > 0 ? (
              <span className="rmc-live-dur rmc-num">
                {duration(now - runningSince)}
              </span>
            ) : null}
            {entry?.tag ? (
              <span className="rmc-badge rmc-badge-tag rmc-num">
                {entry.tag}
              </span>
            ) : null}
            {badges.map((badge) => (
              <span key={badge} className={`rmc-badge ${BADGE_CLASS[badge]}`}>
                {BADGE_TEXT[badge]}
              </span>
            ))}
            {bad ? (
              <span className="rmc-badge rmc-badge-danger">{tool.status}</span>
            ) : null}
          </span>
        )}
      </li>
    );
  };

  const renderHeading = (title: string, rows: ToolView[]) => {
    const live = rows.filter((tool) => tool.live && tool.enabled);
    const since = live.reduce<number | null>(
      (min, tool) =>
        min === null ? tool.firstSeenAt : Math.min(min, tool.firstSeenAt),
      null,
    );
    const fresh =
      since !== null &&
      now > 0 &&
      now - since < FRESH_MS &&
      since - firstEver > 1500;
    return (
      <li className="rmc-scope">
        {title} <span className="rmc-scope-line" />
        {fresh ? (
          <span className="rmc-scope-fresh">
            appeared {relative(since, now)}
          </span>
        ) : (
          <span className="rmc-scope-meta">{live.length} on</span>
        )}
      </li>
    );
  };

  // Tools the catalog does not name, in the view's order (live first, then first sighting); those that are off
  // join `not right now`, as does every tool of a group none of whose tools is on.
  const ungrouped = view.tools.filter(
    (tool) => index.entries.get(tool.name)?.group === undefined,
  );
  const ungroupedOn = ungrouped.filter(isOn);
  const shown: Array<{ group: PanelCatalogGroup; rows: ToolView[] }> = [];
  const notNow: Array<[ToolView, string]> = ungrouped
    .filter((tool) => !isOn(tool))
    .map((tool) => [
      tool,
      index.entries.get(tool.name)?.note ?? offReason(tool),
    ]);
  for (const group of index.groups) {
    const rows = (index.entriesByGroup.get(group.key) ?? [])
      .map((entry) => byName.get(entry.name))
      .filter((tool): tool is ToolView => tool !== undefined)
      // Registration order: first seen live, then the catalog order for the rest.
      .sort(
        (a, b) => (a.firstSeenAt || Infinity) - (b.firstSeenAt || Infinity),
      );
    if (rows.length === 0) continue;
    if (rows.some(isOn)) {
      shown.push({ group, rows });
      continue;
    }
    for (const tool of rows) {
      notNow.push([
        tool,
        index.entries.get(tool.name)?.note ?? group.hint ?? offReason(tool),
      ]);
    }
  }
  const showWithheld =
    index.withheldNote === undefined && index.withheld.length > 0;
  /** A row inside a shown group: on, or off with its reason. */
  const renderGroupRow = (tool: ToolView, group?: PanelCatalogGroup) =>
    renderRow(
      tool,
      isOn(tool)
        ? null
        : (index.entries.get(tool.name)?.note ??
            group?.hint ??
            offReason(tool)),
    );

  return (
    <div className="rmc-section rmc-tools-section" ref={list}>
      <ul className="rmc-tools">
        {index.withheldNote !== undefined || ungroupedOn.length > 0 ? (
          <>
            {renderHeading(index.ungroupedTitle, ungroupedOn)}
            {index.withheldNote !== undefined ? (
              <li className="rmc-scope-note">{index.withheldNote}</li>
            ) : null}
            {ungroupedOn.map((tool) => renderRow(tool, null))}
          </>
        ) : null}

        {shown.map(({ group, rows }) => (
          <li
            key={group.key}
            className="rmc-group"
            style={{ display: "contents" }}
          >
            <ul className="rmc-tools" style={{ display: "contents" }}>
              {renderHeading(group.title, rows)}
              {rows.map((tool) => renderGroupRow(tool, group))}
            </ul>
          </li>
        ))}

        {notNow.length > 0 ? (
          <>
            <li className="rmc-scope rmc-scope-off">
              not right now <span className="rmc-scope-line" />
            </li>
            {notNow.map(([tool, why]) => renderRow(tool, why))}
          </>
        ) : null}

        {showWithheld ? (
          <>
            <li className="rmc-scope rmc-scope-off">
              never <span className="rmc-scope-line" />
            </li>
            {index.withheld.map((item) => (
              <li
                key={item.name}
                className="rmc-tool rmc-tool-off"
                title="Never registered on this page"
                data-status="withheld"
              >
                <ToolName name={item.name} />
                <span className="rmc-why">{item.why}</span>
              </li>
            ))}
          </>
        ) : null}
      </ul>
      {more ? (
        <button
          type="button"
          className="rmc-more"
          onClick={() =>
            list.current?.scrollTo({
              top: list.current.scrollHeight,
              behavior: "smooth",
            })
          }
        >
          more below
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

// ---- activity ------------------------------------------------------------------

function describeOutcome(entry: AgentActivityEntry, now: number): string {
  if (entry.status === "running") {
    if (entry.confirmation === "pending") return "asking you";
    return now > 0 ? duration(now - entry.startedAt) : "running";
  }
  const took =
    entry.durationMs === null ? "" : ` · ${duration(entry.durationMs)}`;
  if (entry.status === "ok")
    return `ok${entry.confirmation === "confirmed" ? " · confirmed" : ""}${took}`;
  if (entry.code === "DECLINED") return `declined${took}`;
  return `${entry.code ?? "error"}${took}`;
}

function Activity({
  activity,
  presence,
}: {
  activity: readonly AgentActivityEntry[];
  presence: AgentPresence;
}) {
  const now = useNow(
    presence.status === "working" ? 100 : 1000,
    activity.length > 0,
  );
  const recent = activity.slice(-RECENT_ACTIVITY).reverse();
  return (
    <div className="rmc-section rmc-activity">
      <div className="rmc-activity-head">
        <span className="rmc-activity-title">Agent activity</span>
        <span className="rmc-presence" data-status={presence.status}>
          {presence.status === "working" ? `running ${presence.tool}` : "idle"}
        </span>
      </div>
      {recent.length === 0 ? (
        <div className="rmc-sub">No calls yet.</div>
      ) : (
        <ul className="rmc-activity-list">
          {recent.map((entry) => (
            <li
              key={entry.id}
              className="rmc-act"
              data-status={entry.status}
              title={entry.args}
            >
              <i className="rmc-act-dot" aria-hidden="true" />
              <span className="rmc-act-tool">
                <em>{splitToolName(entry.tool).namespace}</em>
                {splitToolName(entry.tool).method}
              </span>
              <span className="rmc-act-out rmc-num">
                {describeOutcome(entry, now)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- console -------------------------------------------------------------------

interface ConsoleResult {
  ok: boolean;
  text: string;
}

/**
 * Arguments for a tool the catalog does not name: each required property of
 * its browser descriptor's schema as an empty string. Chrome lists the schema
 * as a JSON string, the ChatGPT shim as an object.
 */
function requiredArgs(raw: RegisteredToolLike | null): Record<string, string> {
  const schema: unknown = raw?.inputSchema;
  let parsed: unknown = schema;
  if (typeof schema === "string") {
    try {
      parsed = JSON.parse(schema);
    } catch {
      return {};
    }
  }
  const required = (parsed as { required?: unknown } | null)?.required;
  if (!Array.isArray(required)) return {};
  return Object.fromEntries(
    required
      .filter((key): key is string => typeof key === "string")
      .map((key) => [key, ""]),
  );
}

const sampleArgs = (tool: ToolView, index: CatalogIndex): string =>
  JSON.stringify(
    index.entries.get(tool.name)?.sample ?? requiredArgs(tool.raw),
    null,
    1,
  ).replace(/\n\s*/g, " ");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** `→ ok · {"removed":3} · 12 ms` (or `described` in place of the JSON), or the failure's code and reason. */
const summarize = (
  result: unknown,
  ms: number,
  described?: string,
): ConsoleResult => {
  if (isRecord(result) && result.ok === false) {
    const error = isRecord(result.error) ? result.error : {};
    const reason = typeof error.reason === "string" ? ` · ${error.reason}` : "";
    return {
      ok: false,
      text: `→ ${String(error.code ?? "error")}${reason} · ${duration(ms)}`,
    };
  }
  let what = described ?? "";
  if (!what && isRecord(result)) {
    const { ok: _ok, ...rest } = result;
    if (Object.keys(rest).length > 0) what = ellipsis(JSON.stringify(rest), 60);
  } else if (!what && result !== undefined && result !== null) {
    what = ellipsis(JSON.stringify(result), 60);
  }
  return {
    ok: true,
    text: `→ ok${what ? ` · ${what}` : ""} · ${duration(ms)}`,
  };
};

function Console({
  registry,
  view,
  index,
  describeResult,
}: {
  registry: Registry;
  view: ToolsView;
  index: CatalogIndex;
  describeResult: AgentPanelProps["describeResult"];
}) {
  const client = useClientKind(registry);
  const tall = useTall();
  // The page's own tools that are live and enabled; a sticky tool that is off would only answer SCOPE_INACTIVE.
  const live = useMemo(
    () =>
      view.tools.filter(
        (tool) => tool.live && tool.enabled && tool.source !== "browser",
      ),
    [view.tools],
  );
  // Open by choice, else on a tall viewport (the tool list still fits) or when the polyfill offer is all there is.
  const [choice, setChoice] = useState<boolean | null>(null);
  const noClient = client === "none";
  const open = choice ?? (tall || noClient);
  const [selected, setSelected] = useState("");
  // The typed arguments, kept per tool; a tool without an edit shows its catalog sample, or its required fields.
  const [edited, setEdited] = useState<{ tool: string; text: string } | null>(
    null,
  );
  const [result, setResult] = useState<ConsoleResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(false);

  const current =
    live.find((tool) => tool.name === selected) ?? live[0] ?? null;
  const args =
    edited && current && edited.tool === current.name
      ? edited.text
      : current
        ? sampleArgs(current, index)
        : "";
  const setArgs = (text: string) => {
    if (current) setEdited({ tool: current.name, text });
  };

  const run = async () => {
    const context = registry.getModelContext();
    if (!current?.raw || !context) return;
    let parsed: Record<string, unknown>;
    try {
      const value: unknown = args.trim() === "" ? {} : JSON.parse(args);
      if (!isRecord(value)) throw new Error("not an object");
      parsed = value;
    } catch {
      setResult({ ok: false, text: "→ args must be a JSON object" });
      return;
    }
    setBusy(true);
    const started = performance.now();
    try {
      const value = await executeRegisteredTool(context, current.raw, parsed);
      setResult(
        summarize(
          value,
          performance.now() - started,
          describeResult?.(current.name, value),
        ),
      );
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      const message = error instanceof Error ? error.message : String(error);
      setResult({ ok: false, text: `→ ${name} · ${message}` });
    } finally {
      setBusy(false);
    }
  };

  const installPolyfill = async () => {
    setInstalling(true);
    try {
      const { createFakeModelContext } = await import("model-context/testing");
      createFakeModelContext({ preset: "polyfill" }).install();
      registry.support.check();
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div
      className={`rmc-section rmc-console ${open ? "rmc-console-open" : ""}`}
    >
      <button
        type="button"
        className="rmc-console-head"
        onClick={() => setChoice(!open)}
        aria-expanded={open}
        aria-controls="rmc-console-form"
      >
        <span className="rmc-console-title-wrap">
          <span className="rmc-console-title">Run a tool yourself</span>
          <span className="rmc-sub">
            Same path the agent uses, no agent needed.
          </span>
        </span>
        <span className="rmc-console-chevron">
          <Chevron d={open ? "M6 9l6 6 6-6" : "M18 15l-6-6-6 6"} />
        </span>
      </button>
      <div className="rmc-console-form" id="rmc-console-form" hidden={!open}>
        {noClient ? (
          <>
            <div className="rmc-sub">
              No WebMCP client on this page yet. Chrome 152+ with the flag, the
              ChatGPT desktop browser, or the library’s testing fake as a
              stand-in:
            </div>
            <button
              type="button"
              className="rmc-btn rmc-btn-ghost"
              onClick={installPolyfill}
              disabled={installing}
            >
              Use the in-page polyfill
            </button>
          </>
        ) : (
          <>
            <select
              className="rmc-console-select"
              aria-label="Tool to run"
              value={current?.name ?? ""}
              onChange={(event) => {
                setSelected(event.target.value);
                setResult(null);
              }}
            >
              {live.map((tool) => (
                <option key={tool.name} value={tool.name}>
                  {tool.name}
                </option>
              ))}
            </select>
            <textarea
              className="rmc-console-args"
              aria-label="Arguments (JSON)"
              value={args}
              onChange={(event) => setArgs(event.target.value)}
              spellCheck={false}
            />
            <div className="rmc-console-actions">
              <button
                type="button"
                className="rmc-btn rmc-btn-primary"
                onClick={run}
                disabled={busy || !current}
              >
                Run
              </button>
              {result ? (
                <span
                  className={`rmc-console-result ${result.ok ? "" : "rmc-console-result-err"}`}
                  title={result.text}
                  aria-live="polite"
                >
                  {result.text}
                </span>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
