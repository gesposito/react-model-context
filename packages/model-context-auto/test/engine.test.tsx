// The tool set the engine derives from the TodoMVC fixture: which tools exist,
// what their descriptors say, and that a control the page model cannot reach
// yields nothing.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App, CORE, FULL, setup, start, teardown } from "./support/todomvc";

/** The agent-visible half of a descriptor, for a byte-for-byte comparison. */
const descriptors = (tools: Array<Record<string, unknown>>, names: string[]): string =>
  JSON.stringify(
    tools
      .filter((tool) => names.includes(tool.name as string))
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      })),
  );

beforeEach(() => {
  location.hash = "";
});

afterEach(teardown);

describe("List derivation from an array prop", () => {
  it("derives four tools from an empty list and seven once a row exists, with stable descriptors", async () => {
    const h = await setup();
    await h.render(<App />);
    start(h);
    await h.fake.settle();

    expect(h.names()).toEqual(CORE);
    expect(h.fake.calls.register.map((call) => call.name).sort()).toEqual(CORE);
    const before = descriptors(h.fake.tools() as unknown as Array<Record<string, unknown>>, CORE);

    const listed = h.fake.tools().find((tool) => tool.name === "list_todos")!;
    expect(JSON.parse(listed.inputSchema as string)).toEqual({
      type: "object",
      properties: {},
      additionalProperties: false,
    });
    expect(listed.description).toContain("Read-only snapshot of the todos list");
    const add = h.fake.tools().find((tool) => tool.name === "add_todo")!;
    expect(add.description).toContain('"New Todo Input"');
    expect(JSON.parse(add.inputSchema as string).required).toEqual(["text"]);

    const added = await h.call("add_todo", { text: "Buy milk" });
    expect(added.ok).toBe(true);
    await h.fake.settle();

    expect(h.names()).toEqual(FULL);
    expect(h.fake.calls.register).toHaveLength(7);
    expect(h.fake.calls.abort).toHaveLength(0);
    expect(descriptors(h.fake.tools() as unknown as Array<Record<string, unknown>>, CORE)).toBe(before);

    const setTool = h.fake.tools().find((tool) => tool.name === "set_todo_completed")!;
    const schema = JSON.parse(setTool.inputSchema as string);
    expect(Object.keys(schema.properties).sort()).toEqual(["all", "completed", "id", "title"]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.id.description).toContain("list_todos");
    const editTool = h.fake.tools().find((tool) => tool.name === "edit_todo")!;
    expect(JSON.parse(editTool.inputSchema as string).required).toEqual(["newTitle"]);
    expect(h.warn).toEqual([]);
  });

  it("names the tools after the array prop when the current filter renders zero rows", async () => {
    const h = await setup();
    location.hash = "#/completed";
    await h.render(<App initial={[{ id: "a", title: "Active only", completed: false }]} />);
    expect(h.container.querySelectorAll("ul.todo-list > li")).toHaveLength(0);

    start(h);
    await h.fake.settle();
    expect(h.names()).toEqual([...CORE, "set_todo_completed"].sort());
  });
});

describe("Page-level button derivation", () => {
  it("registers one click tool per distinct accessible name and none for a nameless button", async () => {
    const h = await setup();
    const clicks: string[] = [];
    await h.render(
      <App>
        <button onClick={() => clicks.push("first")}>Undo</button>
        <button onClick={() => clicks.push("second")}>Undo</button>
        <button onClick={() => clicks.push("nameless")} />
      </App>,
    );
    start(h);
    await h.fake.settle();

    expect(h.names()).toEqual([...CORE, "undo"].sort());
    await h.call("undo");
    expect(clicks).toEqual(["first"]);
  });

  // Chrome 153 is the first client that reflects consequentialHint back through
  // getTools(), so the annotations are read on that preset.
  it("marks a click tool consequential and every derived tool untrusted", async () => {
    const h = await setup("chrome153");
    await h.render(<App initial={[{ id: "a", title: "One", completed: false }]} />);
    start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(FULL);

    const annotations = Object.fromEntries(
      h.fake.tools().map((tool) => [tool.name, tool.annotations ?? {}] as const),
    );
    for (const name of FULL) expect(annotations[name], name).toMatchObject({ untrustedContentHint: true });
    expect(annotations.list_todos).toMatchObject({ readOnlyHint: true });
    expect(annotations.clear_completed).toMatchObject({ consequentialHint: true });
    expect(annotations.delete_todo).toMatchObject({ consequentialHint: true });
    expect(annotations.set_todo_completed).not.toMatchObject({ consequentialHint: true });
  });
});

