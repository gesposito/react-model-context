// The status panel on its own, over a registry and a client fake: what it says
// about the client and the tool set, what the dismiss button does, that it
// waits for <body> when the script ran from <head>, and that a panel which
// cannot render never costs the registry a notification.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRegistry, type Registry } from "model-context";
import {
  createFakeModelContext,
  type FakeModelContext,
  type FakePreset,
} from "model-context/testing";
import {
  HUD_TAG,
  UNSUPPORTED_MESSAGE,
  mountHud,
  mountHudFor,
  type HudController,
} from "../src/hud";
import type { AutoToolInfo } from "../src/engine";

const sleep = (ms = 0): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const hosts = (): Element[] => [...document.querySelectorAll(HUD_TAG)];
const text = (): string =>
  hosts()[0]?.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const lines = (): string[] =>
  [...(hosts()[0]?.shadowRoot?.querySelectorAll("li") ?? [])].map(
    (li) => li.textContent ?? "",
  );

const panels: HudController[] = [];
const registries: Registry[] = [];
const fakes: FakeModelContext[] = [];

const context = (
  preset: FakePreset = "chrome152",
): { fake: FakeModelContext; registry: Registry } => {
  const fake = createFakeModelContext({ preset });
  const registry = createRegistry({ modelContext: fake.modelContext });
  fakes.push(fake);
  registries.push(registry);
  return { fake, registry };
};

const mount = (options: Parameters<typeof mountHud>[0]): HudController => {
  const panel = mountHud(options);
  panels.push(panel);
  return panel;
};

const tool = (
  name: string,
  over: Partial<AutoToolInfo> = {},
): AutoToolInfo => ({
  name,
  kind: "button",
  status: "registered",
  reason: null,
  ...over,
});

afterEach(async () => {
  for (const panel of panels.splice(0)) panel.remove();
  for (const registry of registries.splice(0)) registry.dispose();
  for (const fake of fakes.splice(0)) fake.uninstall();
  for (const host of hosts()) host.remove();
  document.body.innerHTML = "";
  await sleep(0);
});

