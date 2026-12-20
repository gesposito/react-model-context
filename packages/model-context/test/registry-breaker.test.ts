// Adversarial interleavings for src/registry.ts: every lifecycle rule of the
// `registry` and `change-budget` specs is attacked with an ordering the main
// suite does not cover. Cases first found failing here are kept with a comment
// naming the registry code path that guarantees them.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRegistry,
  type Registry,
  type ToolHandle,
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
  RegisteredToolLike,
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

/** An execute that reports when it starts and settles when told to. */
function slowExecute() {
  const started = deferred();
  const finish = deferred<unknown>();
  const execute = () => {
    started.resolve();
    return finish.promise;
  };
  return { started, finish, execute };
}

/**
 * Calls `executeTool` on the context object the way a page-side caller does,
 * synchronously: the helper on the fake awaits `getTools()` first, which lets
 * the host acknowledge the registration before the call lands.
 */
const rawExecute = (
  fake: FakeModelContext,
  name: string,
  args: Record<string, unknown> = {},
): Promise<string | null> => {
  const tool: RegisteredToolLike = { name, description: "" };
  return fake.preset === "chatgpt"
    ? fake.modelContext.executeTool(tool, args)
    : fake.modelContext.executeTool(tool, JSON.stringify(args));
};

const parsed = (raw: string | null): unknown =>
  raw === null ? null : JSON.parse(raw);

/** Chrome <= 152 rejects a page-side caller whose tool unregisters before the result is committed. */
const CANCELS_PENDING: FakePreset[] = ["chrome150", "chrome152", "polyfill"];