describe("Entry field derivation", () => {
  it("binds add_<item> to the first text-like field with a React onKeyDown", async () => {
    const h = await setup();
    await h.render(<App />);
    start(h);
    await h.fake.settle();

    const result = await h.call("add_todo", { text: "Milk" });
    expect(result.ok).toBe(true);
    expect(h.titles()).toEqual([{ title: "Milk", completed: false }]);
  });

  it("skips a password field before the entry in DOM order", async () => {
    const h = await setup();
    await h.render(
      <>
        <input type="password" aria-label="Password" onKeyDown={() => {}} />
        <App />
      </>,
    );
    start(h);
    await h.fake.settle();

    expect(h.names()).toEqual(CORE);
    const add = h.fake.tools().find((tool) => tool.name === "add_todo")!;
    expect(add.description).toContain('"New Todo Input"');
    await h.call("add_todo", { text: "Milk" });
    expect(h.titles()).toEqual([{ title: "Milk", completed: false }]);
    expect((h.container.querySelector("input[type=password]") as HTMLInputElement).value).toBe("");
  });
});

describe("Filter derivation", () => {
  it("derives one set_filter tool with an enum of the hash links' slugs", async () => {
    const h = await setup();
    await h.render(<App initial={[{ id: "a", title: "One", completed: false }]} />);
    start(h);
    await h.fake.settle();

    const filter = h.fake.tools().find((tool) => tool.name === "set_filter")!;
    expect(JSON.parse(filter.inputSchema as string).properties.filter.enum).toEqual(["all", "active", "completed"]);

    const result = await h.call("set_filter", { filter: "active" });
    expect(result.ok).toBe(true);
    expect(location.hash).toBe("#/active");
  });
});

describe("Snapshot results", () => {
  it("returns filter, counts, the items and totals for a list with one flagged row", async () => {
    const h = await setup();
    await h.render(
      <App
        initial={[
          { id: "1", title: "Buy milk", completed: false },
          { id: "2", title: "Walk dog", completed: true },
        ]}
      />,
    );
    start(h);
    await h.fake.settle();

    const listing = await h.call("list_todos");
    expect(listing).toEqual({
      ok: true,
      filter: "all",
      counts: { total: 2, completed: 1, remaining: 1 },
      todos: [
        { id: "1", title: "Buy milk", completed: false, visible: true },
        { id: "2", title: "Walk dog", completed: true, visible: true },
      ],
      truncated: false,
      total: 2,
    });
  });

  it("marks a record the current filter hides with visible: false", async () => {
    const h = await setup();
    location.hash = "#/completed";
    await h.render(<App initial={[{ id: "a", title: "Active only", completed: false }]} />);
    start(h);
    await h.fake.settle();

    const listing = await h.call("list_todos");
    expect(listing.todos).toEqual([{ id: "a", title: "Active only", completed: false, visible: false }]);
    expect(listing.filter).toBe("completed");
    expect(listing.total).toBe(1);
  });
});

describe("Every action result carries the diff and counts", () => {
  it("wraps an add in a before/after diff, counts and the updated list", async () => {
    const h = await setup();
    await h.render(<App />);
    start(h);
    await h.fake.settle();

    const result = await h.call("add_todo", { text: "Buy milk" });
    expect(result).toMatchObject({
      ok: true,
      action: "add",
      counts: { before: { total: 0 }, after: { total: 1, completed: 0, remaining: 1 } },
      filter: "all",
      truncated: false,
      total: 1,
    });
    expect(result.diff.added).toEqual([
      { id: expect.stringMatching(/^placeholder-id-/), title: "Buy milk", completed: false },
    ]);
    expect(result.diff.removed).toEqual([]);
    expect(result.diff.changed).toEqual([]);
    expect(result.diff.truncated).toBe(false);
    expect(result.todos).toEqual([{ id: result.diff.added[0].id, title: "Buy milk", completed: false, visible: true }]);
  });

  it("reports the rows a page-level button removed", async () => {
    const h = await setup();
    await h.render(
      <App
        initial={[
          { id: "1", title: "Buy milk", completed: false },
          { id: "2", title: "Walk dog", completed: true },
        ]}
      />,
    );
    start(h);
    await h.fake.settle();

    const cleared = await h.call("clear_completed");
    expect(cleared.ok).toBe(true);
    expect(cleared.action).toBe("clear_completed");
    expect(cleared.diff.removed).toEqual([{ id: "2", title: "Walk dog", completed: true }]);
    expect(cleared.counts).toEqual({
      before: { total: 2, completed: 1, remaining: 1 },
      after: { total: 1, completed: 0, remaining: 1 },
    });
    expect(h.titles()).toEqual([{ title: "Buy milk", completed: false }]);
  });

  it("caps every list in a result at maxResultItems and flags the cut", async () => {
    const h = await setup();
    await h.render(
      <App initial={["a", "b", "c"].map((id) => ({ id, title: `Todo ${id}`, completed: false }))} />,
    );
    start(h, { maxResultItems: 2 });
    await h.fake.settle();

    const listing = await h.call("list_todos");
    expect(listing.todos).toHaveLength(2);
    expect(listing.truncated).toBe(true);
    expect(listing.total).toBe(3);
    expect(listing.counts).toEqual({ total: 3, completed: 0, remaining: 3 });

    const cleared = await h.call("clear_completed");
    expect(cleared.todos).toHaveLength(2);
    expect(cleared.truncated).toBe(true);
    expect(cleared.total).toBe(3);
  });
});

