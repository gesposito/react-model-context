// The panel's helpers: the change budget with the provenance of each change,
// the hotkey grammar and how a combo prints per platform, the media hooks
// where `matchMedia` is missing, and the formatters the rows use.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createRegistry, type ToolDefinition } from "../src/index";
import {
  summarizeCauses,
  useChangeBudget,
  type BudgetEvent,
} from "../src/panel/budget";
import {
  duration,
  ellipsis,
  relative,
  splitToolName,
} from "../src/panel/format";
import {
  formatHotkey,
  hasCommandModifier,
  isApplePlatform,
  isTypingTarget,
  matchesHotkey,
  parseHotkey,
} from "../src/panel/hotkey";
import {
  matchesMedia,
  NARROW_QUERY,
  useMediaQuery,
  useNow,
} from "../src/panel/use-media";
import { createFakeModelContext } from "model-context/testing";

const tool = (name: string): ToolDefinition<{ type: "object" }> => ({
  name,
  description: "placeholder description",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  execute: () => ({ ok: true }),
});

/** One macrotask for the registry's tool-set observation, then the hook's 30 ms read. */
const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 60));

describe("useChangeBudget", () => {
  afterEach(() => {
    cleanup();
  });

  it("attributes each change to the catalog group of the names that entered or left", async () => {
    const fake = createFakeModelContext({ preset: "chrome152" });
    const registry = createRegistry({
      modelContext: fake.modelContext,
      dev: false,
    });
    const groups: Record<string, string> = {
      "board.snapshot": "core",
      "vote.cast": "phase · vote",
      "vote.tally": "phase · vote",
      "selection.move": "selection",
    };
    const { result } = renderHook(() =>
      useChangeBudget(registry, (name) => groups[name]),
    );
    expect(result.current.budget.changes).toBe(0);

    const first = registry.acquire(tool("board.snapshot"), { owner: "test" });
    await act(async () => settle());
    expect(result.current.budget.changes).toBe(1);
    expect(summarizeCauses(result.current.events)).toBe("mount");

    const cast = registry.acquire(tool("vote.cast"), { owner: "test" });
    const tally = registry.acquire(tool("vote.tally"), { owner: "test" });
    await act(async () => settle());
    expect(
      `${result.current.budget.changes} / ${result.current.budget.limit}`,
    ).toBe("2 / 10");
    expect(summarizeCauses(result.current.events)).toBe("mount · phase · vote");

    // A change that touches two groups at once is not any single one of them.
    registry.acquire(tool("selection.move"), { owner: "test" });
    cast.release();
    tally.release();
    await act(async () => settle());
    expect(result.current.budget.changes).toBe(3);
    expect(summarizeCauses(result.current.events)).toBe(
      "mount · phase · vote · tools",
    );

    // A name the catalog does not group counts as one too.
    registry.acquire(tool("extra.thing"), { owner: "test" });
    await act(async () => settle());
    expect(summarizeCauses(result.current.events)).toBe(
      "mount · phase · vote · tools ×2",
    );
    expect(result.current.budget.descriptorBytes).toBeGreaterThan(0);
    first.release();
    registry.dispose();
  });
});

describe("summarizeCauses", () => {
  it("collapses a run of the same cause into a count", () => {
    const events = (...causes: string[]): BudgetEvent[] =>
      causes.map((cause, i) => ({ n: i + 1, at: 0, cause }));
    expect(summarizeCauses([])).toBe("");
    expect(summarizeCauses(events("mount"))).toBe("mount");
    expect(
      summarizeCauses(events("mount", "vote", "selection", "selection")),
    ).toBe("mount · vote · selection ×2");
    expect(summarizeCauses(events("tools", "tools", "tools"))).toBe("tools ×3");
  });
});

