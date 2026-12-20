// The browser bundle's entry evaluated in jsdom. It runs on import, so every
// test resets the module cache and imports it again. The page fixture is
// React-free: a button carrying hand-made fiber and props expandos is all the
// deriver needs to register one tool, which is what the panel, the prefix and
// the root option are checked against.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HUD_TAG, UNSUPPORTED_MESSAGE } from "../src/hud";
import type { StandaloneApi } from "../src/standalone";
import {
  createFakeModelContext,
  type FakeModelContext,
} from "model-context/testing";

const sleep = (ms = 0): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** The observer's callback is a microtask that schedules the scan on a timer. */
const settleScan = async (): Promise<void> => {
  await sleep(0);
  await sleep(0);
};

const EXPANDO = "placeholder";

/** A button the deriver accepts: react-dom's expandos, with an onClick in the props. */
const reactButton = (
  label: string,
  onClick: () => void = () => {},
): HTMLButtonElement => {
  const button = document.createElement("button");
  button.textContent = label;
  const props = { onClick, children: label };
  const expandos = button as unknown as Record<string, unknown>;
  expandos[`__reactProps$${EXPANDO}`] = props;
  expandos[`__reactFiber$${EXPANDO}`] = {
    tag: 5,
    type: "button",
    return: null,
    child: null,
    sibling: null,
    alternate: null,
    memoizedProps: props,
    stateNode: button,
  };
  return button;
};

const api = (): StandaloneApi | undefined =>
  (window as unknown as Record<string, StandaloneApi | undefined>).__webmcpAuto;

const inject = async (): Promise<StandaloneApi> => {
  vi.resetModules();
  await import("../src/standalone");
  const found = api();
  if (!found) throw new Error("the bundle did not define window.__webmcpAuto");
  return found;
};

/** Stands in for the injecting <script> tag for the duration of one import. */
const withScript = (attributes: Record<string, string>): void => {
  const script = document.createElement("script");
  for (const [name, value] of Object.entries(attributes))
    script.setAttribute(name, value);
  Object.defineProperty(document, "currentScript", {
    value: script,
    configurable: true,
  });
};

const hosts = (): Element[] => [...document.querySelectorAll(HUD_TAG)];
const hudText = (): string =>
  hosts()[0]?.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? "";

let fake: FakeModelContext | undefined;

afterEach(async () => {
  api()?.stop();
  delete (window as unknown as Record<string, unknown>).__webmcpAuto;
  delete (document as unknown as Record<string, unknown>).currentScript;
  fake?.uninstall();
  fake = undefined;
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  await sleep(0);
});

describe("Boot on load", () => {
  it("registers the derived tools and describes itself on window.__webmcpAuto", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    document.body.append(reactButton("Clear completed"));

    const auto = await inject();
    await fake.settle();

    expect(auto.alive).toBe(true);
    expect(auto.reinjections).toBe(0);
    expect(auto.version).toBe(2);
    expect(auto.registry.client).toBe("chrome-native");
    expect(auto.tools()).toEqual([
      {
        name: "clear_completed",
        kind: "button",
        status: "registered",
        reason: null,
      },
    ]);
    expect(fake.tools().map((tool) => tool.name)).toEqual(["clear_completed"]);
  });
});

describe("Re-injection and stop", () => {
  it("counts a second injection while alive and changes nothing else", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    document.body.append(reactButton("Clear completed"));
    const first = await inject();
    await fake.settle();
    const registrations = fake.calls.register.length;

    const second = await inject();
    await fake.settle();

    expect(second).toBe(first);
    expect(first.reinjections).toBe(1);
    expect(fake.calls.register).toHaveLength(registrations);
    expect(hosts()).toHaveLength(1);
  });

  it("stop() clears everything and lets the next injection start afresh", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    document.body.append(reactButton("Clear completed"));
    const first = await inject();
    await fake.settle();

    first.stop();
    await fake.settle();
    expect(first.alive).toBe(false);
    expect(hosts()).toHaveLength(0);
    expect(fake.tools()).toEqual([]);
    expect(first.tools()).toEqual([]);
    first.stop();

    const second = await inject();
    await fake.settle();
    expect(second).not.toBe(first);
    expect(second.alive).toBe(true);
    expect(fake.tools().map((tool) => tool.name)).toEqual(["clear_completed"]);
    expect(hosts()).toHaveLength(1);
  });
});

