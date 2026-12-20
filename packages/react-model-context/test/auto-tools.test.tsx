// `<AutoTools>` around an app: what it renders, which registry it registers
// through, and how a hook that claims a derived name takes it over. The page
// fixture and the harness are the engine package's, so both sides of the
// subpath are exercised against the same TodoMVC.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import {
  App,
  CORE,
  FULL,
  setup,
  sleep,
  teardown,
} from "../../model-context-auto/test/support/todomvc";
import { UNSUPPORTED_MESSAGE } from "model-context-auto";
import {
  AutoScope,
  AutoTools,
  HUD_TAG,
  SCOPE_ATTRIBUTE,
  startAutoTools,
} from "../src/auto/index";
import {
  ModelContextProvider,
  getDefaultRegistry,
  useWebMCPTool,
} from "../src/index";

/** An application tool claiming a name the deriver produces for the fixture. */
function AuthoredAdd() {
  useWebMCPTool({
    name: "add_todo",
    description: "placeholder authored add tool",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      additionalProperties: false,
    },
    execute: () => ({ ok: true, authored: true }),
  });
  return null;
}

/** Two page-level buttons behind a scope the test flips between derive and ignore. */
function Toolbar({ scope }: { scope: "derive" | "ignore" }) {
  const buttons = (
    <>
      <button onClick={() => {}}>Undo</button>
      <button onClick={() => {}}>Redo</button>
    </>
  );
  return scope === "derive" ? (
    <AutoScope derive>{buttons}</AutoScope>
  ) : (
    <AutoScope ignore>{buttons}</AutoScope>
  );
}

/** The observer's callback is a microtask that schedules the scan on a timer. */
const settleScan = async (): Promise<void> => {
  await sleep(0);
  await sleep(0);
};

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

    expect([...h.container.children].map((element) => element.tagName)).toEqual(
      ["HEADER", "MAIN", "FOOTER", "P"],
    );
    expect(h.container.querySelector(`[${SCOPE_ATTRIBUTE}]`)).toBeNull();
    expect(h.names()).toEqual(FULL);
    const listing = await h.call("list_todos");
    expect(listing.todos.map((todo: { title: string }) => todo.title)).toEqual([
      "Outside",
    ]);

    await h.render(
      <App initial={[{ id: "a", title: "Outside", completed: false }]} />,
    );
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

    const scope = h.container.querySelector<HTMLElement>(
      `[${SCOPE_ATTRIBUTE}]`,
    )!;
    expect(scope.tagName).toBe("DIV");
    expect(scope.style.display).toBe("contents");
    expect(scope.parentElement).toBe(h.container);
    expect([...scope.children].map((element) => element.tagName)).toEqual([
      "P",
    ]);
    // The list is inside `root` but outside the scope, so it stays out.
    expect(h.names()).toEqual([]);
    expect(h.fake.calls.register).toHaveLength(0);

    await h.render(
      <AutoTools registry={h.registry} subtree root={h.container}>
        <App initial={[{ id: "b", title: "Inside", completed: false }]} />
      </AutoTools>,
    );
    await h.fake.settle();
    expect(
      h.container.querySelector(`[${SCOPE_ATTRIBUTE}] > header`),
    ).not.toBeNull();
    expect(h.names()).toEqual(FULL);
    const listing = await h.call("list_todos");
    expect(listing.todos.map((todo: { title: string }) => todo.title)).toEqual([
      "Inside",
    ]);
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
      <AutoTools
        registry={h.registry}
        root={h.container}
        prefix="todo_"
        maxResultItems={1}
      >
        <App initial={[{ id: "a", title: "One", completed: false }]} />
      </AutoTools>,
    );
    await h.fake.settle();
    const listing = await h.call("todo_list_todos");
    expect(listing.todos).toHaveLength(1);

    await h.render(
      <AutoTools
        registry={h.registry}
        root={h.container}
        prefix="todo_"
        maxResultItems={1}
        discover="controls"
      >
        <App initial={[{ id: "a", title: "One", completed: false }]} />
      </AutoTools>,
    );
    await h.fake.settle();
    expect(h.names()).toEqual([
      "todo_add_item",
      "todo_clear_completed",
      "todo_delete_todo",
      "todo_set_filter",
    ]);
  });

  it("restarts into opt-in mode, where an unmarked page derives nothing", async () => {
    const h = await setup();
    await h.render(
      <AutoTools registry={h.registry} root={h.container}>
        <App initial={[{ id: "a", title: "One", completed: false }]} />
      </AutoTools>,
    );
    await h.fake.settle();
    expect(h.names()).toEqual(FULL);

    await h.render(
      <AutoTools registry={h.registry} root={h.container} mode="opt-in">
        <App initial={[{ id: "a", title: "One", completed: false }]} />
      </AutoTools>,
    );
    await h.fake.settle();
    expect(h.names()).toEqual([]);

    // Marking the app is all it takes to derive the same set again.
    h.container.setAttribute("data-webmcp", "derive");
    await settleScan();
    await h.fake.settle();
    expect(h.names()).toEqual(FULL);
    h.container.removeAttribute("data-webmcp");
  });

  it("reads onTool live, without restarting", async () => {
    const h = await setup();
    const record =
      (kinds: string[]) => (def: { name: string }, meta: { kind: string }) => {
        kinds.push(`${meta.kind}:${def.name}`);
        return undefined;
      };
    const first: string[] = [];
    const second: string[] = [];

    await h.render(
      <AutoTools
        registry={h.registry}
        root={h.container}
        onTool={record(first)}
      >
        <App />
      </AutoTools>,
    );
    await h.fake.settle();
    expect(first).toEqual([
      "list:list_todos",
      "add:add_todo",
      "button:clear_completed",
      "filter:set_filter",
    ]);
    const registrations = h.fake.calls.register.length;

    await h.render(
      <AutoTools
        registry={h.registry}
        root={h.container}
        onTool={record(second)}
      >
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
    expect(second).toEqual([
      "set:set_todo_completed",
      "edit:edit_todo",
      "delete:delete_todo",
    ]);
    expect(first).toHaveLength(4);
  });
});

