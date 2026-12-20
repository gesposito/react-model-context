// The panel's view model and the call path its console uses: the browser's
// `getTools()` merged with the registry's mirror in first-sighting order, the
// `changedAt` stamp, tools the registry knows about but the browser does not
// list, and `executeRegisteredTool`'s payload shape per client.
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect, useState, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createRegistry,
  defineSchema,
  ModelContextProvider,
  useWebMCPTool,
  type ToolAnnotations,
} from "../src/index";
import {
  describeClient,
  executeRegisteredTool,
  useToolsView,
  type ToolsView,
} from "../src/panel/index";
import { useClientKind } from "../src/panel/view";
import {
  createFakeModelContext,
  type FakeModelContext,
} from "model-context/testing";
import type { ModelContextLike, RegisteredToolLike } from "model-context";

const SCHEMA = defineSchema<{ text?: string }>({
  type: "object",
  properties: { text: { type: "string" } },
  additionalProperties: false,
});

function Tool({
  name,
  annotations,
}: {
  name: string;
  annotations?: ToolAnnotations;
}) {
  useWebMCPTool(
    annotations
      ? {
          name,
          description: "placeholder description",
          inputSchema: SCHEMA,
          annotations,
          execute: () => ({ ok: true }),
        }
      : {
          name,
          description: "placeholder description",
          inputSchema: SCHEMA,
          execute: () => ({ ok: true }),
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

/** Mounts `second` a tick after `first`, so their first sightings differ. */
function Staggered({ first, second }: { first: ReactNode; second: ReactNode }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setLate(true), 60);
    return () => clearTimeout(id);
  }, []);
  return (
    <>
      {first}
      {late ? second : null}
    </>
  );
}

describe("useToolsView", () => {
  let fake: FakeModelContext;
  const seen: { view: ToolsView } = {
    view: { tools: [], liveCount: 0, changedAt: 0 },
  };

  function Probe() {
    seen.view = useToolsView();
    return <span data-testid="live">{seen.view.liveCount}</span>;
  }

  beforeEach(() => {
    fake = createFakeModelContext({ preset: "chrome152" });
    seen.view = { tools: [], liveCount: 0, changedAt: 0 };
  });

  afterEach(() => {
    cleanup();
  });

  it("lists tools in first-sighting order with the registry's status and source, and stamps changedAt", async () => {
    const before = Date.now();
    render(
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        <Staggered
          first={<Tool name="zeta" annotations={{ readOnlyHint: true }} />}
          second={<Tool name="alpha" />}
        />
        <Probe />
      </ModelContextProvider>,
    );
    await waitFor(() => expect(seen.view.liveCount).toBe(2));
    expect(seen.view.tools.map((tool) => tool.name)).toEqual(["zeta", "alpha"]);
    expect(seen.view.tools[0]).toMatchObject({
      status: "registered",
      readOnly: true,
      consequential: false,
      source: "app",
      live: true,
      description: "placeholder description",
    });
    expect(seen.view.tools[0]!.raw?.name).toBe("zeta");
    expect(seen.view.tools[1]!.firstSeenAt).toBeGreaterThanOrEqual(
      seen.view.tools[0]!.firstSeenAt,
    );
    expect(seen.view.changedAt).toBeGreaterThanOrEqual(before);

    // `changedAt` moves only when the live count moves.
    const stamp = seen.view.changedAt;
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(seen.view.changedAt).toBe(stamp);
  });

  it("keeps a disabled tool in the view as not live", async () => {
    render(
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        <ScopedTool name="on" enabled />
        <ScopedTool name="off" enabled={false} />
        <Probe />
      </ModelContextProvider>,
    );
    await waitFor(() => expect(seen.view.tools).toHaveLength(2));
    expect(seen.view.liveCount).toBe(1);
    expect(
      seen.view.tools.map((tool) => [
        tool.name,
        tool.status,
        tool.live,
        tool.enabled,
      ]),
    ).toEqual([
      ["on", "registered", true, true],
      ["off", "disabled", false, false],
    ]);
    expect(seen.view.tools[1]!.raw).toBeNull();
  });

  it("keeps a sticky tool that is off live, with enabled false", async () => {
    render(
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        <ScopedTool name="off" enabled={false} sticky />
        <Probe />
      </ModelContextProvider>,
    );
    await waitFor(() => expect(seen.view.liveCount).toBe(1));
    expect(seen.view.tools[0]).toMatchObject({
      name: "off",
      status: "registered",
      live: true,
      enabled: false,
    });
  });

  it("sees the empty view on the server and on the first client render", () => {
    const html = renderToString(
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        <Tool name="one" />
        <Probe />
      </ModelContextProvider>,
    );
    expect(html).toContain(">0<");
    expect(seen.view).toEqual({ tools: [], liveCount: 0, changedAt: 0 });

    render(
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        <Tool name="one" />
        <Probe />
      </ModelContextProvider>,
    );
    expect(seen.view).toEqual({ tools: [], liveCount: 0, changedAt: 0 });
  });
});

