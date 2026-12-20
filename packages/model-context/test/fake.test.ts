import { afterEach, describe, expect, it, vi } from "vitest";
import { POLYFILL_MARKER, detectClient } from "../src/detect";
import {
  FAKE_PRESETS,
  createFakeModelContext,
  type FakeModelContext,
  type FakePreset,
} from "../src/testing";
import type {
  ExecuteContext,
  RegisteredToolLike,
  ToolDefinition,
} from "../src/types";

const microtasks = async (count = 3): Promise<void> => {
  for (let i = 0; i < count; i += 1) await Promise.resolve();
};
const macrotask = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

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
    execute: (args: unknown) => ({ echoed: args }),
    ...overrides,
  };
}

/** Registers and returns a helper that resolves/rejects the registration promise (Chrome 150 returns undefined). */
function register(
  fake: FakeModelContext,
  tool: ToolDefinition<any>,
  signal?: AbortSignal,
) {
  const result = fake.modelContext.registerTool(
    tool,
    signal ? { signal } : undefined,
  );
  return { result, settled: Promise.resolve(result) };
}

const CHROME_PRESETS: FakePreset[] = ["chrome150", "chrome152", "chrome153"];
const PROMISE_PRESETS: FakePreset[] = ["chrome152", "chrome153", "chatgpt"];

describe.each(FAKE_PRESETS)("testing-fake: Presets [%s]", (preset) => {
  let fake: FakeModelContext;
  afterEach(() => {
    fake?.uninstall();
    vi.useRealTimers();
  });

  it("returns the client-specific registerTool and getTools shapes", async () => {
    fake = createFakeModelContext({ preset });
    const { result, settled } = register(fake, defineTool("placeholder_shape"));
    if (preset === "chrome150") {
      expect(result).toBeUndefined();
      expect(Array.isArray(fake.modelContext.getTools())).toBe(true);
    } else {
      expect(result).toBeInstanceOf(Promise);
      expect(fake.modelContext.getTools()).toBeInstanceOf(Promise);
    }
    await settled;
  });

  it("defaults to chrome152 and pins the five preset names", () => {
    expect(FAKE_PRESETS).toEqual([
      "chrome150",
      "chrome152",
      "chrome153",
      "chatgpt",
      "polyfill",
    ]);
    expect(createFakeModelContext().preset).toBe("chrome152");
    fake = createFakeModelContext({ preset });
    expect(fake.preset).toBe(preset);
  });
});

describe("testing-fake: Presets, the in-page polyfill", () => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("Polyfill preset is chrome152 with a marker: a Promise, toolchange, a JSON-string inputSchema, and a polyfill kind", async () => {
    fake = createFakeModelContext({ preset: "polyfill" });
    const events: string[][] = [];
    fake.modelContext.addEventListener!("toolchange", () =>
      events.push(fake.tools().map((t) => t.name)),
    );

    const { result, settled } = register(
      fake,
      defineTool("placeholder_polyfill"),
    );
    expect(result).toBeInstanceOf(Promise);
    await settled;
    await fake.settle();
    expect(events).toEqual([["placeholder_polyfill"]]);

    const listed = await fake.modelContext.getTools();
    expect(typeof listed[0]!.inputSchema).toBe("string");
    expect(JSON.parse(listed[0]!.inputSchema as string)).toEqual(
      defineTool("placeholder_polyfill").inputSchema,
    );

    expect(detectClient(fake.modelContext)).toBe("polyfill");
    expect(
      detectClient(
        createFakeModelContext({ preset: "chrome152" }).modelContext,
      ),
    ).toBe("chrome-native");
  });

  it("carries the marker as an own, non-enumerable property and keeps the Chrome shape", () => {
    fake = createFakeModelContext({ preset: "polyfill" });
    const context = fake.modelContext as object;
    expect(Object.prototype.hasOwnProperty.call(context, POLYFILL_MARKER)).toBe(
      true,
    );
    expect(
      Object.getOwnPropertyDescriptor(context, POLYFILL_MARKER)?.enumerable,
    ).toBe(false);
    expect(Object.keys(context)).toEqual(
      Object.keys(createFakeModelContext({ preset: "chrome152" }).modelContext),
    );
    expect(fake.modelContext).toBeInstanceOf(EventTarget);
    expect(Object.prototype.toString.call(fake.modelContext)).toBe(
      "[object ModelContext]",
    );
  });
});

describe.each(PROMISE_PRESETS)(
  "testing-fake: Presets, host acknowledgement [%s]",
  (preset) => {
    let fake: FakeModelContext;
    afterEach(() => fake?.uninstall());

    it("resolves on host ack: a microtask on Chrome, a macrotask on the ChatGPT shim", async () => {
      fake = createFakeModelContext({ preset });
      let state = "pending";
      const promise = fake.modelContext.registerTool(
        defineTool("placeholder_ack"),
      ) as Promise<void>;
      promise.then(
        () => {
          state = "resolved";
        },
        () => {
          state = "rejected";
        },
      );
      expect(fake.tools()).toHaveLength(1);
      await microtasks();
      expect(state).toBe(preset === "chatgpt" ? "pending" : "resolved");
      await macrotask();
      expect(state).toBe("resolved");
    });
  },
);

