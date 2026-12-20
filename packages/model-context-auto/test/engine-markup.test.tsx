// The `data-webmcp-*` overrides on the controls of a rendered page: the name
// and description a tool registers under, the noun a list family is built from,
// the annotation a button carries, and what happens when the markup changes
// while the tools are registered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCallback, useReducer, useState } from "react";
import { App, setup, sleep, start, teardown } from "./support/todomvc";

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

interface Entry {
  id: string;
  text: string;
  done: boolean;
}

type Action =
  | { type: "add"; text: string }
  | { type: "toggle"; id: string }
  | { type: "update"; id: string; text: string }
  | { type: "remove"; id: string };

const reduce = (state: Entry[], action: Action): Entry[] => {
  switch (action.type) {
    case "add":
      return state.concat({
        id: `placeholder-record-${state.length + 1}`,
        text: action.text,
        done: false,
      });
    case "toggle":
      return state.map((record) =>
        record.id === action.id ? { ...record, done: !record.done } : record,
      );
    case "update":
      return state.map((record) =>
        record.id === action.id ? { ...record, text: action.text } : record,
      );
    case "remove":
      return state.filter((record) => record.id !== action.id);
  }
};

function Row({
  record,
  dispatch,
}: {
  record: Entry;
  dispatch: React.Dispatch<Action>;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <li>
      <input
        type="checkbox"
        checked={record.done}
        onChange={() => dispatch({ type: "toggle", id: record.id })}
      />
      <label onDoubleClick={() => setEditing(true)}>{record.text}</label>
      <button
        aria-label="Remove"
        onClick={() => dispatch({ type: "remove", id: record.id })}
      />
      {editing ? (
        <input
          aria-label="Edit record"
          defaultValue={record.text}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            setEditing(false);
            dispatch({
              type: "update",
              id: record.id,
              text: event.currentTarget.value.trim(),
            });
          }}
        />
      ) : null}
    </li>
  );
}

/** The list element carries the item noun; the array prop behind it is called something else. */
function Rows({
  records,
  dispatch,
  item,
}: {
  records: Entry[];
  dispatch: React.Dispatch<Action>;
  item?: string;
}) {
  return (
    <ul data-webmcp-item={item}>
      {records.map((record) => (
        <Row key={record.id} record={record} dispatch={dispatch} />
      ))}
    </ul>
  );
}

/** A list app whose array prop is `records`, so only `data-webmcp-item` can name it anything else. */
function RecordApp({
  initial = [],
  item,
}: {
  initial?: Entry[];
  item?: string;
}) {
  const [records, dispatch] = useReducer(reduce, initial);
  const add = useCallback(
    (text: string) => dispatch({ type: "add", text }),
    [],
  );
  return (
    <div>
      <input
        aria-label="New Record Input"
        type="text"
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          const text = event.currentTarget.value.trim();
          if (text) add(text);
        }}
      />
      <Rows records={records} dispatch={dispatch} item={item} />
    </div>
  );
}

/** Text fields with a React onKeyDown, each marked sensitive or not: entry-field candidates. */
function Fields({
  fields,
}: {
  fields: Array<{ label: string; sensitive?: boolean }>;
}) {
  const [texts, setTexts] = useState<string[]>([]);
  return (
    <div>
      {fields.map(({ label, sensitive }) => (
        <input
          key={label}
          aria-label={label}
          type="text"
          data-webmcp-sensitive={sensitive ? "" : undefined}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            const text = event.currentTarget.value.trim();
            if (text) setTexts((current) => current.concat(text));
          }}
        />
      ))}
      <span data-testid="entered">{texts.length}</span>
    </div>
  );
}

