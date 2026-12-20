// The React surface over the registry against every fake preset: StrictMode
// costs, re-render stability, closure freshness, scope switches, Activity,
// Suspense, useId-derived names and server rendering / hydration.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  Activity,
  StrictMode,
  Suspense,
  useState,
  type ReactNode,
} from "react";
import {
  createRegistry,
  defineSchema,
  TOOL_NAME_PATTERN,
  type ClientKind,
  type Registry,
  type ToolFailure,
} from "model-context";
import {
  createFakeModelContext,
  FAKE_PRESETS,
  type FakeModelContext,
  type FakePreset,
} from "model-context/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { Tool, ToolScope } from "../src/components";
import {
  getDefaultRegistry,
  ModelContextProvider,
  useRegistry,
} from "../src/context";
import {
  sanitizeToolName,
  useModelContextSupport,
  useToolId,
  useWebMCPTool,
  useWebMCPTools,
  type ToolExecuteContext,
  type WebMCPToolDefinition,
  type WebMCPToolOptions,
} from "../src/hooks";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const SCHEMA = defineSchema<{ value?: string }>({
  type: "object",
  properties: { value: { type: "string" } },
  additionalProperties: false,
});

/** Chrome <= 152 rejects a page-side caller whose tool unregisters before the result is committed. */
const CANCELS_PENDING: FakePreset[] = ["chrome150", "chrome152", "polyfill"];
const CLIENT_KIND: Record<FakePreset, ClientKind> = {
  chrome150: "chrome-native",
  chrome152: "chrome-native",
  chrome153: "chrome-native",
  chatgpt: "chatgpt-shim",
  polyfill: "polyfill",
};

const EXPOSED_TO = ["https://placeholder.example"];

interface EchoProps extends WebMCPToolOptions {
  name: string;
  description?: string;
  /** Returned by execute; the closure must see the latest value. */
  value?: unknown;
  onError?: WebMCPToolDefinition["onError"];
}

/** A tool whose execute echoes `value`; renders its status. */
function Echo({
  name,
  description = "placeholder description",
  value,
  onError,
  ...options
}: EchoProps) {
  const def: WebMCPToolDefinition<typeof SCHEMA> = {
    name,
    description,
    inputSchema: SCHEMA,
    annotations: { readOnlyHint: true },
    execute: (args) => ({ value, args }),
  };
  if (onError) def.onError = onError;
  const { status, name: fullName } = useWebMCPTool(def, options);
  return (
    <span data-testid={`status-${name}`} data-name={fullName}>
      {status}
    </span>
  );
}

