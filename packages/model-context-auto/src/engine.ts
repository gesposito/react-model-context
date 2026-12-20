// The deriver: reads what React rendered and registers a small WebMCP tool set
// for it through the registry.
//
// Mechanism: DOM queries plus read-only access to react-dom's fiber and props
// expandos. One pattern is recognised: a <ul>/<ol> whose <li> rows are rendered
// by a component receiving a record object ({ id, ... }) that is also an element
// of an array prop on an ancestor component (the "collection"). Around it: an
// entry field (a text field with a React onKeyDown, or one inside a form with
// onSubmit), page-level buttons with onClick, hash filter links and a bulk
// checkbox. Per-row affordances (a toggle checkbox, a double-click edit trigger,
// a remove button) are read from the first rendered row.
//
// Which controls count is the page's to say, through the data-webmcp* markup
// dom.ts reads: the nearest marker decides, `mode` decides what an unmarked
// control means, and the per-control overrides name, describe and annotate the
// tool. A scan re-reads all of it.
//
// Budget rules: every intent is registered once with a schema that never
// enumerates rows; availability is decided inside execute; a tool is released
// only when its target opts out (the markers, re-checked on every scan), when
// application code claims its name, when the cap hands its slot to a
// higher-priority intent, or on stop(); a changed name or description is an
// update of the descriptor in place. Drain-before-abort comes from the
// registry.
import { TOOL_NAME_PATTERN } from "model-context";
import type {
  JsonSchema,
  Registry,
  ToolDefinition,
  ToolHandle,
  ToolStatus,
} from "model-context";
import {
  MARKUP_ATTRIBUTES,
  capitalize,
  doubleClick,
  isIgnored,
  isSensitive,
  isShown,
  markupOf,
  nameOf,
  overridesOf,
  pluralise,
  pressKey,
  setValue,
  singular,
  slug,
  textOf,
  tick,
  until,
  type AutoMode,
  type MarkupOverrides,
} from "./dom";
import {
  collectionOf,
  fiberOf,
  ownerOf,
  propsOf,
  recordOf,
  renderingComponentOf,
  type Collection,
} from "./react-internals";

export type AutoDiscover = "lists" | "controls";

export type { AutoMode };

export type AutoIntentKind =
  "list" | "add" | "button" | "filter" | "set" | "edit" | "delete";

export type AutoErrorCode =
  | "unavailable"
  | "not_found"
  | "ambiguous"
  | "invalid_args"
  | "no_effect"
  | "unsupported"
  | "not_rendered"
  | "internal";

/** Failure shape of every derived tool; `candidates` accompanies `ambiguous`. */
export interface AutoFailure {
  ok: false;
  error: { code: AutoErrorCode; message: string };
  candidates?: Record<string, unknown>[];
  [key: string]: unknown;
}

export interface AutoToolMeta {
  kind: AutoIntentKind;
}

export interface StartAutoToolsOptions {
  registry: Registry;
  /** Subtree to derive from (default: the whole document). */
  root?: Element | Document;
  /** Prepended to every derived tool name. */
  prefix?: string;
  /** `lists` (default) derives the collection-backed list tools plus the controls around it; `controls` skips the list. */
  discover?: AutoDiscover;
  /** `opt-out` (default) derives every eligible control; `opt-in` derives only what `data-webmcp="derive"` marks. */
  mode?: AutoMode;
  /** Cap on items in any list carried by a result (default 50); `truncated: true` marks a cut. */
  maxResultItems?: number;
  /** Cap on the tools the engine holds (default 64); further candidates are reported as `capped`. */
  maxTools?: number;
  /** Inspects each derived definition before registration: `false` skips it, a definition replaces it. */
  onTool?: (
    def: ToolDefinition<any>,
    meta: AutoToolMeta,
  ) => ToolDefinition<any> | false | void;
}

export type AutoToolReason =
  "ignored" | "overridden" | "vetoed" | "capped" | "gone" | null;

export interface AutoToolInfo {
  name: string;
  kind: AutoIntentKind;
  /** Registry status of the derived holder, `released` while it is not held. */
  status: ToolStatus;
  reason: AutoToolReason;
}

export interface AutoToolsController {
  stop(): void;
  tools(): AutoToolInfo[];
  /** Re-derives now instead of waiting for the next DOM mutation. */
  rescan(): void;
}

// ---- internals ------------------------------------------------------------

type Args = Record<string, unknown>;
type Field = HTMLInputElement | HTMLTextAreaElement;
type RecordValue = Record<string, unknown>;

/** What one scan found on the page. */
interface PageModel {
  list: Element | null;
  prop: string | null;
  entry: Field | null;
  entryStrategy: "enter" | "submit" | null;
  bulk: HTMLInputElement | null;
  buttons: Element[];
  filters: HTMLAnchorElement[];
}

/** Which keys of a record carry its identity, its text and its flag. */
interface Fields {
  id: string;
  text: string | null;
  bool: string | null;
}

/** Affordances seen on a rendered row, learned once and kept. */
interface Caps {
  toggle: boolean;
  editTrigger: boolean;
  remove: boolean;
}

interface ItemParts {
  toggle: HTMLInputElement | null;
  editTrigger: Element | null;
  remove: Element | null;
  editor: Field | null;
  label: Element | null;
}

interface Row {
  li: Element;
  rec: RecordValue;
}

interface Intent {
  key: string;
  kind: AutoIntentKind;
  name: string;
  def: ToolDefinition<any>;
  /** Element the intent was derived from; refreshed when `resolve()` finds a connected one. */
  anchor: Element | null;
  /** Finds the element the intent targets right now. */
  resolve(): Element | null;
  handle: ToolHandle | null;
  reason: AutoToolReason;
  /** Whether the last scan gave the intent one of the `maxTools` slots. */
  admitted: boolean;
  /** Whether `tools()` lists it: everything holding a slot, and the candidates nearest the cut. */
  reported: boolean;
  /** Whether the markup put the target of a slot-holding intent out of reach at the last scan; only a scan sets it. */
  ignored: boolean;
  /** Whether the target left the page: the intent keeps its descriptor, gives its slot back and reports `gone`. */
  missing: boolean;
  /** Buttons: the accessible name the tool was derived from, and that name with its digit runs folded. */
  label: string | null;
  normalized: string | null;
  /** Whether `data-webmcp-name` gave the tool its name: no digit folding, and a slot before the unnamed. */
  explicit: boolean;
  /** The `data-webmcp*` attributes of the element at the last scan, so a scan tells a change from a re-render. */
  markup: string;
  /** Consecutive scans in which no control carried this intent. */
  absent: number;
}

/** A tool the guard reports without holding it, because its control left the page. */
interface Withheld {
  name: string;
  kind: AutoIntentKind;
}

/** What the markup of the element behind an intent says, as the scan read it. */
interface Marks {
  signature: string;
  explicit: boolean;
}

const NO_MARKS: Marks = { signature: "", explicit: false };

type Body = () => Promise<Args | AutoFailure>;

const OWNER = "AutoTools";

const DEFAULT_MAX_TOOLS = 64;

/** Two slugs that differ only in their digit runs describe the same control. */
const foldDigits = (value: string): string => value.replace(/\d+/g, "#");

/** Sorts a button the scan did not find behind every button that is on the page. */
const OFF_PAGE = Number.MAX_SAFE_INTEGER;

/**
 * The order the slots under `maxTools` are handed out in. The tools that make
 * derived mode worth having — the list, the entry field, the filter and the
 * per-row tools — come before the page-level buttons, of which a busy page has
 * hundreds; buttons share the last rank and sort by document order.
 */