describe("AutoScope marks a subtree", () => {
  it("derives the marked toolbar in opt-in mode and releases it when the scope flips", async () => {
    const h = await setup();
    await h.render(
      <AutoTools registry={h.registry} root={h.container} mode="opt-in">
        <App initial={[{ id: "a", title: "One", completed: false }]}>
          <Toolbar scope="derive" />
        </App>
      </AutoTools>,
    );
    await h.fake.settle();

    const scope = h.container.querySelector<HTMLElement>("[data-webmcp]")!;
    expect(scope.tagName).toBe("DIV");
    expect(scope.style.display).toBe("contents");
    expect(scope.getAttribute("data-webmcp")).toBe("derive");
    // The list, the entry field and the filters are outside the scope.
    expect(h.names()).toEqual(["redo", "undo"]);
    const undo = scope.querySelector("button")!;

    await h.render(
      <AutoTools registry={h.registry} root={h.container} mode="opt-in">
        <App initial={[{ id: "a", title: "One", completed: false }]}>
          <Toolbar scope="ignore" />
        </App>
      </AutoTools>,
    );
    await settleScan();
    await h.fake.settle();

    // The same wrapper and the same buttons, with the marker turned around.
    expect(h.container.querySelector("[data-webmcp]")).toBe(scope);
    expect(scope.getAttribute("data-webmcp")).toBe("ignore");
    expect(scope.querySelector("button")).toBe(undo);
    expect(h.names()).toEqual([]);
    expect(h.fake.calls.abort.map((call) => call.name).sort()).toEqual([
      "redo",
      "undo",
    ]);
  });

  it("emits the marked wrapper on the server", () => {
    const derived = renderToString(
      <AutoScope derive>
        <p>placeholder child</p>
      </AutoScope>,
    );
    expect(derived).toContain('<div style="display:contents"');
    expect(derived).toContain('data-webmcp="derive"');
    expect(derived).toContain("<p>placeholder child</p>");
    expect(
      renderToString(
        <AutoScope ignore>
          <p>placeholder child</p>
        </AutoScope>,
      ),
    ).toContain('data-webmcp="ignore"');
  });

  it("marks nothing when a caller without the types passes neither prop", () => {
    // The union rejects this at the type level; a JavaScript caller can still
    // write it, and a scope that says neither is not an opt-out.
    const Untyped = AutoScope as (props: { children?: ReactNode }) => ReactNode;
    const html = renderToString(
      <Untyped>
        <p>placeholder child</p>
      </Untyped>,
    );
    expect(html).toContain('<div style="display:contents"');
    expect(html).not.toContain("data-webmcp");
    expect(html).toContain("<p>placeholder child</p>");
  });
});