describe.each(FAKE_PRESETS)(
  "testing-fake: Registration rules [%s]",
  (preset) => {
    let fake: FakeModelContext;
    afterEach(() => fake?.uninstall());

    it("lists tools sorted by name with inputSchema as a JSON string", async () => {
      fake = createFakeModelContext({ preset });
      const b = register(fake, defineTool("placeholder_b"));
      const a = register(
        fake,
        defineTool("placeholder_a", { annotations: { readOnlyHint: true } }),
      );
      await Promise.all([a.settled, b.settled]);
      const listed = await fake.modelContext.getTools();
      expect(listed.map((t) => t.name)).toEqual([
        "placeholder_a",
        "placeholder_b",
      ]);
      expect(typeof listed[0]!.inputSchema).toBe("string");
      expect(JSON.parse(listed[0]!.inputSchema as string)).toEqual(
        defineTool("placeholder_a").inputSchema,
      );
      expect(listed[0]!.annotations).toMatchObject({ readOnlyHint: true });
      expect(fake.tools().map((t) => t.name)).toEqual([
        "placeholder_a",
        "placeholder_b",
      ]);
      expect(fake.calls.register.map((c) => c.name)).toEqual([
        "placeholder_b",
        "placeholder_a",
      ]);
      expect(listed[0]!.origin).toBe(location.origin);
      if (preset === "chatgpt") {
        expect(listed[0]).not.toHaveProperty("window");
        expect(listed[0]!.pageUrl).toBe(location.href);
        expect(listed[1]!.annotations).toBeUndefined();
      } else {
        expect(listed[0]!.title).toBe("");
        expect(listed[1]!.annotations).toBeNull();
      }
    });

    it("rejects a duplicate name with an InvalidStateError DOMException", async () => {
      fake = createFakeModelContext({ preset });
      await register(fake, defineTool("placeholder_dup")).settled;
      if (preset === "chrome150") {
        expect(() =>
          fake.modelContext.registerTool(defineTool("placeholder_dup")),
        ).toThrowError(expect.objectContaining({ name: "InvalidStateError" }));
      } else {
        await expect(
          fake.modelContext.registerTool(defineTool("placeholder_dup")),
        ).rejects.toMatchObject({
          name: "InvalidStateError",
        });
      }
      expect(fake.tools()).toHaveLength(1);
    });

    it.each([
      ["invalid name (space)", { name: "placeholder tool" }, "TypeError"],
      ["invalid name (129 chars)", { name: "a".repeat(129) }, "TypeError"],
      ["invalid name (empty)", { name: "" }, "TypeError"],
      ["missing description", { description: undefined }, "TypeError"],
      ["empty description", { description: "" }, "InvalidStateError"],
      ["missing execute", { execute: undefined }, "TypeError"],
      [
        "string inputSchema",
        { inputSchema: "{}" as unknown as Record<string, unknown> },
        "TypeError",
      ],
    ])("rejects %s with %s", async (_label, overrides, errorName) => {
      fake = createFakeModelContext({ preset });
      const tool = {
        ...defineTool("placeholder_valid"),
        ...overrides,
      } as ToolDefinition<any>;
      if (preset === "chrome150") {
        expect(() => fake.modelContext.registerTool(tool)).toThrowError(
          expect.objectContaining({ name: errorName }),
        );
      } else {
        await expect(
          fake.modelContext.registerTool(tool),
        ).rejects.toMatchObject({ name: errorName });
      }
      expect(fake.tools()).toHaveLength(0);
    });

    it("fails every registration with NotAllowedError under policy deny", async () => {
      fake = createFakeModelContext({ preset, policy: "deny" });
      if (preset === "chrome150") {
        expect(() =>
          fake.modelContext.registerTool(defineTool("placeholder_denied")),
        ).toThrowError(expect.objectContaining({ name: "NotAllowedError" }));
      } else {
        await expect(
          fake.modelContext.registerTool(defineTool("placeholder_denied")),
        ).rejects.toMatchObject({
          name: "NotAllowedError",
        });
      }
      expect(fake.tools()).toHaveLength(0);
    });

    it("treats a pre-aborted signal as a warning on chrome150 and a rejection elsewhere", async () => {
      fake = createFakeModelContext({ preset });
      const controller = new AbortController();
      controller.abort();
      const { result } = register(
        fake,
        defineTool("placeholder_pre"),
        controller.signal,
      );
      if (preset === "chrome150") {
        expect(result).toBeUndefined();
        expect(fake.log).toContain(
          "register-ignored placeholder_pre pre-aborted",
        );
      } else {
        await expect(result).rejects.toMatchObject({ name: "AbortError" });
      }
      expect(fake.tools()).toHaveLength(0);
      expect(fake.calls.abort).toHaveLength(0);
    });
  },
);

describe.each(CHROME_PRESETS)(
  "testing-fake: Registration rules, Chrome only [%s]",
  (preset) => {
    let fake: FakeModelContext;
    afterEach(() => fake?.uninstall());

    it("throws SecurityError for exposedTo: ['*']", async () => {
      fake = createFakeModelContext({ preset });
      if (preset === "chrome150") {
        expect(() =>
          fake.modelContext.registerTool(defineTool("placeholder_x"), {
            exposedTo: ["*"],
          }),
        ).toThrowError(expect.objectContaining({ name: "SecurityError" }));
      } else {
        await expect(
          fake.modelContext.registerTool(defineTool("placeholder_x"), {
            exposedTo: ["*"],
          }),
        ).rejects.toMatchObject({ name: "SecurityError" });
      }
    });
  },
);

