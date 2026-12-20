// DOM helpers for the deriver: accessible names, the `data-webmcp*` vocabulary
// (eligibility, the per-control overrides and the sensitivity check), name
// slugs, and the event synthesis that drives React's own handlers (the native
// value setter plus `input`, `keydown`, `dblclick`).
//
// jsdom has no layout, so "shown" means connected, outside a `[hidden]`
// subtree, not disabled and not opted out; nothing here measures a box.

/** The `data-webmcp*` attributes a scan reads; the engine's observer watches all of them. */
export const MARKUP_ATTRIBUTES = [
  "data-webmcp",
  "data-webmcp-name",
  "data-webmcp-item",
  "data-webmcp-description",
  "data-webmcp-consequential",
  "data-webmcp-sensitive",
] as const;

/** Which controls a scan takes: everything the page did not opt out, or only what it opted in. */
export type AutoMode = "opt-out" | "opt-in";

const MARKER_SELECTOR = "[data-webmcp]";

/** A form the browser's declarative API already publishes as a tool. */
const DECLARATIVE_FORM_SELECTOR = "form[toolname]";

/** One macrotask, the turn react-dom needs to commit what an event scheduled. */
export const tick = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

const now = (): number =>
  typeof performance !== "undefined" ? performance.now() : Date.now();

/** Polls `predicate` every 10 ms until it returns a value or `timeoutMs` elapses. */
export async function until<T>(
  predicate: () => T | null | false | undefined,
  timeoutMs = 600,
): Promise<T | null> {
  const start = now();
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (now() - start > timeoutMs) return null;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Lower-case snake_case identifier (at most 40 chars) for a tool-name segment. */
export const slug = (value: unknown): string =>
  String(value ?? "")
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);

/** Singular of a plural array-prop name, for the `<item>` half of a tool name. */
export const singular = (word: string): string =>
  word.endsWith("ies")
    ? word.replace(/ies$/, "y")
    : /(ss|us|is)$/.test(word)
      ? word
      : word.endsWith("s")
        ? word.slice(0, -1)
        : word;

/** Plural of a singular noun, for the `<items>` half of a tool name built from `data-webmcp-item`. */
export const pluralise = (word: string): string =>
  /(s|x|z|ch|sh)$/.test(word)
    ? `${word}es`
    : /[^aeiou]y$/.test(word)
      ? `${word.slice(0, -1)}ies`
      : `${word}s`;

export const capitalize = (value: string): string =>
  value.charAt(0).toUpperCase() + value.slice(1);

export const textOf = (element: Element | null): string =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