describe("Registry resolution and overrides", () => {
  it("registers through the provider's registry and hands a name to a hook of the same name", async () => {
    const h = await setup();
    await h.render(
      <ModelContextProvider registry={h.registry}>
        <AutoTools>
          <App>
            <AuthoredAdd />
          </App>
        </AutoTools>
      </ModelContextProvider>,
    );
    await h.fake.settle();

    expect(h.names()).toEqual(CORE);
    expect(
      h.fake.tools().filter((tool) => tool.name === "add_todo"),
    ).toHaveLength(1);
    expect(
      h.fake.tools().find((tool) => tool.name === "add_todo")!.description,
    ).toBe("placeholder authored add tool");
    expect(h.registry.claims("add_todo")).toEqual([
      { owner: "", source: "app", status: "registered" },
    ]);
    expect(
      h.fake.calls.register.filter((call) => call.name === "add_todo"),
    ).toHaveLength(1);
    await expect(h.call("add_todo", { text: "x" })).resolves.toEqual({
      ok: true,
      authored: true,
    });
    expect(h.titles()).toEqual([]);

    await h.render(
      <ModelContextProvider registry={h.registry}>
        <AutoTools>
          <App />
        </AutoTools>
      </ModelContextProvider>,
    );
    await h.fake.settle();
    expect(h.names()).toEqual(CORE);
    expect(h.registry.claims("add_todo")).toEqual([
      { owner: "AutoTools", source: "auto", status: "registered" },
    ]);
    expect(
      h.fake.tools().find((tool) => tool.name === "add_todo")!.description,
    ).toContain("New Todo Input");
    await expect(
      h.call("add_todo", { text: "Derived" }),
    ).resolves.toMatchObject({ ok: true });
    expect(h.titles().map((todo) => todo.title)).toEqual(["Derived"]);
  });

  it("shares the module default registry with the hooks when there is no provider", async () => {
    const h = await setup();
    const uninstall = h.fake.install();
    try {
      await h.render(
        <AutoTools>
          <App>
            <AuthoredAdd />
          </App>
        </AutoTools>,
      );
      await h.fake.settle();

      expect(h.names()).toEqual(CORE);
      expect(getDefaultRegistry().isClaimed("add_todo", "app")).toBe(true);
      expect(
        h.fake.tools().find((tool) => tool.name === "add_todo")!.description,
      ).toBe("placeholder authored add tool");
      await expect(h.call("add_todo", { text: "x" })).resolves.toEqual({
        ok: true,
        authored: true,
      });

      await h.render(<App />);
      await h.fake.settle();
      expect(h.names()).toEqual([]);
    } finally {
      uninstall();
    }
  });

  it("records a derived call in the registry's activity feed", async () => {
    const h = await setup();
    await h.render(
      <ModelContextProvider registry={h.registry}>
        <AutoTools>
          <App />
        </AutoTools>
      </ModelContextProvider>,
    );
    await h.fake.settle();
    expect(h.names()).toEqual(CORE);

    const added = await h.call("add_todo", { text: "Buy milk" });
    expect(added.ok).toBe(true);
    await h.fake.settle();

    const feed = h.registry.activity.getSnapshot();
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({
      tool: "add_todo",
      args: '{"text":"Buy milk"}',
      status: "ok",
    });
  });
});

describe("StrictMode costs one registration", () => {
  it("ends with one registerTool per derived tool and no churn", async () => {
    const h = await setup();
    await h.render(
      <StrictMode>
        <App initial={[{ id: "a", title: "One", completed: false }]}>
          <AutoTools registry={h.registry} root={h.container} />
        </App>
      </StrictMode>,
    );
    await h.fake.settle();

    expect(h.names()).toEqual(FULL);
    expect(h.fake.calls.register).toHaveLength(7);
    expect(h.fake.calls.abort).toHaveLength(0);
    const result = await h.call("set_todo_completed", { id: "a" });
    expect(result.ok).toBe(true);
    expect(h.titles()).toEqual([{ title: "One", completed: true }]);

    await h.render(
      <StrictMode>
        <App initial={[]} />
      </StrictMode>,
    );
    await h.fake.settle();
    expect(h.names()).toEqual([]);
  });

  it("starts the engine only in an effect, so the deriver never runs during render", async () => {
    const h = await setup();
    let derivedDuringRender = 0;
    function Probe() {
      derivedDuringRender += h.fake.calls.register.length;
      return null;
    }
    await h.render(
      <AutoTools registry={h.registry} root={h.container}>
        <App />
        <Probe />
      </AutoTools>,
    );
    await sleep(0);
    expect(derivedDuringRender).toBe(0);
    await h.fake.settle();
    expect(h.names()).toEqual(CORE);
  });
});