describe.each(FAKE_PRESETS)("testing-fake: Abort semantics [%s]", (preset) => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("removes the tool synchronously and records the abort", async () => {
    fake = createFakeModelContext({ preset });
    const controller = new AbortController();
    const { settled } = register(
      fake,
      defineTool("placeholder_abort"),
      controller.signal,
    );
    await settled;
    expect(fake.tools()).toHaveLength(1);
    controller.abort();
    expect(fake.tools()).toHaveLength(0);
    expect(fake.calls.abort.map((c) => c.name)).toEqual(["placeholder_abort"]);
  });

  it("ends register -> abort -> register in one tick with one live tool and no duplicate error", async () => {
    fake = createFakeModelContext({ preset });
    const first = new AbortController();
    const second = new AbortController();
    const a = register(fake, defineTool("placeholder_strict"), first.signal);
    first.abort();
    const b = register(fake, defineTool("placeholder_strict"), second.signal);
    if (preset !== "chrome150") {
      await expect(a.result).rejects.toMatchObject({ name: "AbortError" });
    }
    await b.settled;
    expect(fake.tools().map((t) => t.name)).toEqual(["placeholder_strict"]);
    expect(fake.calls.register).toHaveLength(2);
    expect(fake.calls.abort).toHaveLength(1);
    second.abort();
    expect(fake.tools()).toHaveLength(0);
  });
});

describe.each(PROMISE_PRESETS)(
  "testing-fake: Abort semantics around the ack [%s]",
  (preset) => {
    let fake: FakeModelContext;
    afterEach(() => fake?.uninstall());

    it("rejects the pending promise before the ack and leaves it resolved after", async () => {
      fake = createFakeModelContext({ preset });
      const early = new AbortController();
      const earlyPromise = fake.modelContext.registerTool(
        defineTool("placeholder_early"),
        {
          signal: early.signal,
        },
      ) as Promise<void>;
      early.abort(new DOMException("gone", "AbortError"));
      await expect(earlyPromise).rejects.toMatchObject({
        name: "AbortError",
        message: "gone",
      });

      const late = new AbortController();
      const latePromise = fake.modelContext.registerTool(
        defineTool("placeholder_late"),
        {
          signal: late.signal,
        },
      ) as Promise<void>;
      await fake.settle();
      late.abort();
      await expect(latePromise).resolves.toBeUndefined();
      expect(fake.tools()).toHaveLength(0);
    });
  },
);

