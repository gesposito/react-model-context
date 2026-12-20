// The growth guard, against the three ways a derived set grows without bound:
// a control that renames itself on every render, controls whose names differ
// only in a number, and controls the page took away and never brought back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { App, FULL, setup, sleep, start, teardown } from "./support/todomvc";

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

/** The agent-visible half of the current tool set, for a byte-for-byte comparison. */
const descriptors = (tools: Array<Record<string, unknown>>): string =>
  JSON.stringify(
    tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.annotations,
    })),
  );

/** A page of nothing but page-level buttons: every intent the engine holds is one of them. */
function Buttons({
  labels,
  onClick,
}: {
  labels: string[];
  onClick?: (label: string) => void;
}) {
  return (
    <div>
      {labels.map((label) => (
        <button key={label} onClick={() => onClick?.(label)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** A toggle whose label carries the live tool count, the shape that grew a set to hundreds. */
function LiveCountToggle({ count }: { count: number }) {
  const [clicks, setClicks] = useState(0);
  return (
    <div>
      <button
        onClick={() => setClicks((value) => value + 1)}
      >{`WebMCP on · ${count} tools`}</button>
      <span data-testid="clicks">{clicks}</span>
    </div>
  );
}

interface BoardTodo {
  id: string;
  title: string;
}

function BoardRow({ todo }: { todo: BoardTodo }) {
  return <li>{todo.title}</li>;
}

function BoardList({ todos }: { todos: BoardTodo[] }) {
  return (
    <ul>
      {todos.map((todo) => (
        <BoardRow key={todo.id} todo={todo} />
      ))}
    </ul>
  );
}

/** Page-level buttons, and behind them a keyed list with an entry field that mounts later. */
function LateList({ labels, list }: { labels: string[]; list: boolean }) {
  const [todos, setTodos] = useState<BoardTodo[]>([]);
  return (
    <div>
      <Buttons labels={labels} />
      {list ? (
        <div>
          <input
            aria-label="New Todo Input"
            type="text"
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              const title = event.currentTarget.value.trim();
              if (title)
                setTodos((current) =>
                  current.concat({
                    id: `placeholder-id-${current.length + 1}`,
                    title,
                  }),
                );
            }}
          />
          <BoardList todos={todos} />
        </div>
      ) : null}
    </div>
  );
}

/** Nine more page-level buttons around a page that already has one. */
const NINE = [
  "Alpha",
  "Bravo",
  "Charlie",
  "Delta",
  "Echo",
  "Foxtrot",
  "Golf",
  "Hotel",
  "India",
];

/** A dialog whose button exists only while it is open. */
function HelpDialog({ open }: { open: boolean }) {
  return <div>{open ? <button onClick={() => {}}>Got it</button> : null}</div>;
}

describe("Name stability for a control whose accessible name changes", () => {
  it("keeps the tool a control first produced when its label counts the tools", async () => {
    const h = await setup();
    await h.render(<LiveCountToggle count={21} />);
    const controller = start(h);
    await h.fake.settle();

    expect(h.names()).toEqual(["webmcp_on_21_tools"]);
    const registrations = h.fake.calls.register.length;
    const changes = h.registry.budget.changes;

    await h.render(<LiveCountToggle count={22} />);
    controller.rescan();
    await h.fake.settle();

    expect(h.names()).toEqual(["webmcp_on_21_tools"]);
    expect(controller.tools()).toEqual([
      {
        name: "webmcp_on_21_tools",
        kind: "button",
        status: "registered",
        reason: null,
      },
    ]);
    expect(h.fake.calls.register).toHaveLength(registrations);
    expect(h.fake.calls.abort).toHaveLength(0);
    expect(h.registry.budget.changes).toBe(changes);

    // Still bound to that button: the call reaches the control the page shows now.
    const result = await h.call("webmcp_on_21_tools");
    expect(result.ok).toBe(true);
    expect(
      h.container.querySelector('[data-testid="clicks"]')!.textContent,
    ).toBe("1");
  });

  it("follows the control to the element a re-render put in its place", async () => {
    const h = await setup();
    const clicked: string[] = [];
    await h.render(
      <Buttons
        labels={["Page 1 of 5"]}
        onClick={(label) => clicked.push(label)}
      />,
    );
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(["page_1_of_5"]);

    // A different key means a different element, so the intent has to re-anchor.
    await h.render(
      <Buttons
        labels={["Page 2 of 5"]}
        onClick={(label) => clicked.push(label)}
      />,
    );
    controller.rescan();
    await h.fake.settle();

    expect(h.names()).toEqual(["page_1_of_5"]);
    await h.call("page_1_of_5");
    expect(clicked).toEqual(["Page 2 of 5"]);
  });
});

describe("Bounded growth", () => {
  it("does not register a button whose slug differs from an existing one only in digits", async () => {
    const h = await setup();
    await h.render(<Buttons labels={["Page 1 of 5"]} />);
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(["page_1_of_5"]);

    await h.render(<Buttons labels={["Page 1 of 5", "Page 2 of 5"]} />);
    controller.rescan();
    await h.fake.settle();

    expect(h.names()).toEqual(["page_1_of_5"]);
    expect(controller.tools()).toHaveLength(1);
    expect(h.fake.calls.register).toHaveLength(1);
  });

  it("stops at maxTools, warns once and reports the rest as capped", async () => {
    const h = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await h.render(
        <Buttons labels={["One", "Two", "Three", "Four", "Five"]} />,
      );
      const controller = start(h, { maxTools: 3 });
      await h.fake.settle();

      expect(h.names()).toEqual(["one", "three", "two"]);
      expect(controller.tools()).toEqual([
        { name: "one", kind: "button", status: "registered", reason: null },
        { name: "two", kind: "button", status: "registered", reason: null },
        { name: "three", kind: "button", status: "registered", reason: null },
        { name: "four", kind: "button", status: "released", reason: "capped" },
        { name: "five", kind: "button", status: "released", reason: "capped" },
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain("maxTools");

      controller.rescan();
      await h.fake.settle();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(h.fake.calls.register).toHaveLength(3);
    } finally {
      warn.mockRestore();
    }
  });

  it("reports the capped candidates nearest the cut and no more of them", async () => {
    const h = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // Twelve buttons against three slots: nine of them find no slot, and the
      // report a status panel renders stays bounded by the cap.
      await h.render(
        <Buttons labels={["One", "Two", "Three", "Four", ...NINE]} />,
      );
      const controller = start(h, { maxTools: 3 });
      await h.fake.settle();

      expect(h.names()).toEqual(["one", "three", "two"]);
      expect(controller.tools()).toEqual([
        { name: "one", kind: "button", status: "registered", reason: null },
        { name: "two", kind: "button", status: "registered", reason: null },
        { name: "three", kind: "button", status: "registered", reason: null },
        { name: "four", kind: "button", status: "released", reason: "capped" },
        { name: "alpha", kind: "button", status: "released", reason: "capped" },
        { name: "bravo", kind: "button", status: "released", reason: "capped" },
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  it("gives the structural tools their slots before the page-level buttons", async () => {
    const h = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // A TodoMVC brings six structural tools and one page-level button of its
      // own ("Clear completed"); the nine that follow it are all that a cap of
      // eight leaves room for two of.
      await h.render(
        <App
          initial={[
            { id: "a", title: "One", completed: false },
            { id: "b", title: "Two", completed: true },
          ]}
        >
          <Buttons labels={NINE} />
        </App>,
      );
      const controller = start(h, { maxTools: 8 });
      await h.fake.settle();

      expect(h.names()).toEqual([...FULL, "alpha"].sort());
      expect(
        controller.tools().filter((tool) => tool.reason === "capped"),
      ).toEqual(
        [
          "bravo",
          "charlie",
          "delta",
          "echo",
          "foxtrot",
          "golf",
          "hotel",
          "india",
        ].map((name) => ({
          name,
          kind: "button",
          status: "released",
          reason: "capped",
        })),
      );
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("takes a button's slot for a list that mounts later, in one tool-set change", async () => {
    const h = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await h.render(
        <LateList list={false} labels={["One", "Two", "Three", "Four"]} />,
      );
      const controller = start(h, { maxTools: 4 });
      await h.fake.settle();
      expect(h.names()).toEqual(["four", "one", "three", "two"]);
      const registrations = h.fake.calls.register.length;
      const yielded = descriptors(
        (h.fake.tools() as unknown as Array<Record<string, unknown>>).filter(
          (tool) => ["three", "four"].includes(tool.name as string),
        ),
      );
      // The counter a ChatGPT-style host reads: the registry coalesces every
      // registration and release of one task into a single observed change.
      const changes = h.registry.budget.changes;

      await h.render(
        <LateList list labels={["One", "Two", "Three", "Four"]} />,
      );
      controller.rescan();
      await h.fake.settle();

      expect(h.names()).toEqual(["add_todo", "list_todos", "one", "two"]);
      expect(controller.tools()).toEqual([
        { name: "one", kind: "button", status: "registered", reason: null },
        { name: "two", kind: "button", status: "registered", reason: null },
        { name: "three", kind: "button", status: "released", reason: "capped" },
        { name: "four", kind: "button", status: "released", reason: "capped" },
        {
          name: "list_todos",
          kind: "list",
          status: "registered",
          reason: null,
        },
        { name: "add_todo", kind: "add", status: "registered", reason: null },
      ]);
      expect(h.fake.calls.abort.map((call) => call.name)).toEqual([
        "three",
        "four",
      ]);
      expect(
        h.fake.calls.register.slice(registrations).map((call) => call.name),
      ).toEqual(["list_todos", "add_todo"]);
      expect(h.registry.budget.changes).toBe(changes + 1);

      // The first two buttons leave; the two that yielded take the slots back
      // with the descriptors they were holding all along.
      await h.render(<LateList list labels={["Three", "Four"]} />);
      controller.rescan();
      controller.rescan();
      await h.fake.settle();

      expect(h.names()).toEqual(["add_todo", "four", "list_todos", "three"]);
      expect(controller.tools()).toEqual([
        { name: "three", kind: "button", status: "registered", reason: null },
        { name: "four", kind: "button", status: "registered", reason: null },
        {
          name: "list_todos",
          kind: "list",
          status: "registered",
          reason: null,
        },
        { name: "add_todo", kind: "add", status: "registered", reason: null },
        { name: "one", kind: "button", status: "released", reason: "gone" },
        { name: "two", kind: "button", status: "released", reason: "gone" },
      ]);
      expect(
        descriptors(
          (h.fake.tools() as unknown as Array<Record<string, unknown>>).filter(
            (tool) => ["three", "four"].includes(tool.name as string),
          ),
        ),
      ).toBe(yielded);
    } finally {
      warn.mockRestore();
    }
  });

  it("bounds the records it keeps for controls that came and went", async () => {
    const h = await setup();
    const controller = start(h, { maxTools: 3 });
    await h.fake.settle();

    // A toast per name: each one registers a tool, then leaves the page for
    // good. Nothing shares a slug, so the digit fold never merges two of them.
    const names = [
      "ada",
      "bo",
      "cy",
      "dee",
      "eve",
      "fay",
      "gil",
      "hal",
      "ivy",
      "jo",
      "kit",
      "lou",
    ];
    for (const name of names) {
      await h.render(<Buttons labels={[`Undo delete of ${name}`]} />);
      controller.rescan();
      await h.render(<Buttons labels={[]} />);
      controller.rescan();
      controller.rescan();
    }
    await h.fake.settle();

    expect(h.names()).toEqual([]);
    // The reported set is bounded by maxTools too, and holds the newest releases.
    expect(controller.tools()).toEqual([
      {
        name: "undo_delete_of_jo",
        kind: "button",
        status: "released",
        reason: "gone",
      },
      {
        name: "undo_delete_of_kit",
        kind: "button",
        status: "released",
        reason: "gone",
      },
      {
        name: "undo_delete_of_lou",
        kind: "button",
        status: "released",
        reason: "gone",
      },
    ]);
  });

  it("reports a control that came back into a full cap once, as capped", async () => {
    const h = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await h.render(<Buttons labels={["Undo"]} />);
      const controller = start(h, { maxTools: 1 });
      await h.fake.settle();
      expect(h.names()).toEqual(["undo"]);

      // "Undo" leaves and "Redo" takes the one slot the cap allows.
      await h.render(<Buttons labels={["Redo"]} />);
      controller.rescan();
      controller.rescan();
      controller.rescan();
      await h.fake.settle();
      expect(h.names()).toEqual(["redo"]);
      expect(controller.tools()).toEqual([
        { name: "redo", kind: "button", status: "registered", reason: null },
        { name: "undo", kind: "button", status: "released", reason: "gone" },
      ]);

      // "Undo" comes back with nothing free: one record for it, the fresher one.
      await h.render(<Buttons labels={["Redo", "Undo"]} />);
      controller.rescan();
      await h.fake.settle();

      expect(h.names()).toEqual(["redo"]);
      expect(controller.tools()).toEqual([
        { name: "redo", kind: "button", status: "registered", reason: null },
        { name: "undo", kind: "button", status: "released", reason: "capped" },
      ]);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("Tools of controls that are gone are released", () => {
  it("releases a dialog's button after two scans and registers it again unchanged", async () => {
    const h = await setup();
    await h.render(<HelpDialog open />);
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(["got_it"]);
    const descriptor = descriptors(
      h.fake.tools() as unknown as Array<Record<string, unknown>>,
    );

    await h.render(<HelpDialog open={false} />);
    await settleScan();
    await h.fake.settle();
    // One scan is not enough: an element replaced in a single commit costs nothing.
    expect(h.names()).toEqual(["got_it"]);
    expect(controller.tools()).toEqual([
      { name: "got_it", kind: "button", status: "registered", reason: null },
    ]);

    controller.rescan();
    await h.fake.settle();
    expect(h.names()).toEqual([]);
    expect(controller.tools()).toEqual([
      { name: "got_it", kind: "button", status: "released", reason: "gone" },
    ]);
    expect(h.fake.calls.abort.map((call) => call.name)).toEqual(["got_it"]);

    await h.render(<HelpDialog open />);
    await settleScan();
    await h.fake.settle();
    expect(h.names()).toEqual(["got_it"]);
    expect(
      descriptors(h.fake.tools() as unknown as Array<Record<string, unknown>>),
    ).toBe(descriptor);
    expect(controller.tools()).toEqual([
      { name: "got_it", kind: "button", status: "registered", reason: null },
    ]);
  });

  it("hands a list's slots to the live buttons when the list unmounts", async () => {
    const h = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await h.render(
        <LateList list labels={["One", "Two", "Three", "Four"]} />,
      );
      const controller = start(h, { maxTools: 4 });
      await h.fake.settle();
      expect(h.names()).toEqual(["add_todo", "list_todos", "one", "two"]);
      const structure = descriptors(
        (h.fake.tools() as unknown as Array<Record<string, unknown>>).filter(
          (tool) => ["list_todos", "add_todo"].includes(tool.name as string),
        ),
      );

      // The list leaves the page. Its two tools would otherwise answer for
      // something that is not rendered, holding slots two live buttons need.
      await h.render(
        <LateList list={false} labels={["One", "Two", "Three", "Four"]} />,
      );
      await settleScan();
      await h.fake.settle();
      // One scan is not enough: an element replaced in a single commit costs nothing.
      expect(h.names()).toEqual(["add_todo", "list_todos", "one", "two"]);

      controller.rescan();
      await h.fake.settle();

      expect(h.names()).toEqual(["four", "one", "three", "two"]);
      expect(controller.tools()).toEqual([
        {
          name: "list_todos",
          kind: "list",
          status: "released",
          reason: "gone",
        },
        { name: "add_todo", kind: "add", status: "released", reason: "gone" },
        { name: "one", kind: "button", status: "registered", reason: null },
        { name: "two", kind: "button", status: "registered", reason: null },
        { name: "three", kind: "button", status: "registered", reason: null },
        { name: "four", kind: "button", status: "registered", reason: null },
      ]);

      // The list comes back and takes its slots again, descriptors unchanged.
      await h.render(
        <LateList list labels={["One", "Two", "Three", "Four"]} />,
      );
      controller.rescan();
      await h.fake.settle();

      expect(h.names()).toEqual(["add_todo", "list_todos", "one", "two"]);
      expect(
        descriptors(
          (h.fake.tools() as unknown as Array<Record<string, unknown>>).filter(
            (tool) => ["list_todos", "add_todo"].includes(tool.name as string),
          ),
        ),
      ).toBe(structure);
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps a tool whose control is still on the page but opted out", async () => {
    const h = await setup();
    await h.render(<Buttons labels={["Undo"]} />);
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(["undo"]);

    h.container.querySelector("button")!.setAttribute("data-webmcp", "ignore");
    controller.rescan();
    controller.rescan();
    await h.fake.settle();

    expect(h.names()).toEqual([]);
    expect(controller.tools()).toEqual([
      { name: "undo", kind: "button", status: "released", reason: "ignored" },
    ]);

    h.container.querySelector("button")!.removeAttribute("data-webmcp");
    controller.rescan();
    await h.fake.settle();
    expect(h.names()).toEqual(["undo"]);
  });
});