describe("Typed failures, never exceptions", () => {
  it("answers invalid_args, unavailable and no_effect with the current snapshot", async () => {
    const h = await setup();
    await h.render(<App initial={[{ id: "1", title: "Only", completed: false }]} />);
    start(h);
    await h.fake.settle();

    const blank = await h.call("add_todo", { text: "   " });
    expect(blank).toMatchObject({
      ok: false,
      error: { code: "invalid_args" },
      counts: { total: 1 },
      filter: "all",
      total: 1,
    });
    expect(blank.todos).toHaveLength(1);
    expect(h.titles()).toHaveLength(1);

    const unknownFilter = await h.call("set_filter", { filter: "bogus" });
    expect(unknownFilter).toMatchObject({ ok: false, error: { code: "invalid_args" } });
    expect(unknownFilter.error.message).toContain("all, active, completed");

    // "Clear completed" is hidden while nothing is completed.
    const hidden = await h.call("clear_completed");
    expect(hidden).toMatchObject({ ok: false, error: { code: "unavailable" }, total: 1 });

    const currentFilter = await h.call("set_filter", { filter: "all" });
    expect(currentFilter).toMatchObject({ ok: true, noop: true, filter: "all" });
  });

  it("answers no_effect when the app adds nothing for the text", async () => {
    const h = await setup();
    await h.render(<App />);
    start(h);
    await h.fake.settle();

    // The fixture's entry ignores a value React never saw as a change; typing
    // through a stubbed setter leaves the app with nothing to add.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
    Object.defineProperty(HTMLInputElement.prototype, "value", {
      ...setter,
      set(this: HTMLInputElement, _value: string) {
        setter.set!.call(this, "");
      },
    });
    try {
      const result = await h.call("add_todo", { text: "Never typed" });
      expect(result).toMatchObject({ ok: false, error: { code: "no_effect" }, total: 0 });
    } finally {
      Object.defineProperty(HTMLInputElement.prototype, "value", setter);
    }
    expect(h.titles()).toEqual([]);
  });

  it("answers internal when something in the call path throws, and never rethrows", async () => {
    const h = await setup();
    await h.render(<App initial={[{ id: "1", title: "Only", completed: true }]} />);
    start(h);
    await h.fake.settle();

    const click = HTMLElement.prototype.click;
    HTMLElement.prototype.click = function throwing(): never {
      throw new Error("placeholder: the page threw during the click");
    };
    try {
      const result = await h.call("clear_completed");
      expect(result).toMatchObject({
        ok: false,
        error: { code: "internal", message: "placeholder: the page threw during the click" },
      });
    } finally {
      HTMLElement.prototype.click = click;
    }
    expect(h.titles()).toHaveLength(1);
    await expect(h.call("list_todos")).resolves.toMatchObject({ ok: true, total: 1 });
  });

  it("keeps the page working when an app click handler throws", async () => {
    const h = await setup();
    const errors: string[] = [];
    // A React event handler's exception never reaches dispatchEvent; the page
    // reports it globally instead, which the test absorbs.
    const onError = (event: ErrorEvent): void => {
      errors.push(event.message);
      event.preventDefault();
    };
    window.addEventListener("error", onError, true);
    try {
      await h.render(
        <App>
          <button
            onClick={() => {
              throw new Error("placeholder: the app's handler threw");
            }}
          >
            Boom
          </button>
        </App>,
      );
      start(h);
      await h.fake.settle();

      const result = await h.call("boom");
      expect(result.ok).toBe(true);
      expect(result.diff.changed).toEqual([]);
      expect(errors.join(" ")).toContain("placeholder: the app's handler threw");
      await expect(h.call("add_todo", { text: "Still working" })).resolves.toMatchObject({ ok: true });
      expect(h.titles()).toEqual([{ title: "Still working", completed: false }]);
    } finally {
      window.removeEventListener("error", onError, true);
    }
  });
});