describe.each(FAKE_PRESETS)("react-tools [%s]", (preset) => {
  let fake: FakeModelContext;
  let registry: Registry;
  let warn: ReturnType<typeof vi.fn<(message: string) => void>>;

  const counts = () => ({
    register: fake.calls.register.length,
    abort: fake.calls.abort.length,
  });
  const settle = () => act(async () => fake.settle());
  const mount = (ui: ReactNode, { strict = false } = {}) => {
    const tree = (
      <ModelContextProvider registry={registry}>{ui}</ModelContextProvider>
    );
    return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  };
  const rerender = (
    view: ReturnType<typeof render>,
    ui: ReactNode,
    { strict = false } = {},
  ) => {
    const tree = (
      <ModelContextProvider registry={registry}>{ui}</ModelContextProvider>
    );
    view.rerender(strict ? <StrictMode>{tree}</StrictMode> : tree);
  };
  const execute = async (
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> => {
    let result: unknown;
    await act(async () => {
      result = await fake.executeTool(name, args);
    });
    return result;
  };

  beforeEach(() => {
    fake = createFakeModelContext({ preset });
    warn = vi.fn<(message: string) => void>();
    registry = createRegistry({
      modelContext: fake.modelContext,
      dev: true,
      warn,
    });
  });

  afterEach(() => {
    cleanup();
    registry.dispose();
  });

  describe("StrictMode costs nothing", () => {
    it("mounts with one registerTool, no abort and no unhandled rejection; unmount releases", async () => {
      const view = mount(<Echo name="placeholder_strict" value="v1" />, {
        strict: true,
      });
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(screen.getByTestId("status-placeholder_strict").textContent).toBe(
        "registered",
      );
      expect(fake.tools().map((tool) => tool.name)).toEqual([
        "placeholder_strict",
      ]);
      await expect(
        execute("placeholder_strict", { value: "x" }),
      ).resolves.toEqual({
        value: "v1",
        args: { value: "x" },
      });
      expect(warn).not.toHaveBeenCalled();

      view.unmount();
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 1 });
      expect(fake.tools()).toEqual([]);
    });
  });

  describe("Render is pure and execute sees the latest closure", () => {
    it("re-renders with an equal definition at no browser cost and calls the last commit's closure", async () => {
      const view = mount(<Echo name="placeholder_rerender" value={1} />, {
        strict: true,
      });
      await settle();
      rerender(view, <Echo name="placeholder_rerender" value={2} />, {
        strict: true,
      });
      await settle();
      rerender(view, <Echo name="placeholder_rerender" value={3} />, {
        strict: true,
      });
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      await expect(execute("placeholder_rerender")).resolves.toEqual({
        value: 3,
        args: {},
      });
    });

    it("sees state committed after a click without re-registering", async () => {
      function Counter() {
        const [count, setCount] = useState(0);
        useWebMCPTool({
          name: "placeholder_counter",
          description: "placeholder",
          execute: () => ({ count }),
        });
        return (
          <button type="button" onClick={() => setCount((value) => value + 1)}>
            inc
          </button>
        );
      }
      mount(<Counter />, { strict: true });
      await settle();
      await act(async () => {
        fireEvent.click(screen.getByText("inc"));
      });
      await act(async () => {
        fireEvent.click(screen.getByText("inc"));
      });
      await expect(execute("placeholder_counter")).resolves.toEqual({
        count: 2,
      });
      expect(counts()).toEqual({ register: 1, abort: 0 });
    });
  });

  describe("Descriptor changes re-register", () => {
    it("aborts and registers anew when the description changes", async () => {
      const view = mount(<Echo name="placeholder_desc" description="one" />);
      await settle();
      rerender(view, <Echo name="placeholder_desc" description="two" />);
      await settle();
      expect(counts()).toEqual({ register: 2, abort: 1 });
      expect(fake.tools().map((tool) => tool.description)).toEqual(["two"]);
      expect(screen.getByTestId("status-placeholder_desc").textContent).toBe(
        "registered",
      );
    });
  });

  describe("Same-commit handoff", () => {
    it("hands a name from the outgoing component to the incoming one with no browser call", async () => {
      function Route({ page }: { page: "a" | "b" }) {
        return page === "a" ? (
          <Echo name="placeholder_route" value="page-a" />
        ) : (
          <Echo name="placeholder_route" value="page-b" />
        );
      }
      const view = mount(<Route page="a" />, { strict: true });
      await settle();
      const toolchanges = fake.calls.toolchange.length;
      rerender(view, <Route page="b" />, { strict: true });
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(fake.calls.toolchange.length).toBe(toolchanges);
      await expect(execute("placeholder_route")).resolves.toEqual({
        value: "page-b",
        args: {},
      });
      expect(registry.claims("placeholder_route")).toHaveLength(1);
    });
  });

  describe("Collisions are reported, not thrown", () => {
    it("blocks the second owner with a warning naming both, then hands the name over", async () => {
      const Tree = ({ first }: { first: boolean }) => (
        <>
          {first && (
            <Echo
              name="placeholder_dup"
              owner="placeholder-first"
              value="first"
            />
          )}
          <Echo
            name="placeholder_dup"
            owner="placeholder-second"
            value="second"
          />
        </>
      );
      const view = mount(<Tree first />);
      await settle();
      expect(
        registry.claims("placeholder_dup").map((claim) => claim.status),
      ).toEqual(["registered", "blocked"]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain("placeholder-first");
      expect(warn.mock.calls[0]![0]).toContain("placeholder-second");

      rerender(view, <Tree first={false} />);
      await settle();
      expect(
        registry.claims("placeholder_dup").map((claim) => claim.status),
      ).toEqual(["registered"]);
      await expect(execute("placeholder_dup")).resolves.toEqual({
        value: "second",
        args: {},
      });
    });
  });

  describe("Validation, onError and cancelOnUnmount through the hook", () => {
    it("answers INVALID_INPUT for invalid args and maps thrown errors through onError", async () => {
      const onError = vi.fn((error: unknown) => ({
        mapped: (error as Error).message,
      }));
      function Thrower() {
        useWebMCPTool({
          name: "placeholder_thrower",
          description: "placeholder",
          inputSchema: SCHEMA,
          execute: () => {
            throw new Error("boom");
          },
          onError,
        });
        return null;
      }
      mount(<Thrower />);
      await settle();
      const invalid = (await execute("placeholder_thrower", {
        value: 5,
      })) as ToolFailure;
      expect(invalid.ok).toBe(false);
      expect(invalid.error.code).toBe("INVALID_INPUT");
      expect(onError).not.toHaveBeenCalled();
      await expect(
        execute("placeholder_thrower", { value: "ok" }),
      ).resolves.toEqual({ mapped: "boom" });
      expect(onError).toHaveBeenCalledWith(expect.any(Error), { value: "ok" });
    });

    it("aborts ctx.signal at unmount and unregisters in the same tick under cancelOnUnmount", async () => {
      const started = deferred<AbortSignal>();
      const finish = deferred<string>();
      function Cancellable() {
        useWebMCPTool(
          {
            name: "placeholder_cancel",
            description: "placeholder",
            execute: (_args, ctx) => {
              started.resolve(ctx.signal);
              return finish.promise;
            },
          },
          { cancelOnUnmount: true },
        );
        return null;
      }
      const view = mount(<Cancellable />);
      await settle();
      const call = fake.executeTool("placeholder_cancel");
      call.catch(() => {});
      const signal = await started.promise;
      expect(signal.aborted).toBe(false);

      view.unmount();
      expect(signal.aborted).toBe(true);
      expect(counts()).toEqual({ register: 1, abort: 1 });
      finish.resolve("late");
      if (CANCELS_PENDING.includes(preset)) {
        await expect(call).rejects.toMatchObject({ name: "UnknownError" });
      } else {
        await expect(call).resolves.toBe("late");
      }
      await settle();
    });
  });

  describe("Execute context extras", () => {
    it("hands execute signal, invocationId, commit, touched and a confirm that declines without a collaboration provider", async () => {
      function Asker() {
        useWebMCPTool({
          name: "placeholder_extras",
          description: "placeholder",
          execute: async (_args, ctx: ToolExecuteContext) => {
            const decision = await ctx.confirm({ title: "Clear?" });
            ctx.touched(["n1"]);
            await ctx.commit();
            return {
              kinds: {
                signal: typeof ctx.signal.aborted,
                invocationId: typeof ctx.invocationId,
                commit: typeof ctx.commit,
                touched: typeof ctx.touched,
                confirm: typeof ctx.confirm,
              },
              decision,
            };
          },
        });
        return null;
      }
      mount(<Asker />);
      await settle();
      // The call needs a React commit to finish and act flushes that commit
      // when its scope exits, so the result is awaited in a second scope.
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("placeholder_extras");
        await Promise.resolve();
      });
      let result: unknown;
      await act(async () => {
        result = await call;
      });
      expect(result).toEqual({
        kinds: {
          signal: "boolean",
          invocationId: "string",
          commit: "function",
          touched: "function",
          confirm: "function",
        },
        decision: { confirmed: false, reason: "awaiting_user_confirmation" },
      });
    });
  });
  describe("Tool scopes", () => {
    it("registers the name joined from every enclosing scope", async () => {
      mount(
        <ToolScope prefix="board">
          <ToolScope prefix="notes">
            <Tool name="add" description="placeholder" execute={() => "ok"} />
          </ToolScope>
        </ToolScope>,
        { strict: true },
      );
      await settle();
      expect(fake.tools().map((tool) => tool.name)).toEqual([
        "board.notes.add",
      ]);
      await expect(execute("board.notes.add")).resolves.toBe("ok");
    });

    it("releases a disabled scope on Chrome and answers SCOPE_INACTIVE on the sticky ChatGPT shim", async () => {
      const sticky = preset === "chatgpt";
      const Tree = ({ enabled }: { enabled: boolean }) => (
        <ToolScope prefix="board" enabled={enabled}>
          <Echo name="move" value="moved" />
        </ToolScope>
      );
      const view = mount(<Tree enabled />, { strict: true });
      await settle();
      expect(fake.tools().map((tool) => tool.name)).toEqual(["board.move"]);
      expect(screen.getByTestId("status-move").dataset.name).toBe("board.move");

      rerender(view, <Tree enabled={false} />, { strict: true });
      await settle();
      expect(screen.getByTestId("status-move").textContent).toBe(
        sticky ? "registered" : "disabled",
      );
      if (sticky) {
        expect(counts()).toEqual({ register: 1, abort: 0 });
        const result = (await execute("board.move")) as ToolFailure;
        expect(result.ok).toBe(false);
        expect(result.error.code).toBe("SCOPE_INACTIVE");
      } else {
        expect(counts()).toEqual({ register: 1, abort: 1 });
        expect(fake.tools()).toEqual([]);
      }

      rerender(view, <Tree enabled />, { strict: true });
      await settle();
      expect(counts()).toEqual(
        sticky ? { register: 1, abort: 0 } : { register: 2, abort: 1 },
      );
      await expect(execute("board.move")).resolves.toEqual({
        value: "moved",
        args: {},
      });
    });

    it("keeps a tool registered under an explicitly sticky disabled scope", async () => {
      const Tree = ({ enabled }: { enabled: boolean }) => (
        <ToolScope sticky enabled={enabled}>
          <Echo name="placeholder_sticky" value="moved" />
        </ToolScope>
      );
      const view = mount(<Tree enabled />);
      await settle();
      rerender(view, <Tree enabled={false} />);
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(screen.getByTestId("status-placeholder_sticky").textContent).toBe(
        "registered",
      );
      const result = (await execute("placeholder_sticky")) as ToolFailure;
      expect(result.error.code).toBe("SCOPE_INACTIVE");
    });

    it("passes exposedTo down as the default of the tools below", async () => {
      mount(
        <ToolScope exposedTo={EXPOSED_TO}>
          <Echo name="placeholder_exposed" />
        </ToolScope>,
      );
      await settle();
      expect(fake.calls.register[0]!.options?.exposedTo).toEqual(EXPOSED_TO);
    });
  });

  describe("Hidden and suspended trees", () => {
    it("releases a tool hidden by Activity and registers it again when shown", async () => {
      const Tree = ({ mode }: { mode: "visible" | "hidden" }) => (
        <Activity mode={mode}>
          <Echo name="placeholder_activity" />
        </Activity>
      );
      const view = mount(<Tree mode="visible" />, { strict: true });
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });

      rerender(view, <Tree mode="hidden" />, { strict: true });
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 1 });
      expect(fake.tools()).toEqual([]);

      rerender(view, <Tree mode="visible" />, { strict: true });
      await settle();
      expect(counts()).toEqual({ register: 2, abort: 1 });
      expect(fake.tools().map((tool) => tool.name)).toEqual([
        "placeholder_activity",
      ]);
    });

    it("keeps the registration when a Suspense boundary re-suspends", async () => {
      const gate = deferred();
      let settled = false;
      function MaybeSuspend({ suspend }: { suspend: boolean }) {
        if (suspend && !settled) throw gate.promise;
        return <span>content</span>;
      }
      function Tree() {
        const [suspend, setSuspend] = useState(false);
        return (
          <>
            <button type="button" onClick={() => setSuspend(true)}>
              suspend
            </button>
            <Suspense fallback={<span>fallback</span>}>
              <Echo name="placeholder_suspense" />
              <MaybeSuspend suspend={suspend} />
            </Suspense>
          </>
        );
      }
      const view = mount(<Tree />, { strict: true });
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });

      await act(async () => {
        fireEvent.click(screen.getByText("suspend"));
      });
      await settle();
      expect(screen.getByText("fallback")).toBeTruthy();
      expect(counts()).toEqual({ register: 1, abort: 0 });

      await act(async () => {
        settled = true;
        gate.resolve();
        await gate.promise;
      });
      await settle();
      expect(screen.getByText("content")).toBeTruthy();
      expect(counts()).toEqual({ register: 1, abort: 0 });

      view.unmount();
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 1 });
    });
  });

  describe("Tool component", () => {
    it("registers the tool given as props and renders nothing", async () => {
      const view = mount(
        <div data-testid="host">
          <Tool name="ping" description="Pings" execute={() => "pong"} />
        </div>,
      );
      await settle();
      expect(fake.tools().map((tool) => tool.name)).toEqual(["ping"]);
      expect(screen.getByTestId("host").innerHTML).toBe("");
      await expect(execute("ping")).resolves.toBe("pong");
      view.unmount();
      await settle();
    });
  });
  describe("Lists of tools", () => {
    it("diffs by name: removals release, descriptor changes re-register, the rest is untouched", async () => {
      function Many({ defs }: { defs: WebMCPToolDefinition[] }) {
        const { status, statuses } = useWebMCPTools(defs);
        return (
          <span data-testid="many">{`${status} ${JSON.stringify(statuses)}`}</span>
        );
      }
      const a: WebMCPToolDefinition = {
        name: "placeholder_many_a",
        description: "a",
        execute: () => "a",
      };
      const b: WebMCPToolDefinition = {
        name: "placeholder_many_b",
        description: "b",
        execute: () => "b",
      };
      const view = mount(<Many defs={[a, b]} />, { strict: true });
      await settle();
      expect(counts()).toEqual({ register: 2, abort: 0 });
      expect(screen.getByTestId("many").textContent).toBe(
        `registered ${JSON.stringify({ placeholder_many_a: "registered", placeholder_many_b: "registered" })}`,
      );

      rerender(view, <Many defs={[{ ...a, description: "a2" }]} />, {
        strict: true,
      });
      await settle();
      expect(counts()).toEqual({ register: 3, abort: 2 });
      expect(
        fake.tools().map((tool) => `${tool.name}:${tool.description}`),
      ).toEqual(["placeholder_many_a:a2"]);

      rerender(
        view,
        <Many
          defs={[{ ...a, description: "a2", execute: () => "a-latest" }]}
        />,
        { strict: true },
      );
      await settle();
      expect(counts()).toEqual({ register: 3, abort: 2 });
      await expect(execute("placeholder_many_a")).resolves.toBe("a-latest");

      view.unmount();
      await settle();
      expect(counts()).toEqual({ register: 3, abort: 3 });
    });

    it("reports the worst status across the set and lets a later duplicate name replace an earlier one", async () => {
      function Many({ defs }: { defs: WebMCPToolDefinition[] }) {
        const { status, statuses } = useWebMCPTools(defs, {
          owner: "placeholder-list",
        });
        return (
          <span data-testid="worst">{`${status} ${Object.keys(statuses).length}`}</span>
        );
      }
      // The blocking holder owns the name first, so the list entry waits.
      mount(
        <>
          <Echo name="placeholder_worst_b" owner="placeholder-blocker" />
          <Many
            defs={[
              {
                name: "placeholder_worst_a",
                description: "a",
                execute: () => "a",
              },
              {
                name: "placeholder_worst_b",
                description: "b",
                execute: () => "b",
              },
            ]}
          />
        </>,
      );
      await settle();
      expect(screen.getByTestId("worst").textContent).toBe("blocked 2");

      const duplicates: WebMCPToolDefinition[] = [
        {
          name: "placeholder_twice",
          description: "first",
          execute: () => "first",
        },
        {
          name: "placeholder_twice",
          description: "second",
          execute: () => "second",
        },
      ];
      mount(<Many defs={duplicates} />);
      await settle();
      expect(
        fake.tools().filter((tool) => tool.name === "placeholder_twice"),
      ).toHaveLength(1);
      await expect(execute("placeholder_twice")).resolves.toBe("second");
    });
  });

  describe("Instance-unique names", () => {
    it("appends a sanitised useId() so two instances of one component coexist", async () => {
      mount(
        <>
          <Echo name="placeholder_picker" unique value={1} />
          <Echo name="placeholder_picker" unique value={2} />
        </>,
        { strict: true },
      );
      await settle();
      const names = fake.tools().map((tool) => tool.name);
      expect(names).toHaveLength(2);
      expect(new Set(names).size).toBe(2);
      for (const name of names) {
        expect(name).toMatch(TOOL_NAME_PATTERN);
        expect(name.startsWith("placeholder_picker")).toBe(true);
      }
      expect(warn).not.toHaveBeenCalled();
      expect(counts()).toEqual({ register: 2, abort: 0 });
    });

    it("rewrites every useId format through sanitizeToolName and returns it from useToolId", async () => {
      expect(sanitizeToolName("_r_0_")).toBe("_r_0_");
      expect(sanitizeToolName(":r0:")).toBe("_r0_");
      expect(sanitizeToolName("«r0»")).toBe("_r0_");
      expect(sanitizeToolName("app:r1:")).toBe("app_r1_");
      expect(sanitizeToolName("x".repeat(200))).toHaveLength(128);
      for (const raw of [":r0:", "«r0»", "app:r1:", "_R_1a_"]) {
        expect(`tool${sanitizeToolName(raw)}`).toMatch(TOOL_NAME_PATTERN);
      }

      let toolId = "";
      function Ids() {
        toolId = useToolId();
        return null;
      }
      mount(<Ids />);
      await settle();
      expect(`tool${toolId}`).toMatch(TOOL_NAME_PATTERN);
    });
  });

  describe("Support hook", () => {
    it("reads unknown on the first client render, then the detected client and declarative forms", async () => {
      const seen: string[] = [];
      function Probe() {
        const support = useModelContextSupport();
        seen.push(support.status);
        return (
          <span data-testid="support">{`${support.status} ${support.client} ${support.declarative}`}</span>
        );
      }
      mount(<Probe />);
      expect(seen[0]).toBe("unknown");
      await settle();
      const client = CLIENT_KIND[preset];
      expect(screen.getByTestId("support").textContent).toBe(
        `available ${client} false`,
      );

      const prototype = SubmitEvent.prototype as { respondWith?: unknown };
      prototype.respondWith = () => {};
      try {
        cleanup();
        mount(<Probe />);
        await settle();
        expect(screen.getByTestId("support").textContent).toBe(
          `available ${client} true`,
        );
      } finally {
        delete prototype.respondWith;
      }
    });
  });
});