describe.each(FAKE_PRESETS)(
  "testing-fake: Execution semantics [%s]",
  (preset) => {
    let fake: FakeModelContext;
    afterEach(() => fake?.uninstall());

    it("hands execute parsed arguments and resolves with the client's result shape", async () => {
      fake = createFakeModelContext({ preset });
      const seen: unknown[] = [];
      await register(
        fake,
        defineTool("placeholder_exec", {
          execute: (args: unknown) => {
            seen.push(args);
            return { ok: true, value: (args as { value: string }).value };
          },
        }),
      ).settled;
      const result = await fake.executeTool("placeholder_exec", {
        value: "placeholder-input",
      });
      expect(seen).toEqual([{ value: "placeholder-input" }]);
      expect(result).toEqual({ ok: true, value: "placeholder-input" });
      expect(fake.calls.execute).toEqual([
        { name: "placeholder_exec", args: { value: "placeholder-input" } },
      ]);
      const listed = await fake.modelContext.getTools();
      const handle = listed[0] as RegisteredToolLike;
      if (preset === "chatgpt") {
        await expect(
          fake.modelContext.executeTool(handle, { value: "x" }),
        ).resolves.toBe(JSON.stringify({ ok: true, value: "x" }));
        await expect(
          fake.modelContext.executeTool(handle, JSON.stringify({ value: "x" })),
        ).rejects.toThrow("WebMCP executeTool requires an object input.");
      } else {
        await expect(
          fake.modelContext.executeTool(handle, JSON.stringify({ value: "x" })),
        ).resolves.toBe(JSON.stringify({ ok: true, value: "x" }));
        await expect(
          fake.modelContext.executeTool(handle, { value: "x" }),
        ).rejects.toMatchObject({
          name: "UnknownError",
        });
        await expect(
          fake.modelContext.executeTool(handle, "not json"),
        ).rejects.toMatchObject({
          name: "UnknownError",
        });
      }
    });

    it("passes the client's second argument to execute", async () => {
      fake = createFakeModelContext({ preset });
      let ctx: unknown = "unset";
      let argc = -1;
      await register(
        fake,
        defineTool("placeholder_ctx", {
          execute: (...received: unknown[]) => {
            argc = received.length;
            ctx = received[1];
            return null;
          },
        }),
      ).settled;
      await fake.executeTool("placeholder_ctx", {});
      if (preset === "chrome153") {
        expect(argc).toBe(2);
        expect(ctx).toBeInstanceOf(Object);
        const signal = (ctx as ExecuteContext).signal;
        expect(signal.aborted).toBe(false);
        expect(typeof signal.addEventListener).toBe("function");
      } else if (preset === "chatgpt") {
        expect(argc).toBe(2);
        expect(Object.keys(ctx as object)).toEqual(["requestUserInteraction"]);
        expect(ctx).not.toHaveProperty("signal");
        const shim = ctx as { requestUserInteraction(): Promise<never> };
        await expect(shim.requestUserInteraction()).rejects.toThrow(
          /not supported/,
        );
      } else {
        expect(argc).toBe(1);
        expect(ctx).toBeUndefined();
      }
    });

    it("surfaces a throwing execute as UnknownError on Chrome and as the original error on chatgpt", async () => {
      fake = createFakeModelContext({ preset });
      const thrown = new Error("boom");
      const rejected = new Error("placeholder async failure");
      await register(
        fake,
        defineTool("placeholder_throws", {
          execute: () => {
            throw thrown;
          },
        }),
      ).settled;
      await register(
        fake,
        defineTool("placeholder_rejects", {
          execute: async () => Promise.reject(rejected),
        }),
      ).settled;
      if (preset === "chatgpt") {
        await expect(fake.executeTool("placeholder_throws", {})).rejects.toBe(
          thrown,
        );
        await expect(fake.executeTool("placeholder_rejects", {})).rejects.toBe(
          rejected,
        );
        const handle = (await fake.modelContext.getTools()).find(
          (t) => t.name === "placeholder_throws",
        )!;
        await expect(fake.modelContext.executeTool(handle, {})).rejects.toThrow(
          "boom",
        );
        await expect(
          fake.modelContext.executeTool(handle, {}),
        ).rejects.not.toBeInstanceOf(DOMException);
      } else {
        await expect(
          fake.executeTool("placeholder_throws", {}),
        ).rejects.toMatchObject({ name: "UnknownError" });
        await expect(
          fake.executeTool("placeholder_rejects", {}),
        ).rejects.toMatchObject({ name: "UnknownError" });
      }
      expect(fake.log).toContain("execute-failed placeholder_throws Error");
    });

    it("maps an undefined result to null and keeps arbitrary JSON values", async () => {
      fake = createFakeModelContext({ preset });
      await register(
        fake,
        defineTool("placeholder_void", { execute: () => undefined }),
      ).settled;
      await register(
        fake,
        defineTool("placeholder_text", { execute: () => "plain text" }),
      ).settled;
      expect(await fake.executeTool("placeholder_void", {})).toBeNull();
      expect(await fake.executeTool("placeholder_text", {})).toBe("plain text");
    });

    it("rejects a stale handle after abort", async () => {
      fake = createFakeModelContext({ preset });
      const controller = new AbortController();
      await register(fake, defineTool("placeholder_stale"), controller.signal)
        .settled;
      const handle = (
        await fake.modelContext.getTools()
      )[0] as RegisteredToolLike;
      controller.abort();
      if (preset === "chatgpt") {
        await expect(fake.modelContext.executeTool(handle, {})).rejects.toThrow(
          /not found/,
        );
      } else {
        await expect(
          fake.modelContext.executeTool(handle, "{}"),
        ).rejects.toMatchObject({ name: "UnknownError" });
      }
      expect(fake.calls.execute).toHaveLength(0);
    });
  },
);

describe.each(CHROME_PRESETS)(
  "testing-fake: Execution semantics, caller signal [%s]",
  (preset) => {
    let fake: FakeModelContext;
    afterEach(() => fake?.uninstall());

    it("rejects a caller whose own signal aborts with AbortError while execute keeps running", async () => {
      fake = createFakeModelContext({ preset });
      let finished = false;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await register(
        fake,
        defineTool("placeholder_caller_abort", {
          execute: async () => {
            await gate;
            finished = true;
            return { done: true };
          },
        }),
      ).settled;
      const controller = new AbortController();
      const call = fake.executeTool(
        "placeholder_caller_abort",
        {},
        { signal: controller.signal },
      );
      await microtasks();
      expect(fake.calls.execute).toHaveLength(1);
      controller.abort();
      await expect(call).rejects.toMatchObject({ name: "AbortError" });
      release();
      await fake.settle();
      expect(finished).toBe(true);
    });
  },
);

describe.each(["chrome150", "chrome152"] as FakePreset[])(
  "testing-fake: Chrome 152 caller cancellation [%s]",
  (preset) => {
    let fake: FakeModelContext;
    afterEach(() => fake?.uninstall());

    it("rejects a pending page-side caller with UnknownError although execute completes", async () => {
      fake = createFakeModelContext({ preset });
      let landed = false;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const controller = new AbortController();
      await register(
        fake,
        defineTool("placeholder_hazard", {
          execute: async () => {
            await gate;
            landed = true;
            return { landed: true };
          },
        }),
        controller.signal,
      ).settled;
      const call = fake.executeTool("placeholder_hazard", {});
      await microtasks();
      controller.abort();
      release();
      await expect(call).rejects.toMatchObject({ name: "UnknownError" });
      await fake.settle();
      expect(landed).toBe(true);
      expect(fake.log).toContain("executed placeholder_hazard");
      expect(
        fake.log.indexOf("caller-rejected placeholder_hazard UnknownError"),
      ).toBeLessThan(fake.log.indexOf("executed placeholder_hazard"));
    });

    it("rejects the caller when execute aborts its own registration synchronously", async () => {
      fake = createFakeModelContext({ preset });
      const controller = new AbortController();
      await register(
        fake,
        defineTool("placeholder_self", {
          execute: () => {
            controller.abort();
            return { done: true };
          },
        }),
        controller.signal,
      ).settled;
      await expect(
        fake.executeTool("placeholder_self", {}),
      ).rejects.toMatchObject({ name: "UnknownError" });
      expect(fake.tools()).toHaveLength(0);
    });

    it("rejects the caller when the abort lands one microtask after execute settles", async () => {
      fake = createFakeModelContext({ preset });
      const controller = new AbortController();
      await register(
        fake,
        defineTool("placeholder_micro", {
          execute: async () => {
            queueMicrotask(() => controller.abort());
            return { done: true };
          },
        }),
        controller.signal,
      ).settled;
      await expect(
        fake.executeTool("placeholder_micro", {}),
      ).rejects.toMatchObject({ name: "UnknownError" });
    });

    it("lets the caller resolve when the abort lands one macrotask after execute settles", async () => {
      fake = createFakeModelContext({ preset });
      const controller = new AbortController();
      await register(
        fake,
        defineTool("placeholder_macro", {
          execute: async () => {
            setTimeout(() => controller.abort(), 0);
            return { done: true };
          },
        }),
        controller.signal,
      ).settled;
      await expect(fake.executeTool("placeholder_macro", {})).resolves.toEqual({
        done: true,
      });
      await fake.settle();
      expect(fake.tools()).toHaveLength(0);
    });
  },
);

