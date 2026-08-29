// The collaboration layer over the fake: how <AgentProvider> composes with the
// registry provider, and what it links onto the entry the registry's feed opens
// for a call — the invocation id the hooks assign, the ids of `ctx.touched()`
// and how the human answered `ctx.confirm`.
import { act, cleanup, render } from "@testing-library/react";
import { useContext, useEffect, type ReactNode } from "react";
import { createRegistry, declined, defineSchema, type ConfirmationStore, type Registry } from "model-context";
import { createFakeModelContext, type FakeModelContext, type FakePreset } from "model-context/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentContext, AgentProvider } from "../src/agent/provider";
import { getDefaultRegistry, ModelContextProvider, useRegistry } from "../src/context";
import { useWebMCPTool, type ToolExecuteContext, type WebMCPToolDefinition } from "../src/hooks";

const PRESETS: FakePreset[] = ["chrome152", "chatgpt"];

const SCHEMA = defineSchema<{ text?: string }>({
  type: "object",
  properties: { text: { type: "string" } },
  additionalProperties: false,
});

/** Values read during render, for assertions without extra DOM. */
const seen: { registry: Registry | null; confirmations: ConfirmationStore | null } = {
  registry: null,
  confirmations: null,
};

/** A tool whose execute is supplied by the test. */
function ToolUnderTest({ name, execute }: { name: string; execute: WebMCPToolDefinition<typeof SCHEMA>["execute"] }) {
  const { status } = useWebMCPTool<typeof SCHEMA>(
    { name, description: "placeholder description", inputSchema: SCHEMA, execute },
    { owner: "ToolUnderTest" },
  );
  return <span data-testid={`status-${name}`}>{status}</span>;
}

function ReadRegistry() {
  seen.registry = useRegistry();
  return null;
}

/** Counts as a confirmation host and hands the queue to the test. */
function StoreProbe() {
  const stores = useContext(AgentContext);
  seen.confirmations = stores?.confirmations ?? null;
  useEffect(() => stores?.confirmations.attachHost(), [stores]);
  return null;
}

