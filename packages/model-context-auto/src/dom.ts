// DOM helpers for the deriver: accessible names, the opt-out and sensitivity
// checks, name slugs, and the event synthesis that drives React's own handlers
// (the native value setter plus `input`, `keydown`, `dblclick`).
//
// jsdom has no layout, so "shown" means connected, outside a `[hidden]`
// subtree, not disabled and not opted out; nothing here measures a box.

export const IGNORE_SELECTOR = '[data-webmcp="ignore"]';

/** One macrotask, the turn react-dom needs to commit what an event scheduled. */
export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Polls `predicate` every 10 ms until it returns a value or `timeoutMs` elapses. */
export async function until<T>(predicate: () => T | null | false | undefined, timeoutMs = 600): Promise<T | null> {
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
  /ies$/.test(word)
    ? word.replace(/ies$/, "y")
    : /(ss|us|is)$/.test(word)
      ? word
      : /s$/.test(word)
        ? word.slice(0, -1)
        : word;

export const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

export const textOf = (element: Element | null): string => (element?.textContent ?? "").replace(/\s+/g, " ").trim();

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
    const label = element.ownerDocument.querySelector(`label[for="${escapeCss(element.id)}"]`);
    if (label && textOf(label)) return textOf(label);
  }
  if (element.tagName !== "INPUT" && element.tagName !== "TEXTAREA" && textOf(element)) return textOf(element);
  const placeholder = element.getAttribute("placeholder");
  if (placeholder && placeholder.trim()) return placeholder.trim();
  const field = element as HTMLInputElement;
  return field.title || field.name || element.id || "";
}

const SENSITIVE = /pass(word|wd|code)|pwd|secret|token|otp|cvv|cvc|card|credit|iban|ssn|\bpin\b/i;

/** Password-like fields are never driven or read. */
export function isSensitive(element: Element | null): boolean {
  if (!element) return false;
  const type = (element.getAttribute("type") ?? "").toLowerCase();
  if (type === "password") return true;
  const autocomplete = (element.getAttribute("autocomplete") ?? "").toLowerCase();
  if (/password|^cc-|^transaction-|one-time-code/.test(autocomplete)) return true;
  const field = element as HTMLInputElement;
  return SENSITIVE.test(
    [field.name, element.id, element.getAttribute("aria-label"), element.getAttribute("placeholder")].join(" "),
  );
}

/** True when `element` or an ancestor carries `data-webmcp="ignore"`. */
export const isIgnored = (element: Element | null): boolean =>
  !!element && typeof element.closest === "function" && element.closest(IGNORE_SELECTOR) !== null;

/** Connected, not inside a `hidden` subtree, not disabled and not opted out. */
export const isShown = (element: Element | null): boolean =>
  !!element &&
  element.isConnected &&
  !element.closest("[hidden]") &&
  !(element as HTMLButtonElement).disabled &&
  !isIgnored(element);

/**
 * Sets a field's value the way a user does. React installs its own `value`
 * setter on the element, so a plain `element.value = x` leaves react-dom's
 * value tracker in step with the new value and the synthetic change event
 * never fires; the setter taken from `HTMLInputElement.prototype` writes past
 * the tracker, and the `input` event then makes React read the field.
 */
export function setValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = element.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  if (descriptor?.set) descriptor.set.call(element, value);
  else element.value = value;
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Returns false when a handler called `preventDefault`. */
export function pressKey(element: Element, key: "Enter" | "Escape"): boolean {
  const code = key === "Enter" ? 13 : 27;
  return element.dispatchEvent(
    new KeyboardEvent("keydown", { key, code: key, keyCode: code, which: code, bubbles: true, cancelable: true }),
  );
}

export function doubleClick(element: Element): boolean {
  return element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
}
