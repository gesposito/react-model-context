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
      expect(fake.log.filter((line) => line.startsWith("execute-failed"))).toEqual([]);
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
        registry.acquire(defineTool(`placeholder_result_${label}`, { execute: () => produced }));
      }
      await fake.settle();
      for (const [label, , expected] of values) {
        await expect(fake.executeTool(`placeholder_result_${label}`)).resolves.toEqual(expected);
      }
    });

    it("returns what onError maps and reports a throwing onError like the original failure", async () => {
      setup();
      registry.acquire(defineTool("placeholder_mapped", { execute: () => Promise.reject(new Error("x")) }), {
        onError: () => ({ ok: false, handled: true }),
      });
      registry.acquire(defineTool("placeholder_mapper_throws", { execute: () => Promise.reject(new Error("x")) }), {
        onError: () => {
          throw new TypeError("mapper blew up");
        },
      });
      await fake.settle();
      await expect(fake.executeTool("placeholder_mapped")).resolves.toEqual({ ok: false, handled: true });
      await expect(fake.executeTool("placeholder_mapper_throws")).resolves.toEqual({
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
      registry.acquire(defineTool("placeholder_unchecked", { execute }), { validateInput: false });
      await fake.settle();
      const missing = (await fake.executeTool("placeholder_required", {})) as ToolFailure;
      expect(missing.ok).toBe(false);
      expect(missing.error.code).toBe("INVALID_INPUT");
      expect(missing.error.issues).toEqual([expect.objectContaining({ path: "/id", code: "required" })]);
      const wrongType = (await fake.executeTool("placeholder_validate", { value: 1 })) as ToolFailure;
      expect(wrongType.error.issues).toEqual([expect.objectContaining({ path: "/value", code: "type" })]);
      expect(execute).not.toHaveBeenCalled();
      await expect(fake.executeTool("placeholder_validate", { value: "ok" })).resolves.toBe("ran");
      await expect(fake.executeTool("placeholder_unchecked", { value: 1 })).resolves.toBe("ran");
    });
  });

  describe("registry: Update repoints or re-registers", () => {
    it("repoints execute for an equal fingerprint and re-registers for a different one", async () => {
      setup();
      const handle = registry.acquire(defineTool("placeholder_update", { execute: () => "v1" }));
      await fake.settle();
      handle.update(defineTool("placeholder_update", { execute: () => "v2" }));
      await fake.settle();
      expect(counts()).toEqual({ register: 1, abort: 0 });
      await expect(fake.executeTool("placeholder_update")).resolves.toBe("v2");
      handle.update(defineTool("placeholder_update", { description: "changed", execute: () => "v3" }));
      expect(counts()).toEqual({ register: 2, abort: 1 });
      await fake.settle();
      expect(handle.status).toBe("registered");
      expect(fake.tools().map((t) => t.description)).toEqual(["changed"]);
      await expect(fake.executeTool("placeholder_update")).resolves.toBe("v3");
    });

    it("waits for a drain in progress before aborting and registering anew", async () => {
      setup();
      const finish = deferred<unknown>();
      const handle = registry.acquire(defineTool("placeholder_update_drain", { execute: () => finish.promise }));
      await fake.settle();
      const call = fake.executeTool("placeholder_update_drain");
      await microtasks();
      handle.update(defineTool("placeholder_update_drain", { description: "next", execute: () => "next" }));
      expect(handle.status).toBe("pending");
      expect(counts()).toEqual({ register: 1, abort: 0 });
      finish.resolve("old");
      await expect(call).resolves.toBe("old");
      await fake.settle();
      expect(counts()).toEqual({ register: 2, abort: 1 });
      expect(handle.status).toBe("registered");
      await expect(fake.executeTool("placeholder_update_drain")).resolves.toBe("next");
    });

    it("does not re-issue registerTool for an unchanged descriptor on a refused holder", async () => {
      fake = createFakeModelContext({ preset, policy: "deny" });
      warn = vi.fn<(message: string) => void>();
      registry = createRegistry({ modelContext: fake.modelContext, dev: true, warn });
      const handle = registry.acquire(defineTool("placeholder_refused"));
      await fake.settle();
      expect(handle.status).toBe("blocked");
      const registers = fake.calls.register.length;
      handle.update(defineTool("placeholder_refused"));
      await fake.settle();
      expect(fake.calls.register).toHaveLength(registers);
      handle.update(defineTool("placeholder_refused", { description: "different" }));
      await fake.settle();
      expect(fake.calls.register.length).toBe(registers + 1);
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
      expect(registry.activity.getPresence()).toEqual({ status: "working", tool: "placeholder_feed", inFlight: 1 });
      finish.resolve({ ok: true, echoed: "v" });
      await expect(call).resolves.toEqual({ ok: true, echoed: "v" });
      expect(feed()[0]).toMatchObject({ status: "ok", code: null, message: null });
      expect(typeof feed()[0]!.durationMs).toBe("number");
      expect(feed()[0]!.endedAt!).toBeGreaterThanOrEqual(feed()[0]!.startedAt);
      expect(registry.activity.getPresence()).toEqual({ status: "idle", tool: null, inFlight: 0 });
      expect(notified).toHaveBeenCalledTimes(2);
      unsubscribe();
    });

    it("settles a validation rejection, a gated call and a call after release with the failure returned", async () => {
      setup();
      const execute = vi.fn(() => "ran");
      registry.acquire(defineTool("placeholder_feed_invalid", { execute }));
      registry.acquire(defineTool("placeholder_feed_off", { execute }), { enabled: false, sticky: true });
      const released = registry.acquire(defineTool("placeholder_feed_gone", { execute }));
      await fake.settle();
      await expect(fake.executeTool("placeholder_feed_invalid", { value: 1 })).resolves.toMatchObject({
        ok: false,
        error: { code: "INVALID_INPUT" },
      });
      await expect(fake.executeTool("placeholder_feed_off")).resolves.toMatchObject({
        ok: false,
        error: { code: "SCOPE_INACTIVE" },
      });
      // The descriptor the browser holds, called after its holder released (the drain window on Chrome 152).
      const descriptor = fake.calls.register.find((c) => c.name === "placeholder_feed_gone")!.tool;
      released.release();
      await expect(descriptor.execute({}, undefined)).resolves.toMatchObject({
        ok: false,
        error: { code: "TOOL_RELEASED" },
      });
      expect(execute).not.toHaveBeenCalled();
      expect(feed().map((entry) => [entry.tool, entry.status, entry.code])).toEqual([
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
            registry.activity.touched("inv_1", "placeholder_feed_ctx", ["a", "b", "a"]);
            return "done";
          },
        }),
      );
      await fake.settle();
      await fake.executeTool("placeholder_feed_ctx");
      expect(seen).toBe(feed()[0]!.id);
      expect(feed()[0]).toMatchObject({ invocationId: "inv_1", touched: ["a", "b"], status: "ok" });
    });

    it("keeps at most activity.maxEntries settled entries and cuts arguments at maxArgsChars", async () => {
      setup({ activity: { maxEntries: 2, maxArgsChars: 16 } });
      registry.acquire(defineTool("placeholder_feed_cap"));
      await fake.settle();
      await fake.executeTool("placeholder_feed_cap", { value: "1" });
      await fake.executeTool("placeholder_feed_cap", { value: "2" });
      await fake.executeTool("placeholder_feed_cap", { value: "3".repeat(40) });
      expect(feed().map((entry) => entry.args)).toEqual(['{"value":"2"}', '{"value":"33333…']);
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
        defineTool("placeholder_feed_mapped", { execute: () => Promise.reject(new RangeError("boom")) }),
        { onError: () => ({ ok: true, recovered: true }) },
      );
      await fake.settle();
      await expect(fake.executeTool("placeholder_feed_throw")).resolves.toEqual({
        ok: false,
        error: { code: "RangeError", message: "boom" },
      });
      await expect(fake.executeTool("placeholder_feed_mapped")).resolves.toEqual({ ok: true, recovered: true });
      expect(feed().map((entry) => [entry.tool, entry.status, entry.code, entry.message])).toEqual([
        ["placeholder_feed_throw", "error", "RangeError", "boom"],
        ["placeholder_feed_mapped", "error", "RangeError", "boom"],
      ]);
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