describe.each(PRESETS)("collaboration layer [%s]", (preset) => {
  let fake: FakeModelContext;

  beforeEach(() => {
    fake = createFakeModelContext({ preset, chatgpt: { callTimeoutMs: 2_000 } });
    seen.registry = null;
    seen.confirmations = null;
  });

  afterEach(() => {
    cleanup();
  });

  const mount = (children: ReactNode, extra: Partial<React.ComponentProps<typeof AgentProvider>> = {}) =>
    render(
      <AgentProvider modelContext={fake.modelContext} dev={false} {...extra}>
        {children}
      </AgentProvider>,
    );

  describe("collaboration-layer: AgentProvider composes with the registry provider", () => {
    it("shares an outer registry through a view over it whose activity is the outer feed", async () => {
      const outer = { current: null as Registry | null };
      function ReadOuter() {
        outer.current = useRegistry();
        return null;
      }
      render(
        <ModelContextProvider modelContext={fake.modelContext} dev={false}>
          <ReadOuter />
          <AgentProvider>
            <ReadRegistry />
            <ToolUnderTest name="ping" execute={() => ({ ok: true })} />
          </AgentProvider>
        </ModelContextProvider>,
      );
      await fake.settle();
      expect(seen.registry).not.toBe(outer.current);
      expect(seen.registry!.activity).toBe(outer.current!.activity);
      expect(seen.registry!.getModelContext()).toBe(outer.current!.getModelContext());
      expect(seen.registry!.getSnapshot()).toBe(outer.current!.getSnapshot());
      expect(outer.current!.isClaimed("ping")).toBe(true);
      await act(async () => {
        await fake.executeTool("ping", {});
        await fake.settle();
      });
      expect(outer.current!.activity.getSnapshot()).toHaveLength(1);
      expect(fake.calls.register).toHaveLength(1);
    });

    it("creates its own registry from modelContext and sizes its feed with maxEntries", async () => {
      mount(
        <>
          <ReadRegistry />
          <ToolUnderTest name="tick" execute={({ text }) => ({ text })} />
        </>,
        { maxEntries: 2 },
      );
      await fake.settle();
      expect(fake.tools().map((tool) => tool.name)).toEqual(["tick"]);
      await act(async () => {
        await fake.executeTool("tick", { text: "1" });
        await fake.executeTool("tick", { text: "2" });
        await fake.executeTool("tick", { text: "3" });
        await fake.settle();
      });
      expect(seen.registry!.activity.getSnapshot().map((entry) => entry.args)).toEqual([
        '{"text":"2"}',
        '{"text":"3"}',
      ]);
    });

    it("cuts the argument summary of a registry it creates at maxArgsChars", async () => {
      mount(
        <>
          <ReadRegistry />
          <ToolUnderTest name="long" execute={() => null} />
        </>,
        { maxArgsChars: 8 },
      );
      await fake.settle();
      await act(async () => {
        await fake.executeTool("long", { text: "a".repeat(50) });
        await fake.settle();
      });
      const entry = seen.registry!.activity.getSnapshot()[0]!;
      expect(entry.args).toHaveLength(8);
      expect(entry.args.endsWith("…")).toBe(true);
    });

    it("uses the registry prop instead of the one above it", async () => {
      const own = createRegistry({ modelContext: fake.modelContext, dev: false });
      const outerFake = createFakeModelContext({ preset });
      try {
        render(
          <ModelContextProvider modelContext={outerFake.modelContext} dev={false}>
            <AgentProvider registry={own}>
              <ReadRegistry />
              <ToolUnderTest name="ping" execute={() => ({ ok: true })} />
            </AgentProvider>
          </ModelContextProvider>,
        );
        await fake.settle();
        await outerFake.settle();
        expect(seen.registry!.activity).toBe(own.activity);
        expect(own.isClaimed("ping")).toBe(true);
        expect(fake.tools().map((tool) => tool.name)).toEqual(["ping"]);
        expect(outerFake.tools()).toEqual([]);
      } finally {
        cleanup();
        own.dispose();
        outerFake.uninstall();
      }
    });

    it("creates a registry of its own with no provider above it", async () => {
      mount(<ReadRegistry />);
      await fake.settle();
      expect(seen.registry).not.toBeNull();
      expect(seen.registry!.activity).not.toBe(getDefaultRegistry().activity);
      expect(seen.registry!.getModelContext()).toBe(fake.modelContext);
    });
  });

  describe("collaboration-layer: Links onto the feed entry", () => {
    const MoveTool = () => (
      <ToolUnderTest
        name="move"
        execute={async (_args, ctx: ToolExecuteContext) => {
          ctx.touched(["n1"]);
          const decision = await ctx.confirm({ title: "Move it?" });
          if (!decision.confirmed) return declined(decision.reason);
          return { ok: true };
        }}
      />
    );

    it("carries the invocation id, the touched ids and the confirmation outcome on one entry", async () => {
      mount(
        <>
          <ReadRegistry />
          <StoreProbe />
          <MoveTool />
        </>,
      );
      await fake.settle();
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("move", {});
        await fake.settle();
      });
      const running = seen.registry!.activity.getSnapshot();
      expect(running).toHaveLength(1);
      expect(running[0]).toMatchObject({ tool: "move", status: "running", confirmation: "pending", touched: ["n1"] });
      expect(running[0]!.invocationId).toMatch(/^inv_\d+$/);
      expect(seen.confirmations!.getPending()).toMatchObject({ tool: "move", invocationId: running[0]!.invocationId });
      await act(async () => {
        seen.confirmations!.getPending()!.confirm();
        await call;
        await fake.settle();
      });
      await expect(call).resolves.toEqual({ ok: true });
      const settled = seen.registry!.activity.getSnapshot();
      expect(settled).toHaveLength(1);
      expect(settled[0]).toMatchObject({ status: "ok", confirmation: "confirmed", touched: ["n1"] });
    });

    it("leaves the invocation id, the touched ids and the confirmation empty without a provider", async () => {
      render(
        <ModelContextProvider modelContext={fake.modelContext} dev={false}>
          <ReadRegistry />
          <MoveTool />
        </ModelContextProvider>,
      );
      await fake.settle();
      let result: unknown;
      await act(async () => {
        result = await fake.executeTool("move", {});
        await fake.settle();
      });
      expect(result).toMatchObject({ ok: false, error: { code: "DECLINED" } });
      const entries = seen.registry!.activity.getSnapshot();
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        tool: "move",
        invocationId: null,
        touched: [],
        confirmation: null,
        status: "error",
        code: "DECLINED",
      });
    });
  });
});
