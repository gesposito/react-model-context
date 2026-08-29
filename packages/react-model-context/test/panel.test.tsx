// The panel entry: nothing on the server, one <rmc-agent-panel> host with an
// open shadow root on the client (StrictMode included), and the state
// attributes the host carries for tests and scripts.
import { cleanup, render, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineSchema, ModelContextProvider, useWebMCPTool } from "../src/index";
import { AgentPanel } from "../src/panel/index";
import { createFakeModelContext, type FakeModelContext } from "model-context/testing";

const HOST = "rmc-agent-panel";
const NARROW = "(max-width: 1199px)";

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
});
