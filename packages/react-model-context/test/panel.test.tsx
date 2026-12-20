// The panel entry: nothing on the server, one <rmc-agent-panel> host with an
// open shadow root on the client (StrictMode included), the state attributes
// the host carries for tests and scripts, and the toggle paths (prop, edge
// tab, collapse button, hotkey with focus management, Escape). React's
// delegated events reach elements inside the shadow root through the portal's
// container.
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AgentProvider,
  ConfirmationHost,
  createRegistry,
  declined,
  defineSchema,
  detectClient,
  ModelContextProvider,
  useWebMCPTool,
  type WebMCPToolDefinition,
} from "../src/index";
import { AgentPanel, type PanelCatalog } from "../src/panel/index";
import {
  createFakeModelContext,
  type FakeModelContext,
} from "model-context/testing";

const HOST = "rmc-agent-panel";
const NARROW = "(max-width: 1199px)";

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const SCHEMA = defineSchema<{ text?: string }>({
  type: "object",
  properties: { text: { type: "string" } },
  additionalProperties: false,
});

const host = (): HTMLElement => {
  const found = document.querySelector<HTMLElement>(HOST);
  if (!found) throw new Error("no panel host");
  return found;
};

const root = (): ShadowRoot => {
  const shadow = host().shadowRoot;
  if (!shadow) throw new Error("no shadow root");
  return shadow;
};

const q = <T extends Element = HTMLElement>(selector: string): T => {
  const found = root().querySelector<T>(selector);
  if (!found) throw new Error(`no ${selector} in the panel`);
  return found;
};

const qa = (selector: string): string[] =>
  [...root().querySelectorAll(selector)].map((el) => el.textContent ?? "");

const toolNames = (): string[] => qa(".rmc-tool .rmc-tool-name");

const rowOf = (name: string): HTMLElement => {
  const found = [...root().querySelectorAll<HTMLElement>(".rmc-tool")].find(
    (el) => el.querySelector(".rmc-tool-name")?.textContent === name,
  );
  if (!found) throw new Error(`no row for ${name}`);
  return found;
};

const scopeTitles = (): string[] =>
  [...root().querySelectorAll(".rmc-scope")].map((el) =>
    (el.firstChild?.textContent ?? "").trim(),
  );

/** A media mock: every query in `matching` matches. */
function mockMedia(matching: string[]): () => void {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) =>
    ({
      matches: matching.includes(query),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList) as typeof window.matchMedia;
  return () => {
    if (original === undefined)
      delete (window as { matchMedia?: unknown }).matchMedia;
    else window.matchMedia = original;
  };
}

function Tool({
  name,
  execute = () => ({ ok: true }),
}: {
  name: string;
  execute?: WebMCPToolDefinition<typeof SCHEMA>["execute"];
}) {
  useWebMCPTool(
    {
      name,
      description: "placeholder description",
      inputSchema: SCHEMA,
      execute,
    },
    { owner: "Tool" },
  );
  return null;
}

/** A tool with the enabled switch a <ToolScope> would provide; `sticky` keeps the browser registration while off. */
function ScopedTool({
  name,
  enabled,
  sticky,
}: {
  name: string;
  enabled: boolean;
  sticky?: boolean;
}) {
  useWebMCPTool(
    {
      name,
      description: "placeholder description",
      inputSchema: SCHEMA,
      execute: () => ({ ok: true }),
    },
    sticky === undefined
      ? { enabled, owner: "ScopedTool" }
      : { enabled, sticky, owner: "ScopedTool" },
  );
  return null;
}

/** A tool that asks the human before it answers. */
function Asking({ name }: { name: string }) {
  useWebMCPTool(
    {
      name,
      description: "placeholder description",
      inputSchema: SCHEMA,
      execute: async (_args, ctx) => {
        const decision = await ctx.confirm({ title: "Clear?" });
        return decision.confirmed ? { ok: true } : declined(decision.reason);
      },
    },
    { owner: "Asking" },
  );
  return null;
}

