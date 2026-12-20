// The tool set the engine derives from the TodoMVC fixture: which tools exist,
// what their descriptors say, and that a control the page model cannot reach
// yields nothing.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useState } from "react";
import { App, CORE, FULL, setup, start, teardown } from "./support/todomvc";

interface Note {
  id: string;
  text: string;
}

/** A list whose entry field is submitted by its form, not by a key handler. */
function NoteList({ notes }: { notes: Note[] }) {
  return (
    <ul>
      {notes.map((note) => (
        <NoteRow key={note.id} note={note} />
      ))}
    </ul>
  );
}

function NoteRow({ note }: { note: Note }) {
  return <li>{note.text}</li>;
}

function FormApp() {
  const [notes, setNotes] = useState<Note[]>([]);
  return (
    <div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const field = event.currentTarget.elements.namedItem(
            "note",
          ) as HTMLInputElement;
          if (field.value.trim())
            setNotes((current) =>
              current.concat({
                id: `note-${current.length + 1}`,
                text: field.value,
              }),
            );
        }}
      >
        <input name="note" type="text" placeholder="What needs writing?" />
      </form>
      <NoteList notes={notes} />
    </div>
  );
}

/** The agent-visible half of a descriptor, for a byte-for-byte comparison. */
const descriptors = (
  tools: Array<Record<string, unknown>>,
  names: string[],
): string =>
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
    const before = descriptors(
      h.fake.tools() as unknown as Array<Record<string, unknown>>,
      CORE,
    );

    const listed = h.fake.tools().find((tool) => tool.name === "list_todos")!;
    expect(JSON.parse(listed.inputSchema as string)).toEqual({
      type: "object",
      properties: {},
      additionalProperties: false,
    });
    expect(listed.description).toContain(
      "Read-only snapshot of the todos list",
    );
    const add = h.fake.tools().find((tool) => tool.name === "add_todo")!;
    expect(add.description).toContain('"New Todo Input"');
    expect(JSON.parse(add.inputSchema as string).required).toEqual(["text"]);

    const added = await h.call("add_todo", { text: "Buy milk" });
    expect(added.ok).toBe(true);
    await h.fake.settle();

    expect(h.names()).toEqual(FULL);
    expect(h.fake.calls.register).toHaveLength(7);
    expect(h.fake.calls.abort).toHaveLength(0);
    expect(
      descriptors(
        h.fake.tools() as unknown as Array<Record<string, unknown>>,
        CORE,
      ),
    ).toBe(before);

    const setTool = h.fake
      .tools()
      .find((tool) => tool.name === "set_todo_completed")!;
    const schema = JSON.parse(setTool.inputSchema as string);
    expect(Object.keys(schema.properties).sort()).toEqual([
      "all",
      "completed",
      "id",
      "title",
    ]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.id.description).toContain("list_todos");
    const editTool = h.fake.tools().find((tool) => tool.name === "edit_todo")!;
    expect(JSON.parse(editTool.inputSchema as string).required).toEqual([
      "newTitle",
    ]);
    expect(h.warn).toEqual([]);
  });

  it("names the tools after the array prop when the current filter renders zero rows", async () => {
    const h = await setup();
    location.hash = "#/completed";
    await h.render(
      <App initial={[{ id: "a", title: "Active only", completed: false }]} />,
    );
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
});

describe("Annotations and sensitivity", () => {
  // Chrome 153 is the first client that reflects consequentialHint back through
  // getTools(), so the annotations are read on that preset.
  it("marks a click tool consequential and every derived tool untrusted", async () => {
    const h = await setup("chrome153");
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: false }]} />,
    );
    start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(FULL);

    const annotations = Object.fromEntries(
      h.fake
        .tools()
        .map((tool) => [tool.name, tool.annotations ?? {}] as const),
    );
    for (const name of FULL)
      expect(annotations[name], name).toMatchObject({
        untrustedContentHint: true,
      });
    expect(annotations.list_todos).toMatchObject({ readOnlyHint: true });
    expect(annotations.clear_completed).toMatchObject({
      consequentialHint: true,
    });
    expect(annotations.delete_todo).toMatchObject({ consequentialHint: true });
    expect(annotations.set_todo_completed).not.toMatchObject({
      consequentialHint: true,
    });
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
    expect(
      (h.container.querySelector("input[type=password]") as HTMLInputElement)
        .value,
    ).toBe("");
  });
});