describe.each(FAKE_PRESETS)("registry breaker [%s]", (preset) => {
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

  // ---- drain vs re-acquire --------------------------------------------------

  it("registry: Drain before abort — a different-fingerprint re-acquire before the drain registers after the abort", async () => {
    setup();
    const slow = slowExecute();
    const first = registry.acquire(
      defineTool("placeholder_redrain_fp", {
        description: "one",
        execute: slow.execute,
      }),
    );
    await fake.settle();
    const call = fake.executeTool("placeholder_redrain_fp", { value: "v" });
    await slow.started.promise;
    first.release();
    const second = registry.acquire(
      defineTool("placeholder_redrain_fp", {
        description: "two",
        execute: () => "two",
      }),
    );
    expect(second.status).toBe("pending");
    await microtasks();
    await macrotask();
    // The drain holds the old registration while the call is in flight.
    expect(counts()).toEqual({ register: 1, abort: 0 });
    expect(fake.tools().map((t) => t.description)).toEqual(["one"]);
    slow.finish.resolve({ done: true });
    await expect(call).resolves.toEqual({ done: true });
    await microtasks();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    await macrotask();
    expect(counts()).toEqual({ register: 2, abort: 1 });
    await fake.settle();
    expect(second.status).toBe("registered");
    expect(fake.tools().map((t) => t.description)).toEqual(["two"]);
    await expect(fake.executeTool("placeholder_redrain_fp")).resolves.toBe(
      "two",
    );
    expect(fake.log).not.toContain(
      "caller-rejected placeholder_redrain_fp UnknownError",
    );
    expect(registry.budget.changes).toBe(2);
    if (preset === "chatgpt") expect(fake.budget.changes).toBe(2);
  });

  it("registry: Drain before abort — a different-fingerprint re-acquire released before the drain fires leaves nothing registered", async () => {
    setup();
    const slow = slowExecute();
    const first = registry.acquire(
      defineTool("placeholder_redrain_gone", {
        description: "one",
        execute: slow.execute,
      }),
    );
    await fake.settle();
    const call = fake.executeTool("placeholder_redrain_gone");
    await slow.started.promise;
    first.release();
    const second = registry.acquire(
      defineTool("placeholder_redrain_gone", { description: "two" }),
    );
    second.release();
    expect(second.status).toBe("released");
    slow.finish.resolve("x");
    await expect(call).resolves.toBe("x");
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(fake.tools()).toEqual([]);
    expect(registry.claims("placeholder_redrain_gone")).toEqual([]);
    expect(registry.getSnapshot()).toEqual([]);
  });

  it("registry: Drain before abort — a same-fingerprint re-acquire during an in-flight call takes the registration over", async () => {
    setup();
    const slow = slowExecute();
    const first = registry.acquire(
      defineTool("placeholder_strict_flight", { execute: slow.execute }),
    );
    await fake.settle();
    const call = fake.executeTool("placeholder_strict_flight");
    await slow.started.promise;
    first.release();
    const second = registry.acquire(
      defineTool("placeholder_strict_flight", { execute: () => "second" }),
    );
    expect(second.status).toBe("registered");
    slow.finish.resolve("first");
    await expect(call).resolves.toBe("first");
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    expect(fake.tools()).toHaveLength(1);
    await expect(fake.executeTool("placeholder_strict_flight")).resolves.toBe(
      "second",
    );
    expect(registry.budget.changes).toBe(1);
  });

  it("registry: Drain before abort — a call arriving in the drain window answers TOOL_RELEASED and does not extend the drain", async () => {
    setup();
    const slow = slowExecute();
    const handle = registry.acquire(
      defineTool("placeholder_drain_window", { execute: slow.execute }),
    );
    await fake.settle();
    const first = fake.executeTool("placeholder_drain_window");
    await slow.started.promise;
    handle.release();
    await expect(fake.executeTool("placeholder_drain_window")).resolves.toEqual(
      {
        ok: false,
        error: {
          code: "TOOL_RELEASED",
          message: expect.stringContaining("placeholder_drain_window"),
        },
      },
    );
    await macrotask();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    slow.finish.resolve("first");
    await expect(first).resolves.toBe("first");
    await microtasks();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    await macrotask();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(fake.tools()).toEqual([]);
  });

  it("registry: Drain before abort — a self-releasing execute that re-acquires a different fingerprint still answers, then swaps the descriptor", async () => {
    setup();
    let next: ToolHandle | undefined;
    const handle = registry.acquire(
      defineTool("placeholder_self_swap", {
        description: "one",
        execute: () => {
          handle.release();
          next = registry.acquire(
            defineTool("placeholder_self_swap", {
              description: "two",
              execute: () => "two",
            }),
          );
          return "one";
        },
      }),
    );
    await fake.settle();
    await expect(fake.executeTool("placeholder_self_swap")).resolves.toBe(
      "one",
    );
    expect(next?.status).toBe("pending");
    expect(fake.log).not.toContain(
      "caller-rejected placeholder_self_swap UnknownError",
    );
    await fake.settle();
    expect(counts()).toEqual({ register: 2, abort: 1 });
    expect(next?.status).toBe("registered");
    expect(fake.tools().map((t) => t.description)).toEqual(["two"]);
    await expect(fake.executeTool("placeholder_self_swap")).resolves.toBe(
      "two",
    );
  });

  it("registry: Drain before abort — deferRelease: false still drains an in-flight call before aborting", async () => {
    setup({ deferRelease: false });
    const slow = slowExecute();
    const handle = registry.acquire(
      defineTool("placeholder_sync_drain", { execute: slow.execute }),
    );
    await fake.settle();
    const call = fake.executeTool("placeholder_sync_drain");
    await slow.started.promise;
    handle.release();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    slow.finish.resolve("done");
    await expect(call).resolves.toBe("done");
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(fake.log).not.toContain(
      "caller-rejected placeholder_sync_drain UnknownError",
    );
  });

  it("registry: Drain before abort — dispose() during a drain lets the caller resolve and aborts afterwards", async () => {
    setup();
    const slow = slowExecute();
    registry.acquire(
      defineTool("placeholder_dispose_drain", { execute: slow.execute }),
    );
    await fake.settle();
    const call = fake.executeTool("placeholder_dispose_drain");
    await slow.started.promise;
    registry.dispose();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    slow.finish.resolve("x");
    await expect(call).resolves.toBe("x");
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(fake.tools()).toEqual([]);
  });

  // ---- the joined-abort cap timer ---------------------------------------------

  it("registry: Drain before abort — cancelling the last joined abort disarms the 2 s cap", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    setup();
    const slow = slowExecute();
    const sibling = registry.acquire(defineTool("placeholder_cap_a"));
    const busy = registry.acquire(
      defineTool("placeholder_cap_b", { execute: slow.execute }),
    );
    await vi.advanceTimersByTimeAsync(10);
    const call = fake.executeTool("placeholder_cap_b");
    await vi.advanceTimersByTimeAsync(10);
    sibling.release();
    busy.release();
    await microtasks();
    // The sibling's abort joined the drain and armed the cap; an equal-fingerprint
    // re-acquire cancels it, and the flush at the end of the drain disarms the timer.
    expect(registry.acquire(defineTool("placeholder_cap_a")).status).toBe(
      "registered",
    );
    slow.finish.resolve("done");
    await vi.advanceTimersByTimeAsync(10);
    await expect(call).resolves.toBe("done");
    expect(fake.tools().map((t) => t.name)).toEqual(["placeholder_cap_a"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("registry: Dispose releases everything — dispose() with an abort joined to a stuck drain leaves no timer armed", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    setup();
    const slow = slowExecute();
    const sibling = registry.acquire(defineTool("placeholder_cap_dispose_a"));
    const busy = registry.acquire(
      defineTool("placeholder_cap_dispose_b", { execute: slow.execute }),
    );
    await vi.advanceTimersByTimeAsync(10);
    const call = fake.executeTool("placeholder_cap_dispose_b");
    await vi.advanceTimersByTimeAsync(10);
    // The ChatGPT shim arms its own 20 s timeout for the call in flight.
    const callTimers = vi.getTimerCount();
    sibling.release();
    busy.release();
    await microtasks();
    expect(vi.getTimerCount()).toBe(callTimers + 1);
    registry.dispose();
    await vi.advanceTimersByTimeAsync(10);
    expect(vi.getTimerCount()).toBe(callTimers);
    expect(counts()).toEqual({ register: 2, abort: 1 });
    slow.finish.resolve("done");
    await vi.advanceTimersByTimeAsync(10);
    await expect(call).resolves.toBe("done");
    expect(fake.tools()).toEqual([]);
  });

  // ---- double release ---------------------------------------------------------

  it("registry: Release is idempotent and stale handles are inert — a second release and a stale update leave the successor alone", async () => {
    setup();
    const a = registry.acquire(
      defineTool("placeholder_twice", { execute: () => "a" }),
    );
    await fake.settle();
    a.release();
    a.release();
    expect(a.status).toBe("released");
    const b = registry.acquire(
      defineTool("placeholder_twice", { execute: () => "b" }),
    );
    expect(b.status).toBe("registered");
    a.release();
    a.update(defineTool("placeholder_twice", { description: "changed" }));
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    expect(a.status).toBe("released");
    expect(b.status).toBe("registered");
    await expect(fake.executeTool("placeholder_twice")).resolves.toBe("b");
    expect(registry.claims("placeholder_twice")).toHaveLength(1);
    b.release();
    b.release();
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(fake.tools()).toEqual([]);
  });

  // ---- update() while draining -----------------------------------------------

  it("registry: Update repoints or re-registers — a new fingerprint and back to the old one while draining costs no browser call", async () => {
    setup();
    const slow = slowExecute();
    const handle = registry.acquire(
      defineTool("placeholder_flip", { execute: slow.execute }),
    );
    await fake.settle();
    const call = fake.executeTool("placeholder_flip");
    await slow.started.promise;
    handle.update(
      defineTool("placeholder_flip", {
        description: "two",
        execute: () => "v2",
      }),
    );
    expect(handle.status).toBe("pending");
    handle.update(defineTool("placeholder_flip", { execute: () => "v3" }));
    expect(handle.status).toBe("registered");
    slow.finish.resolve("old");
    await expect(call).resolves.toBe("old");
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    expect(handle.status).toBe("registered");
    await expect(fake.executeTool("placeholder_flip")).resolves.toBe("v3");
    expect(registry.budget.changes).toBe(1);
  });

  it("registry: Update repoints or re-registers — a repoint while the holder waits behind its own drain registers the latest handler", async () => {
    setup();
    const slow = slowExecute();
    const handle = registry.acquire(
      defineTool("placeholder_wait_self", { execute: slow.execute }),
    );
    await fake.settle();
    const call = fake.executeTool("placeholder_wait_self");
    await slow.started.promise;
    handle.update(
      defineTool("placeholder_wait_self", {
        description: "two",
        execute: () => "v2",
      }),
    );
    handle.update(
      defineTool("placeholder_wait_self", {
        description: "two",
        execute: () => "v3",
      }),
    );
    expect(handle.status).toBe("pending");
    expect(counts()).toEqual({ register: 1, abort: 0 });
    slow.finish.resolve("old");
    await expect(call).resolves.toBe("old");
    await fake.settle();
    expect(counts()).toEqual({ register: 2, abort: 1 });
    expect(handle.status).toBe("registered");
    expect(fake.tools().map((t) => t.description)).toEqual(["two"]);
    await expect(fake.executeTool("placeholder_wait_self")).resolves.toBe("v3");
  });

  it("registry: Disabled holders and sticky gating — disabling a non-sticky holder waiting behind its own drain drops the wait", async () => {
    setup();
    const slow = slowExecute();
    const handle = registry.acquire(
      defineTool("placeholder_wait_off", { execute: slow.execute }),
      { sticky: false },
    );
    await fake.settle();
    const call = fake.executeTool("placeholder_wait_off");
    await slow.started.promise;
    const two = defineTool("placeholder_wait_off", {
      description: "two",
      execute: () => "two",
    });
    handle.update(two);
    expect(handle.status).toBe("pending");
    handle.update(two, { enabled: false });
    expect(handle.status).toBe("disabled");
    slow.finish.resolve("old");
    await expect(call).resolves.toBe("old");
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(fake.tools()).toEqual([]);
    handle.update(two, { enabled: true });
    await fake.settle();
    expect(counts()).toEqual({ register: 2, abort: 1 });
    expect(handle.status).toBe("registered");
    expect(fake.tools().map((t) => t.description)).toEqual(["two"]);
  });

  // ---- execute before the host ack ----------------------------------------------

  it("registry: Registration acknowledgement per client — an execute before the ack is drained on release and the caller resolves", async () => {
    setup();
    const slow = slowExecute();
    const handle = registry.acquire(
      defineTool("placeholder_early", { execute: slow.execute }),
    );
    const expectedBeforeAck = preset === "chrome150" ? "registered" : "pending";
    expect(handle.status).toBe(expectedBeforeAck);
    const call = rawExecute(fake, "placeholder_early", { value: "v" });
    expect(handle.status).toBe(expectedBeforeAck);
    handle.release();
    await slow.started.promise;
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    expect(fake.tools()).toHaveLength(1);
    slow.finish.resolve({ early: true });
    await expect(call.then(parsed)).resolves.toEqual({ early: true });
    await microtasks();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    await macrotask();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(fake.tools()).toEqual([]);
    expect(fake.log).not.toContain(
      "caller-rejected placeholder_early UnknownError",
    );
    await fake.settle();
  });

  it("registry: Registration acknowledgement per client — cancelOnUnmount before the ack swallows the AbortError and cancels the caller only on Chrome <= 152", async () => {
    setup();
    let seen: AbortSignal | undefined;
    const handle = registry.acquire(
      defineTool("placeholder_early_cancel", {
        execute: (_args: unknown, ctx?: ExecuteContext) =>
          new Promise((resolve) => {
            seen = ctx!.signal;
            ctx!.signal.addEventListener("abort", () => resolve("aborted"), {
              once: true,
            });
          }),
      }),
      { cancelOnUnmount: true },
    );
    const call = rawExecute(fake, "placeholder_early_cancel");
    expect(seen).toBeInstanceOf(AbortSignal);
    handle.release();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(seen!.aborted).toBe(true);
    if (CANCELS_PENDING.includes(preset)) {
      await expect(call).rejects.toMatchObject({ name: "UnknownError" });
    } else {
      await expect(call.then(parsed)).resolves.toBe("aborted");
    }
    await fake.settle();
    expect(handle.status).toBe("released");
    expect(fake.tools()).toEqual([]);
  });

  it("registry: A second live holder waits in a queue — a release before the ack lets a different-fingerprint waiter register", async () => {
    setup();
    const a = registry.acquire(
      defineTool("placeholder_early_wait", { description: "a" }),
    );
    const b = registry.acquire(
      defineTool("placeholder_early_wait", { description: "b" }),
    );
    expect(b.status).toBe("blocked");
    a.release();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    await fake.settle();
    expect(counts()).toEqual({ register: 2, abort: 1 });
    expect(b.status).toBe("registered");
    expect(fake.tools().map((t) => t.description)).toEqual(["b"]);
  });

  // ---- wait-list holders released early ------------------------------------------

  it("registry: A second live holder waits in a queue — a waiter released before it registers never touches the browser", async () => {
    setup();
    const a = registry.acquire(
      defineTool("placeholder_waitlist", { description: "a" }),
      { owner: "A" },
    );
    const b = registry.acquire(
      defineTool("placeholder_waitlist", { description: "b" }),
      { owner: "B" },
    );
    const c = registry.acquire(
      defineTool("placeholder_waitlist", { description: "c" }),
      { owner: "C" },
    );
    await fake.settle();
    b.release();
    expect(b.status).toBe("released");
    expect(
      registry.claims("placeholder_waitlist").map((claim) => claim.owner),
    ).toEqual(["A", "C"]);
    expect(counts()).toEqual({ register: 1, abort: 0 });
    a.release();
    await fake.settle();
    expect(counts()).toEqual({ register: 2, abort: 1 });
    expect(c.status).toBe("registered");
    expect(fake.tools().map((t) => t.description)).toEqual(["c"]);
    expect(fake.calls.register.map((call) => call.tool.description)).toEqual([
      "a",
      "c",
    ]);
  });

  it("registry: A second live holder waits in a queue — a same-fingerprint waiter released before the takeover is skipped", async () => {
    setup();
    const a = registry.acquire(defineTool("placeholder_share_gone"));
    const b = registry.acquire(defineTool("placeholder_share_gone"));
    await fake.settle();
    expect(b.status).toBe("blocked");
    b.release();
    a.release();
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(fake.tools()).toEqual([]);
    expect(registry.claims("placeholder_share_gone")).toEqual([]);
  });

  it("registry: A second live holder waits in a queue — a waiter released while the abort is pending does not resurrect it", async () => {
    setup();
    const a = registry.acquire(
      defineTool("placeholder_pending_abort", { description: "a" }),
    );
    const b = registry.acquire(
      defineTool("placeholder_pending_abort", { description: "b" }),
    );
    await fake.settle();
    a.release();
    b.release();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(fake.tools()).toEqual([]);
    expect(registry.getSnapshot()).toEqual([]);
  });

  it.skipIf(preset === "chatgpt")(
    "registry: Registration failures are reported, never thrown — a waiter behind a rejected registration is advanced once the name is free",
    async () => {
      setup();
      // exposedTo ["*"] is a SecurityError on Chromium: synchronous on 150, a rejection on 151+.
      const a = registry.acquire(defineTool("placeholder_reject"), {
        exposedTo: ["*"],
        owner: "A",
      });
      const b = registry.acquire(defineTool("placeholder_reject"), {
        owner: "B",
      });
      await fake.settle();
      expect(a.status).toBe("error");
      expect((a.error as DOMException).name).toBe("SecurityError");
      // fail() frees the name and advances the queue, so on promise-returning
      // clients B gets its own registerTool attempt as soon as A's rejects.
      expect(b.status).toBe("registered");
      expect(fake.tools().map((t) => t.name)).toEqual(["placeholder_reject"]);
      expect(counts().register).toBe(2);
    },
  );

  it("registry: A second live holder waits in a queue — a holder queued behind a draining registration is blocked once another takes the name", async () => {
    setup();
    const slow = slowExecute();
    const a = registry.acquire(
      defineTool("placeholder_stale", { execute: slow.execute }),
    );
    await fake.settle();
    const call = fake.executeTool("placeholder_stale");
    await slow.started.promise;
    a.release();
    const b = registry.acquire(
      defineTool("placeholder_stale", { description: "two" }),
    );
    expect(b.status).toBe("pending");
    const c = registry.acquire(
      defineTool("placeholder_stale", { execute: () => "c" }),
    );
    expect(c.status).toBe("registered");
    slow.finish.resolve("a");
    await expect(call).resolves.toBe("a");
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    expect(c.status).toBe("registered");
    // b was 'pending' while it waited for the drain; attach() re-marks the
    // holders still queued behind the registration it keeps as 'blocked'.
    expect(b.status).toBe("blocked");
    c.release();
    await fake.settle();
    expect(b.status).toBe("registered");
    expect(counts()).toEqual({ register: 2, abort: 1 });
    expect(fake.tools().map((t) => t.description)).toEqual(["two"]);
  });

  // ---- volume ---------------------------------------------------------------------

  it("registry: Scale — 200 acquires in one tick cost one register each, one observed change and bounded notifications", async () => {
    setup();
    let notifications = 0;
    registry.subscribe(() => {
      notifications += 1;
    });
    const handles: ToolHandle[] = [];
    const t0 = performance.now();
    for (let i = 0; i < 200; i += 1)
      handles.push(registry.acquire(defineTool(`placeholder_many_${i}`)));
    const acquireMs = performance.now() - t0;
    expect(counts()).toEqual({ register: 200, abort: 0 });
    expect(registry.budget.changes).toBe(0);
    await fake.settle();
    expect(registry.budget.changes).toBe(1);
    expect(handles.every((h) => h.status === "registered")).toBe(true);
    expect(registry.getSnapshot()).toHaveLength(200);
    expect(fake.tools()).toHaveLength(200);
    fake.observeTools();
    if (preset === "chatgpt") {
      expect(fake.budget.changes).toBe(1);
      expect(fake.budget.descriptorBytes).toBe(registry.budget.descriptorBytes);
      expect(fake.budget.disabled).toBe(false);
    }
    const t1 = performance.now();
    for (const handle of handles) handle.release();
    const releaseMs = performance.now() - t1;
    await fake.settle();
    expect(counts()).toEqual({ register: 200, abort: 200 });
    expect(registry.budget.changes).toBe(2);
    expect(fake.tools()).toEqual([]);
    expect(registry.getSnapshot()).toEqual([]);
    expect(notifications).toBeLessThanOrEqual(200 * 6);
    expect(warn).not.toHaveBeenCalled();
    expect(acquireMs + releaseMs).toBeLessThan(1000);
  });

  it("registry: Scale — 200 holders of one name cost one register, one warning and a hand-over chain", async () => {
    setup();
    const handles = Array.from({ length: 200 }, (_, i) =>
      registry.acquire(defineTool("placeholder_same", { execute: () => i })),
    );
    expect(counts()).toEqual({ register: 1, abort: 0 });
    await fake.settle();
    expect(handles[0]!.status).toBe("registered");
    expect(handles.slice(1).every((h) => h.status === "blocked")).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(registry.claims("placeholder_same")).toHaveLength(200);
    for (const handle of handles.slice(0, 199)) handle.release();
    expect(handles[199]!.status).toBe("registered");
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 0 });
    await expect(fake.executeTool("placeholder_same")).resolves.toBe(199);
    handles[199]!.release();
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(registry.budget.changes).toBe(2);
    // The executeTool above observed the registered tool; this turn observes the empty set.
    fake.observeTools();
    if (preset === "chatgpt") expect(fake.budget.changes).toBe(2);
  });

  // ---- names across scopes ----------------------------------------------------------

  it("registry: A second live holder waits in a queue — collisions across scope prefixes are caught before the browser", async () => {
    setup();
    const mangle = (prefix: string, name: string) => `${prefix}.${name}`;
    const outer = registry.acquire(defineTool(mangle("scope.a", "b")), {
      owner: "OuterScope",
    });
    const inner = registry.acquire(
      defineTool(mangle("scope", "a.b"), { description: "inner" }),
      {
        owner: "InnerScope",
      },
    );
    const sibling = registry.acquire(defineTool(mangle("scope_a", "b")), {
      owner: "Sibling",
    });
    const cased = registry.acquire(defineTool(mangle("Scope.a", "b")), {
      owner: "Cased",
    });
    await fake.settle();
    expect(outer.status).toBe("registered");
    expect(inner.status).toBe("blocked");
    expect(sibling.status).toBe("registered");
    expect(cased.status).toBe("registered");
    expect(fake.tools().map((t) => t.name)).toEqual([
      "Scope.a.b",
      "scope.a.b",
      "scope_a.b",
    ]);
    expect(
      warn.mock.calls.some(
        ([m]) => m.includes("OuterScope") && m.includes("InnerScope"),
      ),
    ).toBe(true);
    expect(counts()).toEqual({ register: 3, abort: 0 });
    // A generated suffix that is not name-safe fails before the browser is called.
    const bad = registry.acquire(defineTool("scope.:r0:"), { owner: "Bad" });
    expect(bad.status).toBe("error");
    expect(bad.error).toBeInstanceOf(TypeError);
    expect(counts().register).toBe(3);
    outer.release();
    await fake.settle();
    expect(inner.status).toBe("registered");
    expect(fake.tools().find((t) => t.name === "scope.a.b")?.description).toBe(
      "inner",
    );
  });

  // ---- sticky toggles vs the change budget -------------------------------------------

  it("change-budget: Sticky toggles spend nothing — a sticky holder toggled 11 times never re-registers", async () => {
    setup();
    const live = defineTool("placeholder_toggle", { execute: () => "live" });
    const handle = registry.acquire(live, { sticky: true });
    await fake.settle();
    for (let i = 0; i < 11; i += 1) {
      const enabled = i % 2 === 1;
      handle.update(live, { enabled });
      await fake.settle();
      expect(handle.status).toBe("registered");
      const result = await fake.executeTool("placeholder_toggle");
      if (enabled) expect(result).toBe("live");
      else
        expect(result).toMatchObject({
          ok: false,
          error: { code: "SCOPE_INACTIVE" },
        });
    }
    expect(counts()).toEqual({ register: 1, abort: 0 });
    expect(registry.budget.changes).toBe(1);
    if (preset === "chatgpt") {
      expect(fake.budget.changes).toBe(1);
      expect(fake.budget.disabled).toBe(false);
    }
    expect(
      warn.mock.calls.filter(([m]) => m.includes("tool-set changes")),
    ).toHaveLength(0);
  });

  it.runIf(preset === "chatgpt")(
    "change-budget: Sticky toggles spend nothing — the default holder on the ChatGPT shim stays under the host's cut-off",
    async () => {
      setup();
      const live = defineTool("placeholder_default_sticky", {
        execute: () => "live",
      });
      const handle = registry.acquire(live, { enabled: false });
      await fake.settle();
      fake.observeTools();
      for (let i = 0; i < 11; i += 1) {
        handle.update(live, { enabled: i % 2 === 0 });
        await fake.settle();
        fake.observeTools();
      }
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(fake.budget.changes).toBe(1);
      expect(fake.budget.disabled).toBe(false);
      await expect(
        fake.executeTool("placeholder_default_sticky"),
      ).resolves.toBe("live");
    },
  );

  it("change-budget: Sticky toggles spend nothing — a non-sticky holder toggled 11 times costs 12 changes and warns before the cut-off", async () => {
    setup();
    const live = defineTool("placeholder_churn_toggle", {
      execute: () => "live",
    });
    const handle = registry.acquire(live, { sticky: false });
    await fake.settle();
    fake.observeTools();
    let cutOffAtToggle = -1;
    // One agent turn between toggles: the host sees every re-registration as a change.
    for (let i = 0; i < 11; i += 1) {
      handle.update(live, { enabled: i % 2 === 1 });
      await fake.settle();
      fake.observeTools();
      if (preset === "chatgpt" && fake.budget.disabled && cutOffAtToggle < 0)
        cutOffAtToggle = i;
    }
    expect(counts()).toEqual({ register: 6, abort: 6 });
    expect(registry.budget.changes).toBe(12);
    const budgetWarnings = warn.mock.calls
      .map(([m]) => m)
      .filter((m) => m.includes("tool-set changes"));
    if (preset === "chatgpt") {
      expect(fake.budget.changes).toBe(11);
      expect(fake.budget.disabled).toBe(true);
      expect(cutOffAtToggle).toBe(9);
      expect(budgetWarnings).toEqual([
        expect.stringContaining("6 tool-set changes"),
        expect.stringContaining("10 tool-set changes"),
      ]);
    } else {
      expect(budgetWarnings).toEqual([]);
    }
  });

  // ---- getTools() shape and mirror -----------------------------------------------------

  it("registry: Snapshot mirrors the live holders — the snapshot matches the browser listing after churn", async () => {
    setup();
    const raw = fake.modelContext.getTools();
    if (preset === "chrome150") expect(Array.isArray(raw)).toBe(true);
    else expect(raw).toBeInstanceOf(Promise);
    registry.acquire(defineTool("placeholder_mirror_a"));
    const b = registry.acquire(defineTool("placeholder_mirror_b"));
    const c = registry.acquire(defineTool("placeholder_mirror_c"));
    await fake.settle();
    b.release();
    c.update(defineTool("placeholder_mirror_c", { description: "renamed" }));
    await fake.settle();
    const listed = await Promise.resolve(fake.modelContext.getTools());
    expect(listed.map((t) => t.name)).toEqual([
      "placeholder_mirror_a",
      "placeholder_mirror_c",
    ]);
    expect(
      registry
        .getSnapshot()
        .filter((entry) => entry.status === "registered")
        .map((entry) => entry.name),
    ).toEqual(["placeholder_mirror_a", "placeholder_mirror_c"]);
    for (const tool of listed) {
      expect(typeof tool.inputSchema).toBe("string");
      expect(JSON.parse(tool.inputSchema as string).additionalProperties).toBe(
        false,
      );
    }
    expect(
      listed.find((t) => t.name === "placeholder_mirror_c")?.description,
    ).toBe("renamed");
    expect(counts()).toEqual({ register: 4, abort: 2 });
  });

  // ---- registerTool failures ---------------------------------------------------------------

  it.runIf(preset === "chrome150")(
    "registry: Registration failures are reported, never thrown — a synchronous SecurityError marks the holder error and frees the name",
    async () => {
      setup();
      const a = registry.acquire(defineTool("placeholder_sync_throw"), {
        exposedTo: ["*"],
      });
      expect(a.status).toBe("error");
      expect((a.error as DOMException).name).toBe("SecurityError");
      expect(counts()).toEqual({ register: 1, abort: 0 });
      expect(fake.tools()).toEqual([]);
      const b = registry.acquire(defineTool("placeholder_sync_throw"));
      await fake.settle();
      expect(b.status).toBe("registered");
      expect(counts()).toEqual({ register: 2, abort: 0 });
      a.release();
      await fake.settle();
      expect(fake.tools()).toHaveLength(1);
    },
  );

  it("registry: Update repoints or re-registers — an unchanged descriptor on a policy-blocked holder does not re-issue registerTool", async () => {
    fake = createFakeModelContext({ preset, policy: "deny" });
    warn = vi.fn<(message: string) => void>();
    registry = createRegistry({
      modelContext: fake.modelContext,
      dev: true,
      warn,
    });
    const def = defineTool("placeholder_denied_retry");
    const handle = registry.acquire(def);
    await fake.settle();
    expect(handle.status).toBe("blocked");
    expect(counts().register).toBe(1);
    for (let i = 0; i < 5; i += 1) {
      handle.update(def);
      await fake.settle();
    }
    expect(handle.status).toBe("blocked");
    // A holder the browser refused stays 'blocked' across updates with an
    // unchanged descriptor; only a new fingerprint or an enable round trip retries.
    expect(counts().register).toBe(1);
  });

  // ---- execute outcomes --------------------------------------------------------------------

  it("registry: Failures reach the agent as data — a sync throw, a thrown string, a named object and a throwing onError", async () => {
    setup();
    registry.acquire(
      defineTool("placeholder_t1", {
        execute: () => {
          throw new Error("sync");
        },
      }),
    );
    registry.acquire(
      defineTool("placeholder_t2", {
        execute: () => {
          throw "plain string";
        },
      }),
    );
    registry.acquire(
      defineTool("placeholder_t3", {
        execute: () => Promise.reject({ name: "QuotaError", message: "full" }),
      }),
    );
    registry.acquire(
      defineTool("placeholder_t4", {
        execute: () => {
          throw new Error("inner");
        },
      }),
      {
        onError: () => {
          throw new Error("mapper broke");
        },
      },
    );
    await fake.settle();
    await expect(fake.executeTool("placeholder_t1")).resolves.toEqual({
      ok: false,
      error: { code: "EXECUTE_FAILED", message: "sync" },
    });
    await expect(fake.executeTool("placeholder_t2")).resolves.toEqual({
      ok: false,
      error: { code: "EXECUTE_FAILED", message: "plain string" },
    });
    await expect(fake.executeTool("placeholder_t3")).resolves.toEqual({
      ok: false,
      error: { code: "QuotaError", message: "full" },
    });
    // A throwing onError is caught by the wrapper and reported like the original
    // failure; nothing thrown by page code reaches the caller as UnknownError.
    await expect(fake.executeTool("placeholder_t4")).resolves.toMatchObject({
      ok: false,
      error: { code: "EXECUTE_FAILED" },
    });
    expect(
      fake.log.filter((line) => line.startsWith("execute-failed")),
    ).toEqual([]);
  });

  it("registry: Failures reach the agent as data — an execute that releases its holder and then throws still answers", async () => {
    setup();
    const handle = registry.acquire(
      defineTool("placeholder_release_throw", {
        execute: () => {
          handle.release();
          throw new Error("after release");
        },
      }),
    );
    await fake.settle();
    await expect(
      fake.executeTool("placeholder_release_throw"),
    ).resolves.toEqual({
      ok: false,
      error: { code: "EXECUTE_FAILED", message: "after release" },
    });
    expect(fake.log).not.toContain(
      "caller-rejected placeholder_release_throw UnknownError",
    );
    await fake.settle();
    expect(counts()).toEqual({ register: 1, abort: 1 });
    expect(fake.tools()).toEqual([]);
  });

  it("registry: Failures reach the agent as data — falsy values and containers pass through, undefined becomes null", async () => {
    setup();
    const cases: Array<[name: string, value: unknown, expected: unknown]> = [
      ["placeholder_r_undefined", undefined, null],
      ["placeholder_r_null", null, null],
      ["placeholder_r_zero", 0, 0],
      ["placeholder_r_false", false, false],
      ["placeholder_r_empty", "", ""],
      ["placeholder_r_array", [], []],
      [
        "placeholder_r_object",
        { a: 1, nested: { b: [null] } },
        { a: 1, nested: { b: [null] } },
      ],
      ["placeholder_r_promise", Promise.resolve(undefined), null],
    ];
    for (const [name, value] of cases)
      registry.acquire(defineTool(name, { execute: () => value }));
    registry.acquire(
      defineTool("placeholder_r_async", { execute: async () => {} }),
    );
    registry.acquire(
      defineTool("placeholder_r_mapped_undefined", {
        execute: () => {
          throw new Error("x");
        },
      }),
      { onError: () => undefined },
    );
    await fake.settle();
    for (const [name, , expected] of cases)
      await expect(fake.executeTool(name)).resolves.toEqual(expected);
    await expect(fake.executeTool("placeholder_r_async")).resolves.toBeNull();
    await expect(
      fake.executeTool("placeholder_r_mapped_undefined"),
    ).resolves.toBeNull();
    expect(
      fake.log.filter((line) => line.startsWith("execute-failed")),
    ).toEqual([]);
  });
});