/** A form the browser publishes as a tool of its own, and a page-level button beside it. */
function SprintForm() {
  return (
    <div>
      {/* `toolname` is the browser's declarative attribute, not part of the vocabulary. */}
      <form
        {...{ toolname: "sprint.start" }}
        onSubmit={(event) => event.preventDefault()}
      >
        <input aria-label="Sprint name" type="text" onKeyDown={() => {}} />
        <button type="submit" onClick={() => {}}>
          Start sprint
        </button>
      </form>
      <button onClick={() => {}}>Show help</button>
    </div>
  );
}

/** Page-level buttons, each with the markup the test wants on it. */
function Buttons({
  labels,
}: {
  labels: Array<{ label: string; name?: string }>;
}) {
  return (
    <div>
      {labels.map(({ label, name }) => (
        <button key={label} data-webmcp-name={name} onClick={() => {}}>
          {label}
        </button>
      ))}
    </div>
  );
}

const description = (
  h: Awaited<ReturnType<typeof setup>>,
  name: string,
): string =>
  h.fake.tools().find((tool) => tool.name === name)!.description ?? "";

describe("Markup names and describes a derived tool", () => {
  it("registers a button under the name and description its markup asks for", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: true }]} />,
    );
    const button = h.container.querySelector("button.clear-completed")!;
    button.setAttribute("data-webmcp-name", "archive_done");
    button.setAttribute(
      "data-webmcp-description",
      "Archive every completed todo",
    );

    start(h);
    await h.fake.settle();

    expect(h.names()).toContain("archive_done");
    expect(h.names()).not.toContain("clear_completed");
    expect(description(h, "archive_done")).toBe("Archive every completed todo");
    // The name is the button's: calling it clicks that control.
    await expect(h.call("archive_done")).resolves.toMatchObject({ ok: true });
    expect(h.titles()).toEqual([]);

    // The engine's prefix still goes in front of a name the markup chose.
    const prefixed = await setup();
    await prefixed.render(
      <App initial={[{ id: "a", title: "One", completed: true }]} />,
    );
    prefixed.container
      .querySelector("button.clear-completed")!
      .setAttribute("data-webmcp-name", "archive_done");
    start(prefixed, { prefix: "todo_" });
    await prefixed.fake.settle();
    expect(prefixed.names()).toContain("todo_archive_done");
  });

  it("builds the whole list family from data-webmcp-item on the list", async () => {
    const h = await setup();
    await h.render(
      <RecordApp
        initial={[{ id: "r1", text: "One", done: false }]}
        item="note"
      />,
    );
    start(h);
    await h.fake.settle();

    expect(h.names()).toEqual([
      "add_note",
      "delete_note",
      "edit_note",
      "list_notes",
      "set_note_done",
    ]);
    const listing = await h.call("list_notes");
    expect(listing.notes.map((note: { text: string }) => note.text)).toEqual([
      "One",
    ]);

    // Without the attribute the same page is named after its array prop.
    const plain = await setup();
    await plain.render(
      <RecordApp initial={[{ id: "r1", text: "One", done: false }]} />,
    );
    start(plain);
    await plain.fake.settle();
    expect(plain.names()).toEqual([
      "add_record",
      "delete_record",
      "edit_record",
      "list_records",
      "set_record_done",
    ]);
  });

  it("names and describes the filter tool from whichever of its links carries the markup", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: false }]} />,
    );
    const links = [...h.container.querySelectorAll("ul.filters a")];
    // One tool switches all three links, so the second and the third speak for it too.
    links[1]!.setAttribute("data-webmcp-name", "choose_filter");
    links[2]!.setAttribute(
      "data-webmcp-description",
      "Show all, active or completed todos",
    );

    start(h);
    await h.fake.settle();

    expect(h.names()).toContain("choose_filter");
    expect(h.names()).not.toContain("set_filter");
    expect(description(h, "choose_filter")).toBe(
      "Show all, active or completed todos",
    );
    await expect(
      h.call("choose_filter", { filter: "completed" }),
    ).resolves.toMatchObject({ ok: true });

    // And a link that gains an attribute after derivation re-derives the tool.
    links[2]!.setAttribute(
      "data-webmcp-description",
      "Pick which todos the list shows",
    );
    await settleScan();
    await h.fake.settle();
    expect(description(h, "choose_filter")).toBe(
      "Pick which todos the list shows",
    );
  });

  it("warns once and keeps the derived slug when the name is not a tool name", async () => {
    const h = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await h.render(
        <App initial={[{ id: "a", title: "One", completed: true }]} />,
      );
      h.container
        .querySelector("button.clear-completed")!
        .setAttribute("data-webmcp-name", "Clear Completed!");

      const controller = start(h);
      await h.fake.settle();

      expect(h.names()).toContain("clear_completed");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain("data-webmcp-name");
      expect(warn.mock.calls[0]![0]).toContain("Clear Completed!");

      // The element is warned about once, however many scans read it again.
      controller.rescan();
      await h.fake.settle();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps the digits of a named button and gives it a slot before the unnamed ones", async () => {
    const h = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await h.render(
        <Buttons
          labels={[
            { label: "Page 1 of 5", name: "page_1" },
            { label: "Page 2 of 5", name: "page_2" },
            { label: "Help" },
          ]}
        />,
      );
      const controller = start(h, { maxTools: 2 });
      await h.fake.settle();

      // Two named buttons that fold to the same slug: neither swallows the other.
      expect(h.names()).toEqual(["page_1", "page_2"]);
      expect(controller.tools()).toEqual([
        { name: "page_1", kind: "button", status: "registered", reason: null },
        { name: "page_2", kind: "button", status: "registered", reason: null },
        { name: "help", kind: "button", status: "released", reason: "capped" },
      ]);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("Controls of a declarative tool form are left to the browser", () => {
  it("derives neither the entry field nor the submit button of a form[toolname]", async () => {
    const h = await setup();
    await h.render(<SprintForm />);
    start(h);
    await h.fake.settle();

    // The button outside the form is derived; nothing inside it is.
    expect(h.names()).toEqual(["show_help"]);

    // Opt-in mode does not let a marker inside the form back in either.
    const marked = await setup();
    await marked.render(<SprintForm />);
    marked.container
      .querySelector("form")!
      .setAttribute("data-webmcp", "derive");
    start(marked, { mode: "opt-in" });
    await marked.fake.settle();
    expect(marked.names()).toEqual([]);
  });
});

describe("Markup changes are live", () => {
  it("edits a description in place, for one tool-set change", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: true }]} />,
    );
    start(h);
    await h.fake.settle();
    expect(h.names()).toContain("clear_completed");
    // The counter a ChatGPT-style host reads: every registration and release of
    // one task is a single observed change.
    const changes = h.registry.budget.changes;

    h.container
      .querySelector("button.clear-completed")!
      .setAttribute("data-webmcp-description", "Archive every completed todo");
    await settleScan();
    await h.fake.settle();

    expect(description(h, "clear_completed")).toBe(
      "Archive every completed todo",
    );
    expect(h.registry.budget.changes).toBe(changes + 1);
  });

  it("renames a registered tool without letting go of the control it came from", async () => {
    const h = await setup();
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: true }]} />,
    );
    const controller = start(h);
    await h.fake.settle();
    const changes = h.registry.budget.changes;

    h.container
      .querySelector("button.clear-completed")!
      .setAttribute("data-webmcp-name", "archive_done");
    await settleScan();
    await h.fake.settle();

    expect(h.names()).toContain("archive_done");
    expect(h.names()).not.toContain("clear_completed");
    expect(controller.tools().filter((tool) => tool.kind === "button")).toEqual(
      [
        {
          name: "archive_done",
          kind: "button",
          status: "registered",
          reason: null,
        },
      ],
    );
    expect(h.registry.budget.changes).toBe(changes + 1);
    // Still the same button, which the call proves by clearing the completed todo.
    await expect(h.call("archive_done")).resolves.toMatchObject({ ok: true });
    expect(h.titles()).toEqual([]);
  });

  // A row's remove control sits inside the list, so the delete tool has to read
  // it on every scan for a hint the page computes from state to reach the tool.
  it("takes the consequential hint a row's remove control gains after derivation", async () => {
    const h = await setup("chrome153");
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: false }]} />,
    );
    start(h);
    await h.fake.settle();
    const hint = (): unknown =>
      (
        h.fake.tools().find((tool) => tool.name === "delete_todo")!
          .annotations as Record<string, unknown> | undefined
      )?.consequentialHint;
    expect(hint()).toBe(true);

    h.container
      .querySelector("li button.destroy")!
      .setAttribute("data-webmcp-consequential", "false");
    await settleScan();
    await h.fake.settle();

    expect(hint()).toBe(false);
    // Still the same tool, bound to the same rows, which the call proves.
    await expect(h.call("delete_todo", { id: "a" })).resolves.toMatchObject({
      ok: true,
    });
    expect(h.titles()).toEqual([]);
  });

  it("re-scans for every attribute of the vocabulary", async () => {
    const h = await setup();
    await h.render(<Fields fields={[{ label: "Note" }]} />);
    start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(["add_item"]);

    // The observer watches data-webmcp-sensitive as it watches data-webmcp.
    h.container
      .querySelector('input[aria-label="Note"]')!
      .setAttribute("data-webmcp-sensitive", "");
    await settleScan();
    await h.fake.settle();
    expect(h.names()).toEqual([]);
  });
});