describe("Filter derivation", () => {
  it("derives one set_filter tool with an enum of the hash links' slugs", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: false }]} />,
    );
    start(h);
    await h.fake.settle();

    const filter = h.fake.tools().find((tool) => tool.name === "set_filter")!;
    expect(
      JSON.parse(filter.inputSchema as string).properties.filter.enum,
    ).toEqual(["all", "active", "completed"]);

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
    await h.render(
      <App initial={[{ id: "a", title: "Active only", completed: false }]} />,
    );
    start(h);
    await h.fake.settle();

    const listing = await h.call("list_todos");
    expect(listing.todos).toEqual([
      { id: "a", title: "Active only", completed: false, visible: false },
    ]);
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
      counts: {
        before: { total: 0 },
        after: { total: 1, completed: 0, remaining: 1 },
      },
      filter: "all",
      truncated: false,
      total: 1,
    });
    expect(result.diff.added).toEqual([
      {
        id: expect.stringMatching(/^placeholder-id-/),
        title: "Buy milk",
        completed: false,
      },
    ]);
    expect(result.diff.removed).toEqual([]);
    expect(result.diff.changed).toEqual([]);
    expect(result.diff.truncated).toBe(false);
    expect(result.todos).toEqual([
      {
        id: result.diff.added[0].id,
        title: "Buy milk",
        completed: false,
        visible: true,
      },
    ]);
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
    expect(cleared.diff.removed).toEqual([
      { id: "2", title: "Walk dog", completed: true },
    ]);
    expect(cleared.counts).toEqual({
      before: { total: 2, completed: 1, remaining: 1 },
      after: { total: 1, completed: 0, remaining: 1 },
    });
    expect(h.titles()).toEqual([{ title: "Buy milk", completed: false }]);
  });

  it("caps every list in a result at maxResultItems and flags the cut", async () => {
    const h = await setup();
    await h.render(
      <App
        initial={["a", "b", "c"].map((id) => ({
          id,
          title: `Todo ${id}`,
          completed: false,
        }))}
      />,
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
    await h.render(
      <App initial={[{ id: "1", title: "Only", completed: false }]} />,
    );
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
    expect(unknownFilter).toMatchObject({
      ok: false,
      error: { code: "invalid_args" },
    });
    expect(unknownFilter.error.message).toContain("all, active, completed");

    // "Clear completed" is hidden while nothing is completed.
    const hidden = await h.call("clear_completed");
    expect(hidden).toMatchObject({
      ok: false,
      error: { code: "unavailable" },
      total: 1,
    });

    const currentFilter = await h.call("set_filter", { filter: "all" });
    expect(currentFilter).toMatchObject({
      ok: true,
      noop: true,
      filter: "all",
    });
  });

  it("answers no_effect when the app adds nothing for the text", async () => {
    const h = await setup();
    await h.render(<App />);
    start(h);
    await h.fake.settle();

    // The fixture's entry ignores a value React never saw as a change; typing
    // through a stubbed setter leaves the app with nothing to add.
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!;
    Object.defineProperty(HTMLInputElement.prototype, "value", {
      ...setter,
      set(this: HTMLInputElement, _value: string) {
        setter.set!.call(this, "");
      },
    });
    try {
      const result = await h.call("add_todo", { text: "Never typed" });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "no_effect" },
        total: 0,
      });
    } finally {
      Object.defineProperty(HTMLInputElement.prototype, "value", setter);
    }
    expect(h.titles()).toEqual([]);
  });

  it("answers internal when something in the call path throws, and never rethrows", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "1", title: "Only", completed: true }]} />,
    );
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
        error: {
          code: "internal",
          message: "placeholder: the page threw during the click",
        },
      });
    } finally {
      HTMLElement.prototype.click = click;
    }
    expect(h.titles()).toHaveLength(1);
    await expect(h.call("list_todos")).resolves.toMatchObject({
      ok: true,
      total: 1,
    });
  });

  it("answers internal when the read-only list tool cannot read the page", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "1", title: "Only", completed: false }]} />,
    );
    start(h);
    await h.fake.settle();

    // The list tool re-scans and re-learns before it answers; a page that
    // throws while it does owes the same typed failure as an action tool.
    const queryAll = Element.prototype.querySelectorAll;
    Element.prototype.querySelectorAll = function throwing(): never {
      throw new Error("placeholder: the page threw during the scan");
    };
    let result: Record<string, any>;
    try {
      result = await h.call("list_todos");
    } finally {
      Element.prototype.querySelectorAll = queryAll;
    }
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "internal",
        message: "placeholder: the page threw during the scan",
      },
      counts: { total: 1 },
      filter: "all",
      total: 1,
    });
    expect(result.todos).toHaveLength(1);
    await expect(h.call("list_todos")).resolves.toMatchObject({
      ok: true,
      total: 1,
    });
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
      expect(errors.join(" ")).toContain(
        "placeholder: the app's handler threw",
      );
      await expect(
        h.call("add_todo", { text: "Still working" }),
      ).resolves.toMatchObject({ ok: true });
      expect(h.titles()).toEqual([
        { title: "Still working", completed: false },
      ]);
    } finally {
      window.removeEventListener("error", onError, true);
    }
  });
});

