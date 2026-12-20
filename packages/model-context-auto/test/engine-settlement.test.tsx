// What settling costs after boot. Every registration the engine makes is
// acknowledged by the client, and every acknowledgement notifies the registry;
// a notification can only change what the registry knows, so the engine answers
// it by re-reading the claims and nothing else. The scan keeps the DOM half —
// the opt-out subtree — to itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setup, sleep, start, teardown } from "./support/todomvc";

beforeEach(() => {
  location.hash = "";
});

afterEach(teardown);

// The observer's callback is a microtask that schedules the scan on a timer, so
// the scan a DOM change causes lands one turn after it.
const settleScan = async (): Promise<void> => {
  await sleep(0);
  await sleep(0);
};

/** Drains the microtask queue without letting a macrotask through. */
const microtasks = async (turns = 20): Promise<void> => {
  for (let index = 0; index < turns; index += 1) await Promise.resolve();
};

/** A page of nothing but page-level buttons: every intent the engine holds is one of them. */
function Buttons({ labels }: { labels: string[] }) {
  return (
    <div>
      {labels.map((label) => (
        <button key={label} onClick={() => {}}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** A button under a wrapper the page can opt out of after the fact. */
function Toolbar() {
  return (
    <div data-testid="toolbar">
      <button onClick={() => {}}>Clear completed</button>
    </div>
  );
}

// Forty labels that share no slug and carry no digit, so each one is an intent
// of its own and the digit fold never merges two of them.
const letter = (index: number): string => String.fromCharCode(97 + index);
const forty = Array.from(
  { length: 40 },
  (_, index) => `Action ${letter(Math.floor(index / 5))}${letter(index % 5)}`,
);

describe("Registry notifications cost no DOM work", () => {
  it("reads no DOM while the client acknowledges the tools it just registered", async () => {
    const h = await setup();
    await h.render(<Buttons labels={forty} />);

    const controller = start(h, { maxTools: 40 });
    // The spies go up between the boot scan and the first acknowledgement, so
    // everything they see belongs to the settlement path.
    const closest = vi.spyOn(Element.prototype, "closest");
    const queryDocument = vi.spyOn(Document.prototype, "querySelectorAll");
    const queryElement = vi.spyOn(Element.prototype, "querySelectorAll");
    const isClaimed = vi.spyOn(h.registry, "isClaimed");
    try {
      await h.fake.settle();

      expect(isClaimed.mock.calls.length).toBeGreaterThanOrEqual(40);
      expect(closest).not.toHaveBeenCalled();
      expect(queryDocument).not.toHaveBeenCalled();
      expect(queryElement).not.toHaveBeenCalled();
    } finally {
      isClaimed.mockRestore();
      queryElement.mockRestore();
      queryDocument.mockRestore();
      closest.mockRestore();
    }

    expect(h.names()).toHaveLength(40);
    expect(controller.tools()).toHaveLength(40);
    expect(
      controller
        .tools()
        .every((tool) => tool.status === "registered" && tool.reason === null),
    ).toBe(true);
  });

  it("asks about the names holding a slot and no more, whatever else the page renders", async () => {
    const h = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await h.render(<Buttons labels={forty} />);
      const controller = start(h, { maxTools: 8 });
      await h.fake.settle();
      const held = h.names();
      expect(held).toHaveLength(8);
      expect(controller.tools().some((tool) => tool.reason === "capped")).toBe(
        true,
      );

      const authored = h.registry.acquire(
        {
          name: "placeholder_authored_tool",
          description:
            "placeholder authored tool that shares no name with a derived one",
          execute: () => ({ ok: true }),
        },
        { source: "app", owner: "PlaceholderComponent" },
      );
      await h.fake.settle();

      // One notification, from a name no derived tool carries: the pass behind
      // it costs a claim lookup per slot, not one per candidate on the page.
      const isClaimed = vi.spyOn(h.registry, "isClaimed");
      try {
        authored.release();
        await microtasks();

        const asked = isClaimed.mock.calls.map((call) => call[0]);
        expect(asked).toHaveLength(8);
        expect(new Set(asked)).toEqual(new Set(held));
      } finally {
        isClaimed.mockRestore();
      }
    } finally {
      warn.mockRestore();
    }
  });

  it("still reads the opt-out subtree on the scan path", async () => {
    const h = await setup();
    await h.render(<Buttons labels={["Undo"]} />);
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(["undo"]);

    const closest = vi.spyOn(Element.prototype, "closest");
    try {
      controller.rescan();
      expect(closest).toHaveBeenCalled();
    } finally {
      closest.mockRestore();
    }
  });
});

describe("An authored claim is still answered before the next task", () => {
  it("releases the derived tool and serves the authored descriptor within the microtask", async () => {
    const h = await setup();
    await h.render(<Buttons labels={["Add todo"]} />);
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(["add_todo"]);

    let macrotaskRan = false;
    setTimeout(() => {
      macrotaskRan = true;
    }, 0);

    const authored = h.registry.acquire(
      {
        name: "add_todo",
        description: "placeholder authored add tool",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string" } },
          additionalProperties: false,
        },
        execute: () => ({ ok: true, authored: true }),
      },
      { source: "app", owner: "PlaceholderComponent" },
    );
    await microtasks();

    expect(macrotaskRan).toBe(false);
    expect(controller.tools()).toEqual([
      {
        name: "add_todo",
        kind: "button",
        status: "released",
        reason: "overridden",
      },
    ]);
    const listed = h.fake.tools().filter((tool) => tool.name === "add_todo");
    expect(listed).toHaveLength(1);
    expect(listed[0]!.description).toBe("placeholder authored add tool");

    authored.release();
    await h.fake.settle();
    expect(controller.tools()).toEqual([
      { name: "add_todo", kind: "button", status: "registered", reason: null },
    ]);
  });
});

describe("A subtree ignored after a notification is seen by the next scan", () => {
  it("keeps the tool across the notification and releases it on the scan the attribute triggers", async () => {
    const h = await setup();
    await h.render(<Toolbar />);
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(["clear_completed"]);

    h.container
      .querySelector('[data-testid="toolbar"]')!
      .setAttribute("data-webmcp", "ignore");

    // A notification of its own: the engine re-reads the claims, not the page.
    const unrelated = h.registry.acquire(
      {
        name: "placeholder_authored_tool",
        description:
          "placeholder authored tool that shares no name with a derived one",
        execute: () => ({ ok: true }),
      },
      { source: "app", owner: "PlaceholderComponent" },
    );
    await microtasks();

    expect(controller.tools()).toEqual([
      {
        name: "clear_completed",
        kind: "button",
        status: "registered",
        reason: null,
      },
    ]);

    await settleScan();
    await h.fake.settle();

    expect(controller.tools()).toEqual([
      {
        name: "clear_completed",
        kind: "button",
        status: "released",
        reason: "ignored",
      },
    ]);
    expect(h.names()).toEqual(["placeholder_authored_tool"]);
    unrelated.release();
  });
});
