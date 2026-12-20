// Opt-in mode: the same TodoMVC the rest of the suite derives seven tools from,
// with `mode: "opt-in"`, where a control is a candidate only while the nearest
// `data-webmcp` marker above it says `derive`. The markers are set on the
// rendered DOM rather than in the fixture, because that is how a page toggles
// them from state.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App, FULL, setup, sleep, start, teardown } from "./support/todomvc";

beforeEach(() => {
  location.hash = "";
});

afterEach(teardown);

// The observer's callback is a microtask that schedules the scan on a timer, so
// the scan an attribute change causes lands one turn after it.
const settleScan = async (): Promise<void> => {
  await sleep(0);
  await sleep(0);
};

describe("Opt-in mode derives only marked controls", () => {
  it("takes the one marked button and leaves the list, the entry field and the filters", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: true }]} />,
    );
    h.container
      .querySelector("button.clear-completed")!
      .setAttribute("data-webmcp", "derive");

    const controller = start(h, { mode: "opt-in" });
    await h.fake.settle();

    expect(h.names()).toEqual(["clear_completed"]);
    expect(controller.tools()).toEqual([
      {
        name: "clear_completed",
        kind: "button",
        status: "registered",
        reason: null,
      },
    ]);
    // The tool the page marked works like any other derived one.
    await expect(h.call("clear_completed")).resolves.toMatchObject({
      ok: true,
      action: "clear_completed",
    });
    expect(h.titles()).toEqual([]);
  });

  it("derives the whole page again when the root carries the marker", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: false }]} />,
    );
    h.container.setAttribute("data-webmcp", "derive");

    start(h, { mode: "opt-in" });
    await h.fake.settle();

    expect(h.names()).toEqual(FULL);
  });

  it("derives a list marked after the scan and releases it as ignored when the marker goes", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: false }]} />,
    );
    const controller = start(h, { mode: "opt-in" });
    await h.fake.settle();
    expect(h.names()).toEqual([]);

    const list = h.container.querySelector("ul.todo-list")!;
    list.setAttribute("data-webmcp", "derive");
    await settleScan();
    await h.fake.settle();

    // The list and the per-row tools; the entry field and the filter links are
    // outside the marked subtree and stay out.
    expect(h.names()).toEqual([
      "delete_todo",
      "edit_todo",
      "list_todos",
      "set_todo_completed",
    ]);
    const listing = await h.call("list_todos");
    expect(listing.todos.map((todo: { title: string }) => todo.title)).toEqual([
      "One",
    ]);

    list.removeAttribute("data-webmcp");
    await settleScan();
    await h.fake.settle();

    expect(h.names()).toEqual([]);
    expect(
      controller
        .tools()
        .every(
          (tool) => tool.status === "released" && tool.reason === "ignored",
        ),
    ).toBe(true);
    expect(
      controller
        .tools()
        .map((tool) => tool.name)
        .sort(),
    ).toEqual(["delete_todo", "edit_todo", "list_todos", "set_todo_completed"]);
  });
});