// ---- registerTool that throws synchronously (custom contexts) --------------------------------

describe("registry: Registration failures are reported, never thrown — registerTool that throws synchronously", () => {
  interface ThrowingContext {
    context: ModelContextLike;
    calls: string[];
  }

  const throwingContext = (
    thrower: (tool: ToolDefinition<any>) => void,
  ): ThrowingContext => {
    const calls: string[] = [];
    const context: ModelContextLike = {
      registerTool(tool) {
        calls.push(tool.name);
        thrower(tool);
      },
      getTools: () => [],
      executeTool: () => Promise.resolve(null),
    };
    return { context, calls };
  };

  it("maps InvalidStateError to blocked, Error and non-Error throws to error, and stays re-acquirable", async () => {
    const warn = vi.fn<(message: string) => void>();
    const { context, calls } = throwingContext((tool) => {
      if (tool.name === "placeholder_dup")
        throw new DOMException("Duplicate tool name", "InvalidStateError");
      if (tool.name === "placeholder_err") throw new Error("boom");
      throw "not even an error";
    });
    const registry = createRegistry({ modelContext: context, dev: true, warn });
    expect(registry.client).toBe("polyfill");
    const dup = registry.acquire(defineTool("placeholder_dup"));
    const err = registry.acquire(defineTool("placeholder_err"));
    const odd = registry.acquire(defineTool("placeholder_odd"));
    expect(dup.status).toBe("blocked");
    expect((dup.error as DOMException).name).toBe("InvalidStateError");
    expect(err.status).toBe("error");
    expect((err.error as Error).message).toBe("boom");
    expect(odd.status).toBe("error");
    expect(odd.error).toBe("not even an error");
    expect(calls).toEqual([
      "placeholder_dup",
      "placeholder_err",
      "placeholder_odd",
    ]);
    expect(warn.mock.calls.some(([m]) => m.includes("collided"))).toBe(true);
    expect(registry.getSnapshot().map((entry) => entry.status)).toEqual([
      "blocked",
      "error",
      "error",
    ]);
    dup.release();
    err.release();
    expect(registry.claims("placeholder_dup")).toEqual([]);
    const again = registry.acquire(defineTool("placeholder_err"));
    expect(again.status).toBe("error");
    expect(calls).toHaveLength(4);
    await macrotask();
    registry.dispose();
  });

  it("leaves a holder in error and recoverable when the re-registration after a fingerprint change throws", async () => {
    const { context, calls } = throwingContext((tool) => {
      if (tool.description === "two")
        throw new Error("second descriptor refused");
    });
    const registry = createRegistry({ modelContext: context, dev: false });
    const handle = registry.acquire(
      defineTool("placeholder_recover", { description: "one" }),
    );
    expect(handle.status).toBe("registered");
    handle.update(defineTool("placeholder_recover", { description: "two" }));
    expect(handle.status).toBe("error");
    expect((handle.error as Error).message).toBe("second descriptor refused");
    expect(calls).toEqual(["placeholder_recover", "placeholder_recover"]);
    handle.update(defineTool("placeholder_recover", { description: "one" }));
    expect(handle.status).toBe("registered");
    expect(calls).toHaveLength(3);
    const other = registry.acquire(
      defineTool("placeholder_recover", { description: "one" }),
    );
    expect(other.status).toBe("blocked");
    await macrotask();
    registry.dispose();
  });

  it("keeps the holder pending until release when registerTool returns a thenable that never settles", async () => {
    const context: ModelContextLike = {
      registerTool: () => new Promise<void>(() => {}),
      getTools: () => [],
      executeTool: () => Promise.resolve(null),
    };
    const registry = createRegistry({ modelContext: context, dev: false });
    const handle = registry.acquire(defineTool("placeholder_never_acks"));
    await macrotask();
    expect(handle.status).toBe("pending");
    handle.release();
    await macrotask();
    expect(handle.status).toBe("released");
    expect(registry.getSnapshot()).toEqual([]);
    registry.dispose();
  });
});