describe("Options from the script tag", () => {
  it("reads data-prefix, data-discover, data-root and data-hud", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    const app = document.createElement("div");
    app.id = "app";
    app.append(reactButton("Clear completed"));
    document.body.append(app, reactButton("Outside"));
    withScript({
      "data-prefix": "todo_",
      "data-discover": "controls",
      "data-root": "#app",
      "data-hud": "off",
    });

    const auto = await inject();
    await fake.settle();

    expect(auto.tools().map((tool) => tool.name)).toEqual([
      "todo_clear_completed",
    ]);
    expect(fake.tools().map((tool) => tool.name)).toEqual([
      "todo_clear_completed",
    ]);
    expect(hosts()).toHaveLength(0);
  });

  it("reads data-mode next to the other four attributes and derives only what is marked", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    const app = document.createElement("div");
    app.id = "app";
    const marked = reactButton("Clear completed");
    marked.setAttribute("data-webmcp", "derive");
    app.append(marked, reactButton("Undo"));
    document.body.append(app, reactButton("Outside"));
    withScript({
      "data-prefix": "todo_",
      "data-discover": "controls",
      "data-root": "#app",
      "data-hud": "off",
      "data-mode": "opt-in",
    });

    const auto = await inject();
    await fake.settle();

    expect(auto.tools().map((tool) => tool.name)).toEqual([
      "todo_clear_completed",
    ]);
    expect(fake.tools().map((tool) => tool.name)).toEqual([
      "todo_clear_completed",
    ]);
    expect(hosts()).toHaveLength(0);
  });

  it("warns about an unknown mode, derives opt-out and says which mode the panel is showing", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    document.body.append(reactButton("Clear completed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      withScript({ "data-mode": "whitelist" });
      const auto = await inject();
      await fake.settle();

      expect(auto.tools().map((tool) => tool.name)).toEqual([
        "clear_completed",
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain("data-mode");
      expect(hudText()).toContain("opt-out");
    } finally {
      warn.mockRestore();
    }
  });

  it("falls back to the defaults for an unknown discover value and an invalid data-root", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    document.body.append(reactButton("Clear completed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      withScript({
        "data-discover": "everything",
        "data-root": "[[not a selector",
      });
      const auto = await inject();
      await fake.settle();

      expect(auto.tools().map((tool) => tool.name)).toEqual([
        "clear_completed",
      ]);
      expect(hosts()).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("data-root"));
    } finally {
      warn.mockRestore();
    }
  });

  it("uses every default when currentScript is null", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    document.body.append(reactButton("Clear completed"));
    expect(document.currentScript).toBeNull();

    const auto = await inject();
    await fake.settle();
    expect(auto.tools().map((tool) => tool.name)).toEqual(["clear_completed"]);
    expect(hosts()).toHaveLength(1);
  });
});

describe("Without a model context", () => {
  it("registers nothing, says so in the panel and the console, and throws nothing", async () => {
    expect(
      (document as { modelContext?: unknown }).modelContext,
    ).toBeUndefined();
    document.body.append(reactButton("Clear completed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const auto = await inject();
      await sleep(0);

      expect(auto.alive).toBe(true);
      expect(auto.tools()).toEqual([]);
      expect(auto.registry.client).toBe("none");
      expect(auto.registry.getSnapshot()).toEqual([]);
      expect(hosts()).toHaveLength(1);
      expect(hudText()).toContain("model-context-auto");
      expect(hudText()).toContain(UNSUPPORTED_MESSAGE);
      expect(hudText()).not.toContain("registered");
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(UNSUPPORTED_MESSAGE),
      );

      auto.stop();
      expect(auto.alive).toBe(false);
      expect(hosts()).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('leaves the console warning as the only sign with data-hud="off"', async () => {
    withScript({ "data-hud": "off" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const auto = await inject();
      await sleep(0);

      expect(auto.alive).toBe(true);
      expect(auto.tools()).toEqual([]);
      expect(hosts()).toHaveLength(0);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(UNSUPPORTED_MESSAGE),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe("The HUD of the standalone", () => {
  it("follows the tool set as the page changes", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    document.body.append(reactButton("Clear completed"));
    await inject();
    await fake.settle();
    expect(hudText()).toContain("1 tool registered");

    document.body.append(reactButton("Undo"));
    await settleScan();
    await fake.settle();

    expect(fake.tools().map((tool) => tool.name)).toEqual([
      "clear_completed",
      "undo",
    ]);
    expect(hudText()).toContain("2 tools registered");
    expect(hudText()).toContain("undo button");
  });

  it("keeps the tools registered when the panel is dismissed", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    document.body.append(reactButton("Clear completed"));
    const auto = await inject();
    await fake.settle();

    hosts()[0]!.shadowRoot!.querySelector("button")!.click();
    await fake.settle();

    expect(hosts()).toHaveLength(0);
    expect(auto.alive).toBe(true);
    expect(fake.tools().map((tool) => tool.name)).toEqual(["clear_completed"]);
  });
});

describe("Bookmarklet", () => {
  it("appends a script element loading the hosted bundle", () => {
    // jsdom's import.meta.url is not a file URL; vitest runs with the package as cwd.
    const readme = readFileSync(join(process.cwd(), "README.md"), "utf8");
    const match = /^javascript:.*$/m.exec(readme);
    expect(match, "the README carries no bookmarklet").not.toBeNull();
    const source = match![0].replace(/^javascript:/, "");

    fake = createFakeModelContext({ preset: "chrome152" });
    fake.install();
    // eslint-disable-next-line no-new-func
    new Function(source)();

    const script = document.head.querySelector("script");
    expect(script).not.toBeNull();
    expect(script!.src).toMatch(/^https:\/\/[^/]+\/auto\.js\?\d+$/);
  });
});
