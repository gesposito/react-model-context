import { describe, expect, it, vi } from "vitest";
import {
  EMPTY_ACTIVITY,
  IDLE_PRESENCE,
  classifyResult,
  classifyThrown,
  createActivityStore,
  summarizeArgs,
} from "../src/activity";

describe("activity-feed: One entry per routed call", () => {
  it("opens a running entry carrying every documented field and closes it with the outcome", () => {
    const store = createActivityStore();
    const entry = store.begin("placeholder_tool", { id: "a" });
    expect(entry).toMatchObject({
      id: expect.stringMatching(/^act_\d+$/),
      tool: "placeholder_tool",
      invocationId: null,
      args: '{"id":"a"}',
      status: "running",
      code: null,
      message: null,
      endedAt: null,
      durationMs: null,
      touched: [],
      confirmation: null,
    });
    expect(typeof entry.startedAt).toBe("number");
    store.settle(entry.id, { ok: true });
    const [settled] = store.getSnapshot();
    expect(settled).toMatchObject({ status: "ok", code: null, message: null });
    expect(typeof settled!.durationMs).toBe("number");
    expect(typeof settled!.endedAt).toBe("number");
  });

  it("gives every entry an id unique per page load", () => {
    const store = createActivityStore();
    const ids = [
      store.begin("a", {}).id,
      store.begin("b", {}).id,
      createActivityStore().begin("c", {}).id,
    ];
    expect(new Set(ids).size).toBe(3);
  });
});

describe("activity-feed: Thrown errors close the entry", () => {
  it("closes with the error's name, or EXECUTE_FAILED for a plain Error", () => {
    const store = createActivityStore();
    const ranged = store.begin("placeholder_ranged", {});
    store.fail(ranged.id, new RangeError("out of range"));
    const plain = store.begin("placeholder_plain", {});
    store.fail(plain.id, new Error("boom"));
    const text = store.begin("placeholder_text", {});
    store.fail(text.id, "just a string");
    expect(
      store
        .getSnapshot()
        .map((entry) => [entry.status, entry.code, entry.message]),
    ).toEqual([
      ["error", "RangeError", "out of range"],
      ["error", "EXECUTE_FAILED", "boom"],
      ["error", "EXECUTE_FAILED", "just a string"],
    ]);
    expect(classifyThrown(new RangeError("x"))).toEqual({
      code: "RangeError",
      message: "x",
    });
    expect(classifyThrown({ name: "Custom", message: "m" })).toEqual({
      code: "Custom",
      message: "m",
    });
  });
});

describe("activity-feed: Structured failures are errors", () => {
  it("classifies { ok: false, error } and { isError: true } as errors", () => {
    const store = createActivityStore();
    const declined = store.begin("placeholder_declined", {});
    store.settle(declined.id, {
      ok: false,
      error: { code: "DECLINED", message: "no" },
    });
    const mcp = store.begin("placeholder_mcp", {});
    store.settle(mcp.id, { isError: true, message: "tool said no" });
    const shapeless = store.begin("placeholder_shapeless", {});
    store.settle(shapeless.id, { ok: false });
    expect(
      store
        .getSnapshot()
        .map((entry) => [entry.status, entry.code, entry.message]),
    ).toEqual([
      ["error", "DECLINED", "no"],
      ["error", "EXECUTE_FAILED", "tool said no"],
      ["error", "EXECUTE_FAILED", null],
    ]);
    expect(classifyResult({ ok: true })).toEqual({
      status: "ok",
      code: null,
      message: null,
    });
    expect(classifyResult(null)).toEqual({
      status: "ok",
      code: null,
      message: null,
    });
  });
});

describe("activity-feed: Presence", () => {
  it("reports the most recently started running tool and returns to IDLE_PRESENCE", () => {
    const store = createActivityStore();
    expect(store.getPresence()).toBe(IDLE_PRESENCE);
    expect(store.getSnapshot()).toBe(EMPTY_ACTIVITY);
    const a = store.begin("a", {});
    expect(store.getPresence()).toEqual({
      status: "working",
      tool: "a",
      inFlight: 1,
    });
    const b = store.begin("b", {});
    expect(store.getPresence()).toEqual({
      status: "working",
      tool: "b",
      inFlight: 2,
    });
    store.settle(a.id, { ok: true });
    expect(store.getPresence()).toEqual({
      status: "working",
      tool: "b",
      inFlight: 1,
    });
    store.settle(b.id, { ok: true });
    expect(store.getPresence()).toEqual(IDLE_PRESENCE);
    expect(Object.isFrozen(IDLE_PRESENCE)).toBe(true);
  });
});