describe("The HUD", () => {
  it("mounts an ignored shadow host that names the client and counts the tools", () => {
    const { registry } = context();
    const panel = mount({ registry, tools: () => [tool("clear_completed")] });

    expect(panel.host.tagName.toLowerCase()).toBe(HUD_TAG);
    expect(panel.host.getAttribute("data-webmcp")).toBe("ignore");
    expect(panel.host.parentElement).toBe(document.body);
    expect(panel.host.style.position).toBe("fixed");
    expect(panel.host.shadowRoot).not.toBeNull();
    expect(panel.host.shadowRoot!.querySelector("style")).not.toBeNull();
    expect(text()).toContain("model-context-auto");
    expect(text()).toContain("client: Chrome WebMCP");
    expect(text()).toContain("1 tool registered");
    expect(lines()).toEqual(["clear_completed button"]);
  });

  it("names every client kind the registry can report", () => {
    for (const [preset, label] of [
      ["chrome152", "Chrome WebMCP"],
      ["chatgpt", "ChatGPT shim"],
    ] as const) {
      const { registry } = context(preset);
      mount({ registry, tools: () => [] });
      expect(text()).toContain(`client: ${label}`);
      expect(text()).toContain("0 tools registered");
      expect(text()).toContain("nothing derived from this page yet");
      for (const host of hosts()) host.remove();
    }

    const registry = createRegistry({ adapter: "none" });
    registries.push(registry);
    mount({ registry, tools: () => [] });
    expect(text()).toContain("client: none");
  });

  it("gives a tool that is not registered its status and reason", async () => {
    const { registry } = context();
    let infos: AutoToolInfo[] = [tool("undo")];
    mount({ registry, tools: () => infos });
    expect(lines()).toEqual(["undo button"]);

    infos = [
      tool("undo"),
      tool("list_todos", {
        kind: "list",
        status: "released",
        reason: "overridden",
      }),
      tool("page_2", { status: "released", reason: "capped" }),
    ];
    // The panel re-reads on the registry's next notification, on a microtask.
    registry.acquire({
      name: "probe",
      description: "placeholder probe tool",
      execute: () => null,
    });
    await sleep(0);

    expect(text()).toContain("1 tool registered");
    expect(lines()).toEqual([
      "undo button",
      "list_todos list · released (overridden)",
      "page_2 button · released (capped)",
    ]);
  });

  it("shows the unsupported message instead of the client and the list", () => {
    const registry = createRegistry({ adapter: "none" });
    registries.push(registry);
    const panel = mountHudFor(registry, () => [], "[test]");
    if (panel) panels.push(panel);

    expect(text()).toContain(UNSUPPORTED_MESSAGE);
    expect(text()).toContain("chrome://flags/#enable-webmcp-testing");
    expect(text()).not.toContain("registered");
  });

  it("keeps its host when a model context arrives and swaps the message for the tool list", async () => {
    let installed: FakeModelContext["modelContext"] | undefined;
    const fake = createFakeModelContext({ preset: "chrome152" });
    const registry = createRegistry({ modelContext: () => installed });
    fakes.push(fake);
    registries.push(registry);

    const panel = mountHudFor(
      registry,
      () => [tool("clear_completed")],
      "[test]",
    );
    if (panel) panels.push(panel);
    expect(panel).not.toBeNull();
    const host = hosts()[0];
    expect(text()).toContain(UNSUPPORTED_MESSAGE);
    expect(text()).not.toContain("registered");

    installed = fake.modelContext;
    registry.support.check();
    await sleep(0);

    expect(hosts()[0]).toBe(host);
    expect(text()).not.toContain(UNSUPPORTED_MESSAGE);
    expect(text()).toContain("client: Chrome WebMCP");
    expect(text()).toContain("1 tool registered");
    expect(lines()).toEqual(["clear_completed button"]);
  });

  it("dismisses on the button's click and leaves the tools registered", async () => {
    const { fake, registry } = context();
    registry.acquire({
      name: "clear_completed",
      description: "placeholder derived tool",
      execute: () => null,
    });
    await fake.settle();
    mount({ registry, tools: () => [tool("clear_completed")] });

    const dismiss = hosts()[0]!.shadowRoot!.querySelector("button")!;
    expect(dismiss.getAttribute("aria-label")).toBe("Dismiss");
    dismiss.click();

    expect(hosts()).toHaveLength(0);
    expect(fake.tools().map((entry) => entry.name)).toEqual([
      "clear_completed",
    ]);
    // A second removal, and updates after it, are no-ops.
    dismiss.click();
    registry.acquire({
      name: "undo",
      description: "placeholder derived tool",
      execute: () => null,
    });
    await sleep(0);
    expect(hosts()).toHaveLength(0);
  });

  it("waits for <body> when it is mounted from <head>", async () => {
    const { registry } = context();
    const body = document.body;
    body.remove();
    try {
      const panel = mount({ registry, tools: () => [] });
      expect(panel.host.isConnected).toBe(false);

      document.documentElement.append(body);
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(panel.host.parentElement).toBe(document.body);
    } finally {
      if (!body.isConnected) document.documentElement.append(body);
    }
  });

  it("keeps the registry's notifications flowing when its own render throws", async () => {
    const { registry } = context();
    const seen: number[] = [];
    mount({
      registry,
      tools: () => {
        throw new Error("placeholder: the panel cannot read the tools");
      },
    });
    registry.subscribe(() => seen.push(registry.getSnapshot().length));

    expect(() =>
      registry.acquire({
        name: "undo",
        description: "placeholder derived tool",
        execute: () => null,
      }),
    ).not.toThrow();
    await sleep(0);
    expect(seen.length).toBeGreaterThan(0);
    expect(hosts()).toHaveLength(1);
  });

  it("reports a page that refuses the panel as a warning, and returns null", () => {
    const { registry } = context();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const attachShadow = vi
      .spyOn(Element.prototype, "attachShadow")
      .mockImplementation(() => {
        throw new Error("placeholder: shadow root refused");
      });
    try {
      expect(mountHudFor(registry, () => [], "[test]")).toBeNull();
      expect(hosts()).toHaveLength(0);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("HUD not mounted"),
        expect.any(Error),
      );
    } finally {
      attachShadow.mockRestore();
      warn.mockRestore();
    }
  });
});