describe("hooks without a provider and on the server", () => {
  let fake: FakeModelContext;
  let uninstall: (() => void) | null = null;

  beforeEach(() => {
    fake = createFakeModelContext({ preset: "chrome152" });
  });

  afterEach(() => {
    cleanup();
    uninstall?.();
    uninstall = null;
  });

  describe("Hooks work without a provider", () => {
    it("registers through the default registry and document.modelContext", async () => {
      uninstall = fake.install();
      function Bare() {
        const registry = useRegistry();
        const { status } = useWebMCPTool({
          name: "placeholder_bare",
          description: "placeholder",
          execute: async (_args, ctx: ToolExecuteContext) => {
            await ctx.commit();
            return registry.client;
          },
        });
        return <span data-testid="bare">{status}</span>;
      }
      const view = render(
        <StrictMode>
          <Bare />
        </StrictMode>,
      );
      await act(async () => fake.settle());
      expect(fake.calls.register).toHaveLength(1);
      expect(fake.calls.abort).toHaveLength(0);
      expect(screen.getByTestId("bare").textContent).toBe("registered");
      expect(
        getDefaultRegistry()
          .getSnapshot()
          .map((entry) => entry.name),
      ).toContain("placeholder_bare");

      let result: unknown;
      await act(async () => {
        result = await fake.executeTool("placeholder_bare");
      });
      expect(result).toBe("chrome-native");

      view.unmount();
      await act(async () => fake.settle());
      expect(fake.calls.abort).toHaveLength(1);
    });
  });

  describe("Server render and hydration", () => {
    it("renders to a string without warnings, calls nothing on the browser and reads unknown", () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        function App() {
          const tool = useWebMCPTool({
            name: "placeholder_ssr",
            description: "placeholder",
            execute: () => null,
          });
          const support = useModelContextSupport();
          const many = useWebMCPTools([
            {
              name: "placeholder_ssr_b",
              description: "placeholder",
              execute: () => null,
            },
          ]);
          return <p>{`${tool.status} ${support.status} ${many.status}`}</p>;
        }
        const html = renderToString(
          <ModelContextProvider modelContext={fake.modelContext}>
            <ToolScope prefix="page">
              <App />
              <Tool
                name="declared"
                description="placeholder"
                execute={() => null}
              />
            </ToolScope>
          </ModelContextProvider>,
        );
        expect(html).toContain("unknown unknown unknown");
        expect(fake.calls.register).toHaveLength(0);
        expect(error).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
      } finally {
        error.mockRestore();
        warn.mockRestore();
      }
    });

    it("hydrates without a mismatch: unknown during hydration, registered and available after mount", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const seen: string[] = [];
        function App() {
          const support = useModelContextSupport();
          const tool = useWebMCPTool(
            {
              name: "placeholder_hydrate",
              description: "placeholder",
              execute: () => null,
            },
            { unique: true },
          );
          seen.push(`${support.status}/${tool.status}`);
          return <p>{`${support.status} ${tool.status}`}</p>;
        }
        const app = (
          <ModelContextProvider modelContext={fake.modelContext}>
            <App />
          </ModelContextProvider>
        );
        const html = renderToString(app);
        expect(html).toContain("unknown unknown");
        seen.length = 0;

        const host = document.createElement("div");
        host.innerHTML = html;
        document.body.appendChild(host);
        let root!: ReturnType<typeof hydrateRoot>;
        await act(async () => {
          root = hydrateRoot(host, app);
        });
        await act(async () => fake.settle());
        expect(seen[0]).toBe("unknown/unknown");
        expect(seen[seen.length - 1]).toBe("available/registered");
        expect(host.textContent).toBe("available registered");
        expect(fake.calls.register).toHaveLength(1);
        expect(fake.tools()).toHaveLength(1);
        expect(fake.tools()[0]!.name).toMatch(TOOL_NAME_PATTERN);
        expect(error).not.toHaveBeenCalled();

        await act(async () => {
          root.unmount();
        });
        host.remove();
      } finally {
        error.mockRestore();
      }
    });

    it("reads unknown on the first client render under createRoot, then available", async () => {
      const seen: string[] = [];
      function App() {
        seen.push(useModelContextSupport().status);
        return null;
      }
      const host = document.createElement("div");
      let root!: ReturnType<typeof createRoot>;
      await act(async () => {
        root = createRoot(host);
        root.render(
          <ModelContextProvider modelContext={fake.modelContext}>
            <App />
          </ModelContextProvider>,
        );
      });
      expect(seen[0]).toBe("unknown");
      expect(seen[seen.length - 1]).toBe("available");
      await act(async () => {
        root.unmount();
      });
    });
  });
});