const PRIORITY: Record<AutoIntentKind, number> = {
  list: 0,
  add: 1,
  filter: 2,
  set: 3,
  edit: 3,
  delete: 3,
  button: 4,
};

const isFailure = (value: unknown): value is AutoFailure =>
  value !== null &&
  typeof value === "object" &&
  (value as { ok?: unknown }).ok === false;

/** Filter labels that render every record; tried first when a hidden row has to be reached. */
const ALL_FILTER = /^(all|everything|show_all)$/;

export function startAutoTools(
  options: StartAutoToolsOptions,
): AutoToolsController {
  const registry = options.registry;
  const root: Element | Document = options.root ?? document;
  const doc: Document =
    root.nodeType === 9 ? (root as Document) : (root as Element).ownerDocument;
  const prefix = options.prefix ?? "";
  const discover: AutoDiscover = options.discover ?? "lists";
  const mode: AutoMode = options.mode ?? "opt-out";
  const maxItems = Math.max(0, options.maxResultItems ?? 50);
  const maxTools = Math.max(0, options.maxTools ?? DEFAULT_MAX_TOOLS);
  const onTool = options.onTool;

  const model: PageModel = {
    list: null,
    prop: null,
    entry: null,
    entryStrategy: null,
    bulk: null,
    buttons: [],
    filters: [],
  };
  let fields: Fields | null = null;
  const caps: Caps = { toggle: false, editTrigger: false, remove: false };
  const intents = new Map<string, Intent>();
  /** Button intents by the element they were derived from, so a renamed control keeps its tool. */
  const buttonIntents = new Map<Element, Intent>();
  /**
   * The two indexes the scan asks about every button it finds: how many intents
   * carry a name, and which button intent owns a digit-folded slug. A page of
   * hundreds of buttons keeps an intent per candidate, so answering either by
   * walking the intents would make a scan quadratic in the controls on the page.
   */
  const named = new Map<string, number>();
  const variants = new Map<string, Intent>();
  const rememberName = (intent: Intent): void => {
    named.set(intent.name, (named.get(intent.name) ?? 0) + 1);
    if (intent.normalized !== null && !variants.has(intent.normalized))
      variants.set(intent.normalized, intent);
    withheldGone.delete(intent.name);
  };
  const forgetName = (intent: Intent): void => {
    const carrying = (named.get(intent.name) ?? 1) - 1;
    if (carrying > 0) named.set(intent.name, carrying);
    else named.delete(intent.name);
    if (
      intent.normalized !== null &&
      variants.get(intent.normalized) === intent
    )
      variants.delete(intent.normalized);
  };
  /** The intents holding a slot, in the order the slots went out; `admit` rebuilds it on every scan. */
  let admitted: Intent[] = [];
  /** Tools released because their control left the page, oldest first. */
  const withheldGone = new Map<string, Withheld>();
  let buttonKeys = 0;
  let cappedWarned = false;
  let stopped = false;

  /** The singular the list family is named after when the list carries `data-webmcp-item`. */
  const markedItem = (): string | null =>
    model.list ? slug(overridesOf(model.list).item) || null : null;
  const plural = (): string => {
    const marked = markedItem();
    if (marked) return pluralise(marked);
    return (model.prop ? slug(model.prop) : "") || "items";
  };
  const noun = (): string => markedItem() ?? (singular(plural()) || "item");
  const fullName = (name: string): string => prefix + name;
  /** Elements whose `data-webmcp-name` was rejected; one warning each, however many scans read it. */
  const warned = new WeakSet<Element>();
  /**
   * The name `data-webmcp-name` asks for, or null when the element carries none
   * and when what it carries is not a tool name — which warns once and leaves
   * the derived slug in place.
   */
  const markupName = (
    element: Element | null,
    wanted: string | null,
  ): string | null => {
    if (!element || wanted === null) return null;
    if (TOOL_NAME_PATTERN.test(wanted)) return wanted;
    if (!warned.has(element)) {
      warned.add(element);
      console.warn(
        `[model-context-auto] data-webmcp-name ${JSON.stringify(wanted)} is not a tool name (${TOOL_NAME_PATTERN}); deriving the name from the control instead`,
      );
    }
    return null;
  };
  const nameOfKind = (kind: AutoIntentKind): string | null => {
    for (const intent of intents.values())
      if (intent.kind === kind) return intent.name;
    return null;
  };

  const fail = (
    code: AutoErrorCode,
    message: string,
    extra?: Args,
  ): AutoFailure => ({
    ok: false,
    error: { code, message },
    ...extra,
  });

  const capList = <T>(list: T[]): { items: T[]; truncated: boolean } =>
    list.length > maxItems
      ? { items: list.slice(0, maxItems), truncated: true }
      : { items: list, truncated: false };

  // ---- scanning -----------------------------------------------------------

  const queryAll = (selector: string): Element[] => [
    ...root.querySelectorAll(selector),
  ];

  const listRows = (list: Element): Element[] =>
    [...list.children].filter((child) => child.tagName === "LI");

  const rowRecord = (li: Element, list: Element): RecordValue | null => {
    const owner = ownerOf(li, list);
    const record = owner ? recordOf(owner.memoizedProps) : null;
    return record ? record.value : null;
  };

  /**
   * Finds the list: a <ul>/<ol> whose rows carry records of an ancestor's array
   * prop. Without rows, the list is accepted when its array is empty or when the
   * component rendering it is the one holding the array, so a filter that hides
   * every row keeps the list recognised.
   */
  const findList = (
    fixedProp: string | null,
  ): { list: Element; prop: string } | null => {
    let fallback: { list: Element; prop: string } | null = null;
    for (const candidate of queryAll("ul, ol")) {
      if (isIgnored(candidate, mode) || !fiberOf(candidate)) continue;
      const collection = collectionOf(candidate, fixedProp);
      if (!collection) continue;
      const rows = listRows(candidate);
      if (rows.length > 0) {
        const matches = rows.some((li) => {
          const record = rowRecord(li, candidate);
          return record !== null && collection.array.includes(record);
        });
        if (matches) return { list: candidate, prop: collection.prop };
        continue;
      }
      if (fixedProp || collection.array.length === 0)
        return { list: candidate, prop: collection.prop };
      if (!fallback && renderingComponentOf(candidate) === collection.fiber) {
        fallback = { list: candidate, prop: collection.prop };
      }
    }
    return fallback;
  };

  const scan = (): void => {
    if (discover === "lists") {
      const known = model.list;
      if (!(
        known &&
        known.isConnected &&
        !isIgnored(known, mode) &&
        collectionOf(known, model.prop)
      )) {
        const found = findList(model.prop);
        if (found) {
          model.list = found.list;
          model.prop = found.prop;
        } else if (known && !known.isConnected) {
          model.list = null;
        }
      }
    }
    const inList = (element: Element): boolean =>
      model.list !== null && model.list.contains(element);

    model.entry = null;
    model.entryStrategy = null;
    model.bulk = null;
    for (const element of queryAll("input, textarea")) {
      if (inList(element) || isSensitive(element) || isIgnored(element, mode))
        continue;
      const props = propsOf(element);
      if (!props) continue;
      const type = (
        element.getAttribute("type") ??
        (element.tagName === "TEXTAREA" ? "textarea" : "text")
      ).toLowerCase();
      if (type === "checkbox") {
        if (typeof props.onChange === "function" && !model.bulk)
          model.bulk = element as HTMLInputElement;
      } else if (
        /^(text|search|textarea|url|email|tel|number)$/.test(type) &&
        !model.entry
      ) {
        const field = element as Field;
        if (typeof props.onKeyDown === "function") {
          model.entry = field;
          model.entryStrategy = "enter";
        } else if (
          field.form &&
          typeof propsOf(field.form)?.onSubmit === "function"
        ) {
          model.entry = field;
          model.entryStrategy = "submit";
        }
      }
    }

    model.buttons = queryAll('button, [role="button"]').filter((button) => {
      if (inList(button)) return false;
      const props = propsOf(button);
      if (
        !props ||
        typeof props.onClick !== "function" ||
        nameOf(button) === ""
      )
        return false;
      return !isIgnored(button, mode);
    });

    model.filters = queryAll('a[href^="#"]').filter(
      (anchor) =>
        !inList(anchor) &&
        fiberOf(anchor) !== null &&
        textOf(anchor) !== "" &&
        !isIgnored(anchor, mode),
    ) as HTMLAnchorElement[];
  };

  // ---- page model readers -------------------------------------------------

  const liveList = (): Element | null =>
    model.list && model.list.isConnected && !isIgnored(model.list, mode)
      ? model.list
      : null;

  const collection = (): Collection | null => {
    const list = liveList();
    return list ? collectionOf(list, model.prop) : null;
  };

  const records = (): RecordValue[] => {
    const found = collection();
    return found
      ? found.array.filter(
          (r): r is RecordValue => r !== null && typeof r === "object",
        )
      : [];
  };

  const rows = (): Row[] => {
    const list = liveList();
    if (!list) return [];
    const out: Row[] = [];
    for (const li of listRows(list)) {
      const rec = rowRecord(li, list);
      if (rec) out.push({ li, rec });
    }
    return out;
  };

  /** The first rendered row that carries a record: the one whose affordances stand for every row's. */
  const sampleRow = (): Row | null => {
    const list = liveList();
    if (!list) return null;
    for (const li of listRows(list)) {
      const rec = rowRecord(li, list);
      if (rec) return { li, rec };
    }
    return null;
  };

  const itemParts = (li: Element): ItemParts => {
    const elements = [...li.querySelectorAll("*")].filter(
      (e) => !isIgnored(e, mode),
    );
    const find = (
      predicate: (element: Element, props: Args) => boolean,
    ): Element | null =>
      elements.find((element) => {
        const props = propsOf(element);
        return props !== null && predicate(element, props);
      }) ?? null;
    return {
      toggle: find(
        (e, p) =>
          e.tagName === "INPUT" &&
          (e as HTMLInputElement).type === "checkbox" &&
          typeof p.onChange === "function",
      ) as HTMLInputElement | null,
      editTrigger: find((_e, p) => typeof p.onDoubleClick === "function"),
      remove: find(
        (e, p) =>
          (e.tagName === "BUTTON" || e.getAttribute("role") === "button") &&
          typeof p.onClick === "function",
      ),
      editor: find(
        (e, p) =>
          ((e.tagName === "INPUT" &&
            (e as HTMLInputElement).type !== "checkbox") ||
            e.tagName === "TEXTAREA") &&
          typeof p.onKeyDown === "function" &&
          !isSensitive(e),
      ) as Field | null,
      label: li.querySelector("label"),
    };
  };

  /** Which key of a record is its id, its text and its flag, read off the first row. */
  const inferFields = (rec: RecordValue, li: Element | null): Fields => {
    const keys = Object.keys(rec);
    const id = ["id", "_id", "key", "uuid"].find((k) => k in rec) ?? "id";
    const strings = keys.filter((k) => typeof rec[k] === "string" && k !== id);
    const bools = keys.filter((k) => typeof rec[k] === "boolean");
    let text = strings[0] ?? null;
    let bool = bools[0] ?? null;
    if (li) {
      const parts = itemParts(li);
      const labelText = parts.label ? textOf(parts.label) : textOf(li);
      const matchedText = strings.find(
        (k) => (rec[k] as string).trim() === labelText,
      );
      if (matchedText) text = matchedText;
      if (parts.toggle) {
        const checked = parts.toggle.checked;
        const matchedBool = bools.find((k) => rec[k] === checked);
        if (matchedBool) bool = matchedBool;
      }
    }
    return { id, text, bool };
  };

  const idOf = (rec: RecordValue): string =>
    String(rec[fields ? fields.id : "id"]);

  /** The agent-visible shape of a record: its id, its text field and its flag. */
  const publish = (rec: RecordValue): RecordValue => {
    if (!fields) {
      const out: RecordValue = {};
      for (const key of Object.keys(rec)) {
        const value = rec[key];
        if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        )
          out[key] = value;
      }
      return out;
    }
    const out: RecordValue = { id: idOf(rec) };
    if (fields.text) out[fields.text] = rec[fields.text];
    if (fields.bool) out[fields.bool] = !!rec[fields.bool];
    return out;
  };

  const countsOf = (list: RecordValue[]): Args => {
    const total = list.length;
    if (!fields || !fields.bool) return { total };
    const flagged = list.filter((rec) => !!rec[fields!.bool!]).length;
    return { total, [fields.bool]: flagged, remaining: total - flagged };
  };

  const diffRecords = (before: RecordValue[], after: RecordValue[]): Args => {
    const beforeById = new Map(before.map((rec) => [rec.id, rec] as const));
    const afterById = new Map(after.map((rec) => [rec.id, rec] as const));
    const added = capList(after.filter((rec) => !beforeById.has(rec.id)));
    const removed = capList(before.filter((rec) => !afterById.has(rec.id)));
    const changed = capList(
      after
        .filter(
          (rec) =>
            beforeById.has(rec.id) &&
            JSON.stringify(beforeById.get(rec.id)) !== JSON.stringify(rec),
        )
        .map((rec) => ({
          id: rec.id,
          before: beforeById.get(rec.id),
          after: rec,
        })),
    );
    return {
      added: added.items,
      removed: removed.items,
      changed: changed.items,
      truncated: added.truncated || removed.truncated || changed.truncated,
    };
  };

  const isFilterCurrent = (anchor: HTMLAnchorElement): boolean => {
    const href = anchor.getAttribute("href") ?? "";
    const hash = doc.location?.hash ?? "";
    if (hash === anchor.hash && hash !== "") return true;
    if (
      (href === "#/" || href === "#") &&
      (hash === "" || hash === "#/" || hash === "#")
    )
      return true;
    return (
      anchor.getAttribute("aria-current") === "page" ||
      anchor.classList.contains("selected")
    );
  };

  const filterLinks = (): HTMLAnchorElement[] =>
    model.filters.filter(
      (anchor) => anchor.isConnected && !isIgnored(anchor, mode),
    );
  const currentFilterLink = (): HTMLAnchorElement | null =>
    filterLinks().find(isFilterCurrent) ?? null;
  const currentFilter = (): string | null => {
    const anchor = currentFilterLink();
    return anchor ? slug(textOf(anchor)) : null;
  };
  const orderedFilters = (): HTMLAnchorElement[] =>
    filterLinks()
      .slice()
      .sort(
        (x, y) =>
          (ALL_FILTER.test(slug(textOf(y))) ? 1 : 0) -
          (ALL_FILTER.test(slug(textOf(x))) ? 1 : 0),
      );

  /** Every record, capped, each marked with whether the current filter renders it. */
  const snapshot = (): {
    filter: string | null;
    counts: Args;
    items: RecordValue[];
    truncated: boolean;
    total: number;
  } => {
    const recs = records();
    const visible = new Set(rows().map((row) => idOf(row.rec)));
    const capped = capList(
      recs.map((rec) => ({ ...publish(rec), visible: visible.has(idOf(rec)) })),
    );
    return {
      filter: currentFilter(),
      counts: countsOf(recs),
      items: capped.items,
      truncated: capped.truncated,
      total: recs.length,
    };
  };

  const snapshotFields = (): Args => {
    const snap = snapshot();
    return {
      filter: snap.filter,
      counts: snap.counts,
      [plural()]: snap.items,
      truncated: snap.truncated,
      total: snap.total,
    };
  };

  // ---- learning -----------------------------------------------------------

  const ensureFields = (): void => {
    if (fields || !liveList()) return;
    const rendered = rows();
    const recs = records();
    if (rendered.length > 0)
      fields = inferFields(rendered[0]!.rec, rendered[0]!.li);
    else if (recs.length > 0) fields = inferFields(recs[0]!, null);
  };

  const learnCaps = (): void => {
    if (caps.toggle && caps.editTrigger && caps.remove) return;
    const sample = sampleRow();
    if (!sample) return;
    const parts = itemParts(sample.li);
    caps.toggle ||= parts.toggle !== null;
    caps.editTrigger ||= parts.editTrigger !== null;
    caps.remove ||= parts.remove !== null;
  };

  // ---- execution ----------------------------------------------------------

  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.then(
      () => {},
      () => {},
    );
    return next;
  };

  /**
   * Whether the page has put the target of `intent` out of reach: a marker
   * above it, or — for the entry field, the one intent bound to a text field —
   * the sensitivity mark, which a page can add after the field was derived and
   * which no derived tool may type into.
   */
  const ignoredNow = (intent: Intent): boolean => {
    const element =
      intent.anchor && intent.anchor.isConnected
        ? intent.anchor
        : intent.resolve();
    if (element && element.isConnected) intent.anchor = element;
    if (element === null || !element.isConnected) return false;
    return (
      isIgnored(element, mode) ||
      (intent.kind === "add" && isSensitive(element))
    );
  };

  const refresh = (): void => {
    scan();
    learn();
    reconcile(true);
  };

  /** Runs `body` between a before-snapshot and an after-snapshot; every result carries the diff and counts. */
  const act = async (
    intent: Intent,
    action: string,
    body: Body,
  ): Promise<Args> => {
    scan();
    if (ignoredNow(intent)) {
      return {
        ...fail(
          "unavailable",
          `"${intent.name}" is opted out (data-webmcp="ignore") right now`,
        ),
        ...snapshotFields(),
      };
    }
    const before = records().map(publish);
    const result = await body();
    await tick();
    refresh();
    if (isFailure(result)) return { ...result, ...snapshotFields() };
    const snap = snapshot();
    return {
      ok: true,
      action,
      ...result,
      diff: diffRecords(before, records().map(publish)),
      counts: { before: countsOf(before), after: snap.counts },
      filter: snap.filter,
      [plural()]: snap.items,
      truncated: snap.truncated,
      total: snap.total,
    };
  };

  /**
   * A failure carries the snapshot of the moment, so an agent reading it knows
   * the state its call left behind. Reading the page can itself throw — the
   * failure is worth more than the fields.
   */
  const failing = (code: AutoErrorCode, message: string): AutoFailure => {
    const failure = fail(code, message);
    try {
      return { ...failure, ...snapshotFields() };
    } catch {
      return failure;
    }
  };

  /** The typed answer to anything a tool body throws: the one code that is not a page state. */
  const internal = (error: unknown): AutoFailure =>
    failing("internal", error instanceof Error ? error.message : String(error));

  /** Wraps a tool body: serialised, exception-safe, and bound to the intent that owns it at call time. */
  const execute =
    (key: string, action: string, body: (args: Args) => Body) =>
    (args: unknown): Promise<unknown> =>
      serial(async () => {
        try {
          const intent = intents.get(key);
          if (!intent)
            return failing(
              "unavailable",
              `"${action}" is no longer derived from the page`,
            );
          const input = args && typeof args === "object" ? (args as Args) : {};
          return await act(intent, action, body(input));
        } catch (error) {
          return internal(error);
        }
      });

  const switchFilter = async (anchor: HTMLAnchorElement): Promise<boolean> => {
    anchor.click();
    const ok = await until(() => isFilterCurrent(anchor), 800);
    await tick();
    return ok === true;
  };

  const restoreFilter = async (
    original: HTMLAnchorElement | null,
  ): Promise<void> => {
    if (original && !isFilterCurrent(original)) await switchFilter(original);
  };

  const switchedLabel = (
    to: HTMLAnchorElement,
    from: HTMLAnchorElement | null,
  ): string =>
    `${slug(textOf(to))} -> ${from ? slug(textOf(from)) : "restored"}`;

  /** The record an action targets: by id, or by its text field when that is unique. */
  const resolveTarget = (
    args: Args,
  ): { rec: RecordValue } | { error: AutoFailure } => {
    const recs = records();
    const textField = fields?.text ?? null;
    if (args.id != null && args.id !== "") {
      const rec = recs.find((candidate) => idOf(candidate) === String(args.id));
      return rec
        ? { rec }
        : {
            error: fail(
              "not_found",
              `no ${noun()} with id "${String(args.id)}"`,
            ),
          };
    }
    const wanted = textField ? args[textField] : undefined;
    if (typeof wanted !== "string") {
      return {
        error: fail(
          "invalid_args",
          `pass id (from ${nameOfKind("list") ?? "the list tool"})${textField ? ` or ${textField}` : ""}`,
        ),
      };
    }
    let matches = recs.filter((rec) => rec[textField!] === wanted);
    if (matches.length === 0) {
      matches = recs.filter(
        (rec) =>
          String(rec[textField!]).trim().toLowerCase() ===
          wanted.trim().toLowerCase(),
      );
    }
    if (matches.length === 0)
      return {
        error: fail("not_found", `no ${noun()} with ${textField} "${wanted}"`),
      };
    if (matches.length > 1) {
      const candidates = capList(matches.map(publish));
      return {
        error: fail(
          "ambiguous",
          `${matches.length} ${plural()} have ${textField} "${wanted}"; pass id`,
          {
            candidates: candidates.items,
            truncated: candidates.truncated,
          },
        ),
      };
    }
    return { rec: matches[0]! };
  };

  /** Runs `fn` on the rendered row of `rec`, switching the filter (and restoring it) when the row is hidden. */
  const withRow = async (
    rec: RecordValue,
    fn: (row: Row) => Promise<Args | AutoFailure>,
  ): Promise<Args | AutoFailure> => {
    const id = idOf(rec);
    const find = (): Row | null =>
      rows().find((row) => idOf(row.rec) === id) ?? null;
    let row = find();
    if (row) return fn(row);
    const original = currentFilterLink();
    let switched: HTMLAnchorElement | null = null;
    for (const anchor of orderedFilters()) {
      if (anchor === original) continue;
      await switchFilter(anchor);
      row = find();
      if (row) {
        switched = anchor;
        break;
      }
    }
    try {
      if (!row)
        return fail(
          "not_rendered",
          `the ${noun()} exists in the data but no filter renders it`,
        );
      const result = await fn(row);
      if (isFailure(result)) return result;
      return { ...result, filterSwitched: switchedLabel(switched!, original) };
    } finally {
      await restoreFilter(original);
    }
  };

  /** Like `withRow` for several records: at most one filter switch. */
  const withRows = async (
    recs: RecordValue[],
    fn: (rendered: Row[]) => Promise<Args | AutoFailure>,
  ): Promise<Args | AutoFailure> => {
    const ids = new Set(recs.map(idOf));
    const rendered = (): Row[] =>
      rows().filter((row) => ids.has(idOf(row.rec)));
    if (rendered().length === ids.size) return fn(rendered());
    const original = currentFilterLink();
    let best: HTMLAnchorElement | null = null;
    for (const anchor of orderedFilters()) {
      if (anchor === original) continue;
      await switchFilter(anchor);
      if (rendered().length === ids.size) {
        best = anchor;
        break;
      }
    }
    try {
      if (!best)
        return fail(
          "not_rendered",
          `no filter renders all the targeted ${plural()} at once`,
        );
      const result = await fn(rendered());
      if (isFailure(result)) return result;
      return { ...result, filterSwitched: switchedLabel(best, original) };
    } finally {
      await restoreFilter(original);
    }
  };

  // ---- intents ------------------------------------------------------------

  const targetSchema = (): Record<string, JsonSchema> => {
    const properties: Record<string, JsonSchema> = {
      id: {
        type: "string",
        description: `id from ${nameOfKind("list") ?? fullName(`list_${plural()}`)}`,
      },
    };
    if (fields?.text) {
      properties[fields.text] = {
        type: "string",
        description: `exact current ${fields.text}, used when id is omitted (must be unique)`,
      };
    }
    return properties;
  };

  /**
   * Records a tool whose control left the page. A control that comes back keeps
   * one record, the fresher one winning: `addIntent` drops the record when it
   * derives the control again, so a control back under a full cap is reported
   * as capped, not gone. The set is bounded by `maxTools` too, oldest first,
   * because a page that mounts and drops named controls forever would
   * otherwise grow `tools()` and the status panel without end.
   */
  const withholdGone = (name: string, kind: AutoIntentKind): void => {
    withheldGone.set(name, { name, kind });
    while (withheldGone.size > maxTools) {
      const oldest = withheldGone.keys().next();
      if (oldest.done) break;
      withheldGone.delete(oldest.value);
    }
  };

  /**
   * Points an intent the markup changed at its new definition, keeping the
   * element it is bound to. The registry compares fingerprints: an unchanged
   * descriptor only repoints `execute`, a changed one is one tool-set change,
   * and a changed name is a release of the old name and an acquire of the new
   * one inside the same reconcile.
   */
  const retargetIntent = (
    intent: Intent,
    def: ToolDefinition<any>,
    marks: Marks,
  ): Intent => {
    let final: ToolDefinition<any> = def;
    let vetoed = false;
    if (onTool) {
      const adjusted = onTool(def, { kind: intent.kind });
      if (adjusted === false) vetoed = true;
      else if (adjusted) final = adjusted;
    }
    if (intent.name !== final.name) {
      forgetName(intent);
      intent.name = final.name;
      intent.normalized =
        intent.kind === "button" && !marks.explicit
          ? foldDigits(final.name)
          : null;
      rememberName(intent);
    }
    intent.def = final;
    intent.explicit = marks.explicit;
    intent.markup = marks.signature;
    if (vetoed) {
      intent.handle?.release();
      intent.handle = null;
      intent.reason = "vetoed";
      return intent;
    }
    if (intent.reason === "vetoed") intent.reason = null;
    intent.handle?.update(final);
    return intent;
  };

  const addIntent = (
    key: string,
    kind: AutoIntentKind,
    def: ToolDefinition<any>,
    anchor: Element | null,
    resolve: () => Element | null,
    marks: Marks = NO_MARKS,
  ): Intent => {
    const existing = intents.get(key);
    if (existing) return retargetIntent(existing, def, marks);
    let final: ToolDefinition<any> = def;
    let reason: AutoToolReason = null;
    if (onTool) {
      const adjusted = onTool(def, { kind });
      if (adjusted === false) reason = "vetoed";
      else if (adjusted) final = adjusted;
    }
    const label = kind === "button" ? nameOf(anchor) : null;
    const intent: Intent = {
      key,
      kind,
      name: final.name,
      def: final,
      anchor,
      resolve,
      handle: null,
      reason,
      admitted: false,
      reported: true,
      ignored: false,
      missing: false,
      label,
      // A name the markup chose is the author's, digits and all; only a derived
      // slug is folded, and only a folded slug can swallow a later candidate.
      normalized:
        kind === "button" && !marks.explicit ? foldDigits(final.name) : null,
      explicit: marks.explicit,
      markup: marks.signature,
      absent: 0,
    };
    intents.set(key, intent);
    rememberName(intent);
    return intent;
  };

  const dropIntent = (intent: Intent): void => {
    intent.handle?.release();
    intent.handle = null;
    intents.delete(intent.key);
    forgetName(intent);
    if (intent.anchor) buttonIntents.delete(intent.anchor);
  };

  /** Points a button intent at the element that carries it now. */
  const rebind = (intent: Intent, element: Element): void => {
    if (intent.anchor) buttonIntents.delete(intent.anchor);
    intent.anchor = element;
    buttonIntents.set(element, intent);
  };

  /**
   * The definition of a page-level button tool. `label` is the accessible name
   * the tool was derived under, which stays put when the control renames itself;
   * the markup on the element can replace the name and the description.
   */
  const buttonDefinition = (
    key: string,
    label: string,
    name: string,
    overrides: MarkupOverrides,
    resolve: () => Element | null,
  ): ToolDefinition<any> => ({
    name,
    description:
      overrides.description ??
      `Click the page-level "${label}" button (outside the list). Returns the list diff it caused (diff.removed/changed/added) and the updated list. Fails with error.code "unavailable" while the app hides the button.`,
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: {
      untrustedContentHint: true,
      consequentialHint: overrides.consequential ?? true,
    },
    execute: (args: unknown) =>
      execute(key, name, () => async () => {
        const element = resolve();
        if (!isShown(element, mode)) {
          return fail(
            "unavailable",
            `the "${label}" button is hidden by the app right now`,
          );
        }
        (element as HTMLElement).click();
        await tick();
        return {};
      })(args),
  });

  /**
   * Rebuilds the definition of a button whose markup changed. The accessible
   * name the tool was derived under stays put, so a control that renames itself
   * keeps its descriptor while the markup on it decides the rest.
   */
  const relabelButton = (
    intent: Intent,
    button: Element,
    signature: string,
  ): void => {
    const label = intent.label ?? nameOf(button);
    const overrides = overridesOf(button);
    const authored = markupName(button, overrides.name);
    const name = fullName(authored ?? (slug(label) || "button"));
    const definition = buttonDefinition(
      intent.key,
      label,
      name,
      overrides,
      intent.resolve,
    );
    addIntent(intent.key, "button", definition, button, intent.resolve, {
      signature,
      explicit: authored !== null,
    });
  };

  /**
   * The name and description a set of filter links asks for, with the element to
   * warn about a name that is not a tool name. One tool switches every link, so
   * an attribute on any of them speaks for it and the first link carrying one
   * wins.
   */
  const filterOverrides = (
    links: Element[],
  ): {
    source: Element | null;
    name: string | null;
    description: string | null;
  } => {
    let source: Element | null = null;
    let name: string | null = null;
    let description: string | null = null;
    for (const link of links) {
      const overrides = overridesOf(link);
      if (name === null && overrides.name !== null) {
        name = overrides.name;
        source = link;
      }
      description ??= overrides.description;
    }
    return { source, name, description };
  };

  /** The tools that come off the page model: the list, the entry field, the buttons, the filters. */
  const learnCore = (): void => {
    const list = liveList();
    if (discover === "lists" && list) {
      const name = fullName(`list_${plural()}`);
      const existing = intents.get("list");
      if (!existing || existing.name !== name) {
        addIntent(
          "list",
          "list",
          {
            name,
            description: `Read-only snapshot of the ${plural()} list: every ${noun()} with its stable id and fields (including ones hidden by the current filter, marked visible:false), counts, and the current filter. Call it to get ids; action tools already return the same snapshot.`,
            inputSchema: {
              type: "object",
              properties: {},
              additionalProperties: false,
            },
            annotations: { readOnlyHint: true, untrustedContentHint: true },
            // The read-only tool answers from the page model instead of acting
            // on it, so it does not go through `execute`; it owes the same typed
            // failure for anything the scan, the page or `onTool` throws.
            execute: () =>
              serial(async () => {
                try {
                  const self = intents.get("list");
                  if (!self)
                    return failing(
                      "unavailable",
                      "the list is no longer derived from the page",
                    );
                  scan();
                  if (ignoredNow(self)) {
                    return failing(
                      "unavailable",
                      `"${self.name}" is opted out (data-webmcp="ignore") right now`,
                    );
                  }
                  learn();
                  return { ok: true, ...snapshotFields() };
                } catch (error) {
                  return internal(error);
                }
              }),
          },
          list,
          liveList,
        );
      }
    }

    if (model.entry) {
      const entry = model.entry;
      const entryName = nameOf(entry);
      const strategy = model.entryStrategy;
      const overrides = overridesOf(entry);
      const authored = markupName(entry, overrides.name);
      const name = fullName(authored ?? `add_${noun()}`);
      const marks: Marks = {
        signature: markupOf(entry),
        explicit: authored !== null,
      };
      const existing = intents.get("add");
      if (
        !existing ||
        existing.name !== name ||
        existing.markup !== marks.signature
      ) {
        const resolve = (): Element | null => model.entry;
        addIntent(
          "add",
          "add",
          {
            name,
            description:
              overrides.description ??
              `Add a ${noun()}: types text into the "${entryName}" field and ${strategy === "submit" ? "submits the form" : "presses Enter"}. Returns the created ${noun()} (diff.added, with its id) and the updated list. Per-${noun()} tools appear once the list has at least one ${noun()}.`,
            inputSchema: {
              type: "object",
              properties: {
                text: {
                  type: "string",
                  minLength: 1,
                  description: "text to enter",
                },
              },
              required: ["text"],
              additionalProperties: false,
            },
            annotations: { untrustedContentHint: true },
            execute: (args: unknown) =>
              execute("add", "add", (input) => async () => {
                const anchor = intents.get("add")?.anchor ?? null;
                const field = (
                  anchor && anchor.isConnected ? anchor : model.entry
                ) as Field | null;
                if (!isShown(field, mode)) {
                  return fail(
                    "unavailable",
                    `the "${entryName}" field is not on the page right now`,
                  );
                }
                const text = String(input.text ?? "").trim();
                if (!text)
                  return fail("invalid_args", "text must be non-empty");
                const beforeIds = new Set(records().map(idOf));
                const hadCollection = collection() !== null;
                setValue(field!, text);
                if (model.entryStrategy === "submit" && field!.form)
                  field!.form.requestSubmit();
                else pressKey(field!, "Enter");
                await tick();
                refresh();
                if (!hadCollection) return { unverified: true };
                const added = records().filter((r) => !beforeIds.has(idOf(r)));
                if (added.length === 0)
                  return fail(
                    "no_effect",
                    `the app did not add anything for "${text}"`,
                  );
                return {};
              })(args),
          },
          entry,
          resolve,
          marks,
        );
      }
    }

    // Buttons are keyed by the element they came from, not by their label, so a
    // control that renames itself (a live count in its label) keeps its tool
    // instead of handing the deriver a new one on every render.
    const seen = new Set<Intent>();
    for (const button of model.buttons) {
      const signature = markupOf(button);
      const bound = buttonIntents.get(button);
      if (bound) {
        bound.absent = 0;
        seen.add(bound);
        // The label the tool was derived under stays put; only the markup moves.
        if (bound.markup !== signature) relabelButton(bound, button, signature);
        continue;
      }
      const label = nameOf(button);
      const overrides = overridesOf(button);
      const authored = markupName(button, overrides.name);
      const name = fullName(authored ?? (slug(label) || "button"));
      if (authored === null) {
        const variant = variants.get(foldDigits(name));
        if (variant) {
          // Same control, renumbered: it takes over the intent when the element
          // it was derived from is gone, and is otherwise skipped.
          if (!(variant.anchor && variant.anchor.isConnected))
            rebind(variant, button);
          variant.absent = 0;
          seen.add(variant);
          continue;
        }
      }
      if (named.has(name)) continue;
      const key = `button:${(buttonKeys += 1)}`;
      const resolve = (): Element | null => {
        const anchor = intents.get(key)?.anchor ?? null;
        if (anchor && anchor.isConnected) return anchor;
        return (
          model.buttons.find((candidate) => nameOf(candidate) === label) ?? null
        );
      };
      const created = addIntent(
        key,
        "button",
        buttonDefinition(key, label, name, overrides, resolve),
        button,
        resolve,
        {
          signature,
          explicit: authored !== null,
        },
      );
      buttonIntents.set(button, created);
      seen.add(created);
    }

    // A control the page took away keeps its tool for one more scan, so a
    // re-render that replaces the element in one commit costs nothing.
    for (const intent of [...buttonIntents.values()]) {
      if (seen.has(intent)) continue;
      const anchor = intent.anchor;
      if (anchor && anchor.isConnected) {
        intent.absent = 0;
        continue;
      }
      const replacement = model.buttons.find(
        (candidate) => nameOf(candidate) === intent.label,
      );
      if (replacement) {
        rebind(intent, replacement);
        intent.absent = 0;
        continue;
      }
      intent.absent += 1;
      if (intent.absent >= 2) {
        dropIntent(intent);
        withholdGone(intent.name, intent.kind);
      }
    }

    const links = model.filters;
    // The markup of every link, so an attribute on any of them re-derives the tool.
    const filterMarkup = links.map(markupOf).join("\0");
    const knownFilter = intents.get("filter");
    if (
      links.length > 0 &&
      (!knownFilter || knownFilter.markup !== filterMarkup)
    ) {
      const first = links[0]!;
      const overrides = filterOverrides(links);
      const authored = markupName(overrides.source, overrides.name);
      const name = fullName(authored ?? "set_filter");
      const optionsList = links.map((a) => slug(textOf(a)));
      const labels = links.map(textOf).join(" / ");
      const resolve = (): Element | null => {
        const live = filterLinks();
        return live[0] ?? model.filters[0] ?? null;
      };
      addIntent(
        "filter",
        "filter",
        {
          name,
          description:
            overrides.description ??
            `Switch which ${plural()} are shown by clicking one of the filter links (${labels}). Returns the filter in effect and the list with visible flags.`,
          inputSchema: {
            type: "object",
            properties: { filter: { type: "string", enum: optionsList } },
            required: ["filter"],
            additionalProperties: false,
          },
          annotations: { untrustedContentHint: true },
          execute: (args: unknown) =>
            execute("filter", "set_filter", (input) => async () => {
              const wanted = slug(input.filter);
              const anchor = filterLinks().find(
                (a) => slug(textOf(a)) === wanted,
              );
              if (!anchor) {
                return fail(
                  "invalid_args",
                  `unknown filter "${String(input.filter)}"; options: ${optionsList.join(", ")}`,
                );
              }
              if (isFilterCurrent(anchor)) return { noop: true };
              const ok = await switchFilter(anchor);
              return ok ? {} : fail("no_effect", "the filter did not change");
            })(args),
        },
        first,
        resolve,
        { signature: filterMarkup, explicit: authored !== null },
      );
    }
  };

  /** The per-row tools, which exist only once a rendered row has shown its affordances. */
  const learnItems = (): void => {
    if (!fields || discover !== "lists") return;
    const list = liveList();
    if (!list) return;
    const known = fields;
    const resolve = liveList;

    if (known.bool) {
      const name = fullName(`set_${noun()}_${slug(known.bool)}`);
      if (!intents.has("set") || intents.get("set")!.name !== name) {
        const bool = known.bool;
        addIntent(
          "set",
          "set",
          {
            name,
            description: `Set the ${bool} flag of one ${noun()} (default true) by clicking its toggle checkbox. Target by id${known.text ? ` or ${known.text}` : ""}. Pass all:true to apply to every ${noun()}. Works even if the filter hides the ${noun()}. Returns before/after (diff.changed) and the updated list.`,
            inputSchema: {
              type: "object",
              properties: {
                ...targetSchema(),
                [bool]: { type: "boolean", default: true },
                all: {
                  type: "boolean",
                  description: `apply to all ${plural()} instead of one`,
                },
              },
              additionalProperties: false,
            },
            annotations: { untrustedContentHint: true },
            execute: (args: unknown) =>
              execute("set", name, (input) => async () => {
                const desired = input[bool] !== false;
                if (input.all === true) {
                  const targets = records().filter(
                    (rec) => !!rec[bool] !== desired,
                  );
                  if (targets.length === 0) return { noop: true };
                  return withRows(targets, async (rendered) => {
                    const bulk = model.bulk;
                    const allShown = rows().length === records().length;
                    if (
                      allShown &&
                      bulk &&
                      isShown(bulk, mode) &&
                      bulk.checked !== desired
                    ) {
                      bulk.click();
                      await tick();
                    } else {
                      for (const row of rendered) {
                        const parts = itemParts(row.li);
                        if (parts.toggle && !!row.rec[bool] !== desired) {
                          parts.toggle.click();
                          await tick();
                        }
                      }
                    }
                    const left = records().filter(
                      (rec) => !!rec[bool] !== desired,
                    ).length;
                    return left > 0
                      ? fail(
                          "no_effect",
                          `${left} ${plural()} still have ${bool} != ${String(desired)}`,
                        )
                      : {};
                  });
                }
                const target = resolveTarget(input);
                if ("error" in target) return target.error;
                return withRow(target.rec, async (row) => {
                  if (!!row.rec[bool] === desired) return { noop: true };
                  const parts = itemParts(row.li);
                  if (!parts.toggle)
                    return fail(
                      "unsupported",
                      `this ${noun()} has no toggle checkbox`,
                    );
                  parts.toggle.click();
                  await tick();
                  const after = records().find(
                    (rec) => idOf(rec) === idOf(row.rec),
                  );
                  if (!after || !!after[bool] !== desired) {
                    return fail(
                      "no_effect",
                      `clicked the checkbox but ${bool} did not change`,
                    );
                  }
                  return {};
                });
              })(args),
          },
          list,
          resolve,
        );
      }
    }

    if (known.text && caps.editTrigger) {
      const name = fullName(`edit_${noun()}`);
      if (!intents.has("edit") || intents.get("edit")!.name !== name) {
        const text = known.text;
        const newKey = `new${capitalize(text)}`;
        addIntent(
          "edit",
          "edit",
          {
            name,
            description: `Change the ${text} of one ${noun()} in a single call, driving the app's own edit flow (double-click the ${text}, type, Enter). Target by id or current ${text}. Returns before/after (diff.changed) and the updated list.`,
            inputSchema: {
              type: "object",
              properties: {
                ...targetSchema(),
                [newKey]: { type: "string", minLength: 1 },
              },
              required: [newKey],
              additionalProperties: false,
            },
            annotations: { untrustedContentHint: true },
            execute: (args: unknown) =>
              execute("edit", name, (input) => async () => {
                const next = String(input[newKey] ?? "").trim();
                if (!next) {
                  const deleteName = nameOfKind("delete");
                  return fail(
                    "invalid_args",
                    `${newKey} must be non-empty${deleteName ? `; use ${deleteName} to remove a ${noun()}` : ""}`,
                  );
                }
                const target = resolveTarget(input);
                if ("error" in target) return target.error;
                return withRow(target.rec, async (row) => {
                  const id = idOf(row.rec);
                  if (row.rec[text] === next) return { noop: true };
                  const parts = itemParts(row.li);
                  if (!parts.editTrigger)
                    return fail(
                      "unsupported",
                      `this ${noun()} has no edit affordance`,
                    );
                  doubleClick(parts.editTrigger);
                  await tick();
                  const editor = await until(() => {
                    const candidate = itemParts(row.li).editor;
                    return candidate && candidate !== model.entry
                      ? candidate
                      : null;
                  }, 500);
                  if (!editor)
                    return fail(
                      "unsupported",
                      `no editable field appeared after double-clicking the ${text}`,
                    );
                  setValue(editor, next);
                  pressKey(editor, "Enter");
                  await tick();
                  const after = records().find((rec) => idOf(rec) === id);
                  if (!after)
                    return fail(
                      "no_effect",
                      `the ${noun()} disappeared while editing`,
                    );
                  if (after[text] !== next) {
                    if (editor.isConnected) {
                      pressKey(editor, "Escape");
                      await tick();
                    }
                    return fail(
                      "no_effect",
                      `the app did not accept the new ${text}`,
                    );
                  }
                  return {};
                });
              })(args),
          },
          list,
          resolve,
        );
      }
    }

    if (caps.remove) {
      const name = fullName(`delete_${noun()}`);
      const existing = intents.get("delete");
      const sample = sampleRow();
      // The row's remove control is what a delete tool clicks, so its markup is
      // what says whether the tool is consequential, and a change to it is read
      // on the next scan. A list showing no row has none to read, and the tool
      // keeps what the last row said.
      const remove = sample ? itemParts(sample.li).remove : null;
      const signature = remove ? markupOf(remove) : (existing?.markup ?? "");
      if (
        !existing ||
        existing.name !== name ||
        existing.markup !== signature
      ) {
        const removeLabel = nameOf(remove) || "remove";
        const consequential = overridesOf(remove).consequential ?? true;
        addIntent(
          "delete",
          "delete",
          {
            name,
            description: `Remove one ${noun()} by clicking its "${removeLabel}" button. Target by id${known.text ? ` or ${known.text}` : ""}. Returns the removed ${noun()} (diff.removed) and the updated list.`,
            inputSchema: {
              type: "object",
              properties: targetSchema(),
              additionalProperties: false,
            },
            annotations: {
              untrustedContentHint: true,
              consequentialHint: consequential,
            },
            execute: (args: unknown) =>
              execute("delete", name, (input) => async () => {
                const target = resolveTarget(input);
                if ("error" in target) return target.error;
                return withRow(target.rec, async (row) => {
                  const id = idOf(row.rec);
                  const parts = itemParts(row.li);
                  if (!parts.remove)
                    return fail(
                      "unsupported",
                      `this ${noun()} has no remove button`,
                    );
                  (parts.remove as HTMLElement).click();
                  await tick();
                  if (records().some((rec) => idOf(rec) === id)) {
                    return fail(
                      "no_effect",
                      `clicked "${removeLabel}" but the ${noun()} is still there`,
                    );
                  }
                  return {};
                });
              })(args),
          },
          list,
          resolve,
          { signature, explicit: false },
        );
      }
    }
  };

  /**
   * Ages the intents a page-level button does not carry, which `learnCore`'s
   * absent loop never sees: the list, the entry field and the filter links
   * resolve to one element each, and a tool that outlives its element answers
   * for something the page no longer renders while holding a slot a live
   * control needs. Two scans of grace, the same a button gets, so an element
   * replaced in one commit costs nothing.
   */
  const ageStructure = (): void => {
    for (const intent of intents.values()) {
      if (intent.kind === "button") continue;
      const anchor =
        intent.anchor && intent.anchor.isConnected
          ? intent.anchor
          : intent.resolve();
      if (anchor && anchor.isConnected) {
        intent.anchor = anchor;
        intent.absent = 0;
        intent.missing = false;
        continue;
      }
      intent.absent += 1;
      intent.missing = intent.absent >= 2;
    }
  };

  /**
   * Hands out the slots under `maxTools` once the scan has collected every
   * candidate, so what survives the cap is decided by priority instead of by
   * discovery order. A page-level button that loses its slot to a structural
   * intent keeps its record and its descriptor and is acquired again unchanged
   * when a slot frees; `reconcile` releases and acquires for the whole scan in
   * one pass, so the registry counts one tool-set change for it. An intent whose
   * target is gone takes no slot, so its own return costs a scan and no more.
   */
  const admit = (): void => {
    const collected = [...intents.values()];
    admitted = [];
    if (collected.length <= maxTools) {
      for (const intent of collected) {
        intent.admitted = !intent.missing;
        intent.reported = true;
        if (intent.admitted) admitted.push(intent);
      }
      return;
    }
    const discovered = new Map(
      collected.map((intent, index) => [intent, index] as const),
    );
    const inDocument = new Map<Intent, number>();
    model.buttons.forEach((button, index) => {
      const intent = buttonIntents.get(button);
      if (intent) inDocument.set(intent, index);
    });
    const ranked = collected.slice().sort((first, second) => {
      const byKind = PRIORITY[first.kind] - PRIORITY[second.kind];
      if (byKind !== 0) return byKind;
      // A button the page named in markup is one its author asked for, so it
      // takes a slot before the buttons the scan named on its own.
      const byExplicit = (first.explicit ? 0 : 1) - (second.explicit ? 0 : 1);
      if (byExplicit !== 0) return byExplicit;
      const byDocument =
        (inDocument.get(first) ?? OFF_PAGE) -
        (inDocument.get(second) ?? OFF_PAGE);
      if (byDocument !== 0) return byDocument;
      return discovered.get(first)! - discovered.get(second)!;
    });
    let slots = maxTools;
    // The capped candidates `tools()` lists are the ones nearest the cut, and
    // `maxTools` of them at most: a page of hundreds of buttons is hundreds of
    // candidates, and a line each in the report and in the status panel is a
    // list nobody reads.
    let reports = maxTools;
    for (const intent of ranked) {
      if (intent.missing) {
        intent.admitted = false;
        intent.reported = true;
        continue;
      }
      intent.admitted = slots > 0;
      if (intent.admitted) {
        slots -= 1;
        intent.reported = true;
        admitted.push(intent);
        continue;
      }
      intent.reported = reports > 0;
      if (intent.reported) reports -= 1;
      if (!cappedWarned) {
        cappedWarned = true;
        console.warn(
          `[model-context-auto] ${maxTools} derived tools is the cap (maxTools); further controls are reported as capped in tools() and not registered`,
        );
      }
    }
  };

  const learn = (): void => {
    if (stopped) return;
    learnCore();
    ensureFields();
    learnCaps();
    learnItems();
    ageStructure();
    admit();
  };

  // ---- registry reconciliation --------------------------------------------

  /**
   * Brings the registry in line with the intents. A `full` pass follows a scan
   * and re-reads the opt-out subtree of every target; a pass answering a
   * registry notification re-examines only the claims, because a notification
   * can change what the registry knows and never what the page renders. That
   * keeps settlement after boot — one notification per registration
   * acknowledgement — free of DOM work.
   *
   * The notification pass walks the intents holding a slot and no further: a
   * candidate the cap turned away holds nothing to release and takes nothing
   * back until a scan hands it a slot, so the bill for settling is `maxTools`
   * claim lookups per notification whatever the page renders. The opt-out walk
   * of a full pass follows the slots for the same reason: `admit` runs first, so
   * a candidate handed a slot by this scan is walked on this pass.
   */
  const reconcile = (full: boolean): void => {
    if (stopped) return;
    for (const intent of full ? [...intents.values()] : admitted) {
      if (intent.reason === "vetoed") continue;
      if (full) intent.ignored = intent.admitted && ignoredNow(intent);
      const overridden = registry.isClaimed(intent.name, "app");
      const ignored = !overridden && intent.ignored;
      const wanted = !overridden && !ignored && intent.admitted;
      intent.reason = overridden
        ? "overridden"
        : intent.missing
          ? "gone"
          : ignored
            ? "ignored"
            : intent.admitted
              ? null
              : "capped";
      if (wanted && intent.handle === null) {
        // Every failure of a derived tool is typed and carries the current
        // snapshot, so the registry's own schema validation stays off: it would
        // answer INVALID_INPUT without either.
        intent.handle = registry.acquire(intent.def, {
          source: "auto",
          owner: OWNER,
          validateInput: false,
        });
      } else if (!wanted && intent.handle !== null) {
        intent.handle.release();
        intent.handle = null;
      }
    }
  };

  let scanQueued = false;
  const scheduleScan = (): void => {
    if (scanQueued || stopped) return;
    scanQueued = true;
    setTimeout(() => {
      scanQueued = false;
      if (!stopped) refresh();
    }, 0);
  };

  let reconcileQueued = false;
  const scheduleReconcile = (): void => {
    if (reconcileQueued || stopped) return;
    reconcileQueued = true;
    queueMicrotask(() => {
      reconcileQueued = false;
      if (!stopped) reconcile(false);
    });
  };

  // ---- boot ---------------------------------------------------------------

  refresh();

  let observer: MutationObserver | null = null;
  if (typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(scheduleScan);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [...MARKUP_ATTRIBUTES],
    });
  }
  const unsubscribe = registry.subscribe(scheduleReconcile);

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      observer?.disconnect();
      unsubscribe();
      for (const intent of intents.values()) {
        intent.handle?.release();
        intent.handle = null;
      }
    },
    tools() {
      const live: AutoToolInfo[] = [];
      for (const intent of intents.values()) {
        if (!intent.reported) continue;
        live.push({
          name: intent.name,
          kind: intent.kind,
          status: intent.handle
            ? intent.handle.status
            : ("released" as ToolStatus),
          reason: intent.reason,
        });
      }
      const gone: AutoToolInfo[] = [...withheldGone.values()].map((entry) => ({
        name: entry.name,
        kind: entry.kind,
        status: "released" as ToolStatus,
        reason: "gone",
      }));
      return [...live, ...gone];
    },
    rescan() {
      if (!stopped) refresh();
    },
  };
}
