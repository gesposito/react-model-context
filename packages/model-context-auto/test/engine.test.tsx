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
