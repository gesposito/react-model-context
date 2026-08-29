// The React surface over the registry against every fake preset: StrictMode
// costs, re-render stability, closure freshness, scope switches, Activity,
// Suspense, useId-derived names and server rendering / hydration.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode, useState, type ReactNode } from "react";
import { createRegistry, defineSchema, type Registry, type ToolFailure } from "model-context";
import { createFakeModelContext, FAKE_PRESETS, type FakeModelContext, type FakePreset } from "model-context/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelContextProvider } from "../src/context";
import { useWebMCPTool, type ToolExecuteContext, type WebMCPToolDefinition, type WebMCPToolOptions } from "../src/hooks";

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
const CANCELS_PENDING: FakePreset[] = ["chrome150", "chrome152"];

interface EchoProps extends WebMCPToolOptions {
  name: string;
  description?: string;
  /** Returned by execute; the closure must see the latest value. */
  value?: unknown;
  onError?: WebMCPToolDefinition["onError"];
}

/** A tool whose execute echoes `value`; renders its status. */
function Echo({ name, description = "placeholder description", value, onError, ...options }: EchoProps) {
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

  const counts = () => ({ register: fake.calls.register.length, abort: fake.calls.abort.length });
  const settle = () => act(async () => fake.settle());
  const mount = (ui: ReactNode, { strict = false } = {}) => {
    const tree = <ModelContextProvider registry={registry}>{ui}</ModelContextProvider>;
    return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  };
  const rerender = (view: ReturnType<typeof render>, ui: ReactNode, { strict = false } = {}) => {
    const tree = <ModelContextProvider registry={registry}>{ui}</ModelContextProvider>;
    view.rerender(strict ? <StrictMode>{tree}</StrictMode> : tree);
  };
  const execute = async (name: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    let result: unknown;
    await act(async () => {
      result = await fake.executeTool(name, args);
    });
    return result;
  };

  beforeEach(() => {
    fake = createFakeModelContext({ preset });
    warn = vi.fn<(message: string) => void>();
    registry = createRegistry({ modelContext: fake.modelContext, dev: true, warn });
  });

  afterEach(() => {
    cleanup();
    registry.dispose();
  });

  describe("StrictMode costs nothing", () => {
    it("mounts with one registerTool, no abort and no unhandled rejection; unmount releases", async () => {
      const view = mount(<Echo name="placeholder_strict" value="v1" />, { strict: true });
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(screen.getByTestId("status-placeholder_strict").textContent).toBe("registered");
      expect(fake.tools().map((tool) => tool.name)).toEqual(["placeholder_strict"]);
      await expect(execute("placeholder_strict", { value: "x" })).resolves.toEqual({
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
      const view = mount(<Echo name="placeholder_rerender" value={1} />, { strict: true });
      await settle();
      rerender(view, <Echo name="placeholder_rerender" value={2} />, { strict: true });
      await settle();
      rerender(view, <Echo name="placeholder_rerender" value={3} />, { strict: true });
      await settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      await expect(execute("placeholder_rerender")).resolves.toEqual({ value: 3, args: {} });
    });

    it("sees state committed after a click without re-registering", async () => {
      function Counter() {
        const [count, setCount] = useState(0);
        useWebMCPTool({ name: "placeholder_counter", description: "placeholder", execute: () => ({ count }) });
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
      await expect(execute("placeholder_counter")).resolves.toEqual({ count: 2 });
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
      expect(screen.getByTestId("status-placeholder_desc").textContent).toBe("registered");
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
      await expect(execute("placeholder_route")).resolves.toEqual({ value: "page-b", args: {} });
      expect(registry.claims("placeholder_route")).toHaveLength(1);
    });
  });

  describe("Collisions are reported, not thrown", () => {
    it("blocks the second owner with a warning naming both, then hands the name over", async () => {
      const Tree = ({ first }: { first: boolean }) => (
        <>
          {first && <Echo name="placeholder_dup" owner="placeholder-first" value="first" />}
          <Echo name="placeholder_dup" owner="placeholder-second" value="second" />
        </>
      );
      const view = mount(<Tree first />);
      await settle();
      expect(registry.claims("placeholder_dup").map((claim) => claim.status)).toEqual(["registered", "blocked"]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain("placeholder-first");
      expect(warn.mock.calls[0]![0]).toContain("placeholder-second");

      rerender(view, <Tree first={false} />);
      await settle();
      expect(registry.claims("placeholder_dup").map((claim) => claim.status)).toEqual(["registered"]);
      await expect(execute("placeholder_dup")).resolves.toEqual({ value: "second", args: {} });
    });
  });

  describe("Validation, onError and cancelOnUnmount through the hook", () => {
    it("answers INVALID_INPUT for invalid args and maps thrown errors through onError", async () => {
      const onError = vi.fn((error: unknown) => ({ mapped: (error as Error).message }));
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
      const invalid = (await execute("placeholder_thrower", { value: 5 })) as ToolFailure;
      expect(invalid.ok).toBe(false);
      expect(invalid.error.code).toBe("INVALID_INPUT");
      expect(onError).not.toHaveBeenCalled();
      await expect(execute("placeholder_thrower", { value: "ok" })).resolves.toEqual({ mapped: "boom" });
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
});
