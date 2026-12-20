// The controller's lifecycle: what `stop()` does to an in-flight call, what
// `rescan()` forces, and how much scanning a burst of DOM mutations costs.
//
// A scan is counted through the one query it makes for the page-level buttons,
// so the count is the number of times the engine re-read the page.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  App,
  CORE,
  FULL,
  setup,
  sleep,
  start,
  teardown,
} from "./support/todomvc";

const BUTTON_QUERY = 'button, [role="button"]';

// The observer's callback is a microtask that schedules the scan on a timer, so
// the scan lands one turn after the mutation.
const settleScan = async (): Promise<void> => {
  await sleep(0);
  await sleep(0);
};

/** Counts the engine's scans of `root` until the returned function is called. */
const countScans = (
  root: HTMLElement,
): { count: () => number; restore: () => void } => {
  const original = root.querySelectorAll.bind(root);
  let scans = 0;
  Object.defineProperty(root, "querySelectorAll", {
    configurable: true,
    value: (selector: string) => {
      if (selector === BUTTON_QUERY) scans += 1;
      return original(selector);
    },
  });
  return {
    count: () => scans,
    restore: () => {
      delete (root as unknown as Record<string, unknown>).querySelectorAll;
    },
  };
};

beforeEach(() => {
  location.hash = "";
});

afterEach(teardown);

describe("Lifecycle", () => {
  it("stop() lets an in-flight call finish, then releases every derived tool", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: false }]} />,
    );
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(FULL);

    const pending = h.call("list_todos");
    while (h.fake.calls.execute.length === 0) await Promise.resolve();
    controller.stop();

    await expect(pending).resolves.toMatchObject({ ok: true, total: 1 });
    await h.fake.settle();
    expect(h.names()).toEqual([]);
    expect(h.fake.calls.abort).toHaveLength(7);
    expect(controller.tools().every((tool) => tool.status === "released")).toBe(
      true,
    );
    controller.stop();
    controller.rescan();
    expect(h.names()).toEqual([]);
  });

  it("coalesces the DOM mutations of one task into a single scan", async () => {
    const h = await setup();
    await h.render(<App />);
    const controller = start(h);
    await h.fake.settle();

    const scans = countScans(h.container);
    try {
      for (let i = 0; i < 5; i += 1)
        h.container.append(document.createElement("span"));
      await settleScan();
      expect(scans.count()).toBe(1);

      h.container.append(document.createElement("span"));
      await settleScan();
      expect(scans.count()).toBe(2);

      controller.rescan();
      expect(scans.count()).toBe(3);

      controller.stop();
      h.container.append(document.createElement("span"));
      await settleScan();
      expect(scans.count()).toBe(3);
    } finally {
      scans.restore();
    }
  });

  it("rescan() derives a control whose change the observer's filter does not carry", async () => {
    const h = await setup();
    await h.render(
      <App>
        <button className="later" onClick={() => {}} />
      </App>,
    );
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(CORE);

    // A nameless button yields no tool; the aria-label that names it is an
    // attribute the observer does not watch, so only rescan() sees it.
    h.container
      .querySelector("button.later")!
      .setAttribute("aria-label", "Undo");
    await settleScan();
    expect(h.names()).toEqual(CORE);

    controller.rescan();
    await h.fake.settle();
    expect(h.names()).toEqual([...CORE, "undo"].sort());
  });
});