describe("Markup overrides annotations and sensitivity", () => {
  // Chrome 153 is the first client that reflects consequentialHint back through
  // getTools(), so the annotations are read on that preset.
  it("carries the consequential hint the markup asks for, on a button and on a delete", async () => {
    const h = await setup("chrome153");
    await h.render(
      <App initial={[{ id: "a", title: "One", completed: true }]} />,
    );
    h.container
      .querySelector("button.clear-completed")!
      .setAttribute("data-webmcp-consequential", "false");
    h.container
      .querySelector("li button.destroy")!
      .setAttribute("data-webmcp-consequential", "false");

    start(h);
    await h.fake.settle();

    const annotations = (name: string): Record<string, unknown> =>
      (h.fake.tools().find((tool) => tool.name === name)!.annotations ??
        {}) as Record<string, unknown>;
    expect(annotations("clear_completed")).toMatchObject({
      consequentialHint: false,
      untrustedContentHint: true,
    });
    expect(annotations("delete_todo")).toMatchObject({
      consequentialHint: false,
    });
    // The tools the markup says nothing about keep the annotations of their kind.
    expect(annotations("list_todos")).toMatchObject({ readOnlyHint: true });
  });

  it("never derives from a field marked sensitive, nor reads one during a scan", async () => {
    const only = await setup();
    await only.render(<Fields fields={[{ label: "Note", sensitive: true }]} />);
    start(only);
    await only.fake.settle();
    expect(only.names()).toEqual([]);

    const h = await setup();
    await h.render(
      <Fields
        fields={[{ label: "Note", sensitive: true }, { label: "Other" }]}
      />,
    );
    const controller = start(h);
    await h.fake.settle();

    // The entry tool skipped the marked field and bound to the one behind it.
    expect(h.names()).toEqual(["add_item"]);
    expect(h.fake.tools()[0]!.description).toContain('"Other"');

    const note = h.container.querySelector<HTMLInputElement>(
      'input[aria-label="Note"]',
    )!;
    const own =
      Object.getOwnPropertyDescriptor(note, "value") ??
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
    let reads = 0;
    Object.defineProperty(note, "value", {
      configurable: true,
      get() {
        reads += 1;
        return own.get!.call(note);
      },
      set(next: string) {
        own.set!.call(note, next);
      },
    });
    try {
      controller.rescan();
      await h.fake.settle();
      expect(reads).toBe(0);
    } finally {
      Object.defineProperty(note, "value", own);
    }
  });
});
