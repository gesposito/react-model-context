// The panel entry: nothing on the server, one <rmc-agent-panel> host with an
// open shadow root on the client (StrictMode included), the state attributes
// the host carries for tests and scripts, and the toggle paths (prop, edge
// tab, collapse button, hotkey with focus management, Escape). React's
// delegated events reach elements inside the shadow root through the portal's
// container.
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineSchema, ModelContextProvider, useWebMCPTool } from "../src/index";
import { AgentPanel } from "../src/panel/index";
import { createFakeModelContext, type FakeModelContext } from "model-context/testing";

const HOST = "rmc-agent-panel";
const NARROW = "(max-width: 1199px)";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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
    if (original === undefined) delete (window as { matchMedia?: unknown }).matchMedia;
    else window.matchMedia = original;
  };
}

function Tool({ name }: { name: string }) {
  useWebMCPTool(
    { name, description: "placeholder description", inputSchema: SCHEMA, execute: () => ({ ok: true }) },
    { owner: "Tool" },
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

  const mount = (children: ReactNode, panel: Partial<React.ComponentProps<typeof AgentPanel>> = {}) =>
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
    expect(q(".rmc-body").getAttribute("aria-label")).toBe("What the agent can see");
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
    await waitFor(() => expect(host().getAttribute("data-placement")).toBe("left"));
    expect(q(".rmc-root").getAttribute("data-placement")).toBe("left");
    expect(q(".rmc-body").getAttribute("aria-label")).toBe("Agent view");
    cleanup();

    // Below 1200px the panel is a bottom sheet, closed to begin with.
    restoreMedia = mockMedia([NARROW]);
    mount(<Tool name="one" />, { placement: "left" });
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
    expect(host().getAttribute("data-placement")).toBe("sheet");
  });

  it("is open by default at 1200px and above, closed below, and honours defaultOpen", async () => {
    mount(<Tool name="one" />);
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
    expect(q(".rmc-root").hasAttribute("data-open")).toBe(true);
    expect(q<HTMLButtonElement>(".rmc-tab").getAttribute("aria-expanded")).toBe("true");
    cleanup();

    restoreMedia = mockMedia([NARROW]);
    mount(<Tool name="one" />);
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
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
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(q("#rmc-body").hasAttribute("inert")).toBe(true);
    fireEvent.click(q(".rmc-tab"));
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(q("#rmc-body").hasAttribute("inert")).toBe(false);
    fireEvent.click(q(".rmc-collapse"));
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
    expect(onOpenChange).toHaveBeenCalledTimes(3);
  });

  it("follows the open prop when controlled and only reports the request", async () => {
    const onOpenChange = vi.fn();
    const utils = mount(<Tool name="one" />, { open: false, onOpenChange });
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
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
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
      outside.focus();
      expect(document.activeElement).toBe(outside);

      // Not an Apple platform in jsdom: mod is Control, and Command alone does nothing.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", metaKey: true, bubbles: true }));
      });
      expect(host().getAttribute("data-state")).toBe("closed");
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", ctrlKey: true, bubbles: true }));
      });
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
      expect(document.activeElement).toBe(host());
      expect(root().activeElement?.id).toBe("rmc-body");

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", ctrlKey: true, bubbles: true }));
      });
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
      expect(document.activeElement).toBe(outside);

      // Opened from the tab (a keyboard user's Enter) and closed by the hotkey, focus stays on the tab.
      const tab = q<HTMLButtonElement>(".rmc-tab");
      tab.focus();
      expect(root().activeElement).toBe(tab);
      fireEvent.click(tab);
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
      expect(root().activeElement).toBe(tab);
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", ctrlKey: true, bubbles: true }));
      });
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
      expect(document.activeElement).toBe(host());
      expect(root().activeElement).toBe(tab);

      // Opened by the hotkey while the tab has focus, closing goes back to the tab.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", ctrlKey: true, bubbles: true }));
      });
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
      expect(root().activeElement?.id).toBe("rmc-body");
      fireEvent.click(q(".rmc-collapse"));
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
      expect(root().activeElement).toBe(tab);
    } finally {
      outside.remove();
    }
  });

  it("uses Command for mod on Apple platforms", async () => {
    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
    try {
      mount(<Tool name="one" />, { defaultOpen: false });
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
      expect(q(".rmc-kbd").textContent).toBe("⌘.");
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", ctrlKey: true, bubbles: true }));
      });
      expect(host().getAttribute("data-state")).toBe("closed");
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", metaKey: true, bubbles: true }));
      });
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
      expect(root().activeElement?.id).toBe("rmc-body");
    } finally {
      Object.defineProperty(navigator, "platform", { value: "", configurable: true });
    }
  });

  it("ignores a bare-key hotkey while typing in a field and honours hotkey={false}", async () => {
    const input = document.createElement("input");
    document.body.append(input);
    try {
      mount(<Tool name="one" />, { defaultOpen: false, hotkey: "shift+k" });
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
      expect(q(".rmc-kbd").textContent).toBe("Shift+K");
      input.focus();
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "K", shiftKey: true, bubbles: true }));
      });
      expect(host().getAttribute("data-state")).toBe("closed");
      await act(async () => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "K", shiftKey: true, bubbles: true }));
      });
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
      cleanup();

      mount(<Tool name="one" />, { defaultOpen: false, hotkey: false });
      await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
      expect(root().querySelector(".rmc-kbd")).toBeNull();
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", ctrlKey: true, bubbles: true }));
      });
      expect(host().getAttribute("data-state")).toBe("closed");
    } finally {
      input.remove();
    }
  });

  it("closes on Escape below 1200px only", async () => {
    mount(<Tool name="one" />, { defaultOpen: true });
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host().getAttribute("data-state")).toBe("open");
    cleanup();

    restoreMedia = mockMedia([NARROW]);
    const onOpenChange = vi.fn();
    mount(<Tool name="one" />, { defaultOpen: true, onOpenChange });
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("open"));
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await waitFor(() => expect(host().getAttribute("data-state")).toBe("closed"));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });
});