const escapeCss = (value: string): string =>
  typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/["\\]/g, "\\$&");

/**
 * Accessible-name approximation, in the order the accname spec resolves them
 * as far as a deriver needs: aria-label, aria-labelledby, `<label for>`, own
 * text, placeholder, then the attributes left to fall back on.
 */
export function nameOf(element: Element | null): string {
  if (!element) return "";
  const ariaLabel = element.getAttribute("aria-label");
  if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();
  const labelledBy = element.getAttribute("aria-labelledby");
  if (labelledBy) {
    const doc = element.ownerDocument;
    const joined = labelledBy
      .split(/\s+/)
      .map((id) => textOf(doc.getElementById(id)))
      .filter(Boolean)
      .join(" ");
    if (joined) return joined;
  }
  if (element.id) {
    const label = element.ownerDocument.querySelector(
      `label[for="${escapeCss(element.id)}"]`,
    );
    if (label && textOf(label)) return textOf(label);
  }
  if (
    element.tagName !== "INPUT" &&
    element.tagName !== "TEXTAREA" &&
    textOf(element)
  )
    return textOf(element);
  const placeholder = element.getAttribute("placeholder");
  if (placeholder && placeholder.trim()) return placeholder.trim();
  const field = element as HTMLInputElement;
  return field.title || field.name || element.id || "";
}

const SENSITIVE =
  /pass(word|wd|code)|pwd|secret|token|otp|cvv|cvc|card|credit|iban|ssn|\bpin\b/i;

/** Password-like fields, and fields the page marked, are never driven or read. */
export function isSensitive(element: Element | null): boolean {
  if (!element) return false;
  if (element.hasAttribute("data-webmcp-sensitive")) return true;
  const type = (element.getAttribute("type") ?? "").toLowerCase();
  if (type === "password") return true;
  const autocomplete = (
    element.getAttribute("autocomplete") ?? ""
  ).toLowerCase();
  if (/password|^cc-|^transaction-|one-time-code/.test(autocomplete))
    return true;
  const field = element as HTMLInputElement;
  return SENSITIVE.test(
    [
      field.name,
      element.id,
      element.getAttribute("aria-label"),
      element.getAttribute("placeholder"),
    ].join(" "),
  );
}

/** The `data-webmcp` value of the nearest ancestor-or-self carrying one: `ignore`, `derive`, or null. */
export const markerOf = (element: Element | null): string | null =>
  element && typeof element.closest === "function"
    ? (element.closest(MARKER_SELECTOR)?.getAttribute("data-webmcp") ?? null)
    : null;

/** What the markup says about one control; a field is null unless the page set its attribute. */
export interface MarkupOverrides {
  /** `data-webmcp-name`: the tool name to register it under, before the engine's prefix. */
  name: string | null;
  /** `data-webmcp-item`: the singular noun the list family of tool names is built from. */
  item: string | null;
  /** `data-webmcp-description`: replaces the generated description. */
  description: string | null;
  /** `data-webmcp-consequential`: `consequentialHint` of the derived tool; only "true" and "false" are read. */
  consequential: boolean | null;
  /** `data-webmcp-sensitive`: present means the field is never read or driven. */
  sensitive: boolean;
}

const trimmed = (element: Element, attribute: string): string | null => {
  const value = element.getAttribute(attribute)?.trim();
  return value ? value : null;
};

/** Reads the per-control overrides off the element a scan derived the intent from. */
export function overridesOf(element: Element | null): MarkupOverrides {
  if (!element)
    return {
      name: null,
      item: null,
      description: null,
      consequential: null,
      sensitive: false,
    };
  const consequential = trimmed(element, "data-webmcp-consequential");
  return {
    name: trimmed(element, "data-webmcp-name"),
    item: trimmed(element, "data-webmcp-item"),
    description: trimmed(element, "data-webmcp-description"),
    consequential:
      consequential === "true"
        ? true
        : consequential === "false"
          ? false
          : null,
    sensitive: element.hasAttribute("data-webmcp-sensitive"),
  };
}

/**
 * The markup of one element as a single string, so a scan tells a page that
 * changed an attribute from a page that only re-rendered without building a
 * definition for every control it walks.
 */
export const markupOf = (element: Element | null): string =>
  element
    ? MARKUP_ATTRIBUTES.map(
        (attribute) => element.getAttribute(attribute) ?? "",
      ).join("\0")
    : "";

/**
 * Whether a scan may derive from `element`. The nearest ancestor-or-self
 * carrying `data-webmcp` decides: `ignore` keeps the element out and `derive`
 * brings it back, and in opt-in mode `derive` is what admits it at all.
 * Controls of a `<form toolname>` are out in either mode, because that form is
 * a tool through the browser's declarative API already.
 */
export function eligible(
  element: Element | null,
  mode: AutoMode = "opt-out",
): boolean {
  if (!element || typeof element.closest !== "function") return false;
  if (element.closest(DECLARATIVE_FORM_SELECTOR) !== null) return false;
  const marker = markerOf(element);
  return mode === "opt-in" ? marker === "derive" : marker !== "ignore";
}

/** True when the markers and the mode keep `element` out of the derived set. */
export const isIgnored = (
  element: Element | null,
  mode: AutoMode = "opt-out",
): boolean =>
  !!element &&
  typeof element.closest === "function" &&
  !eligible(element, mode);

/** Connected, not inside a `hidden` subtree, not disabled and not opted out. */
export const isShown = (
  element: Element | null,
  mode: AutoMode = "opt-out",
): boolean =>
  !!element &&
  element.isConnected &&
  !element.closest("[hidden]") &&
  !(element as HTMLButtonElement).disabled &&
  !isIgnored(element, mode);

/**
 * Sets a field's value the way a user does. React installs its own `value`
 * setter on the element, so a plain `element.value = x` leaves react-dom's
 * value tracker in step with the new value and the synthetic change event
 * never fires; the setter taken from `HTMLInputElement.prototype` writes past
 * the tracker, and the `input` event then makes React read the field.
 */
export function setValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): void {
  const proto =
    element.tagName === "TEXTAREA"
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  if (descriptor?.set) descriptor.set.call(element, value);
  else element.value = value;
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Returns false when a handler called `preventDefault`. */
export function pressKey(element: Element, key: "Enter" | "Escape"): boolean {
  const code = key === "Enter" ? 13 : 27;
  return element.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      code: key,
      keyCode: code,
      which: code,
      bubbles: true,
      cancelable: true,
    }),
  );
}

export function doubleClick(element: Element): boolean {
  return element.dispatchEvent(
    new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }),
  );
}