// ---- support store and parked holders --------------------------------------------------------

describe("registry: Holders wait for a context — support store and parked holders", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("registers the parked holders when the context appears at the third poll and leaves no timer behind", async () => {
    vi.useFakeTimers();
    let context: ModelContextLike | undefined;
    const warn = vi.fn<(message: string) => void>();
    const registry = createRegistry({
      modelContext: () => context,
      dev: true,
      warn,
    });
    const a = registry.acquire(defineTool("placeholder_park"), { owner: "A" });
    const b = registry.acquire(
      defineTool("placeholder_park", { description: "b" }),
      { owner: "B" },
    );
    const other = registry.acquire(defineTool("placeholder_park_other"));
    expect([a.status, b.status, other.status]).toEqual([
      "unsupported",
      "unsupported",
      "unsupported",
    ]);
    expect(registry.getSnapshot().map((entry) => entry.status)).toEqual([
      "unsupported",
      "unsupported",
      "unsupported",
    ]);
    vi.advanceTimersByTime(1000);
    expect(registry.support.getSnapshot().status).toBe("unknown");
    const fake = createFakeModelContext({ preset: "chrome152" });
    context = fake.modelContext;
    vi.advanceTimersByTime(499);
    expect(fake.calls.register).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(registry.support.getSnapshot()).toEqual({
      status: "available",
      client: "chrome-native",
      supported: true,
    });
    expect(fake.calls.register.map((call) => call.name)).toEqual([
      "placeholder_park",
      "placeholder_park_other",
    ]);
    expect(b.status).toBe("blocked");
    expect(
      warn.mock.calls.some(([m]) => m.includes("A") && m.includes("B")),
    ).toBe(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(a.status).toBe("registered");
    expect(other.status).toBe("registered");
    expect(registry.budget.changes).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    registry.dispose();
    await vi.advanceTimersByTimeAsync(10);
    expect(fake.tools()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops the poll when the last parked holder is released", () => {
    vi.useFakeTimers();
    const registry = createRegistry({
      modelContext: () => undefined,
      dev: true,
      warn: () => {},
    });
    const handle = registry.acquire(defineTool("placeholder_leave"));
    expect(vi.getTimerCount()).toBe(1);
    handle.release();
    // park() keeps the interest-withdrawal function support.start() returns and
    // detach() calls it, so the 500 ms x 20 poll stops with the last parked holder.
    expect(vi.getTimerCount()).toBe(0);
    registry.dispose();
  });

  it("does not register a holder that flipped to disabled while parked, and registers it on re-enable", async () => {
    vi.useFakeTimers();
    let context: ModelContextLike | undefined;
    const registry = createRegistry({
      modelContext: () => context,
      dev: true,
      warn: () => {},
    });
    const def = defineTool("placeholder_park_off");
    const handle = registry.acquire(def, { sticky: false });
    handle.update(def, { enabled: false });
    expect(handle.status).toBe("disabled");
    const fake = createFakeModelContext({ preset: "chrome153" });
    context = fake.modelContext;
    vi.advanceTimersByTime(500);
    expect(fake.calls.register).toEqual([]);
    handle.update(def, { enabled: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(handle.status).toBe("registered");
    expect(fake.calls.register.map((call) => call.name)).toEqual([
      "placeholder_park_off",
    ]);
    registry.dispose();
  });
});

// ---- scaling ---------------------------------------------------------------------------------

describe("registry: Scale — acquire and release cost", () => {
  const bareContext = (): ModelContextLike => ({
    registerTool: () => Promise.resolve(),
    getTools: () => [],
    executeTool: () => Promise.resolve(null),
  });

  const run = async (n: number): Promise<number> => {
    const registry = createRegistry({
      modelContext: bareContext(),
      dev: false,
    });
    const t0 = performance.now();
    const handles: ToolHandle[] = [];
    for (let i = 0; i < n; i += 1)
      handles.push(registry.acquire(defineTool(`placeholder_scale_${i}`)));
    await microtasks();
    for (const handle of handles) handle.release();
    await microtasks();
    const ms = performance.now() - t0;
    registry.dispose();
    return ms;
  };

  it("grows linearly with the number of tools", async () => {
    await run(1000);
    const small = await run(1000);
    const large = await run(10_000);
    expect(large / Math.max(small, 1)).toBeLessThan(50);
  });
});
