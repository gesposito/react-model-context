import { afterEach, describe, expect, it, vi } from "vitest";
import {
  POLYFILL_MARKER,
  SERVER_SUPPORT_SNAPSHOT,
  createSupportStore,
  detectClient,
  findModelContext,
  originAgentClusterState,
  supportsDeclarativeTools,
} from "../src/detect";
import { FAKE_PRESETS, createFakeModelContext } from "../src/testing";
import type { ModelContextLike } from "../src/types";

const stubContext = (extra: Record<string, unknown> = {}): ModelContextLike =>
  ({
    registerTool() {},
    getTools: () => [],
    executeTool: async () => null,
    ...extra,
  }) as ModelContextLike;

class EventTargetContext extends EventTarget {
  registerTool(): void {}
  getTools(): [] {
    return [];
  }
  async executeTool(): Promise<null> {
    return null;
  }
}

describe("client-adapters: Client detection", () => {
  it("Four shapes: none, polyfill, chrome-native and chatgpt-shim", () => {
    expect(detectClient(undefined)).toBe("none");
    expect(detectClient({})).toBe("none");
    expect(detectClient(stubContext())).toBe("polyfill");
    expect(detectClient(new EventTargetContext())).toBe("chrome-native");
    expect(
      detectClient(Object.freeze(stubContext({ codexGetTools: () => [] }))),
    ).toBe("chatgpt-shim");
  });

  it.each(FAKE_PRESETS)("classifies the %s fake", (preset) => {
    const fake = createFakeModelContext({ preset });
    const expected =
      preset === "chatgpt"
        ? "chatgpt-shim"
        : preset === "polyfill"
          ? "polyfill"
          : "chrome-native";
    expect(detectClient(fake.modelContext)).toBe(expected);
  });

  it("Shim marker wins over shape: only a non-EventTarget carries the shim marker, so a hybrid is chrome-native", () => {
    class Hybrid extends EventTargetContext {
      codexGetTools(): [] {
        return [];
      }
    }
    expect(detectClient(new Hybrid())).toBe("chrome-native");
  });

  it("Polyfill marker wins over shape: a marked EventTarget and the installed polyfill preset are polyfills, chrome152 stays chrome-native", () => {
    const marked = new EventTargetContext();
    Object.defineProperty(marked, POLYFILL_MARKER, {
      value: true,
      enumerable: false,
    });
    expect(detectClient(marked)).toBe("polyfill");
    expect(Symbol.for("model-context.polyfill")).toBe(POLYFILL_MARKER);

    const polyfill = createFakeModelContext({ preset: "polyfill" });
    const uninstallPolyfill = polyfill.install();
    expect(
      detectClient((document as { modelContext?: unknown }).modelContext),
    ).toBe("polyfill");
    uninstallPolyfill();

    const chrome = createFakeModelContext({ preset: "chrome152" });
    const uninstall = chrome.install();
    expect(
      detectClient((document as { modelContext?: unknown }).modelContext),
    ).toBe("chrome-native");
    uninstall();
  });
});

describe("client-adapters: Finding the context", () => {
  afterEach(() => {
    delete (document as { modelContext?: unknown }).modelContext;
    delete (navigator as { modelContext?: unknown }).modelContext;
    delete (window as { originAgentCluster?: unknown }).originAgentCluster;
    delete (SubmitEvent.prototype as { respondWith?: unknown }).respondWith;
  });

  it("prefers document.modelContext over navigator.modelContext", () => {
    expect(findModelContext()).toBeUndefined();
    const fromNavigator = stubContext();
    (navigator as { modelContext?: unknown }).modelContext = fromNavigator;
    expect(findModelContext()).toBe(fromNavigator);
    const fromDocument = stubContext();
    (document as { modelContext?: unknown }).modelContext = fromDocument;
    expect(findModelContext()).toBe(fromDocument);
  });

  it("reports window.originAgentCluster only when it is a boolean", () => {
    expect(originAgentClusterState()).toBeUndefined();
    (window as { originAgentCluster?: unknown }).originAgentCluster = true;
    expect(originAgentClusterState()).toBe(true);
    (window as { originAgentCluster?: unknown }).originAgentCluster = false;
    expect(originAgentClusterState()).toBe(false);
    (window as { originAgentCluster?: unknown }).originAgentCluster = "yes";
    expect(originAgentClusterState()).toBeUndefined();
  });

  it("reports declarative tools from SubmitEvent.prototype.respondWith", () => {
    expect(supportsDeclarativeTools()).toBe(false);
    (SubmitEvent.prototype as { respondWith?: unknown }).respondWith = () => {};
    expect(supportsDeclarativeTools()).toBe(true);
  });
});

