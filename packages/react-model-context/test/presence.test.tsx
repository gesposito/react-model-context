// What a component sees of the agent: the feed each hook resolves to (a named
// registry, the nearest provider, the module default), the entries it publishes
// for hook tools, declarative forms and tools acquired straight from the
// registry, presence while a call is in flight, the retention a provider sets,
// and the empty values on the server.
import { act, cleanup, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import {
  createRegistry,
  defineSchema,
  type AgentActivityEntry,
  type AgentPresence,
  type Registry,
} from "model-context";
import {
  createFakeModelContext,
  type FakeModelContext,
} from "model-context/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AgentProvider,
  useAgentActivity,
  useAgentPresence,
  useRegistryActivity,
  useRegistryPresence,
} from "../src/agent/provider";
import { ToolScope } from "../src/components";
import { getDefaultRegistry, ModelContextProvider } from "../src/context";
import { useWebMCPTool, type WebMCPToolDefinition } from "../src/hooks";
import { useAgentSubmit, type AgentSubmitEvent } from "../src/jsx/index";

const SCHEMA = defineSchema<{ text?: string }>({
  type: "object",
  properties: { text: { type: "string" } },
  additionalProperties: false,
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** Latest values read during render, for assertions without extra DOM. */
const seen: {
  activity: readonly AgentActivityEntry[];
  presence: AgentPresence;
  renders: number;
} = {
  activity: [],
  presence: { status: "idle", tool: null, inFlight: 0 },
  renders: 0,
};

const presenceLine = (presence: AgentPresence): string =>
  `${presence.status}:${presence.tool ?? "-"}:${presence.inFlight}`;

/** Reads the feed of the nearest provider. */
function Probe() {
  seen.activity = useAgentActivity();
  seen.presence = useAgentPresence();
  seen.renders += 1;
  return <span data-testid="presence">{presenceLine(seen.presence)}</span>;
}

/** Reads the feed of the registry it is given, wherever it renders. */
function NamedProbe({ registry }: { registry: Registry }) {
  seen.activity = useRegistryActivity(registry);
  seen.presence = useRegistryPresence(registry);
  seen.renders += 1;
  return <span data-testid="presence">{presenceLine(seen.presence)}</span>;
}

function ToolUnderTest({
  name,
  execute,
}: {
  name: string;
  execute: WebMCPToolDefinition<typeof SCHEMA>["execute"];
}) {
  const { status } = useWebMCPTool<typeof SCHEMA>(
    {
      name,
      description: "placeholder description",
      inputSchema: SCHEMA,
      execute,
    },
    { owner: "ToolUnderTest" },
  );
  return <span data-testid={`status-${name}`}>{status}</span>;
}

/** A submit event shaped like Chrome's agent-invoked one. */
function agentSubmitEvent() {
  const event = new Event("submit", {
    bubbles: true,
    cancelable: true,
  }) as AgentSubmitEvent;
  Object.defineProperty(event, "agentInvoked", { value: true });
  Object.defineProperty(event, "respondWith", { value: () => {} });
  return event;
}

function MinutesForm() {
  const onSubmit = useAgentSubmit(() => ({ ok: true }));
  return (
    <form
      toolname="start_timer"
      tooldescription="Starts the phase timer."
      onSubmit={onSubmit}
      data-testid="form"
    >
      <input
        name="minutes"
        defaultValue="5"
        toolparamdescription="Minutes on the clock"
      />
    </form>
  );
}

describe("agent-presence", () => {
  let fake: FakeModelContext;

  beforeEach(() => {
    fake = createFakeModelContext({ preset: "chrome152" });
    seen.activity = [];
    seen.presence = { status: "idle", tool: null, inFlight: 0 };
    seen.renders = 0;
  });

  afterEach(() => {
    cleanup();
    getDefaultRegistry().activity.clear();
    fake.uninstall();
  });

  const mount = (
    children: ReactNode,
    extra: Partial<React.ComponentProps<typeof AgentProvider>> = {},
  ) =>
    render(
      <AgentProvider modelContext={fake.modelContext} dev={false} {...extra}>
        {children}
      </AgentProvider>,
    );

  describe("agent-presence: Feed resolution", () => {
    it("returns the named registry's snapshot when it renders under a different provider", async () => {
      const other = createFakeModelContext({ preset: "chrome152" });
      const named = createRegistry({
        modelContext: other.modelContext,
        dev: false,
      });
      try {
        named.acquire({
          name: "named_tool",
          description: "placeholder description",
          execute: () => ({ ok: true }),
        });
        await other.settle();
        mount(
          <>
            <NamedProbe registry={named} />
            <ToolUnderTest name="ping" execute={() => ({ ok: true })} />
          </>,
        );
        await fake.settle();
        await act(async () => {
          await fake.executeTool("ping", {});
          await other.executeTool("named_tool", {});
          await fake.settle();
          await other.settle();
        });
        expect(seen.activity).toBe(named.activity.getSnapshot());
        expect(seen.activity.map((entry) => entry.tool)).toEqual([
          "named_tool",
        ]);
        expect(seen.presence).toEqual(named.activity.getPresence());
      } finally {
        cleanup();
        named.dispose();
        other.uninstall();
      }
    });

    it("falls back to the nearest registry's feed, where the entry carries no invocation id", async () => {
      render(
        <ModelContextProvider modelContext={fake.modelContext} dev={false}>
          <Probe />
          <ToolUnderTest name="ping" execute={() => ({ ok: true })} />
        </ModelContextProvider>,
      );
      await fake.settle();
      await act(async () => {
        await fake.executeTool("ping", { text: "hi" });
        await fake.settle();
      });
      expect(seen.activity).toHaveLength(1);
      expect(seen.activity[0]).toMatchObject({
        tool: "ping",
        args: '{"text":"hi"}',
        status: "ok",
        invocationId: null,
        touched: [],
        confirmation: null,
      });
    });

    it("reads the module default registry's feed outside any provider", async () => {
      render(<Probe />);
      expect(seen.activity).toEqual([]);
      const feed = getDefaultRegistry().activity;
      await act(async () => {
        const entry = feed.begin("outside", { text: "hi" });
        feed.settle(entry.id, { ok: true });
      });
      expect(seen.activity).toBe(feed.getSnapshot());
      expect(seen.activity.map((entry) => entry.tool)).toEqual(["outside"]);
    });
  });

  describe("agent-presence: Activity entries", () => {
    it("re-renders on change and reads ok on the settled entry", async () => {
      mount(
        <>
          <Probe />
          <ToolUnderTest name="ping" execute={() => ({ ok: true })} />
        </>,
      );
      await fake.settle();
      const before = seen.renders;
      const empty = seen.activity;
      await act(async () => {
        await fake.executeTool("ping", {});
        await fake.settle();
      });
      expect(seen.renders - before).toBe(2);
      expect(seen.activity).not.toBe(empty);
      expect(Object.isFrozen(seen.activity)).toBe(true);
      expect(seen.activity).toHaveLength(1);
      expect(seen.activity[0]!.status).toBe("ok");
    });

    it("holds hook tools, declarative forms and tools acquired straight from the registry, oldest first", async () => {
      const registry = createRegistry({
        modelContext: fake.modelContext,
        dev: false,
      });
      try {
        render(
          <AgentProvider registry={registry} dev={false}>
            <Probe />
            <ToolUnderTest name="hooked" execute={() => ({ ok: true })} />
            <MinutesForm />
          </AgentProvider>,
        );
        await fake.settle();
        registry.acquire(
          {
            name: "derived",
            description: "placeholder description",
            execute: () => ({ ok: true }),
          },
          { source: "auto" },
        );
        await fake.settle();
        await act(async () => {
          await fake.executeTool("hooked", {});
          screen.getByTestId("form").dispatchEvent(agentSubmitEvent());
          await fake.settle();
        });
        await act(async () => {
          await fake.executeTool("derived", {});
          await fake.settle();
        });
        expect(
          seen.activity.map((entry) => [entry.tool, entry.status]),
        ).toEqual([
          ["hooked", "ok"],
          ["start_timer", "ok"],
          ["derived", "ok"],
        ]);
      } finally {
        cleanup();
        registry.dispose();
      }
    });
  });

  describe("agent-presence: Presence", () => {
    it("reads working with the tool's full name while a call is in flight, then idle", async () => {
      const gate = deferred<{ ok: true }>();
      mount(
        <>
          <Probe />
          <ToolScope prefix="board">
            <ToolUnderTest name="slow" execute={() => gate.promise} />
          </ToolScope>
        </>,
      );
      await fake.settle();
      expect(screen.getByTestId("presence").textContent).toBe("idle:-:0");
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("board.slow", {});
        await fake.settle();
      });
      expect(screen.getByTestId("presence").textContent).toBe(
        "working:board.slow:1",
      );
      expect(seen.presence).toEqual({
        status: "working",
        tool: "board.slow",
        inFlight: 1,
      });
      expect(seen.activity[0]).toMatchObject({
        status: "running",
        endedAt: null,
        durationMs: null,
      });
      await act(async () => {
        gate.resolve({ ok: true });
        await call;
        await fake.settle();
      });
      expect(screen.getByTestId("presence").textContent).toBe("idle:-:0");
      expect(seen.presence).toEqual({
        status: "idle",
        tool: null,
        inFlight: 0,
      });
      expect(seen.activity[0]!.status).toBe("ok");
    });
  });

  describe("agent-presence: Retention through the hooks", () => {
    it("cuts the argument summary at the provider's maxArgsChars", async () => {
      mount(
        <>
          <Probe />
          <ToolUnderTest name="long" execute={() => null} />
        </>,
        { maxArgsChars: 8 },
      );
      await fake.settle();
      await act(async () => {
        await fake.executeTool("long", { text: "a".repeat(50) });
        await fake.settle();
      });
      expect(seen.activity[0]!.args).toHaveLength(8);
      expect(seen.activity[0]!.args.endsWith("…")).toBe(true);
    });

    it("keeps at most the provider's maxEntries settled entries", async () => {
      mount(
        <>
          <Probe />
          <ToolUnderTest name="tick" execute={({ text }) => ({ text })} />
        </>,
        { maxEntries: 2 },
      );
      await fake.settle();
      await act(async () => {
        await fake.executeTool("tick", { text: "1" });
        await fake.executeTool("tick", { text: "2" });
        await fake.executeTool("tick", { text: "3" });
        await fake.settle();
      });
      expect(seen.activity.map((entry) => entry.args)).toEqual([
        '{"text":"2"}',
        '{"text":"3"}',
      ]);
    });

    it("keeps the sizing of a registry the provider was given", async () => {
      const registry = createRegistry({
        modelContext: fake.modelContext,
        dev: false,
        activity: { maxEntries: 1 },
      });
      try {
        render(
          <AgentProvider registry={registry} maxEntries={5} dev={false}>
            <Probe />
            <ToolUnderTest name="tick" execute={({ text }) => ({ text })} />
          </AgentProvider>,
        );
        await fake.settle();
        await act(async () => {
          await fake.executeTool("tick", { text: "1" });
          await fake.executeTool("tick", { text: "2" });
          await fake.settle();
        });
        expect(seen.activity.map((entry) => entry.args)).toEqual([
          '{"text":"2"}',
        ]);
      } finally {
        cleanup();
        registry.dispose();
      }
    });
  });

  describe("agent-presence: Server and outside a provider", () => {
    it("renders an empty list and idle with renderToString", () => {
      function ServerProbe() {
        const activity = useAgentActivity();
        const presence = useAgentPresence();
        return (
          <ul data-count={activity.length}>
            {activity.map((entry) => (
              <li key={entry.id}>{entry.tool}</li>
            ))}
            <span>
              {presence.status}:{presence.tool ?? "-"}:{presence.inFlight}
            </span>
          </ul>
        );
      }
      const html = renderToString(
        <AgentProvider>
          <ServerProbe />
        </AgentProvider>,
      );
      expect(html.replace(/<!-- -->/g, "")).toContain("idle:-:0");
      expect(html).toContain('data-count="0"');
      expect(html).not.toContain("<li>");
    });

    it("returns the empty values outside a provider before anything is called", () => {
      function Counter() {
        const [, setTick] = useState(0);
        const activity = useAgentActivity();
        const presence = useAgentPresence();
        return (
          <button type="button" onClick={() => setTick((value) => value + 1)}>
            {activity.length}:{presence.status}
          </button>
        );
      }
      render(<Counter />);
      expect(screen.getByRole("button").textContent).toBe("0:idle");
    });
  });
});
