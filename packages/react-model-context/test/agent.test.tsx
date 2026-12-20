// The collaboration layer over the fake: how <AgentProvider> composes with the
// registry provider, and what it links onto the entry the registry's feed opens
// for a call — the invocation id the hooks assign, the ids of `ctx.touched()`
// and how the human answered `ctx.confirm`.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { StrictMode, useContext, useEffect, type ReactNode } from "react";
import {
  AWAITING_USER_CONFIRMATION,
  createRegistry,
  declined,
  DECLINED_BY_USER,
  DEFAULT_CONFIRM_TIMEOUT_MS,
  defineSchema,
  type ConfirmationRequest,
  type ConfirmationStore,
  type Registry,
} from "model-context";
import {
  createFakeModelContext,
  type FakeModelContext,
  type FakePreset,
} from "model-context/testing";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AgentContext,
  AgentProvider,
  ConfirmationHost,
  useAgentActivity,
  useAgentPresence,
  useConfirmationRequest,
} from "../src/agent/provider";
import {
  getDefaultRegistry,
  ModelContextProvider,
  useRegistry,
  useTouched,
} from "../src/context";
import {
  useWebMCPTool,
  type ToolExecuteContext,
  type WebMCPToolDefinition,
} from "../src/hooks";

const PRESETS: FakePreset[] = ["chrome152", "chatgpt"];

const SCHEMA = defineSchema<{ text?: string }>({
  type: "object",
  properties: { text: { type: "string" } },
  additionalProperties: false,
});

/** Values read during render, for assertions without extra DOM. */
const seen: {
  registry: Registry | null;
  confirmations: ConfirmationStore | null;
  request: ConfirmationRequest | null;
} = {
  registry: null,
  confirmations: null,
  request: null,
};