describe("client-adapters: Support store", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays unknown until start() and then reports the client kind", () => {
    const context = new EventTargetContext();
    const store = createSupportStore({ resolve: () => context });
    expect(store.getSnapshot()).toBe(SERVER_SUPPORT_SNAPSHOT);
    expect(store.getSnapshot()).toEqual({
      status: "unknown",
      client: "unknown",
      supported: false,
    });
    expect(store.getServerSnapshot()).toBe(SERVER_SUPPORT_SNAPSHOT);
    const listener = vi.fn();
    store.subscribe(listener);
    store.start();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toEqual({
      status: "available",
      client: "chrome-native",
      supported: true,
    });
    const before = store.getSnapshot();
    store.start();
    expect(store.getSnapshot()).toBe(before);
    expect(store.getServerSnapshot()).toBe(SERVER_SUPPORT_SNAPSHOT);
  });

  it("polls every 500 ms only when the context is absent at the first check", () => {
    vi.useFakeTimers();
    let context: ModelContextLike | undefined;
    const resolve = vi.fn(() => context);
    const store = createSupportStore({ resolve });
    const listener = vi.fn();
    store.subscribe(listener);
    const stop = store.start();
    expect(resolve).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(499);
    expect(resolve).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(resolve).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    expect(resolve).toHaveBeenCalledTimes(3);
    expect(store.getSnapshot().status).toBe("unknown");
    vi.advanceTimersByTime(200);
    context = new EventTargetContext();
    vi.advanceTimersByTime(300);
    expect(resolve).toHaveBeenCalledTimes(4);
    expect(store.getSnapshot()).toEqual({
      status: "available",
      client: "chrome-native",
      supported: true,
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it("settles on unavailable after the twentieth failed poll and leaves no timer", () => {
    vi.useFakeTimers();
    const resolve = vi.fn(() => undefined);
    const store = createSupportStore({ resolve });
    store.start();
    vi.advanceTimersByTime(500 * 19);
    expect(store.getSnapshot().status).toBe("unknown");
    vi.advanceTimersByTime(500);
    expect(resolve).toHaveBeenCalledTimes(21);
    expect(store.getSnapshot()).toEqual({
      status: "unavailable",
      client: "none",
      supported: false,
    });
    expect(vi.getTimerCount()).toBe(0);
    store.start();
    expect(vi.getTimerCount()).toBe(0);
    expect(store.getSnapshot().status).toBe("unavailable");
  });

  it("stops the poll when the last interested caller withdraws and resumes on the next start", () => {
    vi.useFakeTimers();
    const store = createSupportStore({
      resolve: () => undefined,
      pollAttempts: 3,
      pollIntervalMs: 10,
    });
    const stopA = store.start();
    const stopB = store.start();
    stopA();
    expect(vi.getTimerCount()).toBe(1);
    stopB();
    expect(vi.getTimerCount()).toBe(0);
    store.start();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(30);
    expect(store.getSnapshot().status).toBe("unavailable");
    store.stop();
  });

  it("checks on demand without ever starting a poll", () => {
    vi.useFakeTimers();
    let context: ModelContextLike | undefined;
    const store = createSupportStore({ resolve: () => context });
    expect(store.check().status).toBe("unknown");
    expect(vi.getTimerCount()).toBe(0);
    context = stubContext();
    expect(store.check()).toEqual({
      status: "available",
      client: "polyfill",
      supported: true,
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});