describe("executeRegisteredTool", () => {
  const input = { text: "hi" };

  it("sends a JSON string to a Chromium descriptor and an object to the shim", async () => {
    const chrome = createFakeModelContext({ preset: "chrome152" });
    chrome.modelContext.registerTool({
      name: "notes.add",
      description: "placeholder description",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      execute: () => ({ ok: true }),
    });
    const chromeTool = chrome.tools()[0]!;
    expect(typeof chromeTool.inputSchema).toBe("string");
    expect("window" in chromeTool).toBe(true);
    const chromeContext = {
      executeTool: vi.fn(async () => '{"ok":true}'),
    } as unknown as ModelContextLike;
    await expect(
      executeRegisteredTool(chromeContext, chromeTool, input),
    ).resolves.toEqual({ ok: true });
    expect(
      (chromeContext.executeTool as ReturnType<typeof vi.fn>).mock.calls[0]![1],
    ).toBe('{"text":"hi"}');

    const shim = createFakeModelContext({ preset: "chatgpt" });
    shim.modelContext.registerTool({
      name: "notes.add",
      description: "placeholder description",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      execute: () => ({ ok: true }),
    });
    const shimTool = shim.tools()[0]!;
    expect("window" in shimTool).toBe(false);
    const shimContext = {
      executeTool: vi.fn(async () => null),
    } as unknown as ModelContextLike;
    await expect(
      executeRegisteredTool(shimContext, shimTool, input),
    ).resolves.toBeNull();
    expect(
      (shimContext.executeTool as ReturnType<typeof vi.fn>).mock.calls[0]![1],
    ).toEqual(input);
  });

  it("never retries with the other shape when the call fails", async () => {
    const executeTool = vi.fn(async () => {
      throw new Error("NotSupportedError");
    });
    const context = { executeTool } as unknown as ModelContextLike;
    const tool: RegisteredToolLike = {
      name: "notes.add",
      description: "d",
      inputSchema: "{}",
      window: window,
    };
    await expect(executeRegisteredTool(context, tool, input)).rejects.toThrow(
      "NotSupportedError",
    );
    expect(executeTool).toHaveBeenCalledTimes(1);
  });

  it("returns a non-JSON string result unparsed", async () => {
    const context = {
      executeTool: vi.fn(async () => "two notes added"),
    } as unknown as ModelContextLike;
    const tool: RegisteredToolLike = { name: "notes.add", description: "d" };
    await expect(executeRegisteredTool(context, tool, input)).resolves.toBe(
      "two notes added",
    );
  });
});

describe("describeClient", () => {
  it("names the client, the browser and how that client treats scopes", () => {
    expect(describeClient("chrome-native").line1).toMatch(
      /^chrome-native · Chrome/,
    );
    expect(describeClient("chrome-native").line2).toContain(
      "drain before abort",
    );
    expect(describeClient("chatgpt-shim")).toMatchObject({
      line1: "chatgpt-shim · ChatGPT",
      short: "ChatGPT · shim",
    });
    expect(describeClient("chatgpt-shim").line2).toContain("sticky");
    expect(describeClient("polyfill")).toMatchObject({
      line1: "polyfill",
      short: "polyfill",
    });
    expect(describeClient("none")).toMatchObject({
      line1: "no client",
      short: "",
    });
    expect(describeClient("unknown").line1).toBe("no client");
  });
});

describe("useClientKind", () => {
  afterEach(() => {
    cleanup();
  });

  it("reports the registry's client and follows a support change", async () => {
    const fake = createFakeModelContext({ preset: "chatgpt" });
    let context: ModelContextLike | undefined;
    const registry = createRegistry({
      modelContext: () => context,
      dev: false,
    });
    const seen: Array<string> = [];
    function Probe() {
      seen.push(useClientKind(registry));
      return null;
    }
    render(<Probe />);
    expect(seen.at(-1)).toBe("none");
    context = fake.modelContext;
    await act(async () => {
      registry.support.check();
    });
    expect(seen.at(-1)).toBe("chatgpt-shim");
    registry.dispose();
  });
});