/** A tool whose execute is supplied by the test. */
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
    fake = createFakeModelContext({
      preset,
      chatgpt: { callTimeoutMs: 2_000 },
    });
    seen.registry = null;
    seen.confirmations = null;
    seen.request = null;
  });

  afterEach(() => {
    cleanup();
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
      expect(seen.registry!.getModelContext()).toBe(
        outer.current!.getModelContext(),
      );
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
      expect(
        seen.registry!.activity.getSnapshot().map((entry) => entry.args),
      ).toEqual(['{"text":"2"}', '{"text":"3"}']);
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
      const own = createRegistry({
        modelContext: fake.modelContext,
        dev: false,
      });
      const outerFake = createFakeModelContext({ preset });
      try {
        render(
          <ModelContextProvider
            modelContext={outerFake.modelContext}
            dev={false}
          >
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
      expect(running[0]).toMatchObject({
        tool: "move",
        status: "running",
        confirmation: "pending",
        touched: ["n1"],
      });
      expect(running[0]!.invocationId).toMatch(/^inv_\d+$/);
      expect(seen.confirmations!.getPending()).toMatchObject({
        tool: "move",
        invocationId: running[0]!.invocationId,
      });
      await act(async () => {
        seen.confirmations!.getPending()!.confirm();
        await call;
        await fake.settle();
      });
      await expect(call).resolves.toEqual({ ok: true });
      const settled = seen.registry!.activity.getSnapshot();
      expect(settled).toHaveLength(1);
      expect(settled[0]).toMatchObject({
        status: "ok",
        confirmation: "confirmed",
        touched: ["n1"],
      });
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

  describe("collaboration-layer: ctx.confirm outcomes", () => {
    const ConfirmTool = ({ timeoutMs }: { timeoutMs?: number }) => (
      <ToolUnderTest
        name="clear"
        execute={async (_args, ctx: ToolExecuteContext) => {
          const input: Parameters<ToolExecuteContext["confirm"]>[0] = {
            title: "Clear the board?",
            detail: "3 notes",
          };
          if (timeoutMs !== undefined) input.timeoutMs = timeoutMs;
          const decision = await ctx.confirm(input);
          if (!decision.confirmed) return declined(decision.reason);
          return { ok: true, cleared: 3 };
        }}
      />
    );

    it("resolves confirmed when the human confirms in the default host", async () => {
      mount(
        <>
          <ReadRegistry />
          <ConfirmTool />
          <ConfirmationHost />
        </>,
      );
      await fake.settle();
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("clear", {});
        await fake.settle();
      });
      expect(screen.getByRole("heading").textContent).toBe("Clear the board?");
      expect(seen.registry!.activity.getSnapshot()[0]).toMatchObject({
        status: "running",
        confirmation: "pending",
      });
      await act(async () => {
        fireEvent.click(screen.getByText("Confirm"));
        await call;
        await fake.settle();
      });
      await expect(call).resolves.toEqual({ ok: true, cleared: 3 });
      expect(screen.queryByRole("heading")).toBeNull();
      expect(seen.registry!.activity.getSnapshot()[0]).toMatchObject({
        status: "ok",
        confirmation: "confirmed",
      });
    });

    it("returns DECLINED with the reason the human typed", async () => {
      mount(
        <>
          <ReadRegistry />
          <ConfirmTool />
          <ConfirmationHost />
        </>,
      );
      await fake.settle();
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("clear", {});
        await fake.settle();
      });
      await act(async () => {
        fireEvent.change(screen.getByRole("textbox"), {
          target: { value: "  not yet  " },
        });
        fireEvent.click(screen.getByText("Decline"));
        await call;
        await fake.settle();
      });
      await expect(call).resolves.toEqual({
        ok: false,
        error: {
          code: "DECLINED",
          message: "The human declined this action: not yet",
          reason: "not yet",
        },
      });
      expect(seen.registry!.activity.getSnapshot()[0]).toMatchObject({
        status: "error",
        code: "DECLINED",
        confirmation: "declined",
      });
    });

    it("declines with the default reason when the human types none", async () => {
      mount(
        <>
          <ConfirmTool />
          <ConfirmationHost />
        </>,
      );
      await fake.settle();
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("clear", {});
        await fake.settle();
      });
      await act(async () => {
        fireEvent.click(screen.getByText("Decline"));
        await call;
      });
      await expect(call).resolves.toMatchObject({
        ok: false,
        error: { code: "DECLINED", reason: DECLINED_BY_USER },
      });
    });

    it("declines with awaiting_user_confirmation once the wait passes, well inside a call cap", async () => {
      mount(
        <>
          <ReadRegistry />
          <ConfirmTool timeoutMs={30} />
          <ConfirmationHost />
        </>,
      );
      await fake.settle();
      let result: unknown;
      await act(async () => {
        result = await fake.executeTool("clear", {});
        await fake.settle();
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "DECLINED", reason: AWAITING_USER_CONFIRMATION },
      });
      expect(screen.queryByRole("heading")).toBeNull();
      expect(seen.registry!.activity.getSnapshot()[0]).toMatchObject({
        code: "DECLINED",
        confirmation: "timed_out",
      });
    });

    it("declines at once when no host is mounted", async () => {
      mount(
        <>
          <ReadRegistry />
          <ConfirmTool />
        </>,
      );
      await fake.settle();
      let result: unknown;
      await act(async () => {
        result = await fake.executeTool("clear", {});
        await fake.settle();
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "DECLINED", reason: AWAITING_USER_CONFIRMATION },
      });
      expect(seen.registry!.activity.getSnapshot()[0]).toMatchObject({
        confirmation: "unhosted",
      });
    });

    it("declines without an <AgentProvider> at all", async () => {
      render(
        <ModelContextProvider modelContext={fake.modelContext} dev={false}>
          <ConfirmTool />
          <ConfirmationHost />
        </ModelContextProvider>,
      );
      await fake.settle();
      await expect(fake.executeTool("clear", {})).resolves.toMatchObject({
        ok: false,
        error: { code: "DECLINED", reason: AWAITING_USER_CONFIRMATION },
      });
    });

    it("declines open requests when the provider unmounts", async () => {
      const utils = mount(
        <>
          <ConfirmTool />
          <ConfirmationHost />
        </>,
      );
      await fake.settle();
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("clear", {});
        await fake.settle();
      });
      utils.unmount();
      await expect(call).resolves.toMatchObject({
        ok: false,
        error: { code: "DECLINED", reason: AWAITING_USER_CONFIRMATION },
      });
    });
  });

  describe("collaboration-layer: ConfirmationHost", () => {
    const ConfirmTool = () => (
      <ToolUnderTest
        name="clear"
        execute={async (_args, ctx: ToolExecuteContext) => {
          const decision = await ctx.confirm({
            title: "Clear the board?",
            detail: "3 notes",
          });
          return decision.confirmed
            ? { ok: true, cleared: 3 }
            : declined(decision.reason);
        }}
      />
    );

    it("renders the oldest open request in a dialog with the title, the tool and two buttons", async () => {
      mount(
        <>
          <ConfirmTool />
          <ConfirmationHost className="placeholder-dialog" />
        </>,
      );
      await fake.settle();
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("clear", {});
        await fake.settle();
      });
      const dialog = document.querySelector<HTMLDialogElement>(
        "dialog[data-agent-confirmation]",
      )!;
      expect(dialog).not.toBeNull();
      expect(dialog.open).toBe(true);
      expect(dialog.className).toBe("placeholder-dialog");
      expect(dialog.textContent).toContain("Clear the board?");
      expect(dialog.textContent).toContain("3 notes");
      expect(dialog.textContent).toContain("clear");
      expect(
        screen.getAllByRole("button").map((button) => button.textContent),
      ).toEqual(["Decline", "Confirm"]);
      expect(screen.getByRole("textbox")).toBeTruthy();
      await act(async () => {
        fireEvent.click(screen.getByText("Confirm"));
        await call;
      });
    });

    it("declines with the typed reason when Escape cancels the dialog", async () => {
      mount(
        <>
          <ConfirmTool />
          <ConfirmationHost />
        </>,
      );
      await fake.settle();
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("clear", {});
        await fake.settle();
      });
      await act(async () => {
        fireEvent.change(screen.getByRole("textbox"), {
          target: { value: "later" },
        });
        const dialog = document.querySelector<HTMLDialogElement>(
          "dialog[data-agent-confirmation]",
        )!;
        fireEvent(
          dialog,
          new Event("cancel", { bubbles: false, cancelable: true }),
        );
        await call;
      });
      await expect(call).resolves.toMatchObject({
        ok: false,
        error: { code: "DECLINED", reason: "later" },
      });
    });

    it("replaces the default dialog with the render prop", async () => {
      mount(
        <>
          <ConfirmTool />
          <ConfirmationHost
            render={(request) => (
              <button type="button" onClick={() => request.decline("nope")}>
                {request.title}
              </button>
            )}
          />
        </>,
      );
      await fake.settle();
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("clear", {});
        await fake.settle();
      });
      expect(
        document.querySelector("dialog[data-agent-confirmation]"),
      ).toBeNull();
      await act(async () => {
        fireEvent.click(screen.getByText("Clear the board?"));
        await call;
      });
      await expect(call).resolves.toMatchObject({
        ok: false,
        error: { code: "DECLINED", reason: "nope" },
      });
    });

    it("exposes the request anywhere through useConfirmationRequest, which counts as a host", async () => {
      function CustomHost() {
        const request = useConfirmationRequest();
        seen.request = request;
        if (!request) return <span data-testid="custom">nothing pending</span>;
        return (
          <>
            <span data-testid="custom">
              {request.tool}: {request.title}
            </span>
            <button type="button" onClick={() => request.decline("later")}>
              decline
            </button>
            <button type="button" onClick={() => request.confirm()}>
              confirm
            </button>
          </>
        );
      }
      mount(
        <>
          <ConfirmTool />
          <CustomHost />
        </>,
      );
      await fake.settle();
      expect(screen.getByTestId("custom").textContent).toBe("nothing pending");
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("clear", {});
        await fake.settle();
      });
      expect(screen.getByTestId("custom").textContent).toBe(
        "clear: Clear the board?",
      );
      expect(seen.request).toMatchObject({
        tool: "clear",
        title: "Clear the board?",
        detail: "3 notes",
      });
      expect(seen.request!.invocationId).toMatch(/^inv_\d+$/);
      expect(seen.request!.expiresAt - seen.request!.createdAt).toBe(
        DEFAULT_CONFIRM_TIMEOUT_MS,
      );
      await act(async () => {
        fireEvent.click(screen.getByText("decline"));
        await call;
        await fake.settle();
      });
      await expect(call).resolves.toMatchObject({
        ok: false,
        error: { code: "DECLINED", reason: "later" },
      });
      expect(screen.getByTestId("custom").textContent).toBe("nothing pending");
      let second!: Promise<unknown>;
      await act(async () => {
        second = fake.executeTool("clear", {});
        await fake.settle();
      });
      await act(async () => {
        fireEvent.click(screen.getByText("confirm"));
        await second;
      });
      await expect(second).resolves.toEqual({ ok: true, cleared: 3 });
    });
  });

  describe("collaboration-layer: No browser cost", () => {
    it("costs one registerTool and no abort under StrictMode and keeps useTouched working", async () => {
      let marker: ReturnType<typeof useTouched> = null;
      function TouchedProbe() {
        marker = useTouched();
        return null;
      }
      render(
        <StrictMode>
          <AgentProvider modelContext={fake.modelContext} dev={false}>
            <ReadRegistry />
            <TouchedProbe />
            <ToolUnderTest
              name="move"
              execute={(_args, ctx) => {
                ctx.touched(["n9"]);
                return { ok: true };
              }}
            />
          </AgentProvider>
        </StrictMode>,
      );
      await fake.settle();
      expect(fake.calls.register).toHaveLength(1);
      expect(fake.calls.abort).toHaveLength(0);
      await act(async () => {
        await fake.executeTool("move", {});
        await fake.settle();
      });
      expect(marker).toMatchObject({ tool: "move", ids: ["n9"] });
      const entries = seen.registry!.activity.getSnapshot();
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ touched: ["n9"], status: "ok" });
    });

    it("surfaces each lint warning once per tool in dev, StrictMode included", async () => {
      const warn = vi.fn<(message: string) => void>();
      render(
        <StrictMode>
          <AgentProvider modelContext={fake.modelContext} dev warn={warn}>
            <ToolUnderTest name="get_notes" execute={() => []} />
          </AgentProvider>
        </StrictMode>,
      );
      await fake.settle();
      const messages = warn.mock.calls.map((call) => String(call[0]));
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain(
        'Tool "get_notes" looks read-only; set annotations.readOnlyHint: true',
      );
    });
  });
});

