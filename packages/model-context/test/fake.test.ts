import { afterEach, describe, expect, it, vi } from "vitest";
import { FAKE_PRESETS, createFakeModelContext, type FakeModelContext, type FakePreset } from "../src/testing";
import type { ExecuteContext, RegisteredToolLike, ToolDefinition } from "../src/types";

const microtasks = async (count = 3): Promise<void> => {
  for (let i = 0; i < count; i += 1) await Promise.resolve();
};
const macrotask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function defineTool(name: string, overrides: Partial<ToolDefinition<any>> = {}): ToolDefinition<any> {
  return {
    name,
    description: `placeholder description for ${name}`,
    inputSchema: { type: "object", properties: { value: { type: "string" } }, additionalProperties: false },
    execute: (args: unknown) => ({ echoed: args }),
    ...overrides,
  };
}

/** Registers and returns a helper that resolves/rejects the registration promise (Chrome 150 returns undefined). */
function register(fake: FakeModelContext, tool: ToolDefinition<any>, signal?: AbortSignal) {
  const result = fake.modelContext.registerTool(tool, signal ? { signal } : undefined);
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

  it("defaults to chrome152 and pins the four preset names", () => {
    expect(FAKE_PRESETS).toEqual(["chrome150", "chrome152", "chrome153", "chatgpt"]);
    expect(createFakeModelContext().preset).toBe("chrome152");
    fake = createFakeModelContext({ preset });
    expect(fake.preset).toBe(preset);
  });
});

describe.each(PROMISE_PRESETS)("testing-fake: Presets, host acknowledgement [%s]", (preset) => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("resolves on host ack: a microtask on Chrome, a macrotask on the ChatGPT shim", async () => {
    fake = createFakeModelContext({ preset });
    let state = "pending";
    const promise = fake.modelContext.registerTool(defineTool("placeholder_ack")) as Promise<void>;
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
});

describe.each(FAKE_PRESETS)("testing-fake: Registration rules [%s]", (preset) => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("lists tools sorted by name with inputSchema as a JSON string", async () => {
    fake = createFakeModelContext({ preset });
    const b = register(fake, defineTool("placeholder_b"));
    const a = register(fake, defineTool("placeholder_a", { annotations: { readOnlyHint: true } }));
    await Promise.all([a.settled, b.settled]);
    const listed = await fake.modelContext.getTools();
    expect(listed.map((t) => t.name)).toEqual(["placeholder_a", "placeholder_b"]);
    expect(typeof listed[0]!.inputSchema).toBe("string");
    expect(JSON.parse(listed[0]!.inputSchema as string)).toEqual(defineTool("placeholder_a").inputSchema);
    expect(listed[0]!.annotations).toMatchObject({ readOnlyHint: true });
    expect(fake.tools().map((t) => t.name)).toEqual(["placeholder_a", "placeholder_b"]);
    expect(fake.calls.register.map((c) => c.name)).toEqual(["placeholder_b", "placeholder_a"]);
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
      expect(() => fake.modelContext.registerTool(defineTool("placeholder_dup"))).toThrowError(
        expect.objectContaining({ name: "InvalidStateError" }),
      );
    } else {
      await expect(fake.modelContext.registerTool(defineTool("placeholder_dup"))).rejects.toMatchObject({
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
    ["string inputSchema", { inputSchema: "{}" as unknown as Record<string, unknown> }, "TypeError"],
  ])("rejects %s with %s", async (_label, overrides, errorName) => {
    fake = createFakeModelContext({ preset });
    const tool = { ...defineTool("placeholder_valid"), ...overrides } as ToolDefinition<any>;
    if (preset === "chrome150") {
      expect(() => fake.modelContext.registerTool(tool)).toThrowError(expect.objectContaining({ name: errorName }));
    } else {
      await expect(fake.modelContext.registerTool(tool)).rejects.toMatchObject({ name: errorName });
    }
    expect(fake.tools()).toHaveLength(0);
  });

  it("fails every registration with NotAllowedError under policy deny", async () => {
    fake = createFakeModelContext({ preset, policy: "deny" });
    if (preset === "chrome150") {
      expect(() => fake.modelContext.registerTool(defineTool("placeholder_denied"))).toThrowError(
        expect.objectContaining({ name: "NotAllowedError" }),
      );
    } else {
      await expect(fake.modelContext.registerTool(defineTool("placeholder_denied"))).rejects.toMatchObject({
        name: "NotAllowedError",
      });
    }
    expect(fake.tools()).toHaveLength(0);
  });

  it("treats a pre-aborted signal as a warning on chrome150 and a rejection elsewhere", async () => {
    fake = createFakeModelContext({ preset });
    const controller = new AbortController();
    controller.abort();
    const { result } = register(fake, defineTool("placeholder_pre"), controller.signal);
    if (preset === "chrome150") {
      expect(result).toBeUndefined();
      expect(fake.log).toContain("register-ignored placeholder_pre pre-aborted");
    } else {
      await expect(result).rejects.toMatchObject({ name: "AbortError" });
    }
    expect(fake.tools()).toHaveLength(0);
    expect(fake.calls.abort).toHaveLength(0);
  });
});

describe.each(CHROME_PRESETS)("testing-fake: Registration rules, Chrome only [%s]", (preset) => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("throws SecurityError for exposedTo: ['*']", async () => {
    fake = createFakeModelContext({ preset });
    if (preset === "chrome150") {
      expect(() => fake.modelContext.registerTool(defineTool("placeholder_x"), { exposedTo: ["*"] })).toThrowError(
        expect.objectContaining({ name: "SecurityError" }),
      );
    } else {
      await expect(
        fake.modelContext.registerTool(defineTool("placeholder_x"), { exposedTo: ["*"] }),
      ).rejects.toMatchObject({ name: "SecurityError" });
    }
  });
});

describe.each(FAKE_PRESETS)("testing-fake: Abort semantics [%s]", (preset) => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("removes the tool synchronously and records the abort", async () => {
    fake = createFakeModelContext({ preset });
    const controller = new AbortController();
    const { settled } = register(fake, defineTool("placeholder_abort"), controller.signal);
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

describe.each(PROMISE_PRESETS)("testing-fake: Abort semantics around the ack [%s]", (preset) => {
  let fake: FakeModelContext;
  afterEach(() => fake?.uninstall());

  it("rejects the pending promise before the ack and leaves it resolved after", async () => {
    fake = createFakeModelContext({ preset });
    const early = new AbortController();
    const earlyPromise = fake.modelContext.registerTool(defineTool("placeholder_early"), {
      signal: early.signal,
    }) as Promise<void>;
    early.abort(new DOMException("gone", "AbortError"));
    await expect(earlyPromise).rejects.toMatchObject({ name: "AbortError", message: "gone" });

    const late = new AbortController();
    const latePromise = fake.modelContext.registerTool(defineTool("placeholder_late"), {
      signal: late.signal,
    }) as Promise<void>;
    await fake.settle();
    late.abort();
    await expect(latePromise).resolves.toBeUndefined();
    expect(fake.tools()).toHaveLength(0);
  });
});
