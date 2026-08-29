// `<AutoTools>` around an app: what it renders, which registry it registers
// through, and how a hook that claims a derived name takes it over. The page
// fixture and the harness are the engine package's, so both sides of the
// subpath are exercised against the same TodoMVC.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { App, FULL, setup, teardown } from "../../model-context-auto/test/support/todomvc";
import { AutoTools, SCOPE_ATTRIBUTE, startAutoTools } from "../src/auto/index";

beforeEach(() => {
  location.hash = "";
});

afterEach(teardown);

describe("AutoTools renders its children unchanged", () => {
  it("adds no wrapper element and derives from the whole document", async () => {
    const h = await setup();
    await h.render(
      <>
        <App initial={[{ id: "a", title: "Outside", completed: false }]} />
        <AutoTools registry={h.registry}>
          <p>placeholder child</p>
        </AutoTools>
      </>,
    );
    await h.fake.settle();

    expect([...h.container.children].map((element) => element.tagName)).toEqual(["HEADER", "MAIN", "FOOTER", "P"]);
    expect(h.container.querySelector(`[${SCOPE_ATTRIBUTE}]`)).toBeNull();
    expect(h.names()).toEqual(FULL);
    const listing = await h.call("list_todos");
    expect(listing.todos.map((todo: { title: string }) => todo.title)).toEqual(["Outside"]);

    await h.render(<App initial={[{ id: "a", title: "Outside", completed: false }]} />);
    await h.fake.settle();
    expect(h.names()).toEqual([]);
  });

  it("emits the children and nothing else on the server", () => {
    expect(
      renderToString(
        <AutoTools>
          <p>placeholder child</p>
        </AutoTools>,
      ),
    ).toBe("<p>placeholder child</p>");
    const wrapped = renderToString(
      <AutoTools subtree>
        <p>placeholder child</p>
      </AutoTools>,
    );
    expect(wrapped).toContain('<div style="display:contents"');
    expect(wrapped).toContain(`${SCOPE_ATTRIBUTE}=""`);
    expect(wrapped).toContain("<p>placeholder child</p>");
    expect(renderToString(<AutoTools />)).toBe("");
  });

  it("re-exports the engine entry point", () => {
    expect(startAutoTools).toBeTypeOf("function");
  });
});

describe("subtree scope", () => {
  it("derives from the display:contents wrapper only, and beats root", async () => {
    const h = await setup();
    await h.render(
      <>
        <App initial={[{ id: "a", title: "Outside", completed: false }]} />
        <AutoTools registry={h.registry} subtree root={h.container}>
          <p>placeholder child</p>
        </AutoTools>
      </>,
    );
    await h.fake.settle();

    const scope = h.container.querySelector<HTMLElement>(`[${SCOPE_ATTRIBUTE}]`)!;
    expect(scope.tagName).toBe("DIV");
    expect(scope.style.display).toBe("contents");
    expect(scope.parentElement).toBe(h.container);
    expect([...scope.children].map((element) => element.tagName)).toEqual(["P"]);
    // The list is inside `root` but outside the scope, so it stays out.
    expect(h.names()).toEqual([]);
    expect(h.fake.calls.register).toHaveLength(0);

    await h.render(
      <AutoTools registry={h.registry} subtree root={h.container}>
        <App initial={[{ id: "b", title: "Inside", completed: false }]} />
      </AutoTools>,
    );
    await h.fake.settle();
    expect(h.container.querySelector(`[${SCOPE_ATTRIBUTE}] > header`)).not.toBeNull();
    expect(h.names()).toEqual(FULL);
    const listing = await h.call("list_todos");
    expect(listing.todos.map((todo: { title: string }) => todo.title)).toEqual(["Inside"]);
  });
});

describe("Props follow the engine", () => {
  it("restarts the engine when prefix, discover or maxResultItems change", async () => {
    const h = await setup();
    await h.render(
      <AutoTools registry={h.registry} root={h.container}>
        <App initial={[{ id: "a", title: "One", completed: false }]} />
      </AutoTools>,
    );
    await h.fake.settle();
    expect(h.names()).toEqual(FULL);

    await h.render(
      <AutoTools registry={h.registry} root={h.container} prefix="todo_">
        <App initial={[{ id: "a", title: "One", completed: false }]} />
      </AutoTools>,
    );
    await h.fake.settle();
    expect(h.names()).toEqual(FULL.map((name) => `todo_${name}`));

    await h.render(
      <AutoTools registry={h.registry} root={h.container} prefix="todo_" maxResultItems={1}>
        <App initial={[{ id: "a", title: "One", completed: false }]} />
      </AutoTools>,
    );
    await h.fake.settle();
    const listing = await h.call("todo_list_todos");
    expect(listing.todos).toHaveLength(1);

    await h.render(
      <AutoTools registry={h.registry} root={h.container} prefix="todo_" maxResultItems={1} discover="controls">
        <App initial={[{ id: "a", title: "One", completed: false }]} />
      </AutoTools>,
    );
    await h.fake.settle();
    expect(h.names()).toEqual(["todo_add_item", "todo_clear_completed", "todo_delete_todo", "todo_set_filter"]);
  });

  it("reads onTool live, without restarting", async () => {
    const h = await setup();
    const record = (kinds: string[]) => (def: { name: string }, meta: { kind: string }) => {
      kinds.push(`${meta.kind}:${def.name}`);
      return undefined;
    };
    const first: string[] = [];
    const second: string[] = [];

    await h.render(
      <AutoTools registry={h.registry} root={h.container} onTool={record(first)}>
        <App />
      </AutoTools>,
    );
    await h.fake.settle();
    expect(first).toEqual(["list:list_todos", "add:add_todo", "button:clear_completed", "filter:set_filter"]);
    const registrations = h.fake.calls.register.length;

    await h.render(
      <AutoTools registry={h.registry} root={h.container} onTool={record(second)}>
        <App />
      </AutoTools>,
    );
    await h.fake.settle();
    // No restart: the tools registered once and the new callback is the live one.
    expect(h.fake.calls.register).toHaveLength(registrations);
    expect(h.fake.calls.abort).toHaveLength(0);
    expect(second).toEqual([]);

    await h.call("add_todo", { text: "One" });
    await h.fake.settle();
    expect(second).toEqual(["set:set_todo_completed", "edit:edit_todo", "delete:delete_todo"]);
    expect(first).toHaveLength(4);
  });
});
