// The vanilla mount: a page with react-dom on it but no React tree of its
// own gets the panel from one call, keeps the handle to re-render it with
// new options, and takes it off the page again.
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRegistry, type Registry } from "../src/index";
import { HOST_TAG, mountAgentPanel } from "../src/panel/index";
import {
  createFakeModelContext,
  type FakeModelContext,
} from "model-context/testing";

const hosts = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>(HOST_TAG),
];

const host = (): HTMLElement => {
  const found = hosts()[0];
  if (!found) throw new Error("no panel host");
  return found;
};

const q = (selector: string): HTMLElement => {
  const found = host().shadowRoot?.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`no ${selector} in the panel`);
  return found;
};

const toolNames = (): string[] =>
  [
    ...(host().shadowRoot?.querySelectorAll(".rmc-tool .rmc-tool-name") ?? []),
  ].map((el) => el.textContent ?? "");

describe("mountAgentPanel", () => {
  let fake: FakeModelContext;
  let registry: Registry;

  beforeEach(() => {
    fake = createFakeModelContext({ preset: "chrome152" });
    registry = createRegistry({ modelContext: fake.modelContext, dev: false });
  });

  afterEach(() => {
    registry.dispose();
    for (const element of hosts()) element.remove();
  });

  it("mounts one host from a script, showing the registry's tools", async () => {
    registry.acquire(
      {
        name: "todo.add",
        description: "placeholder description",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string" } },
          additionalProperties: false,
        },
        execute: () => ({ ok: true }),
      },
      { owner: "script" },
    );
    const panel = mountAgentPanel(document.body, {
      registry,
      defaultOpen: true,
    });
    await act(async () => {});
    await waitFor(() => expect(hosts()).toHaveLength(1));
    await waitFor(() => expect(toolNames()).toEqual(["todo.add"]));
    expect(host().getAttribute("data-state")).toBe("open");
    expect(q(".rmc-client b").textContent).toContain("chrome-native");

    await act(async () => {
      panel.unmount();
    });
    expect(hosts()).toHaveLength(0);
    // The container the call added is gone with it.
    expect(document.body.querySelector("div[data-webmcp=ignore]")).toBeNull();
  });

  it("takes a selector for its host", async () => {
    const holder = document.createElement("div");
    holder.id = "panel-holder";
    document.body.append(holder);
    try {
      const panel = mountAgentPanel("#panel-holder", { registry });
      await act(async () => {});
      await waitFor(() => expect(hosts()).toHaveLength(1));
      expect(holder.querySelector("div")).not.toBeNull();
      await act(async () => {
        panel.unmount();
      });
      expect(hosts()).toHaveLength(0);
      expect(holder.children).toHaveLength(0);
      expect(() => mountAgentPanel("#nothing-here")).toThrow(
        /no element matches/,
      );
    } finally {
      holder.remove();
    }
  });

  it("re-renders with new options, `defaultOpen` staying the one read at mount", async () => {
    const panel = mountAgentPanel(document.body, {
      registry,
      defaultOpen: true,
      title: "What the agent can see",
    });
    await act(async () => {});
    await waitFor(() => expect(hosts()).toHaveLength(1));
    expect(host().getAttribute("data-state")).toBe("open");
    expect(q(".rmc-title").textContent).toBe("What the agent can see");

    await act(async () => {
      panel.update({
        registry,
        defaultOpen: false,
        title: "Agent view",
        placement: "left",
      });
    });
    await waitFor(() => expect(q(".rmc-title").textContent).toBe("Agent view"));
    expect(host().getAttribute("data-placement")).toBe("left");
    // `defaultOpen` is the initial state, read once at mount; the panel keeps the state it is in.
    expect(host().getAttribute("data-state")).toBe("open");

    // A second unmount is a no-op.
    await act(async () => {
      panel.unmount();
      panel.unmount();
    });
    expect(hosts()).toHaveLength(0);
  });
});
