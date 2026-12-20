// The registry view a collaboration layer registers through: `acquire` and
// `update` go through the wrapper, everything else is the wrapped registry
// itself, so both views share one browser registration and one activity feed.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRegistry,
  type Registry,
  type RegistryExecuteContext,
} from "../src/registry";
import { createFakeModelContext, type FakeModelContext } from "../src/testing";
import type { ExecuteContext, ToolDefinition } from "../src/types";
import { wrapRegistry, type ExecuteWrapper } from "../src/wrap-registry";

const defineTool = (
  name: string,
  overrides: Partial<ToolDefinition<any>> = {},
): ToolDefinition<any> => ({
  name,
  description: `placeholder description for ${name}`,
  inputSchema: {
    type: "object",
    properties: { value: { type: "string" } },
    additionalProperties: false,
  },
  execute: (args: unknown) => ({ echoed: args }),
  ...overrides,
});

describe("collaboration-layer: wrapRegistry delegates everything", () => {
  let fake: FakeModelContext;
  let base: Registry;

  const setup = (wrap: ExecuteWrapper) => {
    fake = createFakeModelContext({ preset: "chrome152" });
    base = createRegistry({ modelContext: fake.modelContext, dev: false });
    return wrapRegistry(base, wrap);
  };

  afterEach(() => {
    base?.dispose();
    fake?.uninstall();
  });

  it("routes acquire through the wrapper onto the base registry's feed and snapshot", async () => {
    const wrapped: string[] = [];
    const view = setup((tool, execute) => {
      wrapped.push(tool);
      return (args: unknown, ctx?: ExecuteContext) => {
        const entryId = (ctx as Partial<RegistryExecuteContext> | undefined)
          ?.activityId;
        return { entryId, inner: execute(args, ctx as ExecuteContext) };
      };
    });
    view.acquire(defineTool("placeholder_a"));
    await fake.settle();
    expect(wrapped).toEqual(["placeholder_a"]);
    expect(fake.calls.register).toHaveLength(1);

    const result = (await fake.executeTool("placeholder_a", {
      value: "x",
    })) as { entryId: string };
    await fake.settle();
    const entries = base.activity.getSnapshot();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      tool: "placeholder_a",
      status: "ok",
      args: '{"value":"x"}',
    });
    expect(result.entryId).toBe(entries[0]!.id);
    expect(view.activity.getSnapshot()).toBe(entries);
    expect(base.getSnapshot().map((entry) => entry.name)).toEqual([
      "placeholder_a",
    ]);
    expect(view.getSnapshot()).toBe(base.getSnapshot());
  });

  it("wraps the execute an update carries and keeps the handle readable", async () => {
    const wrapped: string[] = [];
    const view = setup((tool, execute) => {
      wrapped.push(tool);
      return (args, ctx) => ({
        pass: wrapped.length,
        inner: execute(args, ctx),
      });
    });
    const handle = view.acquire(defineTool("placeholder_b"));
    await fake.settle();
    expect(handle.name).toBe("placeholder_b");
    expect(handle.status).toBe("registered");
    expect(handle.error).toBeNull();
    const firstFingerprint = handle.fingerprint;
    expect(firstFingerprint).not.toBe("");

    const changes: number[] = [];
    const unsubscribe = handle.subscribe(() => changes.push(1));
    handle.update(
      defineTool("placeholder_b", {
        description: "a different placeholder description",
      }),
    );
    await fake.settle();
    expect(wrapped).toEqual(["placeholder_b", "placeholder_b"]);
    expect(handle.fingerprint).not.toBe(firstFingerprint);
    await expect(
      fake.executeTool("placeholder_b", { value: "y" }),
    ).resolves.toMatchObject({
      pass: 2,
      inner: { echoed: { value: "y" } },
    });
    expect(changes.length).toBeGreaterThan(0);
    unsubscribe();
    handle.release();
    await fake.settle();
    expect(handle.status).toBe("released");
  });

  it("delegates claims, isClaimed, support, client, budget, activity, getModelContext, getSnapshot, subscribe and dispose", async () => {
    const view = setup((_tool, execute) => execute);
    expect(view.support).toBe(base.support);
    expect(view.client).toBe(base.client);
    expect(view.activity).toBe(base.activity);
    expect(view.getModelContext()).toBe(base.getModelContext());
    expect(view.budget).toEqual(base.budget);

    const listener = vi.fn();
    const unsubscribe = view.subscribe(listener);
    view.acquire(
      defineTool("placeholder_c", { annotations: { readOnlyHint: true } }),
      { owner: "Placeholder" },
    );
    await fake.settle();
    expect(listener).toHaveBeenCalled();
    expect(view.claims("placeholder_c")).toEqual(base.claims("placeholder_c"));
    expect(view.claims("placeholder_c")).toMatchObject([
      { owner: "Placeholder", source: "app", status: "registered" },
    ]);
    expect(view.isClaimed("placeholder_c")).toBe(true);
    expect(view.isClaimed("placeholder_c", "auto")).toBe(false);
    expect(view.budget.changes).toBe(base.budget.changes);

    unsubscribe();
    view.dispose();
    await fake.settle();
    expect(base.getSnapshot()).toEqual([]);
    expect(base.activity.getSnapshot()).toEqual([]);
  });
});