describe("Per-row tools target by id or text", () => {
  it("runs the canonical scenario end to end with one registration per tool", async () => {
    const h = await setup();
    await h.render(<App />);
    start(h);
    await h.fake.settle();

    await h.call("add_todo", { text: "Buy milk" });
    await h.call("add_todo", { text: "Walk dog" });
    await h.call("add_todo", { text: "Read book" });
    await h.fake.settle();
    expect(h.names()).toEqual(FULL);

    const toggled = await h.call("set_todo_completed", { title: "Walk dog" });
    expect(toggled.ok).toBe(true);
    expect(toggled.diff.changed).toEqual([
      expect.objectContaining({
        before: expect.objectContaining({ completed: false }),
        after: expect.objectContaining({ completed: true }),
      }),
    ]);
    expect(toggled.counts.after).toEqual({
      total: 3,
      completed: 1,
      remaining: 2,
    });

    const cleared = await h.call("clear_completed");
    expect(cleared.diff.removed).toEqual([
      expect.objectContaining({ title: "Walk dog" }),
    ]);
    expect(h.titles()).toEqual([
      { title: "Buy milk", completed: false },
      { title: "Read book", completed: false },
    ]);

    const edited = await h.call("edit_todo", {
      title: "Read book",
      newTitle: "Read a book",
    });
    expect(edited.ok).toBe(true);
    expect(edited.diff.changed).toEqual([
      expect.objectContaining({
        before: expect.objectContaining({ title: "Read book" }),
        after: expect.objectContaining({ title: "Read a book" }),
      }),
    ]);

    const filtered = await h.call("set_filter", { filter: "active" });
    expect(filtered.filter).toBe("active");
    expect(location.hash).toBe("#/active");

    const listing = await h.call("list_todos");
    expect(listing.todos.map((todo: { title: string }) => todo.title)).toEqual([
      "Buy milk",
      "Read a book",
    ]);

    const deleted = await h.call("delete_todo", { title: "Buy milk" });
    expect(deleted.diff.removed).toEqual([
      expect.objectContaining({ title: "Buy milk" }),
    ]);
    expect(deleted.counts.after.total).toBe(1);

    await h.fake.settle();
    expect(h.fake.calls.register).toHaveLength(7);
    expect(h.fake.calls.abort).toHaveLength(0);
    expect(h.names()).toEqual(FULL);
  });

  it("toggles the row it found by text and reports before and after", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "1", title: "Milk", completed: false }]} />,
    );
    start(h);
    await h.fake.settle();

    const result = await h.call("set_todo_completed", { title: "Milk" });
    expect(result.ok).toBe(true);
    expect(result.diff.changed).toEqual([
      {
        id: "1",
        before: { id: "1", title: "Milk", completed: false },
        after: { id: "1", title: "Milk", completed: true },
      },
    ]);
    expect(h.titles()).toEqual([{ title: "Milk", completed: true }]);
  });

  it("flags every row through the bulk checkbox when all are shown", async () => {
    const h = await setup();
    await h.render(
      <App
        initial={[
          { id: "1", title: "One", completed: false },
          { id: "2", title: "Two", completed: false },
        ]}
      />,
    );
    start(h);
    await h.fake.settle();

    const bulk =
      h.container.querySelector<HTMLInputElement>("input.toggle-all")!;
    const clicks: Element[] = [];
    bulk.addEventListener("click", () => clicks.push(bulk));

    const result = await h.call("set_todo_completed", { all: true });
    expect(result.ok).toBe(true);
    expect(clicks).toHaveLength(1);
    expect(h.titles()).toEqual([
      { title: "One", completed: true },
      { title: "Two", completed: true },
    ]);
    expect(result.counts.after).toEqual({
      total: 2,
      completed: 2,
      remaining: 0,
    });
    await expect(
      h.call("set_todo_completed", { all: true }),
    ).resolves.toMatchObject({ ok: true, noop: true });
  });

  it("fails with ambiguous, not_found and unsupported instead of acting", async () => {
    const h = await setup();
    await h.render(
      <App
        initial={[
          { id: "1", title: "Same", completed: false },
          { id: "2", title: "Same", completed: false },
        ]}
      />,
    );
    start(h);
    await h.fake.settle();

    const ambiguous = await h.call("delete_todo", { title: "Same" });
    expect(ambiguous).toMatchObject({
      ok: false,
      error: { code: "ambiguous" },
    });
    expect(ambiguous.candidates).toEqual([
      { id: "1", title: "Same", completed: false },
      { id: "2", title: "Same", completed: false },
    ]);
    expect(h.titles()).toHaveLength(2);

    const notFound = await h.call("set_todo_completed", { title: "Missing" });
    expect(notFound).toMatchObject({
      ok: false,
      error: { code: "not_found" },
      counts: { total: 2 },
      filter: "all",
    });

    const noTarget = await h.call("edit_todo", { newTitle: "x" });
    expect(noTarget).toMatchObject({
      ok: false,
      error: { code: "invalid_args" },
    });
    expect(noTarget.error.message).toContain("list_todos");

    const emptyEdit = await h.call("edit_todo", { id: "1", newTitle: "  " });
    expect(emptyEdit).toMatchObject({
      ok: false,
      error: { code: "invalid_args" },
    });
    expect(emptyEdit.error.message).toContain("delete_todo");

    // A row whose remove button the app took away has no delete affordance.
    for (const button of h.container.querySelectorAll("button.destroy"))
      button.remove();
    const unsupported = await h.call("delete_todo", { id: "1" });
    expect(unsupported).toMatchObject({
      ok: false,
      error: { code: "unsupported" },
    });
    expect(h.titles()).toHaveLength(2);

    const byId = await h.call("set_todo_completed", { id: "2" });
    expect(byId.ok).toBe(true);
    expect(h.titles()[1]).toEqual({ title: "Same", completed: true });
  });
});