describe("testing-fake: Chrome 152 caller cancellation, chrome153 keeps in-flight callers", () => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("resolves the caller after an abort during execute and never aborts ctx.signal", async () => {
    fake = createFakeModelContext({ preset: "chrome153" });
    const controller = new AbortController();
    let ctxSignal: AbortSignal | undefined;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await register(
      fake,
      defineTool("placeholder_153", {
        execute: async (_args: unknown, ctx?: ExecuteContext) => {
          ctxSignal = ctx?.signal;
          await gate;
          return { landed: true };
        },
      }),
      controller.signal,
    ).settled;
    const call = fake.executeTool("placeholder_153", {});
    await microtasks();
    controller.abort();
    release();
    await expect(call).resolves.toEqual({ landed: true });
    expect(ctxSignal?.aborted).toBe(false);
    expect(fake.tools()).toHaveLength(0);
  });

  it("resolves the caller of a synchronous self-unregistration inside execute", async () => {
    fake = createFakeModelContext({ preset: "chrome153" });
    const controller = new AbortController();
    await register(
      fake,
      defineTool("placeholder_self_153", {
        execute: () => {
          controller.abort();
          return { done: true };
        },
      }),
      controller.signal,
    ).settled;
    await expect(fake.executeTool("placeholder_self_153", {})).resolves.toEqual(
      { done: true },
    );
  });

  it("echoes consequentialHint on chrome153 only", async () => {
    fake = createFakeModelContext({ preset: "chrome153" });
    await register(
      fake,
      defineTool("placeholder_hint", {
        annotations: { consequentialHint: true },
      }),
    ).settled;
    expect(fake.tools()[0]!.annotations).toEqual({
      readOnlyHint: false,
      untrustedContentHint: false,
      consequentialHint: true,
    });
    fake.uninstall();
    fake = createFakeModelContext({ preset: "chrome152" });
    await register(
      fake,
      defineTool("placeholder_hint", {
        annotations: { consequentialHint: true },
      }),
    ).settled;
    expect(fake.tools()[0]!.annotations).toEqual({
      readOnlyHint: false,
      untrustedContentHint: false,
    });
  });
});

describe.each(CHROME_PRESETS)("testing-fake: toolchange [%s]", (preset) => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("is an EventTarget tagged ModelContext with an ontoolchange handler attribute", () => {
    fake = createFakeModelContext({ preset });
    expect(fake.modelContext).toBeInstanceOf(EventTarget);
    expect(Object.prototype.toString.call(fake.modelContext)).toBe(
      "[object ModelContext]",
    );
    expect("codexGetTools" in fake.modelContext).toBe(false);
    expect(fake.modelContext.ontoolchange).toBeNull();
  });

  it("dispatches toolchange asynchronously, once per mutation, never coalesced", async () => {
    fake = createFakeModelContext({ preset });
    const events: string[][] = [];
    fake.modelContext.addEventListener!("toolchange", () =>
      events.push(fake.tools().map((t) => t.name)),
    );
    let viaHandler = 0;
    fake.modelContext.ontoolchange = () => {
      viaHandler += 1;
    };
    const controller = new AbortController();
    register(fake, defineTool("placeholder_e1"), controller.signal);
    register(fake, defineTool("placeholder_e2"));
    register(fake, defineTool("placeholder_e3"));
    await microtasks();
    expect(events).toHaveLength(0);
    await macrotask();
    expect(events).toHaveLength(3);
    expect(events[0]).toEqual([
      "placeholder_e1",
      "placeholder_e2",
      "placeholder_e3",
    ]);
    controller.abort();
    expect(events).toHaveLength(3);
    await fake.settle();
    expect(events).toHaveLength(4);
    expect(events[3]).toEqual(["placeholder_e2", "placeholder_e3"]);
    expect(viaHandler).toBe(4);
    expect(fake.calls.toolchange).toHaveLength(4);
    expect(fake.calls.toolchange[3]).toEqual({
      tools: ["placeholder_e2", "placeholder_e3"],
    });
  });
});

