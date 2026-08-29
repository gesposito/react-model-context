import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANGE_BUDGET, createRegistry, type Registry, type ToolFailure } from "../src/registry";
import { createFakeModelContext, FAKE_PRESETS, type FakeModelContext, type FakePreset } from "../src/testing";
import type { ExecuteContext, ModelContextLike, ToolDefinition } from "../src/types";

const microtasks = async (count = 4): Promise<void> => {
  for (let i = 0; i < count; i += 1) await Promise.resolve();
};
const macrotask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function defineTool(name: string, overrides: Partial<ToolDefinition<any>> = {}): ToolDefinition<any> {
  return {
    name,
    description: `placeholder description for ${name}`,
    inputSchema: { type: "object", properties: { value: { type: "string" } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
    execute: (args: unknown) => ({ echoed: args }),
    ...overrides,
  };
}

/** Chrome <= 152 rejects a page-side caller whose tool unregisters before the result is committed. */
const CANCELS_PENDING: FakePreset[] = ["chrome150", "chrome152"];

describe.each(FAKE_PRESETS)("registry [%s]", (preset) => {
  let fake: FakeModelContext;
  let registry: Registry;
  let warn: ReturnType<typeof vi.fn<(message: string) => void>>;

  const setup = (options: Parameters<typeof createRegistry>[0] = {}) => {
    fake = createFakeModelContext({ preset });
    warn = vi.fn<(message: string) => void>();
    registry = createRegistry({ modelContext: fake.modelContext, dev: true, warn, ...options });
    return registry;
  };

  const counts = () => ({ register: fake.calls.register.length, abort: fake.calls.abort.length });

  afterEach(() => {
    registry?.dispose();
    fake?.uninstall();
    vi.useRealTimers();
  });

  describe("registry: Acquire registers a closed descriptor and routes calls", () => {
    it("registers an object schema with additionalProperties: false and hands execute the parsed args", async () => {
      setup();
      expect(registry.client).toBe(preset === "chatgpt" ? "chatgpt-shim" : "chrome-native");
      const handle = registry.acquire(
        defineTool("placeholder_a", { inputSchema: { type: "object", properties: { value: { type: "string" } } } }),
      );
      expect(handle.status).toBe(preset === "chrome150" ? "registered" : "pending");
      await fake.settle();
      expect(handle.status).toBe("registered");
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(fake.tools().map((t) => t.name)).toEqual(["placeholder_a"]);
      expect(JSON.parse(fake.tools()[0]!.inputSchema as string)).toEqual({
        type: "object",
        properties: { value: { type: "string" } },
        additionalProperties: false,
      });
      expect(fake.calls.register[0]!.options?.signal).toBeInstanceOf(AbortSignal);
      await expect(fake.executeTool("placeholder_a", { value: "x" })).resolves.toEqual({ echoed: { value: "x" } });
    });
  });

  describe("registry: Same-tick re-acquire costs no browser call", () => {
    it("costs one register and no abort for a remount with an equal fingerprint", async () => {
      setup();
      const first = registry.acquire(defineTool("placeholder_strict", { execute: () => "first" }));
      first.release();
      const second = registry.acquire(defineTool("placeholder_strict", { execute: () => "second" }));
      expect(first.status).toBe("released");
      await fake.settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(second.status).toBe("registered");
      expect(fake.tools().map((t) => t.name)).toEqual(["placeholder_strict"]);
      await expect(fake.executeTool("placeholder_strict")).resolves.toBe("second");
      expect(registry.claims("placeholder_strict")).toHaveLength(1);
    });

    it("aborts and registers anew in the same tick for a different fingerprint", async () => {
      setup();
      const first = registry.acquire(defineTool("placeholder_fp", { description: "one" }));
      first.release();
      const second = registry.acquire(defineTool("placeholder_fp", { description: "two" }));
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
      expect(fake.log.filter((line) => line.startsWith("register ") || line.startsWith("abort "))).toEqual([
        "register placeholder_sync",
        "abort placeholder_sync",
        "register placeholder_sync",
      ]);
      await fake.settle();
      expect(second.status).toBe("registered");
    });
  });

  describe("registry: Same-tick handoff between holders", () => {
    it("hands the registration over without a browser call", async () => {
      setup();
      const a = registry.acquire(defineTool("placeholder_handoff", { execute: () => "a" }), { owner: "PageA" });
      await fake.settle();
      a.release();
      const b = registry.acquire(defineTool("placeholder_handoff", { execute: () => "b" }), { owner: "PageB" });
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
      const a = registry.acquire(defineTool("placeholder_wait", { description: "a" }), { owner: "ComponentA" });
      const b = registry.acquire(defineTool("placeholder_wait", { description: "b" }), { owner: "ComponentB" });
      await fake.settle();
      expect(a.status).toBe("registered");
      expect(b.status).toBe("blocked");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain("ComponentA");
      expect(warn.mock.calls[0]![0]).toContain("ComponentB");
      expect(registry.claims("placeholder_wait").map((c) => c.owner)).toEqual(["ComponentA", "ComponentB"]);
      expect(counts()).toEqual({ register: 1, abort: 0 });
      a.release();
      await fake.settle();
      expect(counts()).toEqual({ register: 2, abort: 1 });
      expect(b.status).toBe("registered");
      expect(fake.tools().map((t) => t.description)).toEqual(["b"]);
    });

    it("lets an equal-fingerprint waiter take over without a browser call", async () => {
      setup();
      const a = registry.acquire(defineTool("placeholder_share", { execute: () => "a" }));
      const b = registry.acquire(defineTool("placeholder_share", { execute: () => "b" }));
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
      const a = registry.acquire(defineTool("placeholder_queue_gone", { description: "a" }));
      const b = registry.acquire(defineTool("placeholder_queue_gone", { description: "b" }));
      const c = registry.acquire(defineTool("placeholder_queue_gone", { description: "c" }));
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
              ctx!.signal.addEventListener("abort", () => resolve("aborted"), { once: true });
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
      const first = registry.acquire(defineTool("placeholder_cancel_strict"), { cancelOnUnmount: true });
      first.release();
      const second = registry.acquire(defineTool("placeholder_cancel_strict"), { cancelOnUnmount: true });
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
            activityId = (ctx as { activityId?: string } | undefined)?.activityId;
            return null;
          },
        }),
      );
      await fake.settle();
      await fake.executeTool("placeholder_ctx");
      expect(received).toBeInstanceOf(AbortSignal);
      expect(received!.aborted).toBe(false);
      expect(activityId).toMatch(/^act_\d+$/);
      const clientSignals = fake.log.filter((line) => line.startsWith("execute "));
      expect(clientSignals).toHaveLength(1);
    });
  });

  describe("registry: Registration failures are reported, never thrown", () => {
    it("marks a NotAllowedError blocked and warns about Permissions-Policy", async () => {
      fake = createFakeModelContext({ preset, policy: "deny" });
      warn = vi.fn<(message: string) => void>();
      registry = createRegistry({ modelContext: fake.modelContext, dev: true, warn });
      const handle = registry.acquire(defineTool("placeholder_denied"));
      await fake.settle();
      expect(handle.status).toBe("blocked");
      expect((handle.error as DOMException).name).toBe("NotAllowedError");
      expect(warn.mock.calls.filter(([m]) => m.includes("Permissions-Policy"))).toHaveLength(1);
      handle.release();
      const again = registry.acquire(defineTool("placeholder_denied"));
      await fake.settle();
      expect(again.status).toBe("blocked");
      expect(warn.mock.calls.filter(([m]) => m.includes("Permissions-Policy"))).toHaveLength(1);
    });

    it("marks a collision with a tool registered outside the registry blocked and warns once", async () => {
      setup();
      await Promise.resolve(fake.modelContext.registerTool(defineTool("placeholder_foreign")));
      const handle = registry.acquire(defineTool("placeholder_foreign"));
      await fake.settle();
      expect(handle.status).toBe("blocked");
      expect((handle.error as DOMException).name).toBe("InvalidStateError");
      expect(warn.mock.calls.filter(([m]) => m.includes("collided"))).toHaveLength(1);
    });

    it("fails an invalid name or an empty description before calling the browser", async () => {
      setup();
      const bad = registry.acquire(defineTool("bad name"));
      const empty = registry.acquire(defineTool("placeholder_empty", { description: "" }));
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
      const handle = registry.acquire(defineTool("placeholder_own_abort"), { cancelOnUnmount: true });
      handle.release();
      await fake.settle();
      expect(handle.status).toBe("released");
      expect(counts()).toEqual({ register: 1, abort: 1 });
      expect(warn.mock.calls.filter(([m]) => m.includes("AbortError"))).toEqual([]);
    });
  });

  describe("registry: Dev lint warnings once per name and code", () => {
    it("emits an advisory issue once per tool name and code", async () => {
      setup();
      const def = defineTool("placeholder.get_thing", { annotations: undefined, inputSchema: { type: "object" } });
      const first = registry.acquire(def);
      first.release();
      registry.acquire(def);
      await fake.settle();
      const messages = warn.mock.calls.map(([message]) => message);
      expect(messages.filter((m) => m.includes("readOnlyHint"))).toHaveLength(1);
      expect(messages.filter((m) => m.includes("additionalProperties"))).toHaveLength(1);
      expect(messages.every((m) => m.startsWith("[model-context] "))).toBe(true);
    });

    it("stays quiet when dev is off", async () => {
      const quiet = vi.fn<(message: string) => void>();
      fake = createFakeModelContext({ preset });
      registry = createRegistry({ modelContext: fake.modelContext, dev: false, warn: quiet });
      registry.acquire(defineTool("placeholder.get_quiet", { annotations: undefined }));
      await fake.settle();
      expect(quiet).not.toHaveBeenCalled();
    });
  });

  describe("registry: Release is idempotent and stale handles are inert", () => {
    it("leaves a successor untouched when a stale handle is released or updated", async () => {
      setup();
      const a = registry.acquire(defineTool("placeholder_stale", { execute: () => "a" }));
      await fake.settle();
      a.release();
      a.release();
      const b = registry.acquire(defineTool("placeholder_stale", { execute: () => "b" }));
      await fake.settle();
      a.release();
      a.update(defineTool("placeholder_stale", { description: "hijack" }));
      await fake.settle();
      expect(b.status).toBe("registered");
      expect(counts()).toEqual({ register: 1, abort: 0 });
      await expect(fake.executeTool("placeholder_stale")).resolves.toBe("b");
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
