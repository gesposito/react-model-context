// The panel's keyboard toggle: a `mod+.` style combo parsed once, matched
// against keydown events, and printed for tooltips (`⌘.` / `Ctrl+.`). `mod`
// is Command on Apple platforms and Control elsewhere.

export interface Hotkey {
  /** Lower-case `KeyboardEvent.key` value. */
  key: string;
  mod: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
  alt: boolean;
}

const KEY_ALIASES: Record<string, string> = {
  esc: "escape",
  space: " ",
  period: ".",
  dot: ".",
  comma: ",",
  slash: "/",
  backquote: "`",
  backtick: "`",
  plus: "+",
  minus: "-",
  return: "enter",
};

/**
 * Parses `mod+.`, `ctrl+shift+a`, `alt+k`; case-insensitive, tokens joined by
 * `+` (a trailing `+` is the plus key). Returns null when no key is named.
 */
export function parseHotkey(spec: string): Hotkey | null {
  const tokens = spec.trim().toLowerCase().split("+");
  const hotkey: Hotkey = {
    key: "",
    mod: false,
    ctrl: false,
    meta: false,
    shift: false,
    alt: false,
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!.trim();
    if (token === "" && i === tokens.length - 1 && tokens.length > 1) {
      hotkey.key = "+";
      continue;
    }
    switch (token) {
      case "mod":
      case "cmdorctrl":
      case "commandorcontrol":
        hotkey.mod = true;
        break;
      case "ctrl":
      case "control":
        hotkey.ctrl = true;
        break;
      case "meta":
      case "cmd":
      case "command":
      case "super":
      case "win":
        hotkey.meta = true;
        break;
      case "shift":
        hotkey.shift = true;
        break;
      case "alt":
      case "option":
        hotkey.alt = true;
        break;
      default:
        if (token !== "") hotkey.key = KEY_ALIASES[token] ?? token;
    }
  }
  return hotkey.key === "" ? null : hotkey;
}

/** `true` on macOS, iOS and iPadOS, where `mod` means Command. */
export function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const data = (navigator as { userAgentData?: { platform?: string } })
    .userAgentData;
  const platform = data?.platform ?? navigator.platform ?? "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** Whether `event` is exactly the combo: every named modifier held and no other. */
export function matchesHotkey(
  event: KeyboardEvent,
  hotkey: Hotkey,
  apple: boolean,
): boolean {
  const ctrl = hotkey.ctrl || (hotkey.mod && !apple);
  const meta = hotkey.meta || (hotkey.mod && apple);
  if (
    event.ctrlKey !== ctrl ||
    event.metaKey !== meta ||
    event.shiftKey !== hotkey.shift ||
    event.altKey !== hotkey.alt
  ) {
    return false;
  }
  const key = typeof event.key === "string" ? event.key.toLowerCase() : "";
  return key === hotkey.key;
}

/** Whether the combo includes Control or Command (`mod` counts), so it fires while typing in a field too. */
export const hasCommandModifier = (hotkey: Hotkey): boolean =>
  hotkey.mod || hotkey.ctrl || hotkey.meta;

/** `true` for an editable target: a text field, a select or a contenteditable region. */
export function isTypingTarget(
  target: EventTarget | null | undefined,
): boolean {
  if (!target || typeof (target as { tagName?: unknown }).tagName !== "string")
    return false;
  const element = target as HTMLElement;
  const tag = element.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (element as HTMLInputElement).type;
    return ![
      "button",
      "checkbox",
      "radio",
      "submit",
      "reset",
      "file",
      "range",
      "color",
    ].includes(type);
  }
  return element.isContentEditable === true;
}

/** `⌘⇧.` on Apple platforms, `Ctrl+Shift+.` elsewhere. */
export function formatHotkey(hotkey: Hotkey, apple: boolean): string {
  const key =
    hotkey.key === " "
      ? "Space"
      : hotkey.key.length === 1
        ? hotkey.key.toUpperCase()
        : capitalise(hotkey.key);
  const ctrl = hotkey.ctrl || (hotkey.mod && !apple);
  const meta = hotkey.meta || (hotkey.mod && apple);
  if (apple) {
    return `${ctrl ? "⌃" : ""}${hotkey.alt ? "⌥" : ""}${hotkey.shift ? "⇧" : ""}${meta ? "⌘" : ""}${key}`;
  }
  const parts: string[] = [];
  if (ctrl) parts.push("Ctrl");
  if (meta) parts.push("Win");
  if (hotkey.alt) parts.push("Alt");
  if (hotkey.shift) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

const capitalise = (word: string): string =>
  word.charAt(0).toUpperCase() + word.slice(1);