describe("Hidden rows are reached through the filters", () => {
  it("switches the filter for an edit, restores it and says so in the result", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "Milk", completed: true }]} />,
    );
    start(h);
    await h.fake.settle();
    location.hash = "#/active";
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.titles()).toEqual([]);

    const result = await h.call("edit_todo", {
      title: "Milk",
      newTitle: "Oat milk",
    });
    expect(result.ok).toBe(true);
    expect(result.filterSwitched).toBe("all -> active");
    expect(result.filter).toBe("active");
    expect(location.hash).toBe("#/active");
    expect(result.diff.changed).toEqual([
      expect.objectContaining({
        after: expect.objectContaining({ title: "Oat milk" }),
      }),
    ]);
  });

  it("fails with not_rendered when no filter renders the row", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "Milk", completed: false }]} />,
    );
    start(h);
    await h.fake.settle();

    // Every filter link gone, and a filter in force that renders nothing.
    location.hash = "#/completed";
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (const anchor of h.container.querySelectorAll("ul.filters a"))
      anchor.remove();
    const result = await h.call("delete_todo", { id: "a" });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "not_rendered" },
      total: 1,
    });
    expect(h.titles()).toEqual([]);
  });
});

describe("Calls are serialised", () => {
  it("runs two adds that were never awaited one after the other", async () => {
    const h = await setup();
    await h.render(<App />);
    start(h);
    await h.fake.settle();

    const [first, second] = await Promise.all([
      h.call("add_todo", { text: "First" }),
      h.call("add_todo", { text: "Second" }),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(
      first.diff.added.map((todo: { title: string }) => todo.title),
    ).toEqual(["First"]);
    expect(
      second.diff.added.map((todo: { title: string }) => todo.title),
    ).toEqual(["Second"]);
    expect(second.total).toBe(2);
    expect(h.titles().map((todo) => todo.title)).toEqual(["First", "Second"]);
  });
});

describe('Opt-out with data-webmcp="ignore"', () => {
  it("releases the tools of a target that opted out and re-acquires them unchanged", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: false }]} />,
    );
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(FULL);
    const before = descriptors(
      h.fake.tools() as unknown as Array<Record<string, unknown>>,
      FULL,
    );

    h.container.querySelector("main")!.setAttribute("data-webmcp", "ignore");
    await h.fake.settle();
    expect(h.names()).toEqual(CORE.filter((name) => name !== "list_todos"));
    expect(
      controller.tools().find((tool) => tool.name === "list_todos"),
    ).toMatchObject({
      status: "released",
      reason: "ignored",
    });
    expect(h.fake.calls.abort.map((call) => call.name).sort()).toEqual([
      "delete_todo",
      "edit_todo",
      "list_todos",
      "set_todo_completed",
    ]);

    h.container.querySelector("main")!.removeAttribute("data-webmcp");
    await h.fake.settle();
    expect(h.names()).toEqual(FULL);
    expect(
      descriptors(
        h.fake.tools() as unknown as Array<Record<string, unknown>>,
        FULL,
      ),
    ).toBe(before);
  });

  it("never derives from a subtree that opted out before it started", async () => {
    const h = await setup();
    await h.render(
      <div data-webmcp="ignore">
        <App initial={[{ id: "a", title: "One", completed: false }]} />
      </div>,
    );
    start(h);
    await h.fake.settle();
    expect(h.names()).toEqual([]);
    expect(h.fake.calls.register).toHaveLength(0);
  });

  it("derives a control marked derive inside an ignored subtree", async () => {
    const h = await setup();
    await h.render(
      <div data-webmcp="ignore">
        <App initial={[{ id: "a", title: "One", completed: true }]} />
      </div>,
    );
    h.container
      .querySelector("button.clear-completed")!
      .setAttribute("data-webmcp", "derive");
    start(h);
    await h.fake.settle();

    // The nearest marker wins, so one button comes back out of the whole app.
    expect(h.names()).toEqual(["clear_completed"]);
  });

  it("fails with unavailable when the target opts out between the scan and the call", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: true }]} />,
    );
    start(h);
    await h.fake.settle();

    h.container.querySelector("footer")!.setAttribute("data-webmcp", "ignore");
    const result = await h.call("clear_completed");
    expect(result).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(h.titles()).toHaveLength(1);
  });
});