describe("hud prop", () => {
  const hosts = (): Element[] => [...document.querySelectorAll(HUD_TAG)];
  const hudText = (): string =>
    hosts()[0]?.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const waitFor = async (
    condition: () => boolean,
    attempts = 300,
  ): Promise<void> => {
    for (let i = 0; i < attempts && !condition(); i += 1) await sleep(1);
    expect(condition()).toBe(true);
  };

  afterEach(() => {
    for (const host of hosts()) host.remove();
  });

  it("mounts one panel for the component's lifetime, StrictMode included, and removes it on unmount", async () => {
    const h = await setup();
    await h.render(
      <StrictMode>
        <AutoTools registry={h.registry} root={h.container} hud>
          <App />
        </AutoTools>
      </StrictMode>,
    );
    await h.fake.settle();

    expect(h.names()).toEqual(CORE);
    expect(hosts()).toHaveLength(1);
    expect(hosts()[0]!.getAttribute("data-webmcp")).toBe("ignore");
    expect(hosts()[0]!.parentElement).toBe(document.body);
    expect(hudText()).toContain("client: Chrome WebMCP");
    expect(hudText()).toContain("4 tools registered");
    expect(hudText()).toContain("add_todo add");

    await h.call("add_todo", { text: "One" });
    await h.fake.settle();
    expect(hudText()).toContain("7 tools registered");
    expect(hudText()).toContain("delete_todo delete");

    await h.render(
      <StrictMode>
        <AutoTools registry={h.registry} root={h.container}>
          <App />
        </AutoTools>
      </StrictMode>,
    );
    await h.fake.settle();
    expect(hosts()).toHaveLength(0);
    expect(h.names()).toEqual(FULL);
  });

  it("says WebMCP is off without a model context and switches to the tool list once one appears", async () => {
    let context: unknown;
    const h = await setup("chrome152", {
      modelContext: () => context as never,
      pollIntervalMs: 1,
      pollAttempts: 500,
    });
    await h.render(
      <AutoTools registry={h.registry} root={h.container} hud>
        <App />
      </AutoTools>,
    );
    await sleep(0);

    expect(hosts()).toHaveLength(1);
    expect(hudText()).toContain(UNSUPPORTED_MESSAGE);
    expect(hudText()).not.toContain("registered");
    expect(h.names()).toEqual([]);
    const host = hosts()[0]!;

    context = h.fake.modelContext;
    await waitFor(() => hudText().includes("tools registered"));
    await h.fake.settle();

    expect(hosts()).toHaveLength(1);
    // The same host, not a replacement: the panel swapped its own face.
    expect(hosts()[0]).toBe(host);
    expect(host.isConnected).toBe(true);
    expect(hudText()).not.toContain(UNSUPPORTED_MESSAGE);
    expect(hudText()).toContain("4 tools registered");
    expect(h.names()).toEqual(CORE);
  });

  it("says in its header which mode the deriver runs in", async () => {
    const h = await setup();
    await h.render(
      <AutoTools registry={h.registry} root={h.container} mode="opt-in" hud>
        <App />
      </AutoTools>,
    );
    await h.fake.settle();

    expect(hudText()).toContain("opt-in");
    // Opt-in with nothing marked: the panel is the only thing on the page saying so.
    expect(h.names()).toEqual([]);
    expect(hudText()).toContain("0 tools registered");
  });

  it("warns once when the page refuses the panel and registers the tools all the same", async () => {
    let context: unknown;
    const h = await setup("chrome152", {
      modelContext: () => context as never,
      pollIntervalMs: 1,
      pollAttempts: 500,
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const attachShadow = vi
      .spyOn(Element.prototype, "attachShadow")
      .mockImplementation(() => {
        throw new Error("placeholder: shadow root refused");
      });
    try {
      await h.render(
        <AutoTools registry={h.registry} root={h.container} hud>
          <App />
        </AutoTools>,
      );
      await sleep(0);

      expect(hosts()).toHaveLength(0);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("HUD not mounted"),
        expect.any(Error),
      );

      // The panel is not attempted again when the model context arrives, so the
      // page hears about the refusal once.
      context = h.fake.modelContext;
      await waitFor(() => h.names().length > 0);
      await h.fake.settle();
      expect(h.names()).toEqual(CORE);
      expect(hosts()).toHaveLength(0);
      expect(warn).toHaveBeenCalledTimes(1);

      await h.call("add_todo", { text: "One" });
      await h.fake.settle();
      expect(h.names()).toEqual(FULL);
      expect(h.titles().map((todo) => todo.title)).toEqual(["One"]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      attachShadow.mockRestore();
      warn.mockRestore();
    }
  });
});