describe("testing-fake: toolchange is never dispatched on chatgpt", () => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("records no toolchange for a register/abort pair", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    const controller = new AbortController();
    const { settled } = register(
      fake,
      defineTool("placeholder_c1"),
      controller.signal,
    );
    controller.abort();
    await settled.catch(() => {});
    await fake.settle();
    expect(fake.calls.toolchange).toHaveLength(0);
    expect(fake.log.some((line) => line.startsWith("toolchange"))).toBe(false);
  });
});

describe("testing-fake: ChatGPT shim preset", () => {
  let fake: FakeModelContext;
  afterEach(() => {
    fake?.uninstall();
    vi.useRealTimers();
  });

  it("is a frozen plain object with the codex methods and no events", () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    expect(fake.modelContext).not.toBeInstanceOf(EventTarget);
    expect(Object.isFrozen(fake.modelContext)).toBe(true);
    expect(Object.keys(fake.modelContext).sort()).toEqual([
      "codexExecuteTool",
      "codexGetTools",
      "executeTool",
      "getTools",
      "registerTool",
    ]);
    expect(fake.modelContext.addEventListener).toBeUndefined();
    expect("ontoolchange" in fake.modelContext).toBe(false);
  });

  it("carries origin and pageUrl on descriptors and adds registrationId only on codexGetTools()", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    await register(
      fake,
      defineTool("placeholder_desc", {
        title: "Placeholder title",
        annotations: { readOnlyHint: true },
      }),
    ).settled;
    const [listed] = await fake.modelContext.getTools();
    expect(Object.keys(listed!).sort()).toEqual([
      "annotations",
      "description",
      "inputSchema",
      "name",
      "origin",
      "pageUrl",
      "title",
    ]);
    expect(listed!.origin).toBe(location.origin);
    expect(listed!.pageUrl).toBe(location.href);
    expect(typeof listed!.inputSchema).toBe("string");
    expect(listed!.annotations).toEqual({ readOnlyHint: true });
    const [codex] = fake.modelContext.codexGetTools!();
    expect(Object.keys(codex!).sort()).toEqual(
      [...Object.keys(listed!), "registrationId"].sort(),
    );
    expect(typeof codex!.registrationId).toBe("string");
    const { registrationId: _id, ...rest } = codex!;
    expect(rest).toEqual(listed);
    // Either listing is a usable executeTool handle.
    await expect(
      fake.modelContext.executeTool(listed!, { value: "a" }),
    ).resolves.toBe(JSON.stringify({ echoed: { value: "a" } }));
    await expect(
      fake.modelContext.executeTool(codex!, { value: "b" }),
    ).resolves.toBe(JSON.stringify({ echoed: { value: "b" } }));
  });

  it("rejects a stale registrationId with a message telling the caller to fetch the tools again", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    const controller = new AbortController();
    await register(fake, defineTool("placeholder_reg"), controller.signal)
      .settled;
    const [listed] = fake.modelContext.codexGetTools!();
    expect(typeof listed!.registrationId).toBe("string");
    await expect(
      fake.modelContext.codexExecuteTool!(
        { name: "placeholder_reg", registrationId: listed!.registrationId },
        "{}",
      ),
    ).resolves.toBe(JSON.stringify({ echoed: {} }));
    controller.abort();
    await register(fake, defineTool("placeholder_reg")).settled;
    await expect(
      fake.modelContext.codexExecuteTool!(
        { name: "placeholder_reg", registrationId: listed!.registrationId },
        "{}",
      ),
    ).rejects.toThrow(/stale.*fetchTools/s);
    await expect(
      fake.modelContext.codexExecuteTool!(
        { name: "placeholder_reg" },
        "not json",
      ),
    ).rejects.toThrow(/JSON-stringified/);
  });

  it("requires an object input on the page-side executeTool", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    await register(fake, defineTool("placeholder_input")).settled;
    const [listed] = await fake.modelContext.getTools();
    await expect(fake.modelContext.executeTool(listed!, "{}")).rejects.toThrow(
      "WebMCP executeTool requires an object input.",
    );
    await expect(fake.modelContext.executeTool(listed!, {})).resolves.toBe(
      JSON.stringify({ echoed: {} }),
    );
  });

  it('resolves the string "null" for an undefined result; null and objects pass through JSON', async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    await register(
      fake,
      defineTool("placeholder_undef", { execute: () => undefined }),
    ).settled;
    await register(
      fake,
      defineTool("placeholder_null", { execute: () => null }),
    ).settled;
    await register(
      fake,
      defineTool("placeholder_obj", { execute: () => ({ a: [1, "b", null] }) }),
    ).settled;
    const listed = await fake.modelContext.getTools();
    const handle = (name: string) => listed.find((t) => t.name === name)!;
    await expect(
      fake.modelContext.executeTool(handle("placeholder_undef"), {}),
    ).resolves.toBe("null");
    await expect(
      fake.modelContext.executeTool(handle("placeholder_null"), {}),
    ).resolves.toBe("null");
    await expect(
      fake.modelContext.executeTool(handle("placeholder_obj"), {}),
    ).resolves.toBe(JSON.stringify({ a: [1, "b", null] }));
    const [codex] = fake.modelContext.codexGetTools!().filter(
      (t) => t.name === "placeholder_undef",
    );
    await expect(
      fake.modelContext.codexExecuteTool!(codex!, "{}"),
    ).resolves.toBe("null");
    await expect(fake.executeTool("placeholder_undef", {})).resolves.toBeNull();
    expect(
      fake.log.filter((line) => line.startsWith("execute-failed")),
    ).toEqual([]);
  });

  it("enforces the name regex at registration", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    await expect(
      fake.modelContext.registerTool(defineTool("placeholder/slash")),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      fake.modelContext.registerTool(defineTool("placeholder.dot-ok_1")),
    ).resolves.toBeUndefined();
  });

  it("rejects a result that is not JSON-serialisable", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    await register(
      fake,
      defineTool("placeholder_fn", { execute: () => () => 1 }),
    ).settled;
    await expect(fake.executeTool("placeholder_fn", {})).rejects.toThrow(
      /not JSON-serializable/,
    );
  });
});