describe("Authored tools replace derived ones by name", () => {
  it("hands the name to an authored tool and takes it back when the claim is released", async () => {
    const h = await setup();
    await h.render(<App />);
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(CORE);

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
    await h.fake.settle();

    expect(authored.status).toBe("registered");
    expect(
      h.fake.tools().filter((tool) => tool.name === "add_todo"),
    ).toHaveLength(1);
    expect(
      h.fake.tools().find((tool) => tool.name === "add_todo")!.description,
    ).toBe("placeholder authored add tool");
    expect(
      controller.tools().find((tool) => tool.name === "add_todo"),
    ).toMatchObject({
      status: "released",
      reason: "overridden",
    });
    await expect(h.call("add_todo", { text: "x" })).resolves.toEqual({
      ok: true,
      authored: true,
    });
    expect(h.titles()).toEqual([]);

    authored.release();
    await h.fake.settle();
    expect(
      controller.tools().find((tool) => tool.name === "add_todo"),
    ).toMatchObject({
      status: "registered",
      reason: null,
    });
    expect(
      h.fake.tools().find((tool) => tool.name === "add_todo")!.description,
    ).toContain("New Todo Input");
    await expect(
      h.call("add_todo", { text: "Derived again" }),
    ).resolves.toMatchObject({ ok: true });
    expect(h.titles().map((todo) => todo.title)).toEqual(["Derived again"]);
  });

  it("never acquires a name application code claimed before it started", async () => {
    const h = await setup();
    await h.render(<App />);
    const authored = h.registry.acquire(
      {
        name: "list_todos",
        description: "placeholder authored list",
        annotations: { readOnlyHint: true },
        execute: () => [],
      },
      { source: "app" },
    );
    await h.fake.settle();

    start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(CORE);
    expect(
      h.fake.calls.register.filter((call) => call.name === "list_todos"),
    ).toHaveLength(1);
    expect(authored.status).toBe("registered");
    expect(h.warn).toEqual([]);
  });
});