describe("activity-feed: Retention", () => {
  it("keeps the running entry and the newest settled ones, cutting args at maxArgsChars", () => {
    const store = createActivityStore({ maxEntries: 3, maxArgsChars: 10 });
    for (const value of ["one", "two", "three", "four"]) {
      const entry = store.begin("placeholder_capped", { value });
      store.settle(entry.id, { ok: true });
    }
    const running = store.begin("placeholder_running", {
      value: "x".repeat(50),
    });
    const snapshot = store.getSnapshot();
    expect(snapshot).toHaveLength(4);
    expect(
      snapshot
        .filter((entry) => entry.status === "running")
        .map((entry) => entry.id),
    ).toEqual([running.id]);
    expect(
      snapshot
        .filter((entry) => entry.status !== "running")
        .map((entry) => entry.tool),
    ).toEqual([
      "placeholder_capped",
      "placeholder_capped",
      "placeholder_capped",
    ]);
    expect(snapshot.every((entry) => entry.args === '{"value":…')).toBe(true);
    expect(snapshot.every((entry) => entry.args.length <= 10)).toBe(true);
  });

  it("never drops a running entry and defaults to 100 entries and 240 characters", () => {
    const store = createActivityStore({ maxEntries: 2 });
    const first = store.begin("placeholder_long_running", {});
    for (let i = 0; i < 5; i += 1) {
      const entry = store.begin(`placeholder_${i}`, {});
      store.settle(entry.id, { ok: true });
    }
    expect(store.getSnapshot().map((entry) => entry.tool)).toEqual([
      "placeholder_long_running",
      "placeholder_3",
      "placeholder_4",
    ]);
    store.settle(first.id, { ok: true });
    expect(store.getSnapshot().map((entry) => entry.tool)).toEqual([
      "placeholder_3",
      "placeholder_4",
    ]);

    const defaults = createActivityStore();
    for (let i = 0; i < 101; i += 1) {
      const entry = defaults.begin("placeholder_default", {});
      defaults.settle(entry.id, { ok: true });
    }
    expect(defaults.getSnapshot()).toHaveLength(100);
    expect(summarizeArgs({ value: "x".repeat(400) }, 240)).toHaveLength(240);
  });

  it("falls back to String(args) for unserialisable arguments", () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(summarizeArgs(loop, 240)).toBe(String(loop));
    expect(summarizeArgs(undefined, 240)).toBe("");
    const store = createActivityStore();
    expect(store.begin("placeholder_circular", loop).args).toBe(String(loop));
  });
});

describe("activity-feed: Links a wrapper adds", () => {
  it("merges touched ids without duplicates onto the entry with that invocation id", () => {
    const store = createActivityStore();
    const entry = store.begin("t", {});
    store.link(entry.id, "inv_1");
    store.touched("inv_1", "t", ["a", "b", "a"]);
    expect(store.getSnapshot()[0]).toMatchObject({
      invocationId: "inv_1",
      touched: ["a", "b"],
    });
    store.touched("inv_1", "t", ["b", "c"]);
    expect(store.getSnapshot()[0]!.touched).toEqual(["a", "b", "c"]);
  });

  it("falls back to the latest running entry of the tool when no invocation id matches", () => {
    const store = createActivityStore();
    const older = store.begin("t", {});
    store.settle(older.id, { ok: true });
    const running = store.begin("t", {});
    store.touched("inv_unknown", "t", ["z"]);
    expect(store.getSnapshot().map((entry) => entry.touched)).toEqual([
      [],
      ["z"],
    ]);
    store.touched("inv_unknown", "other", ["ignored"]);
    expect(store.getSnapshot().map((entry) => entry.touched)).toEqual([
      [],
      ["z"],
    ]);
    expect(running.touched).toEqual([]);
  });

  it("records how a confirmation was answered", () => {
    const store = createActivityStore();
    const entry = store.begin("t", {});
    store.confirmation(entry.id, "pending");
    expect(store.getSnapshot()[0]!.confirmation).toBe("pending");
    store.confirmation(entry.id, "declined");
    expect(store.getSnapshot()[0]!.confirmation).toBe("declined");
    store.confirmation("act_missing", "confirmed");
    expect(store.getSnapshot()[0]!.confirmation).toBe("declined");
  });
});

describe("activity-feed: Snapshot semantics", () => {
  it("replaces a frozen array of frozen entries on every change", () => {
    const store = createActivityStore();
    const before = store.getSnapshot();
    const entry = store.begin("t", {});
    const after = store.getSnapshot();
    expect(after).not.toBe(before);
    expect(Object.isFrozen(after)).toBe(true);
    expect(Object.isFrozen(after[0])).toBe(true);
    store.settle(entry.id, { ok: true });
    expect(store.getSnapshot()).not.toBe(after);
    expect(store.getSnapshot()).toBe(store.getSnapshot());
  });

  it("does not unwind the caller when a subscriber throws, reporting it on its own task", async () => {
    const store = createActivityStore();
    const thrown = new Error("subscriber failed");
    const quiet = vi.fn();
    const unsubscribe = store.subscribe(() => {
      throw thrown;
    });
    store.subscribe(quiet);

    // The rethrow lands on its own task, where the runner would report it as an
    // unhandled error; this test owns that task while it runs.
    const runnerListeners = process.listeners("uncaughtException");
    process.removeAllListeners("uncaughtException");
    const reported: unknown[] = [];
    const capture = (error: unknown): void => {
      reported.push(error);
    };
    process.on("uncaughtException", capture);
    try {
      expect(() => store.begin("t", {})).not.toThrow();
      expect(quiet).toHaveBeenCalledTimes(1);
      expect(reported).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(reported).toEqual([thrown]);
    } finally {
      process.off("uncaughtException", capture);
      for (const listener of runnerListeners)
        process.on("uncaughtException", listener);
      unsubscribe();
    }
  });

  it("stops notifying an unsubscribed listener", () => {
    const store = createActivityStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.begin("t", {});
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.begin("t", {});
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("activity-feed: Clear", () => {
  it("drops running entries too and makes a later settle a no-op", () => {
    const store = createActivityStore();
    const running = store.begin("t", {});
    const settled = store.begin("u", {});
    store.settle(settled.id, { ok: true });
    expect(store.getSnapshot()).toHaveLength(2);
    store.clear();
    expect(store.getSnapshot()).toEqual([]);
    expect(store.getPresence()).toEqual(IDLE_PRESENCE);
    store.settle(running.id, { ok: true });
    expect(store.getSnapshot()).toEqual([]);
  });

  it("notifies subscribers only when there was something to clear", () => {
    const store = createActivityStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.clear();
    expect(listener).not.toHaveBeenCalled();
    store.begin("t", {});
    store.clear();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