describe("collaboration-layer: ctx.confirm outcomes [chatgpt call cap]", () => {
  afterEach(() => {
    cleanup();
  });

  it("answers DECLINED inside the host's call cap instead of timing the call out", async () => {
    const fake = createFakeModelContext({
      preset: "chatgpt",
      chatgpt: { callTimeoutMs: 200 },
    });
    render(
      <AgentProvider
        modelContext={fake.modelContext}
        dev={false}
        confirmTimeoutMs={50}
      >
        <ConfirmationHost />
        <ToolUnderTest
          name="clear"
          execute={async (_args, ctx: ToolExecuteContext) => {
            const decision = await ctx.confirm({ title: "Clear?" });
            return decision.confirmed
              ? { ok: true }
              : declined(decision.reason);
          }}
        />
      </AgentProvider>,
    );
    await fake.settle();
    const started = Date.now();
    await expect(fake.executeTool("clear", {})).resolves.toMatchObject({
      ok: false,
      error: { code: "DECLINED", reason: AWAITING_USER_CONFIRMATION },
    });
    expect(Date.now() - started).toBeLessThan(200);
    fake.uninstall();
  });
});

describe("collaboration-layer: Server behaviour", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders an empty feed, an idle agent and no dialog with renderToString", () => {
    function ServerProbe() {
      const activity = useAgentActivity();
      const presence = useAgentPresence();
      const request = useConfirmationRequest();
      return (
        <span data-count={activity.length}>
          {presence.status}:{presence.tool ?? "-"}:{presence.inFlight}:
          {request === null ? "none" : request.id}
        </span>
      );
    }
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let html = "";
    try {
      html = renderToString(
        <AgentProvider>
          <ServerProbe />
          <ConfirmationHost />
          <ToolUnderTest name="ssr" execute={() => null} />
        </AgentProvider>,
      );
    } finally {
      errors.mockRestore();
    }
    expect(html.replace(/<!-- -->/g, "")).toContain("idle:-:0:none");
    expect(html).toContain('data-count="0"');
    expect(html).not.toContain("dialog");
    expect(errors).not.toHaveBeenCalled();
  });

  it("returns the same empty values outside a provider", () => {
    function ServerProbe() {
      const activity = useAgentActivity();
      const presence = useAgentPresence();
      return <span data-count={activity.length}>{presence.status}</span>;
    }
    render(<ServerProbe />);
    expect(screen.getByText("idle").getAttribute("data-count")).toBe("0");
  });
});