describe("Prefix, onTool and discover", () => {
  it("prepends the prefix, drops a vetoed kind and takes a replacement definition", async () => {
    const h = await setup();
    await h.render(<App />);
    const controller = start(h, {
      prefix: "todo_",
      onTool: (def, meta) => {
        if (meta.kind === "filter") return false;
        if (meta.kind === "add")
          return { ...def, description: "placeholder replacement description" };
        return undefined;
      },
    });
    await h.fake.settle();

    expect(h.names()).toEqual([
      "todo_add_todo",
      "todo_clear_completed",
      "todo_list_todos",
    ]);
    expect(
      h.fake.tools().find((tool) => tool.name === "todo_add_todo")!.description,
    ).toBe("placeholder replacement description");
    expect(
      controller.tools().find((tool) => tool.kind === "filter"),
    ).toMatchObject({
      status: "released",
      reason: "vetoed",
    });
  });

  it('discover: "controls" keeps the entry, the buttons and the filters and skips the list', async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: false }]} />,
    );
    start(h, { discover: "controls" });
    await h.fake.settle();

    expect(h.names()).toEqual([
      "add_item",
      "clear_completed",
      "delete_todo",
      "set_filter",
    ]);
    const added = await h.call("add_item", { text: "Two" });
    expect(added).toMatchObject({ ok: true, unverified: true });
    expect(h.titles().map((todo) => todo.title)).toEqual(["One", "Two"]);
  });
});

describe("Entry field derivation: the submit strategy", () => {
  it("types into a field whose form has a React onSubmit and submits it", async () => {
    const h = await setup();
    await h.render(<FormApp />);
    start(h);
    await h.fake.settle();

    expect(h.names()).toEqual(["add_note", "list_notes"]);
    const add = h.fake.tools().find((tool) => tool.name === "add_note")!;
    expect(add.description).toContain("submits the form");
    expect(add.description).toContain('"What needs writing?"');

    const result = await h.call("add_note", { text: "Buy milk" });
    expect(result).toMatchObject({ ok: true, action: "add" });
    expect(result.diff.added).toEqual([{ id: "note-1", text: "Buy milk" }]);
    expect(
      [...h.container.querySelectorAll("ul > li")].map((li) => li.textContent),
    ).toEqual(["Buy milk"]);
  });
});