describe("testing-fake: ChatGPT budget", () => {
  let fake: FakeModelContext;
  afterEach(() => {
    fake?.uninstall();
    vi.useRealTimers();
  });

  it("counts a change only when an observation sees a different tool set: registrations alone cost nothing", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    expect(fake.observeTools()).toEqual([]);
    expect(fake.budget.changes).toBe(0);
    register(fake, defineTool("placeholder_t1"));
    register(fake, defineTool("placeholder_t2"));
    register(fake, defineTool("placeholder_t3"));
    await fake.settle();
    expect(fake.budget.changes).toBe(0);
    expect(fake.observeTools().map((t) => t.name)).toEqual([
      "placeholder_t1",
      "placeholder_t2",
      "placeholder_t3",
    ]);
    expect(fake.budget.changes).toBe(1);
    expect(fake.budget.descriptorBytes).toBeGreaterThan(0);
    expect(fake.budget.disabled).toBe(false);
    // The same set seen again is not a change.
    fake.observeTools();
    expect(fake.budget.changes).toBe(1);

    // Eleven separate registrations between two observations are one change.
    for (let i = 0; i < 11; i += 1) {
      await register(fake, defineTool(`placeholder_sel_${i}`)).settled;
      await fake.settle();
    }
    expect(fake.budget.changes).toBe(1);
    expect(fake.observeTools()).toHaveLength(14);
    expect(fake.budget.changes).toBe(2);
    expect(fake.budget.disabled).toBe(false);

    // A register/abort pair that nets out between two observations is not a change.
    const transient = new AbortController();
    await register(fake, defineTool("placeholder_transient"), transient.signal)
      .settled;
    transient.abort();
    await fake.settle();
    fake.observeTools();
    expect(fake.budget.changes).toBe(2);
    expect(
      fake.log.filter((line) => line.startsWith("chatgpt-change")),
    ).toHaveLength(2);
  });

  it("counts an agent-path executeTool as one implicit observation", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    await register(fake, defineTool("placeholder_a")).settled;
    await register(fake, defineTool("placeholder_b")).settled;
    await fake.settle();
    expect(fake.budget.changes).toBe(0);
    await expect(fake.executeTool("placeholder_a", {})).resolves.toEqual({
      echoed: {},
    });
    expect(fake.budget.changes).toBe(1);
    await fake.executeTool("placeholder_b", {});
    expect(fake.budget.changes).toBe(1);
    await register(fake, defineTool("placeholder_c")).settled;
    await fake.settle();
    expect(fake.budget.changes).toBe(1);
    await fake.executeTool("placeholder_c", {});
    expect(fake.budget.changes).toBe(2);
    expect(fake.log.filter((line) => line.startsWith("observe "))).toHaveLength(
      3,
    );
  });

  it("disables the agent path after more than maxChanges observed changes while the list path keeps answering", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    await register(fake, defineTool("placeholder_t1")).settled;
    fake.observeTools();
    expect(fake.budget.changes).toBe(1);
    let controller = new AbortController();
    for (let i = 0; i < 10; i += 1) {
      if (i % 2 === 0) {
        controller = new AbortController();
        await register(
          fake,
          defineTool("placeholder_toggle"),
          controller.signal,
        ).settled;
      } else {
        controller.abort();
      }
      await fake.settle();
      expect(fake.budget.disabled).toBe(false);
      fake.observeTools();
    }
    // 1 (first listing) + 10 observed toggles = 11 > 10.
    expect(fake.budget.changes).toBe(11);
    expect(fake.budget.disabled).toBe(true);
    expect(fake.budget.reason).toMatch(/changes/);
    expect(fake.log.some((line) => line.startsWith("chatgpt-disabled"))).toBe(
      true,
    );
    await expect(fake.executeTool("placeholder_t1", {})).rejects.toThrow(
      /disabled for this page/,
    );
    expect(fake.calls.execute).toEqual([]);
    // The list path and the page-side shim are unaware of the host cut-off.
    expect(fake.observeTools().map((t) => t.name)).toEqual(["placeholder_t1"]);
    expect(fake.tools().map((t) => t.name)).toEqual(["placeholder_t1"]);
    expect(fake.budget.changes).toBe(11);
    const [handle] = await fake.modelContext.getTools();
    await expect(fake.modelContext.executeTool(handle!, {})).resolves.toBe(
      JSON.stringify({ echoed: {} }),
    );
  });

  it("disables the page when an observation sees more than maxDescriptorBytes bytes", async () => {
    fake = createFakeModelContext({ preset: "chatgpt" });
    await register(fake, defineTool("placeholder_small")).settled;
    fake.observeTools();
    expect(fake.budget.disabled).toBe(false);
    await register(
      fake,
      defineTool("placeholder_big", { description: "x".repeat(70_000) }),
    ).settled;
    await fake.settle();
    expect(fake.budget.disabled).toBe(false);
    await expect(fake.executeTool("placeholder_small", {})).rejects.toThrow(
      /disabled for this page/,
    );
    expect(fake.budget.descriptorBytes).toBeGreaterThan(65_536);
    expect(fake.budget.disabled).toBe(true);
    expect(fake.budget.reason).toMatch(/bytes/);
    expect(fake.budget.changes).toBe(2);
  });

  it("honours maxChanges and maxDescriptorBytes overrides", async () => {
    fake = createFakeModelContext({
      preset: "chatgpt",
      chatgpt: { maxChanges: 1 },
    });
    await register(fake, defineTool("placeholder_one")).settled;
    fake.observeTools();
    expect(fake.budget.disabled).toBe(false);
    await register(fake, defineTool("placeholder_two")).settled;
    fake.observeTools();
    expect(fake.budget).toMatchObject({
      changes: 2,
      disabled: true,
      reason: expect.stringMatching(/changes/),
    });
    fake.uninstall();
    fake = createFakeModelContext({
      preset: "chatgpt",
      chatgpt: { maxDescriptorBytes: 50 },
    });
    await register(fake, defineTool("placeholder_wide")).settled;
    fake.observeTools();
    expect(fake.budget).toMatchObject({
      changes: 1,
      disabled: true,
      reason: expect.stringMatching(/bytes/),
    });
  });

  it("caps an agent-side call at callTimeoutMs while the page promise keeps running", async () => {
    vi.useFakeTimers();
    fake = createFakeModelContext({ preset: "chatgpt" });
    let finished = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.modelContext.registerTool(
      defineTool("placeholder_slow", {
        execute: async () => {
          await gate;
          finished = true;
          return { done: true };
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(10);
    let state = "pending";
    const call = fake.executeTool("placeholder_slow", {});
    call.then(
      () => {
        state = "resolved";
      },
      (error: unknown) => {
        state = `rejected:${(error as Error).name}`;
      },
    );
    await vi.advanceTimersByTimeAsync(19_999);
    expect(state).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(state).toBe("rejected:TimeoutError");
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(finished).toBe(true);
  });

  it("honours a shorter callTimeoutMs override", async () => {
    fake = createFakeModelContext({
      preset: "chatgpt",
      chatgpt: { callTimeoutMs: 50 },
    });
    let finished = false;
    await register(
      fake,
      defineTool("placeholder_never", {
        execute: async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
          finished = true;
          return { done: true };
        },
      }),
    ).settled;
    await expect(
      fake.executeTool("placeholder_never", {}),
    ).rejects.toMatchObject({ name: "TimeoutError" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(finished).toBe(true);
  });

  it("leaves the budget untouched when observeTools() runs on a Chrome preset", async () => {
    fake = createFakeModelContext({ preset: "chrome152" });
    await register(fake, defineTool("placeholder_chrome")).settled;
    expect(fake.observeTools().map((t) => t.name)).toEqual([
      "placeholder_chrome",
    ]);
    await fake.executeTool("placeholder_chrome", {});
    expect(fake.budget).toEqual({
      changes: 0,
      descriptorBytes: 0,
      disabled: false,
      reason: null,
    });
    expect(
      fake.log.some(
        (line) => line.startsWith("observe ") || line.startsWith("chatgpt-"),
      ),
    ).toBe(false);
  });
});

describe.each(FAKE_PRESETS)("testing-fake: Harness [%s]", (preset) => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("installs modelContext on the target and restores the previous descriptor", () => {
    fake = createFakeModelContext({ preset });
    expect("modelContext" in document).toBe(false);
    const uninstall = fake.install();
    expect((document as { modelContext?: unknown }).modelContext).toBe(
      fake.modelContext,
    );
    uninstall();
    expect("modelContext" in document).toBe(false);
    const target: { modelContext?: unknown } = {
      modelContext: "placeholder-previous",
    };
    fake.install(target);
    expect(target.modelContext).toBe(fake.modelContext);
    fake.uninstall();
    expect(target.modelContext).toBe("placeholder-previous");
  });

  it("settles acks and events and records an ordered trace in calls and log", async () => {
    fake = createFakeModelContext({ preset });
    const controller = new AbortController();
    const { settled } = register(
      fake,
      defineTool("placeholder_log"),
      controller.signal,
    );
    controller.abort();
    await settled.catch(() => {});
    await fake.settle();
    if (preset === "chrome150") {
      expect(fake.log.slice(0, 3)).toEqual([
        "register placeholder_log",
        "registered placeholder_log",
        "abort placeholder_log",
      ]);
    } else {
      expect(fake.log.slice(0, 3)).toEqual([
        "register placeholder_log",
        "abort placeholder_log",
        "register-rejected placeholder_log AbortError",
      ]);
    }
    expect(fake.calls.register.map((c) => c.name)).toEqual(["placeholder_log"]);
    expect(fake.calls.abort.map((c) => c.name)).toEqual(["placeholder_log"]);
    if (preset === "chatgpt") {
      expect(fake.log.some((line) => line.startsWith("toolchange"))).toBe(
        false,
      );
    } else {
      expect(
        fake.log.filter((line) => line.startsWith("toolchange")),
      ).toHaveLength(2);
    }
  });
});