describe("AgentPanel", () => {
  let fake: FakeModelContext;
  let restoreMedia: (() => void) | null = null;

  beforeEach(() => {
    fake = createFakeModelContext({ preset: "chrome152" });
  });

  afterEach(() => {
    cleanup();
    restoreMedia?.();
    restoreMedia = null;
  });

  const mount = (
    children: ReactNode,
    panel: Partial<React.ComponentProps<typeof AgentPanel>> = {},
  ) =>
    render(
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        {children}
        <AgentPanel {...panel} />
      </ModelContextProvider>,
    );

  it("renders nothing on the server", () => {
    const html = renderToString(
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        <AgentPanel />
      </ModelContextProvider>,
    );
    expect(html).toBe("");
  });

  it("mounts one host with an open shadow root the page's CSS cannot reach", async () => {
    mount(<Tool name="board.snapshot" />);
    await waitFor(() => expect(document.querySelector(HOST)).not.toBeNull());
    expect(document.querySelectorAll(HOST)).toHaveLength(1);
    expect(host().getAttribute("data-webmcp")).toBe("ignore");
    expect(host().shadowRoot?.mode).toBe("open");
    expect(host().parentElement).toBe(document.body);
    // The panel's own rules live inside the shadow root and start at :host.
    expect(root().querySelector("style")?.textContent).toContain(":host");
    expect(document.head.textContent).not.toContain(".rmc-root");
    expect(q(".rmc-body").getAttribute("aria-label")).toBe(
      "What the agent can see",
    );
    expect(host().style.position).toBe("fixed");
    expect(host().style.pointerEvents).toBe("none");
  });

  it("leaves exactly one host under StrictMode and removes it on unmount", async () => {
    const utils = render(
      <StrictMode>
        <ModelContextProvider modelContext={fake.modelContext} dev={false}>
          <Tool name="one" />
          <AgentPanel />
        </ModelContextProvider>
      </StrictMode>,
    );
    await waitFor(() => expect(document.querySelector(HOST)).not.toBeNull());
    expect(document.querySelectorAll(HOST)).toHaveLength(1);
    utils.unmount();
    expect(document.querySelector(HOST)).toBeNull();
  });

  it("carries data-state and data-placement on the host", async () => {
    mount(<Tool name="one" />);
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
    expect(host().getAttribute("data-placement")).toBe("right");
    cleanup();

    mount(<Tool name="one" />, { placement: "left", title: "Agent view" });
    await waitFor(() =>
      expect(host().getAttribute("data-placement")).toBe("left"),
    );
    expect(q(".rmc-root").getAttribute("data-placement")).toBe("left");
    expect(q(".rmc-body").getAttribute("aria-label")).toBe("Agent view");
    cleanup();

    // Below 1200px the panel is a bottom sheet, closed to begin with.
    restoreMedia = mockMedia([NARROW]);
    mount(<Tool name="one" />, { placement: "left" });
    await waitFor(() =>
      expect(host().getAttribute("data-state")).toBe("closed"),
    );
    expect(host().getAttribute("data-placement")).toBe("sheet");
  });

  it("is open by default at 1200px and above, closed below, and honours defaultOpen", async () => {
    mount(<Tool name="one" />);
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
    expect(q(".rmc-root").hasAttribute("data-open")).toBe(true);
    expect(q<HTMLButtonElement>(".rmc-tab").getAttribute("aria-expanded")).toBe(
      "true",
    );
    cleanup();

    restoreMedia = mockMedia([NARROW]);
    mount(<Tool name="one" />);
    await waitFor(() =>
      expect(host().getAttribute("data-state")).toBe("closed"),
    );
    cleanup();

    // `defaultOpen` overrides the width once, at mount.
    mount(<Tool name="one" />, { defaultOpen: true });
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
  });

  it("toggles through the edge tab and the collapse button, reporting onOpenChange", async () => {
    const onOpenChange = vi.fn();
    mount(<Tool name="one" />, { onOpenChange });
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
    fireEvent.click(q(".rmc-tab"));
    await waitFor(() =>
      expect(host().getAttribute("data-state")).toBe("closed"),
    );
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(q("#rmc-body").hasAttribute("inert")).toBe(true);
    fireEvent.click(q(".rmc-tab"));
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(q("#rmc-body").hasAttribute("inert")).toBe(false);
    fireEvent.click(q(".rmc-collapse"));
    await waitFor(() =>
      expect(host().getAttribute("data-state")).toBe("closed"),
    );
    expect(onOpenChange).toHaveBeenCalledTimes(3);
  });

  it("follows the open prop when controlled and only reports the request", async () => {
    const onOpenChange = vi.fn();
    const utils = mount(<Tool name="one" />, { open: false, onOpenChange });
    await waitFor(() =>
      expect(host().getAttribute("data-state")).toBe("closed"),
    );
    fireEvent.click(q(".rmc-tab"));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    await sleep(20);
    expect(host().getAttribute("data-state")).toBe("closed");
    utils.rerender(
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        <Tool name="one" />
        <AgentPanel open onOpenChange={onOpenChange} />
      </ModelContextProvider>,
    );
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
  });

  it("toggles on the hotkey with mod resolved per platform, moving focus in and back", async () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      mount(<Tool name="one" />, { defaultOpen: false });
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("closed"),
      );
      outside.focus();
      expect(document.activeElement).toBe(outside);

      // Not an Apple platform in jsdom: mod is Control, and Command alone does nothing.
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: ".",
            metaKey: true,
            bubbles: true,
          }),
        );
      });
      expect(host().getAttribute("data-state")).toBe("closed");
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: ".",
            ctrlKey: true,
            bubbles: true,
          }),
        );
      });
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("open"),
      );
      expect(document.activeElement).toBe(host());
      expect(root().activeElement?.id).toBe("rmc-body");

      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: ".",
            ctrlKey: true,
            bubbles: true,
          }),
        );
      });
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("closed"),
      );
      expect(document.activeElement).toBe(outside);

      // Opened from the tab (a keyboard user's Enter) and closed by the hotkey, focus stays on the tab.
      const tab = q<HTMLButtonElement>(".rmc-tab");
      tab.focus();
      expect(root().activeElement).toBe(tab);
      fireEvent.click(tab);
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("open"),
      );
      expect(root().activeElement).toBe(tab);
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: ".",
            ctrlKey: true,
            bubbles: true,
          }),
        );
      });
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("closed"),
      );
      expect(document.activeElement).toBe(host());
      expect(root().activeElement).toBe(tab);

      // Opened by the hotkey while the tab has focus, closing goes back to the tab.
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: ".",
            ctrlKey: true,
            bubbles: true,
          }),
        );
      });
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("open"),
      );
      expect(root().activeElement?.id).toBe("rmc-body");
      fireEvent.click(q(".rmc-collapse"));
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("closed"),
      );
      expect(root().activeElement).toBe(tab);
    } finally {
      outside.remove();
    }
  });

  it("uses Command for mod on Apple platforms", async () => {
    Object.defineProperty(navigator, "platform", {
      value: "MacIntel",
      configurable: true,
    });
    try {
      mount(<Tool name="one" />, { defaultOpen: false });
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("closed"),
      );
      expect(q(".rmc-kbd").textContent).toBe("⌘.");
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: ".",
            ctrlKey: true,
            bubbles: true,
          }),
        );
      });
      expect(host().getAttribute("data-state")).toBe("closed");
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: ".",
            metaKey: true,
            bubbles: true,
          }),
        );
      });
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("open"),
      );
      expect(root().activeElement?.id).toBe("rmc-body");
    } finally {
      Object.defineProperty(navigator, "platform", {
        value: "",
        configurable: true,
      });
    }
  });

  it("ignores a bare-key hotkey while typing in a field and honours hotkey={false}", async () => {
    const input = document.createElement("input");
    document.body.append(input);
    try {
      mount(<Tool name="one" />, { defaultOpen: false, hotkey: "shift+k" });
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("closed"),
      );
      expect(q(".rmc-kbd").textContent).toBe("Shift+K");
      input.focus();
      await act(async () => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "K",
            shiftKey: true,
            bubbles: true,
          }),
        );
      });
      expect(host().getAttribute("data-state")).toBe("closed");
      await act(async () => {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "K",
            shiftKey: true,
            bubbles: true,
          }),
        );
      });
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("open"),
      );
      cleanup();

      mount(<Tool name="one" />, { defaultOpen: false, hotkey: false });
      await waitFor(() =>
        expect(host().getAttribute("data-state")).toBe("closed"),
      );
      expect(root().querySelector(".rmc-kbd")).toBeNull();
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: ".",
            ctrlKey: true,
            bubbles: true,
          }),
        );
      });
      expect(host().getAttribute("data-state")).toBe("closed");
    } finally {
      input.remove();
    }
  });

  it("shows the live tool count, the client line and the budget with a provenance line", async () => {
    const catalog: PanelCatalog = {
      groups: [
        { key: "core", title: "core" },
        { key: "vote", title: "phase · vote", hint: "vote phase" },
      ],
      entries: [
        { name: "board.snapshot", group: "core" },
        { name: "vote.cast", group: "vote" },
        { name: "vote.tally", group: "vote" },
      ],
    };
    const page = (vote: boolean) => (
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        <Tool name="board.snapshot" />
        <ScopedTool name="vote.cast" enabled={vote} />
        <ScopedTool name="vote.tally" enabled={vote} />
        <AgentPanel catalog={catalog} />
      </ModelContextProvider>
    );
    const utils = render(page(false));
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
    expect(q(".rmc-tab-count").textContent).toBe("1");
    expect(q(".rmc-client b").textContent).toContain("chrome-native");
    expect(q(".rmc-client").textContent).toContain("drain before abort");
    expect(q(".rmc-caption").textContent).toContain("warn at 6");
    await waitFor(() => expect(q(".rmc-provenance").textContent).toBe("mount"));

    // The vote scope's two tools register after mount: one more change, attributed to that group.
    utils.rerender(page(true));
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("3"));
    await waitFor(() =>
      expect(q(".rmc-provenance").textContent).toBe("mount · phase · vote"),
    );
    expect(q(".rmc-budget-row b").textContent).toBe("2 / 10");
    expect(root().querySelectorAll(".rmc-seg-on")).toHaveLength(2);
    expect(root().querySelectorAll(".rmc-seg")).toHaveLength(10);
  });

  it("lists a sticky tool that is off under not right now, out of its group's count", async () => {
    const catalog: PanelCatalog = {
      groups: [
        { key: "core", title: "core" },
        { key: "phase", title: "phase · b", hint: "phase b" },
      ],
      entries: [
        { name: "app.read", group: "core", badges: ["read-only"] },
        { name: "app.step", group: "phase" },
        { name: "app.undo", group: "phase" },
      ],
    };
    mount(
      <>
        <Tool name="app.read" />
        <ScopedTool name="app.step" enabled={false} sticky />
        <ScopedTool name="app.undo" enabled sticky />
        <ScopedTool name="extra.off" enabled={false} sticky />
      </>,
      { catalog },
    );
    // Sticky, the browser lists all four; the panel shows two of them as off, and the ungrouped heading has nothing on.
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("4"));
    expect(scopeTitles()).toEqual(["core", "phase · b", "not right now"]);
    expect(rowOf("app.step").classList.contains("rmc-tool-off")).toBe(true);
    expect(rowOf("app.step").querySelector(".rmc-why")?.textContent).toBe(
      "phase b",
    );
    expect(rowOf("app.undo").classList.contains("rmc-tool-off")).toBe(false);
    expect(rowOf("extra.off").querySelector(".rmc-why")?.textContent).toBe(
      "scope off",
    );
    expect(toolNames()).toEqual([
      "app.read",
      "app.step",
      "app.undo",
      "extra.off",
    ]);
    expect(qa(".rmc-scope-meta")).toEqual(["1 on", "1 on"]);
    // A sticky tool that is off would only answer SCOPE_INACTIVE, so the console does not offer it.
    fireEvent.click(q(".rmc-console-head"));
    expect(
      [
        ...root().querySelectorAll<HTMLOptionElement>(
          ".rmc-console-select option",
        ),
      ].map((o) => o.value),
    ).toEqual(["app.read", "app.undo"]);
  });

  it("folds a group whose sticky tools are all off into not right now on the ChatGPT preset", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    const catalog: PanelCatalog = {
      groups: [{ key: "phase", title: "phase · b", hint: "phase b" }],
      entries: [{ name: "app.step", group: "phase" }],
    };
    mount(
      <>
        <Tool name="app.read" />
        <ScopedTool name="app.step" enabled={false} />
      </>,
      { catalog },
    );
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("2"));
    expect(q(".rmc-client b").textContent).toContain("chatgpt-shim");
    expect(q(".rmc-caption").textContent).toContain("scopes stay sticky here");
    expect(scopeTitles()).toEqual(["not in the catalog", "not right now"]);
    expect(rowOf("app.step").querySelector(".rmc-why")?.textContent).toBe(
      "phase b",
    );
  });

  describe("agent-panel: Console", () => {
    it("Run a tool from the console: a live tool runs through the browser's executeTool", async () => {
      const execute = vi.fn(({ text }: { text?: string }) => ({
        ok: true,
        added: text,
      }));
      mount(<Tool name="notes.add" execute={execute} />, {
        catalog: {
          entries: [{ name: "notes.add", sample: { text: "hello" } }],
        },
      });
      await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
      const form = q("#rmc-console-form");
      expect(form.hasAttribute("hidden")).toBe(true);
      fireEvent.click(q(".rmc-console-head"));
      expect(form.hasAttribute("hidden")).toBe(false);
      expect(q<HTMLSelectElement>(".rmc-console-select").value).toBe(
        "notes.add",
      );
      const args = q<HTMLTextAreaElement>(".rmc-console-args");
      expect(args.value).toBe('{ "text": "hello" }');
      fireEvent.change(args, { target: { value: '{ "text": "typed" }' } });
      expect(args.value).toBe('{ "text": "typed" }');
      fireEvent.click(q(".rmc-btn-primary"));
      await waitFor(() =>
        expect(q(".rmc-console-result").textContent).toMatch(
          /^→ ok · \{"added":"typed"\} · \d+ ms$/,
        ),
      );
      expect(execute).toHaveBeenCalledWith(
        { text: "typed" },
        expect.anything(),
      );
      expect(fake.calls.execute).toEqual([
        { name: "notes.add", args: { text: "typed" } },
      ]);

      fireEvent.change(args, { target: { value: "not json" } });
      fireEvent.click(q(".rmc-btn-primary"));
      await waitFor(() =>
        expect(q(".rmc-console-result").textContent).toBe(
          "→ args must be a JSON object",
        ),
      );
      expect(
        q(".rmc-console-result").classList.contains("rmc-console-result-err"),
      ).toBe(true);
    });

    it("seeds the arguments of a tool the catalog does not name from the schema's required properties", async () => {
      mount(<Tool name="notes.add" />);
      await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
      fireEvent.click(q(".rmc-console-head"));
      // The schema of this tool requires nothing, so the console starts from an empty object.
      expect(q<HTMLTextAreaElement>(".rmc-console-args").value).toBe("{}");
    });

    it("No client: the console offers the in-page polyfill and no tool", async () => {
      const registry = createRegistry({ dev: false });
      render(
        <ModelContextProvider registry={registry}>
          <Tool name="one" />
          <AgentPanel />
        </ModelContextProvider>,
      );
      await waitFor(() =>
        expect(q(".rmc-client b").textContent).toBe("no client"),
      );
      expect(q(".rmc-big-num").textContent).toBe("0");
      expect(q("#rmc-console-form").hasAttribute("hidden")).toBe(false);
      expect(q(".rmc-btn-ghost").textContent).toContain("polyfill");
      expect(root().querySelector(".rmc-console-select")).toBeNull();

      // Taking the offer installs the library's testing fake on this document and the client line follows.
      try {
        await act(async () => {
          fireEvent.click(q(".rmc-btn-ghost"));
        });
        await waitFor(() =>
          expect(q(".rmc-client b").textContent).toContain("polyfill"),
        );
      } finally {
        delete (document as { modelContext?: unknown }).modelContext;
        registry.dispose();
      }
    });

    it("Polyfill installed: the client line reads polyfill and the console offers the page's tool", async () => {
      const registry = createRegistry({ dev: false });
      render(
        <ModelContextProvider registry={registry}>
          <Tool name="one" />
          <AgentPanel />
        </ModelContextProvider>,
      );
      await waitFor(() =>
        expect(q(".rmc-client b").textContent).toBe("no client"),
      );

      try {
        await act(async () => {
          fireEvent.click(q(".rmc-btn-ghost"));
        });
        await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
        expect(
          detectClient((document as { modelContext?: unknown }).modelContext),
        ).toBe("polyfill");
        expect(q(".rmc-client b").textContent).toBe("polyfill");
        const select = q<HTMLSelectElement>(".rmc-console-select");
        expect([...select.options].map((option) => option.value)).toEqual([
          "one",
        ]);
      } finally {
        delete (document as { modelContext?: unknown }).modelContext;
        registry.dispose();
      }
    });

    it("lets the page describe a console result in its own words", async () => {
      const describeResult = vi.fn((tool: string, result: unknown) =>
        tool === "notes.add" && isRecord(result) && "added" in result
          ? `added ${String(result.added)}`
          : undefined,
      );
      mount(
        <Tool
          name="notes.add"
          execute={({ text }) => ({ ok: true, added: text })}
        />,
        {
          catalog: { entries: [{ name: "notes.add", sample: { text: "hi" } }] },
          describeResult,
        },
      );
      await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
      fireEvent.click(q(".rmc-console-head"));
      fireEvent.click(q(".rmc-btn-primary"));
      await waitFor(() =>
        expect(q(".rmc-console-result").textContent).toMatch(
          /^→ ok · added hi · \d+ ms$/,
        ),
      );
      expect(describeResult).toHaveBeenCalledWith("notes.add", {
        ok: true,
        added: "hi",
      });
    });
  });

  it("lists the registry's calls in the activity section without an AgentProvider, and with one", async () => {
    const gate = deferred<{ ok: true }>();
    mount(
      <>
        <Tool name="notes.add" />
        <Tool name="notes.slow" execute={() => gate.promise} />
      </>,
    );
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("2"));
    expect(q(".rmc-presence").textContent).toBe("idle");
    expect(q(".rmc-activity .rmc-sub").textContent).toBe("No calls yet.");
    await act(async () => {
      await fake.executeTool("notes.add", { text: "x" });
      await fake.settle();
    });
    await waitFor(() => expect(qa(".rmc-act-tool")).toEqual(["notes.add"]));
    expect(q(".rmc-act").getAttribute("data-status")).toBe("ok");
    expect(q(".rmc-act-out").textContent).toMatch(/^ok · \d+ ms$/);

    // The presence line follows a call in flight; the newest call is listed first.
    let call!: Promise<unknown>;
    await act(async () => {
      call = fake.executeTool("notes.slow", {});
      await fake.settle();
    });
    await waitFor(() =>
      expect(q(".rmc-presence").textContent).toBe("running notes.slow"),
    );
    expect(q(".rmc-presence").getAttribute("data-status")).toBe("working");
    expect(qa(".rmc-act-tool")).toEqual(["notes.slow", "notes.add"]);
    expect(q(".rmc-act").getAttribute("data-status")).toBe("running");
    await act(async () => {
      gate.resolve({ ok: true });
      await call;
      await fake.settle();
    });
    await waitFor(() => expect(q(".rmc-presence").textContent).toBe("idle"));
    expect(q(".rmc-act").getAttribute("data-status")).toBe("ok");

    // A call the registry refused before execute is listed with its code.
    await act(async () => {
      await fake.executeTool("notes.add", { text: 1 });
      await fake.settle();
    });
    await waitFor(() =>
      expect(qa(".rmc-act-out")[0]).toMatch(/^INVALID_INPUT · \d+ ms$/),
    );
    expect(q(".rmc-act").getAttribute("data-status")).toBe("error");
    cleanup();

    // Each block registers under a new name: the previous registry's abort is a microtask away on the same fake.
    render(
      <AgentProvider modelContext={fake.modelContext} dev={false}>
        <Tool name="notes.save" />
        <AgentPanel />
      </AgentProvider>,
    );
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
    expect(q(".rmc-presence").textContent).toBe("idle");
    expect(q(".rmc-activity .rmc-sub").textContent).toBe("No calls yet.");
    await act(async () => {
      await fake.executeTool("notes.save", { text: "x" });
      await fake.settle();
    });
    await waitFor(() => expect(qa(".rmc-act-tool")).toEqual(["notes.save"]));
    expect(q(".rmc-act").getAttribute("data-status")).toBe("ok");
    expect(q(".rmc-act-out").textContent).toMatch(/^ok · \d+ ms$/);
    cleanup();

    render(
      <AgentProvider modelContext={fake.modelContext} dev={false}>
        <Tool name="notes.list" />
        <AgentPanel showActivity={false} />
      </AgentProvider>,
    );
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
    expect(root().querySelector(".rmc-activity")).toBeNull();
    cleanup();

    mount(<Tool name="notes.count" />, { showActivity: false });
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
    expect(root().querySelector(".rmc-activity")).toBeNull();
  });

  it("keeps the last eight calls, newest first", async () => {
    mount(<Tool name="notes.add" />);
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
    for (let i = 0; i < 10; i += 1) {
      await act(async () => {
        await fake.executeTool("notes.add", { text: `n${i}` });
        await fake.settle();
      });
    }
    await waitFor(() =>
      expect(root().querySelectorAll(".rmc-act")).toHaveLength(8),
    );
    expect(qa(".rmc-act")[0]).toContain("notes.add");
    expect(
      [...root().querySelectorAll(".rmc-act")].map((el) =>
        el.getAttribute("title"),
      ),
    ).toEqual([
      '{"text":"n9"}',
      '{"text":"n8"}',
      '{"text":"n7"}',
      '{"text":"n6"}',
      '{"text":"n5"}',
      '{"text":"n4"}',
      '{"text":"n3"}',
      '{"text":"n2"}',
    ]);
  });

  it("lists a call to a derived tool (source auto) acquired on the registry directly", async () => {
    const registry = createRegistry({
      modelContext: fake.modelContext,
      dev: false,
    });
    registry.acquire(
      {
        name: "add_todo",
        description: "placeholder derived description",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string" } },
          additionalProperties: false,
        },
        execute: ({ text }: { text?: string }) => ({ ok: true, added: text }),
      },
      { source: "auto", owner: "AutoTools" },
    );
    render(
      <ModelContextProvider registry={registry}>
        <AgentPanel />
      </ModelContextProvider>,
    );
    await waitFor(() => expect(toolNames()).toEqual(["add_todo"]));
    await act(async () => {
      await fake.executeTool("add_todo", { text: "milk" });
      await fake.settle();
    });
    await waitFor(() => expect(qa(".rmc-act-tool")).toEqual(["add_todo"]));
    expect(q(".rmc-act").getAttribute("title")).toBe('{"text":"milk"}');
    expect(q(".rmc-act-out").textContent).toMatch(/^ok · \d+ ms$/);
    registry.dispose();
  });

  it("shows a confirmation on an entry only under an AgentProvider", async () => {
    mount(<Asking name="notes.clear" />);
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
    await act(async () => {
      await fake.executeTool("notes.clear", {});
      await fake.settle();
    });
    await waitFor(() => expect(qa(".rmc-act-tool")).toEqual(["notes.clear"]));
    // Without a provider `ctx.confirm` declines at once: no "asking you", the row reads declined.
    expect(q(".rmc-act-out").textContent).toMatch(/^declined · \d+ ms$/);
    cleanup();

    render(
      <AgentProvider modelContext={fake.modelContext} dev={false}>
        <Asking name="notes.wipe" />
        <ConfirmationHost />
        <AgentPanel />
      </AgentProvider>,
    );
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
    let call!: Promise<unknown>;
    await act(async () => {
      call = fake.executeTool("notes.wipe", {});
      await fake.settle();
    });
    await waitFor(() =>
      expect(q(".rmc-act-out").textContent).toBe("asking you"),
    );
    // The dialog is the page's own; the panel shows the outcome and opens nothing.
    expect(root().querySelector("dialog")).toBeNull();
    await act(async () => {
      fireEvent.click(
        document.querySelector<HTMLButtonElement>(
          "dialog button[type=submit]",
        )!,
      );
      await call;
      await fake.settle();
    });
    await waitFor(() =>
      expect(q(".rmc-act-out").textContent).toMatch(
        /^ok · confirmed · \d+ ms$/,
      ),
    );
  });

  it("sets the theme as custom properties on the host and honours placement, title, zIndex and showConsole", async () => {
    const utils = mount(<Tool name="one" />, {
      theme: { bg: "#123456", font: "var(--font-body-stack)" },
      layout: { width: 400, top: "64px" },
      placement: "left",
      title: "Agent view",
      zIndex: 42,
      showConsole: false,
    });
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
    expect(host().style.getPropertyValue("--rmc-bg")).toBe("#123456");
    expect(host().style.getPropertyValue("--rmc-font")).toBe(
      "var(--font-body-stack)",
    );
    expect(host().style.getPropertyValue("--rmc-width")).toBe("400px");
    expect(host().style.getPropertyValue("--rmc-top")).toBe("64px");
    expect(host().style.zIndex).toBe("42");
    expect(host().getAttribute("data-placement")).toBe("left");
    expect(q(".rmc-root").getAttribute("data-placement")).toBe("left");
    expect(q(".rmc-title").textContent).toBe("Agent view");
    expect(q(".rmc-tab").getAttribute("aria-label")).toBe("Agent view");
    expect(root().querySelector(".rmc-console")).toBeNull();

    // A key dropped from either prop goes back to the stylesheet's default.
    utils.rerender(
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        <Tool name="one" />
        <AgentPanel theme={{ ink: "#000" }} />
      </ModelContextProvider>,
    );
    await waitFor(() =>
      expect(host().style.getPropertyValue("--rmc-ink")).toBe("#000"),
    );
    expect(host().style.getPropertyValue("--rmc-bg")).toBe("");
    expect(host().style.getPropertyValue("--rmc-width")).toBe("");
  });

  it("reads the registry it is given instead of the nearest provider's", async () => {
    const other = createFakeModelContext({ preset: "chatgpt" });
    const registry = createRegistry({
      modelContext: other.modelContext,
      dev: false,
    });
    registry.acquire(
      {
        name: "other.tool",
        description: "placeholder description",
        inputSchema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        execute: () => ({ ok: true }),
      },
      { owner: "test" },
    );
    mount(<Tool name="provider.tool" />, { registry });
    await waitFor(() => expect(toolNames()).toEqual(["other.tool"]));
    expect(q(".rmc-client b").textContent).toContain("chatgpt-shim");
    registry.dispose();
  });

  it("turns its transitions off under prefers-reduced-motion", async () => {
    mount(<Tool name="one" />);
    await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
    const css = root().querySelector("style")?.textContent ?? "";
    const block = css.slice(
      css.indexOf("@media (prefers-reduced-motion: reduce)"),
    );
    expect(block).toContain(".rmc-panel, .rmc-tab { transition: none; }");
    expect(block).toContain("animation: none;");
  });

  it("peeks below 1200px when the live count changes, then hides again, and not again for the same change", async () => {
    restoreMedia = mockMedia([NARROW]);
    const onOpenChange = vi.fn();
    const page = (peekOnChange: number) => (
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        <Tool name="one" />
        <AgentPanel
          defaultOpen={false}
          peekOnChange={peekOnChange}
          onOpenChange={onOpenChange}
        />
      </ModelContextProvider>
    );
    const utils = render(page(120));
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("peek"));
    expect(q(".rmc-root").hasAttribute("data-open")).toBe(true);
    expect(q(".rmc-root").hasAttribute("data-peek")).toBe(true);
    expect(q("#rmc-body").hasAttribute("inert")).toBe(false);
    await waitFor(() =>
      expect(host().getAttribute("data-state")).toBe("closed"),
    );
    // A peek is not an open state: the page is never told the panel opened.
    expect(onOpenChange).not.toHaveBeenCalled();

    // A new `peekOnChange` (the page turning the peek off and on again) does not replay the peek.
    utils.rerender(page(0));
    await sleep(30);
    utils.rerender(page(120));
    await sleep(60);
    expect(host().getAttribute("data-state")).toBe("closed");
  });

  it("does not peek while a confirmation dialog is pending", async () => {
    restoreMedia = mockMedia([NARROW]);
    const page = (extra: boolean) => (
      <AgentProvider modelContext={fake.modelContext} dev={false}>
        <Asking name="notes.clear" />
        {extra ? <Tool name="notes.extra" /> : null}
        <ConfirmationHost />
        <AgentPanel defaultOpen={false} peekOnChange={60} />
      </AgentProvider>
    );
    const utils = render(page(false));
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("peek"));
    await waitFor(() =>
      expect(host().getAttribute("data-state")).toBe("closed"),
    );

    let call!: Promise<unknown>;
    await act(async () => {
      call = fake.executeTool("notes.clear", {});
      await fake.settle();
    });
    await waitFor(() =>
      expect(document.querySelector("dialog")).not.toBeNull(),
    );

    // A tool registers while the human is looking at the dialog: the sheet stays where it is, not even for a frame.
    const states: string[] = [];
    const observer = new MutationObserver(() =>
      states.push(host().getAttribute("data-state") ?? ""),
    );
    observer.observe(host(), {
      attributes: true,
      attributeFilter: ["data-state"],
    });
    utils.rerender(page(true));
    await sleep(80);
    observer.disconnect();
    expect(states).not.toContain("peek");
    expect(host().getAttribute("data-state")).toBe("closed");
    await act(async () => {
      fireEvent.click(
        document.querySelector<HTMLButtonElement>(
          "dialog button[type=submit]",
        )!,
      );
      await call;
      await fake.settle();
    });
  });

  it("closed, the panel's box takes no pointer events", async () => {
    mount(<Tool name="one" />, { defaultOpen: false });
    await waitFor(() =>
      expect(host().getAttribute("data-state")).toBe("closed"),
    );
    // jsdom parses a document stylesheet but not a shadow root's; the same text, read through a document copy.
    const copy = document.createElement("style");
    copy.textContent = root().querySelector("style")?.textContent ?? "";
    document.head.append(copy);
    try {
      const sheet = copy.sheet;
      if (!sheet) throw new Error("no stylesheet");
      const declared = (selector: string): CSSStyleDeclaration => {
        const rule = [...sheet.cssRules].find(
          (r): r is CSSStyleRule =>
            r instanceof CSSStyleRule && r.selectorText === selector,
        );
        if (!rule) throw new Error(`no rule for ${selector}`);
        return rule.style;
      };
      expect(declared(".rmc-panel").pointerEvents).toBe("none");
      expect(declared(".rmc-panel").visibility).toBe("hidden");
      expect(declared(".rmc-root[data-open] .rmc-panel").pointerEvents).toBe(
        "auto",
      );
      expect(declared(".rmc-root[data-open] .rmc-panel").visibility).toBe(
        "visible",
      );
      // Only the edge tab stays interactive while the panel is closed.
      expect(declared(".rmc-tab").pointerEvents).toBe("auto");
      expect(declared(".rmc-root").pointerEvents).toBe("none");
    } finally {
      copy.remove();
    }
  });

  it("closes on Escape below 1200px only", async () => {
    mount(<Tool name="one" />, { defaultOpen: true });
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(host().getAttribute("data-state")).toBe("open");
    cleanup();

    restoreMedia = mockMedia([NARROW]);
    const onOpenChange = vi.fn();
    mount(<Tool name="one" />, {
      defaultOpen: true,
      onOpenChange,
      peekOnChange: 0,
    });
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await waitFor(() =>
      expect(host().getAttribute("data-state")).toBe("closed"),
    );
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });
});