describe("hotkeys", () => {
  it("parses mod, modifiers and key aliases", () => {
    expect(parseHotkey("mod+.")).toEqual({
      key: ".",
      mod: true,
      ctrl: false,
      meta: false,
      shift: false,
      alt: false,
    });
    expect(parseHotkey("Ctrl+Shift+A")).toEqual({
      key: "a",
      mod: false,
      ctrl: true,
      meta: false,
      shift: true,
      alt: false,
    });
    expect(parseHotkey("alt+period")).toMatchObject({ key: ".", alt: true });
    expect(parseHotkey("option+esc")).toMatchObject({
      key: "escape",
      alt: true,
    });
    expect(parseHotkey("mod+")).toMatchObject({ key: "+", mod: true });
    expect(parseHotkey("mod")).toBeNull();
    expect(parseHotkey("  ")).toBeNull();
  });

  it("matches an event only when every named modifier is held and no other, with mod per platform", () => {
    const key = (init: KeyboardEventInit): KeyboardEvent =>
      new KeyboardEvent("keydown", init);
    const mod = parseHotkey("mod+.")!;
    expect(matchesHotkey(key({ key: ".", metaKey: true }), mod, true)).toBe(
      true,
    );
    expect(matchesHotkey(key({ key: ".", ctrlKey: true }), mod, true)).toBe(
      false,
    );
    expect(matchesHotkey(key({ key: ".", ctrlKey: true }), mod, false)).toBe(
      true,
    );
    expect(
      matchesHotkey(
        key({ key: ".", ctrlKey: true, shiftKey: true }),
        mod,
        false,
      ),
    ).toBe(false);
    const shifted = parseHotkey("shift+k")!;
    expect(
      matchesHotkey(key({ key: "K", shiftKey: true }), shifted, false),
    ).toBe(true);
    expect(matchesHotkey(key({ key: "k" }), shifted, false)).toBe(false);
    expect(hasCommandModifier(mod)).toBe(true);
    expect(hasCommandModifier(shifted)).toBe(false);
    expect(hasCommandModifier(parseHotkey("meta+k")!)).toBe(true);
  });

  it("prints the combo for the platform", () => {
    expect(formatHotkey(parseHotkey("mod+.")!, true)).toBe("⌘.");
    expect(formatHotkey(parseHotkey("mod+.")!, false)).toBe("Ctrl+.");
    expect(formatHotkey(parseHotkey("ctrl+shift+a")!, true)).toBe("⌃⇧A");
    expect(formatHotkey(parseHotkey("alt+escape")!, false)).toBe("Alt+Escape");
    expect(formatHotkey(parseHotkey("mod+space")!, false)).toBe("Ctrl+Space");
  });

  it("reads the platform from userAgentData first, then navigator.platform", () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "platform");
    Object.defineProperty(navigator, "platform", {
      value: "MacIntel",
      configurable: true,
    });
    expect(isApplePlatform()).toBe(true);
    Object.defineProperty(navigator, "platform", {
      value: "Win32",
      configurable: true,
    });
    expect(isApplePlatform()).toBe(false);
    Object.defineProperty(navigator, "userAgentData", {
      value: { platform: "iPhone" },
      configurable: true,
    });
    expect(isApplePlatform()).toBe(true);
    delete (navigator as { userAgentData?: unknown }).userAgentData;
    if (original) Object.defineProperty(navigator, "platform", original);
    else
      Object.defineProperty(navigator, "platform", {
        value: "",
        configurable: true,
      });
  });

  it("treats text fields, selects and contenteditable regions as typing targets", () => {
    const make = (html: string): HTMLElement => {
      const holder = document.createElement("div");
      holder.innerHTML = html;
      return holder.firstElementChild as HTMLElement;
    };
    expect(isTypingTarget(make("<input>"))).toBe(true);
    expect(isTypingTarget(make('<input type="search">'))).toBe(true);
    expect(isTypingTarget(make('<input type="checkbox">'))).toBe(false);
    expect(isTypingTarget(make('<input type="range">'))).toBe(false);
    expect(isTypingTarget(make("<textarea></textarea>"))).toBe(true);
    expect(isTypingTarget(make("<select></select>"))).toBe(true);
    expect(isTypingTarget(make("<button></button>"))).toBe(false);
    const editable = make("<div></div>");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isTypingTarget(editable)).toBe(true);
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(new EventTarget())).toBe(false);
  });
});

describe("media hooks", () => {
  afterEach(() => {
    cleanup();
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it("answer false where `matchMedia` is missing and follow it where it is present", () => {
    delete (window as { matchMedia?: unknown }).matchMedia;
    expect(matchesMedia(NARROW_QUERY)).toBe(false);
    expect(renderHook(() => useMediaQuery(NARROW_QUERY)).result.current).toBe(
      false,
    );
    cleanup();

    const listeners = new Set<() => void>();
    window.matchMedia = ((query: string) =>
      ({
        matches: query === NARROW_QUERY,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: () => void) =>
          listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) =>
          listeners.delete(listener),
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList) as typeof window.matchMedia;
    expect(matchesMedia(NARROW_QUERY)).toBe(true);
    expect(renderHook(() => useMediaQuery(NARROW_QUERY)).result.current).toBe(
      true,
    );
    expect(listeners.size).toBe(1);
    expect(
      renderHook(() => useMediaQuery("(min-height: 1000px)")).result.current,
    ).toBe(false);
  });

  it("reads the clock only while active", async () => {
    expect(renderHook(() => useNow(1000, false)).result.current).toBe(0);
    const { result } = renderHook(() => useNow(20));
    expect(result.current).toBeGreaterThan(0);
    const first = result.current;
    await act(async () => new Promise((resolve) => setTimeout(resolve, 40)));
    expect(result.current).toBeGreaterThanOrEqual(first);
  });
});

describe("formatters", () => {
  it("print durations, relative times, ellipses and split tool names", () => {
    expect(duration(18)).toBe("18 ms");
    expect(duration(4123)).toBe("4.1 s");
    expect(duration(65_000)).toBe("1:05");
    const noon = new Date(2026, 0, 2, 14, 2, 0).getTime();
    expect(relative(noon, noon + 12_000)).toBe("12 s ago");
    expect(relative(noon, noon - 5000)).toBe("0 s ago");
    expect(relative(noon, noon + 120_000)).toBe("14:02");
    expect(ellipsis("abcdef", 6)).toBe("abcdef");
    expect(ellipsis("abcdefg", 6)).toBe("abcde…");
    expect(splitToolName("board.add_notes")).toEqual({
      namespace: "board.",
      method: "add_notes",
    });
    expect(splitToolName("add_todo")).toEqual({
      namespace: "",
      method: "add_todo",
    });
  });
});
