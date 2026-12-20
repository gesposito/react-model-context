import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientKind } from "../src/detect";
import {
  CHANGE_BUDGET,
  createRegistry,
  type Registry,
  type ToolFailure,
} from "../src/registry";
import {
  createFakeModelContext,
  FAKE_PRESETS,
  type FakeModelContext,
  type FakePreset,
} from "../src/testing";
import type {
  ExecuteContext,
  ModelContextLike,
  ToolDefinition,
} from "../src/types";

const microtasks = async (count = 4): Promise<void> => {
  for (let i = 0; i < count; i += 1) await Promise.resolve();
};
const macrotask = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function defineTool(
  name: string,
  overrides: Partial<ToolDefinition<any>> = {},
): ToolDefinition<any> {
  return {
    name,
    description: `placeholder description for ${name}`,
    inputSchema: {
      type: "object",
      properties: { value: { type: "string" } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    execute: (args: unknown) => ({ echoed: args }),
    ...overrides,
  };
}

/** Chrome <= 152 rejects a page-side caller whose tool unregisters before the result is committed. */
const CANCELS_PENDING: FakePreset[] = ["chrome150", "chrome152", "polyfill"];
const CLIENT_KIND: Record<FakePreset, ClientKind> = {
  chrome150: "chrome-native",
  chrome152: "chrome-native",
  chrome153: "chrome-native",
  chatgpt: "chatgpt-shim",
  polyfill: "polyfill",
};

describe.each(FAKE_PRESETS)("registry [%s]", (preset) => {
  let fake: FakeModelContext;
  let registry: Registry;
  let warn: ReturnType<typeof vi.fn<(message: string) => void>>;

  const setup = (options: Parameters<typeof createRegistry>[0] = {}) => {
    fake = createFakeModelContext({ preset });
    warn = vi.fn<(message: string) => void>();
    registry = createRegistry({
      modelContext: fake.modelContext,
      dev: true,
      warn,
      ...options,
    });
    return registry;
  };

  const counts = () => ({
    register: fake.calls.register.length,
    abort: fake.calls.abort.length,
  });

  afterEach(() => {
    registry?.dispose();
    fake?.uninstall();
    vi.useRealTimers();
  });

  describe("registry: Acquire registers a closed descriptor and routes calls", () => {
    it("registers an object schema with additionalProperties: false and hands execute the parsed args", async () => {
      setup();
      expect(registry.client).toBe(CLIENT_KIND[preset]);
      const handle = registry.acquire(
        defineTool("placeholder_a", {
          inputSchema: {
            type: "object",
            properties: { value: { type: "string" } },
          },
        }),
      );
      expect(handle.status).toBe(
        preset === "chrome150" ? "registered" : "pending",
      );
      await fake.settle();
      expect(handle.status).toBe("registered");
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(fake.tools().map((t) => t.name)).toEqual(["placeholder_a"]);
      expect(JSON.parse(fake.tools()[0]!.inputSchema as string)).toEqual({
        type: "object",
        properties: { value: { type: "string" } },
        additionalProperties: false,
      });
      expect(fake.calls.register[0]!.options?.signal).toBeInstanceOf(
        AbortSignal,
      );
      await expect(
        fake.executeTool("placeholder_a", { value: "x" }),
      ).resolves.toEqual({ echoed: { value: "x" } });
    });
  });

  describe("registry: Same-tick re-acquire costs no browser call", () => {
    it("costs one register and no abort for a remount with an equal fingerprint", async () => {
      setup();
      const first = registry.acquire(
        defineTool("placeholder_strict", { execute: () => "first" }),
      );
      first.release();
      const second = registry.acquire(
        defineTool("placeholder_strict", { execute: () => "second" }),
      );
      expect(first.status).toBe("released");
      await fake.settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(second.status).toBe("registered");
      expect(fake.tools().map((t) => t.name)).toEqual(["placeholder_strict"]);
      await expect(fake.executeTool("placeholder_strict")).resolves.toBe(
        "second",
      );
      expect(registry.claims("placeholder_strict")).toHaveLength(1);
    });

    it("aborts and registers anew in the same tick for a different fingerprint", async () => {
      setup();
      const first = registry.acquire(
        defineTool("placeholder_fp", { description: "one" }),
      );
      first.release();
      const second = registry.acquire(
        defineTool("placeholder_fp", { description: "two" }),
      );
      expect(counts()).toEqual({ register: 2, abort: 1 });
      await fake.settle();
      expect(second.status).toBe("registered");
      expect(fake.tools().map((t) => t.description)).toEqual(["two"]);
    });
  });

  describe("registry: Release defers the abort by a microtask", () => {
    it("has not aborted synchronously and has aborted after one microtask", async () => {
      setup();
      const handle = registry.acquire(defineTool("placeholder_release"));
      await fake.settle();
      handle.release();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      await microtasks(1);
      expect(counts()).toEqual({ register: 1, abort: 1 });
      expect(fake.tools()).toEqual([]);
      expect(handle.status).toBe("released");
      expect(registry.isClaimed("placeholder_release")).toBe(false);
      await fake.settle();
    });

    it("degrades to register, abort, register with deferRelease: false", async () => {
      setup({ deferRelease: false });
      const first = registry.acquire(defineTool("placeholder_sync"));
      first.release();
      expect(counts()).toEqual({ register: 1, abort: 1 });
      const second = registry.acquire(defineTool("placeholder_sync"));
      expect(counts()).toEqual({ register: 2, abort: 1 });
      expect(
        fake.log.filter(
          (line) => line.startsWith("register ") || line.startsWith("abort "),
        ),
      ).toEqual([
        "register placeholder_sync",
        "abort placeholder_sync",
        "register placeholder_sync",
      ]);
      await fake.settle();
      expect(second.status).toBe("registered");
    });
  });

  describe("registry: Drain before abort", () => {
    it("aborts in a macrotask after the last in-flight execution settles", async () => {
      setup();
      const started = deferred();
      const finish = deferred<unknown>();
      const handle = registry.acquire(
        defineTool("placeholder_drain", {
          execute: () => {
            started.resolve();
            return finish.promise;
          },
        }),
      );
      await fake.settle();
      const call = fake.executeTool("placeholder_drain", { value: "v" });
      await started.promise;
      handle.release();
      await microtasks();
      await macrotask();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(fake.tools()).toHaveLength(1);
      finish.resolve({ done: true });
      await expect(call).resolves.toEqual({ done: true });
      await microtasks();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      await macrotask();
      expect(counts()).toEqual({ register: 1, abort: 1 });
      expect(fake.tools()).toEqual([]);
      await fake.settle();
    });

    it("still answers the caller of a self-releasing execute", async () => {
      setup();
      const handle = registry.acquire(
        defineTool("placeholder_self", {
          execute: () => {
            handle.release();
            return { released: true };
          },
        }),
      );
      await fake.settle();
      await expect(fake.executeTool("placeholder_self")).resolves.toEqual({
        released: true,
      });
      expect(fake.log).not.toContain(
        "caller-rejected placeholder_self UnknownError",
      );
      await fake.settle();
      expect(counts()).toEqual({ register: 1, abort: 1 });
    });

    it("keeps the registration when an equal holder re-acquires during the drain", async () => {
      setup();
      const finish = deferred<unknown>();
      const first = registry.acquire(
        defineTool("placeholder_redrain", { execute: () => finish.promise }),
      );
      await fake.settle();
      const call = fake.executeTool("placeholder_redrain");
      await microtasks();
      first.release();
      finish.resolve("ok");
      await expect(call).resolves.toBe("ok");
      const second = registry.acquire(
        defineTool("placeholder_redrain", { execute: () => "second" }),
      );
      await fake.settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(second.status).toBe("registered");
      await expect(fake.executeTool("placeholder_redrain")).resolves.toBe(
        "second",
      );
    });

    it("answers TOOL_RELEASED to a call arriving in the drain window without extending it", async () => {
      setup();
      const handle = registry.acquire(
        defineTool("placeholder_window", { execute: () => "live" }),
      );
      await fake.settle();
      const descriptor = fake.calls.register.find(
        (c) => c.name === "placeholder_window",
      )!.tool;
      handle.release();
      await expect(descriptor.execute({}, undefined)).resolves.toEqual({
        ok: false,
        error: {
          code: "TOOL_RELEASED",
          message: expect.stringContaining("placeholder_window"),
        },
      });
      await microtasks();
      expect(counts()).toEqual({ register: 1, abort: 1 });
      await fake.settle();
    });

    it("lets the caller resolve when dispose runs during a call", async () => {
      setup();
      const started = deferred();
      const finish = deferred<unknown>();
      registry.acquire(
        defineTool("placeholder_dispose_drain", {
          execute: () => {
            started.resolve();
            return finish.promise;
          },
        }),
      );
      await fake.settle();
      const call = fake.executeTool("placeholder_dispose_drain");
      await started.promise;
      registry.dispose();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      finish.resolve("landed");
      await expect(call).resolves.toBe("landed");
      await fake.settle();
      expect(counts()).toEqual({ register: 1, abort: 1 });
    });
  });

  describe("registry: Same-tick handoff between holders", () => {
    it("hands the registration over without a browser call", async () => {
      setup();
      const a = registry.acquire(
        defineTool("placeholder_handoff", { execute: () => "a" }),
        { owner: "PageA" },
      );
      await fake.settle();
      a.release();
      const b = registry.acquire(
        defineTool("placeholder_handoff", { execute: () => "b" }),
        { owner: "PageB" },
      );
      expect(b.status).toBe("registered");
      await fake.settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(fake.calls.toolchange.length).toBeLessThanOrEqual(1);
      await expect(fake.executeTool("placeholder_handoff")).resolves.toBe("b");
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe("registry: A second live holder waits in a queue", () => {
    it("reports the second holder blocked, warns naming both owners once, and registers it on release", async () => {
      setup();
      const a = registry.acquire(
        defineTool("placeholder_wait", { description: "a" }),
        { owner: "ComponentA" },
      );
      const b = registry.acquire(
        defineTool("placeholder_wait", { description: "b" }),
        { owner: "ComponentB" },
      );
      await fake.settle();
      expect(a.status).toBe("registered");
      expect(b.status).toBe("blocked");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain("ComponentA");
      expect(warn.mock.calls[0]![0]).toContain("ComponentB");
      expect(registry.claims("placeholder_wait").map((c) => c.owner)).toEqual([
        "ComponentA",
        "ComponentB",
      ]);
      expect(counts()).toEqual({ register: 1, abort: 0 });
      a.release();
      await fake.settle();
      expect(counts()).toEqual({ register: 2, abort: 1 });
      expect(b.status).toBe("registered");
      expect(fake.tools().map((t) => t.description)).toEqual(["b"]);
    });

    it("lets an equal-fingerprint waiter take over without a browser call", async () => {
      setup();
      const a = registry.acquire(
        defineTool("placeholder_share", { execute: () => "a" }),
      );
      const b = registry.acquire(
        defineTool("placeholder_share", { execute: () => "b" }),
      );
      await fake.settle();
      expect(b.status).toBe("blocked");
      a.release();
      expect(b.status).toBe("registered");
      await fake.settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      await expect(fake.executeTool("placeholder_share")).resolves.toBe("b");
    });

    it("never calls the browser for a waiter released while still queued", async () => {
      setup();
      const a = registry.acquire(
        defineTool("placeholder_queue_gone", { description: "a" }),
      );
      const b = registry.acquire(
        defineTool("placeholder_queue_gone", { description: "b" }),
      );
      const c = registry.acquire(
        defineTool("placeholder_queue_gone", { description: "c" }),
      );
      await fake.settle();
      b.release();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      a.release();
      await fake.settle();
      expect(c.status).toBe("registered");
      expect(fake.tools().map((t) => t.description)).toEqual(["c"]);
      expect(counts()).toEqual({ register: 2, abort: 1 });
    });
  });

  describe("registry: cancelOnUnmount aborts at once", () => {
    it("aborts the registration and the in-flight ctx.signal synchronously", async () => {
      setup();
      const started = deferred();
      const seen: AbortSignal[] = [];
      const handle = registry.acquire(
        defineTool("placeholder_cancel", {
          execute: (_args: unknown, ctx?: ExecuteContext) =>
            new Promise((resolve) => {
              seen.push(ctx!.signal);
              ctx!.signal.addEventListener("abort", () => resolve("aborted"), {
                once: true,
              });
              started.resolve();
            }),
        }),
        { cancelOnUnmount: true },
      );
      await fake.settle();
      const call = fake.executeTool("placeholder_cancel");
      await started.promise;
      handle.release();
      expect(counts()).toEqual({ register: 1, abort: 1 });
      expect(seen[0]!.aborted).toBe(true);
      if (CANCELS_PENDING.includes(preset)) {
        await expect(call).rejects.toMatchObject({ name: "UnknownError" });
      } else {
        await expect(call).resolves.toBe("aborted");
      }
      await fake.settle();
    });

    it("costs two registers and one abort under a StrictMode remount", async () => {
      setup();
      const first = registry.acquire(defineTool("placeholder_cancel_strict"), {
        cancelOnUnmount: true,
      });
      first.release();
      const second = registry.acquire(defineTool("placeholder_cancel_strict"), {
        cancelOnUnmount: true,
      });
      expect(counts()).toEqual({ register: 2, abort: 1 });
      await fake.settle();
      expect(second.status).toBe("registered");
    });
  });

  describe("registry: Every execution receives a signal", () => {
    it("passes an AbortSignal that is not aborted on every client", async () => {
      setup();
      let received: unknown;
      registry.acquire(
        defineTool("placeholder_signal", {
          execute: (_args: unknown, ctx?: ExecuteContext) => {
            received = ctx?.signal;
            return null;
          },
        }),
      );
      await fake.settle();
      await fake.executeTool("placeholder_signal");
      expect(received).toBeInstanceOf(AbortSignal);
      expect((received as AbortSignal).aborted).toBe(false);
    });
  });

  describe("client-adapters: Per-client execute context", () => {
    it("passes the client's signal on chrome153 and a never-aborting one elsewhere", async () => {
      setup();
      let received: AbortSignal | undefined;
      let activityId: string | undefined;
      registry.acquire(
        defineTool("placeholder_ctx", {
          execute: (_args: unknown, ctx?: ExecuteContext) => {
            received = ctx?.signal;
            activityId = (ctx as { activityId?: string } | undefined)
              ?.activityId;
            return null;
          },
        }),
      );
      await fake.settle();
      await fake.executeTool("placeholder_ctx");
      expect(received).toBeInstanceOf(AbortSignal);
      expect(received!.aborted).toBe(false);
      expect(activityId).toMatch(/^act_\d+$/);
      const clientSignals = fake.log.filter((line) =>
        line.startsWith("execute "),
      );
      expect(clientSignals).toHaveLength(1);
    });
  });

  describe("registry: Failures reach the agent as data", () => {
    it("maps thrown values to codes and passes results through", async () => {
      setup();
      registry.acquire(
        defineTool("placeholder_range", {
          execute: () => {
            throw new RangeError("out of range");
          },
        }),
      );
      registry.acquire(
        defineTool("placeholder_string", {
          execute: () => {
            throw "just a string";
          },
        }),
      );
      registry.acquire(
        defineTool("placeholder_plain", {
          execute: () => {
            throw new Error("placeholder failure");
          },
        }),
      );
      registry.acquire(
        defineTool("placeholder_named", {
          execute: () => {
            throw { name: "Custom", message: "custom failure" };
          },
        }),
      );
      await fake.settle();
      await expect(fake.executeTool("placeholder_range")).resolves.toEqual({
        ok: false,
        error: { code: "RangeError", message: "out of range" },
      });
      await expect(fake.executeTool("placeholder_string")).resolves.toEqual({
        ok: false,
        error: { code: "EXECUTE_FAILED", message: "just a string" },
      });
      await expect(fake.executeTool("placeholder_plain")).resolves.toEqual({
        ok: false,
        error: { code: "EXECUTE_FAILED", message: "placeholder failure" },
      });
      await expect(fake.executeTool("placeholder_named")).resolves.toEqual({
        ok: false,
        error: { code: "Custom", message: "custom failure" },
      });
      expect(
        fake.log.filter((line) => line.startsWith("execute-failed")),
      ).toEqual([]);
    });

    it("passes results through, mapping only undefined to null", async () => {
      setup();
      const values: [string, unknown, unknown][] = [
        ["undef", undefined, null],
        ["null", null, null],
        ["zero", 0, 0],
        ["empty", "", ""],
        ["false", false, false],
        ["array", [], []],
      ];
      for (const [label, produced] of values) {
        registry.acquire(
          defineTool(`placeholder_result_${label}`, {
            execute: () => produced,
          }),
        );
      }
      await fake.settle();
      for (const [label, , expected] of values) {
        await expect(
          fake.executeTool(`placeholder_result_${label}`),
        ).resolves.toEqual(expected);
      }
    });

    it("returns what onError maps and reports a throwing onError like the original failure", async () => {
      setup();
      registry.acquire(
        defineTool("placeholder_mapped", {
          execute: () => Promise.reject(new Error("x")),
        }),
        {
          onError: () => ({ ok: false, handled: true }),
        },
      );
      registry.acquire(
        defineTool("placeholder_mapper_throws", {
          execute: () => Promise.reject(new Error("x")),
        }),
        {
          onError: () => {
            throw new TypeError("mapper blew up");
          },
        },
      );
      await fake.settle();
      await expect(fake.executeTool("placeholder_mapped")).resolves.toEqual({
        ok: false,
        handled: true,
      });
      await expect(
        fake.executeTool("placeholder_mapper_throws"),
      ).resolves.toEqual({
        ok: false,
        error: { code: "TypeError", message: "mapper blew up" },
      });
    });
  });

  describe("registry: Input is validated before execute", () => {
    it("answers INVALID_INPUT with issues and never calls execute", async () => {
      setup();
      const execute = vi.fn(() => "ran");
      registry.acquire(
        defineTool("placeholder_required", {
          execute,
          inputSchema: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
            additionalProperties: false,
          },
        }),
      );
      registry.acquire(defineTool("placeholder_validate", { execute }));
      registry.acquire(defineTool("placeholder_unchecked", { execute }), {
        validateInput: false,
      });
      await fake.settle();
      const missing = (await fake.executeTool(
        "placeholder_required",
        {},
      )) as ToolFailure;
      expect(missing.ok).toBe(false);
      expect(missing.error.code).toBe("INVALID_INPUT");
      expect(missing.error.issues).toEqual([
        expect.objectContaining({ path: "/id", code: "required" }),
      ]);
      const wrongType = (await fake.executeTool("placeholder_validate", {
        value: 1,
      })) as ToolFailure;
      expect(wrongType.error.issues).toEqual([
        expect.objectContaining({ path: "/value", code: "type" }),
      ]);
      expect(execute).not.toHaveBeenCalled();
      await expect(
        fake.executeTool("placeholder_validate", { value: "ok" }),
      ).resolves.toBe("ran");
      await expect(
        fake.executeTool("placeholder_unchecked", { value: 1 }),
      ).resolves.toBe("ran");
    });
  });

  describe("registry: Update repoints or re-registers", () => {
    it("repoints execute for an equal fingerprint and re-registers for a different one", async () => {
      setup();
      const handle = registry.acquire(
        defineTool("placeholder_update", { execute: () => "v1" }),
      );
      await fake.settle();
      handle.update(defineTool("placeholder_update", { execute: () => "v2" }));
      await fake.settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      await expect(fake.executeTool("placeholder_update")).resolves.toBe("v2");
      handle.update(
        defineTool("placeholder_update", {
          description: "changed",
          execute: () => "v3",
        }),
      );
      expect(counts()).toEqual({ register: 2, abort: 1 });
      await fake.settle();
      expect(handle.status).toBe("registered");
      expect(fake.tools().map((t) => t.description)).toEqual(["changed"]);
      await expect(fake.executeTool("placeholder_update")).resolves.toBe("v3");
    });

    it("waits for a drain in progress before aborting and registering anew", async () => {
      setup();
      const finish = deferred<unknown>();
      const handle = registry.acquire(
        defineTool("placeholder_update_drain", {
          execute: () => finish.promise,
        }),
      );
      await fake.settle();
      const call = fake.executeTool("placeholder_update_drain");
      await microtasks();
      handle.update(
        defineTool("placeholder_update_drain", {
          description: "next",
          execute: () => "next",
        }),
      );
      expect(handle.status).toBe("pending");
      expect(counts()).toEqual({ register: 1, abort: 0 });
      finish.resolve("old");
      await expect(call).resolves.toBe("old");
      await fake.settle();
      expect(counts()).toEqual({ register: 2, abort: 1 });
      expect(handle.status).toBe("registered");
      await expect(fake.executeTool("placeholder_update_drain")).resolves.toBe(
        "next",
      );
    });

    it("does not re-issue registerTool for an unchanged descriptor on a refused holder", async () => {
      fake = createFakeModelContext({ preset, policy: "deny" });
      warn = vi.fn<(message: string) => void>();
      registry = createRegistry({
        modelContext: fake.modelContext,
        dev: true,
        warn,
      });
      const handle = registry.acquire(defineTool("placeholder_refused"));
      await fake.settle();
      expect(handle.status).toBe("blocked");
      const registers = fake.calls.register.length;
      handle.update(defineTool("placeholder_refused"));
      await fake.settle();
      expect(fake.calls.register).toHaveLength(registers);
      handle.update(
        defineTool("placeholder_refused", { description: "different" }),
      );
      await fake.settle();
      expect(fake.calls.register.length).toBe(registers + 1);
    });
  });

  describe("registry: Registration failures are reported, never thrown", () => {
    it("marks a NotAllowedError blocked and warns about Permissions-Policy", async () => {
      fake = createFakeModelContext({ preset, policy: "deny" });
      warn = vi.fn<(message: string) => void>();
      registry = createRegistry({
        modelContext: fake.modelContext,
        dev: true,
        warn,
      });
      const handle = registry.acquire(defineTool("placeholder_denied"));
      await fake.settle();
      expect(handle.status).toBe("blocked");
      expect((handle.error as DOMException).name).toBe("NotAllowedError");
      expect(
        warn.mock.calls.filter(([m]) => m.includes("Permissions-Policy")),
      ).toHaveLength(1);
      handle.release();
      const again = registry.acquire(defineTool("placeholder_denied"));
      await fake.settle();
      expect(again.status).toBe("blocked");
      expect(
        warn.mock.calls.filter(([m]) => m.includes("Permissions-Policy")),
      ).toHaveLength(1);
    });

    it("marks a collision with a tool registered outside the registry blocked and warns once", async () => {
      setup();
      await Promise.resolve(
        fake.modelContext.registerTool(defineTool("placeholder_foreign")),
      );
      const handle = registry.acquire(defineTool("placeholder_foreign"));
      await fake.settle();
      expect(handle.status).toBe("blocked");
      expect((handle.error as DOMException).name).toBe("InvalidStateError");
      expect(
        warn.mock.calls.filter(([m]) => m.includes("collided")),
      ).toHaveLength(1);
    });

    it("fails an invalid name or an empty description before calling the browser", async () => {
      setup();
      const bad = registry.acquire(defineTool("bad name"));
      const empty = registry.acquire(
        defineTool("placeholder_empty", { description: "" }),
      );
      expect(bad.status).toBe("error");
      expect(empty.status).toBe("error");
      expect(bad.error).toBeInstanceOf(TypeError);
      expect(counts()).toEqual({ register: 0, abort: 0 });
      bad.release();
      const retry = registry.acquire(defineTool("placeholder_after_error"));
      await fake.settle();
      expect(retry.status).toBe("registered");
    });

    it("keeps a holder pending while registerTool never settles", async () => {
      setup({ modelContext: { ...fakeContextWithHangingRegister() } });
      const handle = registry.acquire(defineTool("placeholder_hang"));
      await macrotask();
      expect(handle.status).toBe("pending");
      handle.release();
      expect(handle.status).toBe("released");
    });
  });

  describe("registry: Registration acknowledgement per client", () => {
    it("marks a synchronous return registered at once and a Promise on its ack", async () => {
      setup();
      const handle = registry.acquire(defineTool("placeholder_ack"));
      if (preset === "chrome150") {
        expect(handle.status).toBe("registered");
      } else {
        expect(handle.status).toBe("pending");
        await fake.settle();
        expect(handle.status).toBe("registered");
      }
    });

    it("swallows the AbortError of its own abort before the ack", async () => {
      setup();
      const handle = registry.acquire(defineTool("placeholder_own_abort"), {
        cancelOnUnmount: true,
      });
      handle.release();
      await fake.settle();
      expect(handle.status).toBe("released");
      expect(counts()).toEqual({ register: 1, abort: 1 });
      expect(warn.mock.calls.filter(([m]) => m.includes("AbortError"))).toEqual(
        [],
      );
    });
  });

  describe("registry: Dev lint warnings once per name and code", () => {
    it("emits an advisory issue once per tool name and code", async () => {
      setup();
      const def = defineTool("placeholder.get_thing", {
        annotations: undefined,
        inputSchema: { type: "object" },
      });
      const first = registry.acquire(def);
      first.release();
      registry.acquire(def);
      await fake.settle();
      const messages = warn.mock.calls.map(([message]) => message);
      expect(messages.filter((m) => m.includes("readOnlyHint"))).toHaveLength(
        1,
      );
      expect(
        messages.filter((m) => m.includes("additionalProperties")),
      ).toHaveLength(1);
      expect(messages.every((m) => m.startsWith("[model-context] "))).toBe(
        true,
      );
    });

    it("stays quiet when dev is off", async () => {
      const quiet = vi.fn<(message: string) => void>();
      fake = createFakeModelContext({ preset });
      registry = createRegistry({
        modelContext: fake.modelContext,
        dev: false,
        warn: quiet,
      });
      registry.acquire(
        defineTool("placeholder.get_quiet", { annotations: undefined }),
      );
      await fake.settle();
      expect(quiet).not.toHaveBeenCalled();
    });
  });

  describe("registry: Claims expose holders by source", () => {
    it("lists live holders oldest first and narrows by source", async () => {
      setup();
      registry.acquire(defineTool("placeholder_claim"), {
        owner: "App",
        source: "app",
      });
      const auto = registry.acquire(
        defineTool("placeholder_claim", { description: "auto" }),
        {
          owner: "Auto",
          source: "auto",
        },
      );
      await fake.settle();
      expect(
        registry
          .claims("placeholder_claim")
          .map((c) => [c.owner, c.source, c.status]),
      ).toEqual([
        ["App", "app", "registered"],
        ["Auto", "auto", "blocked"],
      ]);
      expect(registry.isClaimed("placeholder_claim")).toBe(true);
      expect(registry.isClaimed("placeholder_claim", "auto")).toBe(true);
      auto.release();
      expect(registry.isClaimed("placeholder_claim", "app")).toBe(true);
      expect(registry.isClaimed("placeholder_claim", "auto")).toBe(false);
      expect(registry.isClaimed("placeholder_none")).toBe(false);
      await fake.settle();
    });
  });

  describe("registry: Snapshot mirrors the live holders", () => {
    it("is frozen, stable between changes and sorted by name", async () => {
      setup();
      const a = registry.acquire(defineTool("placeholder_snap_b"), {
        owner: "B",
      });
      registry.acquire(defineTool("placeholder_snap_a"), {
        owner: "A",
        source: "auto",
      });
      await fake.settle();
      const first = registry.getSnapshot();
      const second = registry.getSnapshot();
      expect(first).toBe(second);
      expect(Object.isFrozen(first)).toBe(true);
      expect(first.map((e) => e.name)).toEqual([
        "placeholder_snap_a",
        "placeholder_snap_b",
      ]);
      expect(first[0]).toEqual({
        name: "placeholder_snap_a",
        status: "registered",
        description: "placeholder description for placeholder_snap_a",
        readOnly: true,
        enabled: true,
        owner: "A",
        source: "auto",
      });
      const notified = vi.fn();
      registry.subscribe(notified);
      a.release();
      expect(notified).toHaveBeenCalled();
      const third = registry.getSnapshot();
      expect(third).not.toBe(first);
      expect(third.map((e) => e.name)).toEqual(["placeholder_snap_a"]);
      await fake.settle();
      expect(fake.tools().map((t) => t.name)).toEqual(third.map((e) => e.name));
    });

    it("follows the enabled switch of a sticky holder, whose status never moves", async () => {
      setup();
      const def = defineTool("placeholder_snap_sticky", {
        execute: () => "live",
      });
      const handle = registry.acquire(def, { sticky: true });
      await fake.settle();
      const notified = vi.fn();
      registry.subscribe(notified);
      const before = registry.getSnapshot();
      expect(before[0]).toMatchObject({ status: "registered", enabled: true });

      handle.update(def, { enabled: false });
      await fake.settle();
      expect(notified).toHaveBeenCalledTimes(1);
      const off = registry.getSnapshot();
      expect(off).not.toBe(before);
      expect(off[0]).toMatchObject({ status: "registered", enabled: false });
      expect(await fake.executeTool("placeholder_snap_sticky")).toMatchObject({
        ok: false,
        error: { code: "SCOPE_INACTIVE" },
      });

      handle.update(def, { enabled: true });
      await fake.settle();
      expect(notified).toHaveBeenCalledTimes(2);
      expect(registry.getSnapshot()[0]).toMatchObject({
        status: "registered",
        enabled: true,
      });
      expect(await fake.executeTool("placeholder_snap_sticky")).toBe("live");
    });
  });

  describe("registry: Release is idempotent and stale handles are inert", () => {
    it("leaves a successor untouched when a stale handle is released or updated", async () => {
      setup();
      const a = registry.acquire(
        defineTool("placeholder_stale", { execute: () => "a" }),
      );
      await fake.settle();
      a.release();
      a.release();
      const b = registry.acquire(
        defineTool("placeholder_stale", { execute: () => "b" }),
      );
      await fake.settle();
      a.release();
      a.update(defineTool("placeholder_stale", { description: "hijack" }));
      await fake.settle();
      expect(b.status).toBe("registered");
      expect(counts()).toEqual({ register: 1, abort: 0 });
      await expect(fake.executeTool("placeholder_stale")).resolves.toBe("b");
    });
  });

  describe("registry: Dispose releases everything", () => {
    it("aborts every registration, clears the feed and hands out released handles", async () => {
      setup();
      registry.acquire(defineTool("placeholder_d1"));
      registry.acquire(defineTool("placeholder_d2"));
      registry.acquire(defineTool("placeholder_d3"));
      await fake.settle();
      await fake.executeTool("placeholder_d1");
      expect(registry.activity.getSnapshot()).toHaveLength(1);
      registry.dispose();
      await fake.settle();
      expect(fake.tools()).toEqual([]);
      expect(counts()).toEqual({ register: 3, abort: 3 });
      expect(registry.activity.getSnapshot()).toEqual([]);
      expect(registry.acquire(defineTool("placeholder_d4")).status).toBe(
        "released",
      );
    });
  });

  describe("registry: Disabled holders and sticky gating", () => {
    const stickyByDefault = preset === "chatgpt";

    it("defaults sticky to the client kind and gates execute while disabled", async () => {
      setup();
      const handle = registry.acquire(
        defineTool("placeholder_scope", { execute: () => "live" }),
        { enabled: false },
      );
      await fake.settle();
      if (stickyByDefault) {
        expect(handle.status).toBe("registered");
        expect(counts()).toEqual({ register: 1, abort: 0 });
        await expect(fake.executeTool("placeholder_scope")).resolves.toEqual({
          ok: false,
          error: {
            code: "SCOPE_INACTIVE",
            message: expect.stringContaining("placeholder_scope"),
          },
        });
      } else {
        expect(handle.status).toBe("disabled");
        expect(counts()).toEqual({ register: 0, abort: 0 });
      }
      handle.update(
        defineTool("placeholder_scope", { execute: () => "live" }),
        { enabled: true },
      );
      await fake.settle();
      expect(handle.status).toBe("registered");
      expect(counts()).toEqual({ register: 1, abort: 0 });
      await expect(fake.executeTool("placeholder_scope")).resolves.toBe("live");
      handle.update(
        defineTool("placeholder_scope", { execute: () => "live" }),
        { enabled: false },
      );
      await fake.settle();
      if (stickyByDefault) {
        expect(handle.status).toBe("registered");
        expect(counts()).toEqual({ register: 1, abort: 0 });
      } else {
        expect(handle.status).toBe("disabled");
        expect(counts()).toEqual({ register: 1, abort: 1 });
      }
    });

    it("honours an explicit sticky flag on every client", async () => {
      setup();
      const sticky = registry.acquire(defineTool("placeholder_sticky"), {
        enabled: false,
        sticky: true,
      });
      const plain = registry.acquire(defineTool("placeholder_plain"), {
        enabled: false,
        sticky: false,
      });
      await fake.settle();
      expect(sticky.status).toBe("registered");
      expect(plain.status).toBe("disabled");
      expect(fake.tools().map((t) => t.name)).toEqual(["placeholder_sticky"]);
      expect(registry.isClaimed("placeholder_plain")).toBe(true);
    });
  });

  describe("activity-feed: One entry per routed call", () => {
    const feed = () => registry.activity.getSnapshot();

    it("opens a running entry when a call starts and settles it with the result", async () => {
      setup();
      const started = deferred();
      const finish = deferred<unknown>();
      registry.acquire(
        defineTool("placeholder_feed", {
          execute: () => {
            started.resolve();
            return finish.promise;
          },
        }),
      );
      await fake.settle();
      const notified = vi.fn();
      const unsubscribe = registry.activity.subscribe(notified);
      expect(feed()).toEqual([]);
      const call = fake.executeTool("placeholder_feed", { value: "v" });
      await started.promise;
      expect(feed()).toHaveLength(1);
      expect(feed()[0]).toMatchObject({
        tool: "placeholder_feed",
        args: '{"value":"v"}',
        status: "running",
        invocationId: null,
        code: null,
        endedAt: null,
        touched: [],
        confirmation: null,
      });
      expect(feed()[0]!.id).toMatch(/^act_\d+$/);
      expect(registry.activity.getPresence()).toEqual({
        status: "working",
        tool: "placeholder_feed",
        inFlight: 1,
      });
      finish.resolve({ ok: true, echoed: "v" });
      await expect(call).resolves.toEqual({ ok: true, echoed: "v" });
      expect(feed()[0]).toMatchObject({
        status: "ok",
        code: null,
        message: null,
      });
      expect(typeof feed()[0]!.durationMs).toBe("number");
      expect(feed()[0]!.endedAt!).toBeGreaterThanOrEqual(feed()[0]!.startedAt);
      expect(registry.activity.getPresence()).toEqual({
        status: "idle",
        tool: null,
        inFlight: 0,
      });
      expect(notified).toHaveBeenCalledTimes(2);
      unsubscribe();
    });

    it("settles a validation rejection, a gated call and a call after release with the failure returned", async () => {
      setup();
      const execute = vi.fn(() => "ran");
      registry.acquire(defineTool("placeholder_feed_invalid", { execute }));
      registry.acquire(defineTool("placeholder_feed_off", { execute }), {
        enabled: false,
        sticky: true,
      });
      const released = registry.acquire(
        defineTool("placeholder_feed_gone", { execute }),
      );
      await fake.settle();
      await expect(
        fake.executeTool("placeholder_feed_invalid", { value: 1 }),
      ).resolves.toMatchObject({
        ok: false,
        error: { code: "INVALID_INPUT" },
      });
      await expect(
        fake.executeTool("placeholder_feed_off"),
      ).resolves.toMatchObject({
        ok: false,
        error: { code: "SCOPE_INACTIVE" },
      });
      // The descriptor the browser holds, called after its holder released (the drain window on Chrome 152).
      const descriptor = fake.calls.register.find(
        (c) => c.name === "placeholder_feed_gone",
      )!.tool;
      released.release();
      await expect(descriptor.execute({}, undefined)).resolves.toMatchObject({
        ok: false,
        error: { code: "TOOL_RELEASED" },
      });
      expect(execute).not.toHaveBeenCalled();
      expect(
        feed().map((entry) => [entry.tool, entry.status, entry.code]),
      ).toEqual([
        ["placeholder_feed_invalid", "error", "INVALID_INPUT"],
        ["placeholder_feed_off", "error", "SCOPE_INACTIVE"],
        ["placeholder_feed_gone", "error", "TOOL_RELEASED"],
      ]);
      expect(feed().every((entry) => entry.endedAt !== null)).toBe(true);
      await fake.settle();
    });

    it("hands execute a ctx.activityId addressing the running entry", async () => {
      setup();
      let seen: string | undefined;
      registry.acquire(
        defineTool("placeholder_feed_ctx", {
          execute: (_args: unknown, ctx?: ExecuteContext) => {
            seen = (ctx as { activityId?: string } | undefined)?.activityId;
            registry.activity.link(seen!, "inv_1");
            registry.activity.touched("inv_1", "placeholder_feed_ctx", [
              "a",
              "b",
              "a",
            ]);
            return "done";
          },
        }),
      );
      await fake.settle();
      await fake.executeTool("placeholder_feed_ctx");
      expect(seen).toBe(feed()[0]!.id);
      expect(feed()[0]).toMatchObject({
        invocationId: "inv_1",
        touched: ["a", "b"],
        status: "ok",
      });
    });

    it("keeps at most activity.maxEntries settled entries and cuts arguments at maxArgsChars", async () => {
      setup({ activity: { maxEntries: 2, maxArgsChars: 16 } });
      registry.acquire(defineTool("placeholder_feed_cap"));
      await fake.settle();
      await fake.executeTool("placeholder_feed_cap", { value: "1" });
      await fake.executeTool("placeholder_feed_cap", { value: "2" });
      await fake.executeTool("placeholder_feed_cap", { value: "3".repeat(40) });
      expect(feed().map((entry) => entry.args)).toEqual([
        '{"value":"2"}',
        '{"value":"33333…',
      ]);
    });
  });

  describe("activity-feed: Thrown errors close the entry", () => {
    const feed = () => registry.activity.getSnapshot();

    it("closes with the thrown error's name whether or not onError maps it", async () => {
      setup();
      registry.acquire(
        defineTool("placeholder_feed_throw", {
          execute: () => {
            throw new RangeError("boom");
          },
        }),
      );
      registry.acquire(
        defineTool("placeholder_feed_mapped", {
          execute: () => Promise.reject(new RangeError("boom")),
        }),
        { onError: () => ({ ok: true, recovered: true }) },
      );
      await fake.settle();
      await expect(fake.executeTool("placeholder_feed_throw")).resolves.toEqual(
        {
          ok: false,
          error: { code: "RangeError", message: "boom" },
        },
      );
      await expect(
        fake.executeTool("placeholder_feed_mapped"),
      ).resolves.toEqual({ ok: true, recovered: true });
      expect(
        feed().map((entry) => [
          entry.tool,
          entry.status,
          entry.code,
          entry.message,
        ]),
      ).toEqual([
        ["placeholder_feed_throw", "error", "RangeError", "boom"],
        ["placeholder_feed_mapped", "error", "RangeError", "boom"],
      ]);
    });
  });

  describe("change-budget: One change per macrotask", () => {
    it("counts one change for a batch of registrations and none for a remount or handoff", async () => {
      setup();
      for (let i = 0; i < 5; i += 1)
        registry.acquire(defineTool(`placeholder_batch_${i}`));
      await fake.settle();
      expect(registry.budget.changes).toBe(1);

      const a = registry.acquire(defineTool("placeholder_budget"));
      a.release();
      const b = registry.acquire(defineTool("placeholder_budget"));
      await fake.settle();
      b.release();
      registry.acquire(defineTool("placeholder_budget"));
      await fake.settle();
      expect(registry.budget.changes).toBe(2);
      expect(registry.budget.descriptorBytes).toBeGreaterThan(0);
      fake.observeTools();
      if (preset === "chatgpt") expect(fake.budget.changes).toBe(1);
    });
  });

  describe("change-budget: Warnings on the ChatGPT shim", () => {
    it("counts tool-set changes like the host and warns at the 6th and the 10th", async () => {
      setup();
      // The ChatGPT host counts a change only when an agent turn lists a
      // different tool set, so each step ends with one observation.
      const cycle = async (i: number) => {
        const handle = registry.acquire(defineTool(`placeholder_churn_${i}`));
        await fake.settle();
        fake.observeTools();
        handle.release();
        await fake.settle();
        fake.observeTools();
      };
      for (let i = 0; i < 3; i += 1) await cycle(i);
      expect(registry.budget.changes).toBe(6);
      if (preset === "chatgpt") {
        expect(fake.budget.changes).toBe(6);
        expect(
          warn.mock.calls.filter(([m]) => m.includes("6 tool-set changes")),
        ).toHaveLength(1);
        for (let i = 3; i < 5; i += 1) await cycle(i);
        expect(registry.budget.changes).toBe(10);
        expect(
          warn.mock.calls.filter(([m]) => m.includes("10 tool-set changes")),
        ).toHaveLength(1);
        expect(fake.budget.disabled).toBe(false);
        await cycle(5);
        expect(fake.budget.disabled).toBe(true);
        expect(
          warn.mock.calls.filter(([m]) => m.includes("tool-set changes")),
        ).toHaveLength(2);
      } else {
        expect(
          warn.mock.calls.filter(([m]) => m.includes("tool-set changes")),
        ).toHaveLength(0);
      }
    });

    it("warns when the descriptors exceed the ChatGPT byte limit", async () => {
      setup();
      registry.acquire(
        defineTool("placeholder_huge", { description: "x".repeat(70_000) }),
      );
      await fake.settle();
      const byteWarnings = warn.mock.calls.filter(([m]) => m.includes("bytes"));
      expect(byteWarnings).toHaveLength(preset === "chatgpt" ? 1 : 0);
    });
  });

  describe("change-budget: Sticky toggles spend nothing", () => {
    it("costs one change for a sticky holder and twelve for a non-sticky one", async () => {
      setup();
      const sticky = registry.acquire(defineTool("placeholder_toggle_sticky"), {
        sticky: true,
      });
      await fake.settle();
      for (let i = 0; i < 11; i += 1) {
        sticky.update(defineTool("placeholder_toggle_sticky"), {
          enabled: false,
        });
        await fake.settle();
        sticky.update(defineTool("placeholder_toggle_sticky"), {
          enabled: true,
        });
        await fake.settle();
      }
      expect(
        fake.calls.register.filter(
          (c) => c.name === "placeholder_toggle_sticky",
        ),
      ).toHaveLength(1);
      expect(registry.budget.changes).toBe(1);
      sticky.release();
      await fake.settle();

      const before = registry.budget.changes;
      const plain = registry.acquire(defineTool("placeholder_toggle_plain"), {
        sticky: false,
      });
      await fake.settle();
      fake.observeTools();
      for (let i = 0; i < 11; i += 1) {
        plain.update(defineTool("placeholder_toggle_plain"), {
          enabled: i % 2 === 1,
        });
        await fake.settle();
        fake.observeTools();
      }
      // One change for the registration plus one per toggle.
      expect(registry.budget.changes - before).toBe(12);
      expect(
        fake.calls.register.filter((c) => c.name === "placeholder_toggle_plain")
          .length,
      ).toBeGreaterThan(1);
      if (preset === "chatgpt") {
        expect(
          warn.mock.calls.filter(([m]) => m.includes("tool-set changes")),
        ).toHaveLength(2);
        expect(fake.budget.disabled).toBe(true);
      }
    });
  });

  describe("change-budget: A scope that empties from inside its own execution costs one change", () => {
    it("lands the joined aborts in one task", async () => {
      setup();
      const finish = deferred<unknown>();
      const a = registry.acquire(defineTool("placeholder_scope_a"));
      const b = registry.acquire(
        defineTool("placeholder_scope_b", { execute: () => finish.promise }),
      );
      await fake.settle();
      expect(registry.budget.changes).toBe(1);
      const call = fake.executeTool("placeholder_scope_b");
      await microtasks();
      // Both released while b still answers: a's abort joins b's drain instead of running in its microtask.
      a.release();
      b.release();
      await microtasks();
      await macrotask();
      expect(fake.tools().map((tool) => tool.name)).toEqual([
        "placeholder_scope_a",
        "placeholder_scope_b",
      ]);
      expect(registry.budget.changes).toBe(1);
      finish.resolve("done");
      await expect(call).resolves.toBe("done");
      await fake.settle();
      expect(fake.tools()).toEqual([]);
      expect(counts()).toEqual({ register: 2, abort: 2 });
      expect(registry.budget.changes).toBe(2);
      // The executeTool above was the first observation; the next agent turn sees the empty set.
      fake.observeTools();
      if (preset === "chatgpt") expect(fake.budget.changes).toBe(2);
    });

    it("keeps a joined sibling that is re-acquired before the drain ends", async () => {
      setup();
      const finish = deferred<unknown>();
      const a = registry.acquire(defineTool("placeholder_join_a"));
      const b = registry.acquire(
        defineTool("placeholder_join_b", { execute: () => finish.promise }),
      );
      await fake.settle();
      const call = fake.executeTool("placeholder_join_b");
      await microtasks();
      a.release();
      b.release();
      await microtasks();
      const again = registry.acquire(defineTool("placeholder_join_a"));
      expect(again.status).toBe("registered");
      finish.resolve("done");
      await expect(call).resolves.toBe("done");
      await fake.settle();
      expect(fake.tools().map((tool) => tool.name)).toEqual([
        "placeholder_join_a",
      ]);
      expect(counts()).toEqual({ register: 2, abort: 1 });
      expect(registry.budget.changes).toBe(2);
    });

    it("runs the joined aborts when the drain ends in a re-acquire", async () => {
      setup();
      const finish = deferred<unknown>();
      const a = registry.acquire(defineTool("placeholder_rejoin_a"));
      const b = registry.acquire(
        defineTool("placeholder_rejoin_b", { execute: () => finish.promise }),
      );
      await fake.settle();
      const call = fake.executeTool("placeholder_rejoin_b");
      await microtasks();
      a.release();
      b.release();
      await microtasks();
      await macrotask();
      expect(fake.tools()).toHaveLength(2);
      registry.acquire(
        defineTool("placeholder_rejoin_b", { execute: () => finish.promise }),
      );
      await fake.settle();
      expect(fake.tools().map((tool) => tool.name)).toEqual([
        "placeholder_rejoin_b",
      ]);
      finish.resolve("done");
      await expect(call).resolves.toBe("done");
      await fake.settle();
      expect(counts()).toEqual({ register: 2, abort: 1 });
      expect(registry.budget.changes).toBe(2);
    });

    it("runs the joined aborts on their own after 2 s when the drain never settles", async () => {
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
      });
      setup();
      const started = deferred();
      const finish = deferred<unknown>();
      const a = registry.acquire(defineTool("placeholder_stuck_a"));
      const b = registry.acquire(
        defineTool("placeholder_stuck_b", {
          execute: () => {
            started.resolve();
            return finish.promise;
          },
        }),
      );
      await vi.advanceTimersByTimeAsync(10);
      void fake.executeTool("placeholder_stuck_b");
      await vi.advanceTimersByTimeAsync(10);
      await started.promise;
      a.release();
      b.release();
      await microtasks();
      await vi.advanceTimersByTimeAsync(1500);
      expect(fake.tools()).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(600);
      expect(fake.tools().map((tool) => tool.name)).toEqual([
        "placeholder_stuck_b",
      ]);
      expect(counts()).toEqual({ register: 2, abort: 1 });
      finish.resolve("done");
      await vi.advanceTimersByTimeAsync(10);
    });
  });

  describe("change-budget: Budget is readable", () => {
    it("returns a copy carrying the exported constants", async () => {
      setup();
      registry.acquire(defineTool("placeholder_copy"));
      await fake.settle();
      const budget = registry.budget;
      expect(budget).toMatchObject({
        warnAt: 6,
        limit: 10,
        byteLimit: 65_536,
        changes: 1,
      });
      expect(CHANGE_BUDGET).toEqual({
        warnAt: 6,
        limit: 10,
        byteLimit: 65_536,
      });
      budget.changes = 999;
      expect(registry.budget.changes).toBe(1);
    });
  });
});

/** A context whose registerTool never settles, for the pending-ack case. */
function fakeContextWithHangingRegister(): ModelContextLike {
  return {
    registerTool: () => new Promise<void>(() => {}),
    getTools: () => [],
    executeTool: async () => null,
  };
}

describe("registry without a context", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("registry: Holders wait for a context", () => {
    it("parks holders as unsupported, polls, and registers them when the context appears", async () => {
      vi.useFakeTimers();
      let context: ModelContextLike | undefined;
      const registry = createRegistry({
        modelContext: () => context,
        dev: true,
        warn: () => {},
      });
      expect(registry.client).toBe("none");
      expect(registry.support.getSnapshot().status).toBe("unknown");
      const handle = registry.acquire(defineTool("placeholder_late"));
      expect(handle.status).toBe("unsupported");
      expect(registry.support.getServerSnapshot().status).toBe("unknown");
      vi.advanceTimersByTime(500 * 2);
      expect(handle.status).toBe("unsupported");
      const fake = createFakeModelContext({ preset: "chrome153" });
      context = fake.modelContext;
      vi.advanceTimersByTime(500);
      expect(registry.support.getSnapshot()).toEqual({
        status: "available",
        client: "chrome-native",
        supported: true,
      });
      expect(registry.client).toBe("chrome-native");
      expect(fake.calls.register.map((c) => c.name)).toEqual([
        "placeholder_late",
      ]);
      await vi.advanceTimersByTimeAsync(10);
      expect(handle.status).toBe("registered");
      expect(vi.getTimerCount()).toBe(0);
      registry.dispose();
      await vi.advanceTimersByTimeAsync(10);
    });

    it("stops the poll when the last parked holder leaves", () => {
      vi.useFakeTimers();
      const registry = createRegistry({
        modelContext: () => undefined,
        dev: true,
        warn: () => {},
      });
      const a = registry.acquire(defineTool("placeholder_parked_a"));
      const b = registry.acquire(defineTool("placeholder_parked_b"));
      expect(vi.getTimerCount()).toBe(1);
      a.release();
      expect(vi.getTimerCount()).toBe(1);
      b.release();
      expect(vi.getTimerCount()).toBe(0);
      registry.dispose();
    });

    it("does not register a parked holder that was disabled before the context arrived", async () => {
      vi.useFakeTimers();
      let context: ModelContextLike | undefined;
      const registry = createRegistry({
        modelContext: () => context,
        dev: true,
        warn: () => {},
      });
      const handle = registry.acquire(defineTool("placeholder_parked_off"));
      handle.update(defineTool("placeholder_parked_off"), { enabled: false });
      const fake = createFakeModelContext({ preset: "chrome152" });
      context = fake.modelContext;
      vi.advanceTimersByTime(500);
      expect(fake.calls.register).toEqual([]);
      handle.update(defineTool("placeholder_parked_off"), { enabled: true });
      await vi.advanceTimersByTimeAsync(10);
      expect(fake.calls.register.map((c) => c.name)).toEqual([
        "placeholder_parked_off",
      ]);
      expect(handle.status).toBe("registered");
      registry.dispose();
      await vi.advanceTimersByTimeAsync(10);
    });

    it("settles on unavailable after the poll is exhausted and keeps holders unsupported", () => {
      vi.useFakeTimers();
      const registry = createRegistry({
        modelContext: () => undefined,
        dev: true,
        warn: () => {},
      });
      const handle = registry.acquire(defineTool("placeholder_never"));
      vi.advanceTimersByTime(500 * 20);
      expect(registry.support.getSnapshot().status).toBe("unavailable");
      expect(handle.status).toBe("unsupported");
      expect(vi.getTimerCount()).toBe(0);
      registry.dispose();
    });
  });

  describe("client-adapters: Adapter option", () => {
    it("disables registration under adapter none even when a context exists", () => {
      const fake = createFakeModelContext({ preset: "chrome152" });
      const registry = createRegistry({
        modelContext: fake.modelContext,
        adapter: "none",
        dev: true,
        warn: () => {},
      });
      expect(registry.client).toBe("none");
      expect(registry.acquire(defineTool("placeholder_off")).status).toBe(
        "unsupported",
      );
      expect(fake.calls.register).toEqual([]);
      expect(registry.getModelContext()).toBeUndefined();
      registry.dispose();
    });

    it("reports a forced adapter kind and applies its defaults", async () => {
      const fake = createFakeModelContext({ preset: "chrome153" });
      const warn = vi.fn<(message: string) => void>();
      const registry = createRegistry({
        modelContext: fake.modelContext,
        adapter: "chatgpt-shim",
        dev: true,
        warn,
      });
      expect(registry.client).toBe("chatgpt-shim");
      const handle = registry.acquire(defineTool("placeholder_forced"), {
        enabled: false,
      });
      await fake.settle();
      expect(handle.status).toBe("registered");
      registry.dispose();
      await fake.settle();
    });

    it("finds an installed document.modelContext by default", async () => {
      const fake = createFakeModelContext({ preset: "chrome152" });
      fake.install();
      const registry = createRegistry({ dev: true, warn: () => {} });
      const handle = registry.acquire(defineTool("placeholder_doc"));
      await fake.settle();
      expect(handle.status).toBe("registered");
      expect(registry.getModelContext()).toBe(fake.modelContext);
      registry.dispose();
      await fake.settle();
      fake.uninstall();
    });
  });

  describe("client-adapters: ChatGPT shim facts the registry applies", () => {
    it("defaults holders to sticky and answers SCOPE_INACTIVE while disabled", async () => {
      const fake = createFakeModelContext({ preset: "chatgpt" });
      const registry = createRegistry({
        modelContext: fake.modelContext,
        dev: true,
        warn: () => {},
      });
      const handle = registry.acquire(
        defineTool("placeholder_shim_sticky", { execute: () => "live" }),
      );
      await fake.settle();
      handle.update(
        defineTool("placeholder_shim_sticky", { execute: () => "live" }),
        { enabled: false },
      );
      await fake.settle();
      expect(handle.status).toBe("registered");
      expect(fake.tools().map((t) => t.name)).toEqual([
        "placeholder_shim_sticky",
      ]);
      await expect(
        fake.executeTool("placeholder_shim_sticky"),
      ).resolves.toMatchObject({
        ok: false,
        error: { code: "SCOPE_INACTIVE" },
      });
      registry.dispose();
      await fake.settle();
    });

    it("does not budget the Chrome presets", async () => {
      const fake = createFakeModelContext({ preset: "chrome152" });
      const warn = vi.fn<(message: string) => void>();
      const registry = createRegistry({
        modelContext: fake.modelContext,
        dev: true,
        warn,
      });
      for (let i = 0; i < 11; i += 1) {
        const handle = registry.acquire(
          defineTool(`placeholder_chrome_churn_${i}`),
        );
        await fake.settle();
        handle.release();
        await fake.settle();
      }
      expect(registry.budget.changes).toBeGreaterThan(10);
      expect(
        warn.mock.calls.filter(([m]) => m.includes("tool-set changes")),
      ).toEqual([]);
      registry.dispose();
      await fake.settle();
    });
  });
});
