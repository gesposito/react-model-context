// The expando walk against both of the things it has to survive: a real
// react-dom 19 render (whose expando suffix is random per instance, so the
// hand-made fibers below reuse the suffix this render produced) and fibers
// built by hand, which is how the deriver's own tests describe a page without
// paying for a React tree.
//
// The deriver drives the page from outside React, the way a page-side caller
// does, so this file opts out of the act environment the shared setup turns on.
import { beforeAll, describe, expect, it } from "vitest";
import { StrictMode, memo, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import {
  collectionOf,
  currentFiber,
  fiberOf,
  isComponentFiber,
  isRecord,
  ownerOf,
  propsOf,
  recordOf,
  renderingComponentOf,
  type FiberLike,
} from "../src/react-internals";

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = false;

interface Todo {
  id: string;
  title: string;
  completed: boolean;
}

const Row = memo(function Row({
  todo,
  onToggle,
}: {
  todo: Todo;
  onToggle: (id: string) => void;
}) {
  return (
    <li>
      <input
        type="checkbox"
        checked={todo.completed}
        onChange={() => onToggle(todo.id)}
      />
      <label>{todo.title}</label>
    </li>
  );
});

function List({
  todos,
  onToggle,
}: {
  todos: Todo[];
  onToggle: (id: string) => void;
}) {
  return (
    <ul>
      {todos.map((todo) => (
        <Row key={todo.id} todo={todo} onToggle={onToggle} />
      ))}
    </ul>
  );
}

function App({ initial }: { initial: Todo[] }) {
  const [todos, setTodos] = useState(initial);
  const toggle = (id: string): void =>
    setTodos((current) =>
      current.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t)),
    );
  return <List todos={todos} onToggle={toggle} />;
}

const HOST_ROOT = 3;
const HOST_COMPONENT = 5;
const FUNCTION_COMPONENT = 0;

let container: HTMLDivElement;
let root: Root;
/** The suffix react-dom picked for this instance's expandos. */
let suffix = "";

beforeAll(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  flushSync(() =>
    root.render(
      <App
        initial={[
          { id: "a", title: "Buy milk", completed: false },
          { id: "b", title: "Walk dog", completed: true },
        ]}
      />,
    ),
  );
  const list = container.querySelector("ul")!;
  const key = Object.keys(list).find((name) =>
    name.startsWith("__reactFiber$"),
  );
  if (!key) throw new Error("react-dom attached no fiber expando");
  suffix = key.slice("__reactFiber$".length);
});

/** A host element carrying the same expandos react-dom writes, over a fiber built here. */
const attach = (
  element: Element,
  fiber: FiberLike,
  props: Record<string, unknown>,
): Element => {
  const expandos = element as unknown as Record<string, unknown>;
  expandos[`__reactFiber$${suffix}`] = fiber;
  expandos[`__reactProps$${suffix}`] = props;
  return element;
};

const componentFiber = (
  type: () => null,
  memoizedProps: Record<string, unknown>,
  parent: FiberLike | null,
): FiberLike => ({
  tag: FUNCTION_COMPONENT,
  type,
  return: parent,
  child: null,
  sibling: null,
  alternate: null,
  memoizedProps,
  stateNode: null,
});

describe("the expandos of a real react-dom 19 render", () => {
  it("reads the fiber and the committed props of a host element", () => {
    const list = container.querySelector("ul")!;
    const checkbox = container.querySelector("input")!;
    expect(fiberOf(list)).not.toBeNull();
    expect(fiberOf(list)!.type).toBe("ul");
    expect(typeof propsOf(checkbox)!.onChange).toBe("function");
    expect(fiberOf(document.createElement("div"))).toBeNull();
    expect(propsOf(document.createElement("div"))).toBeNull();
    expect(fiberOf(null)).toBeNull();
    expect(propsOf(null)).toBeNull();
  });

  it("finds the row's record through ownerOf and recordOf, and stops at the list", () => {
    const list = container.querySelector("ul")!;
    const row = container.querySelector("li")!;
    const owner = ownerOf(row, list);
    expect(owner).not.toBeNull();
    expect(isComponentFiber(owner!)).toBe(true);
    expect(recordOf(owner!.memoizedProps)).toEqual({
      prop: "todo",
      value: { id: "a", title: "Buy milk", completed: false },
    });
    expect(renderingComponentOf(row)).toBe(owner);
  });

  it("finds the collection: the array prop of an ancestor holding the row's record", () => {
    const list = container.querySelector("ul")!;
    const row = container.querySelector("li")!;
    const collection = collectionOf(list);
    expect(collection).not.toBeNull();
    expect(collection!.prop).toBe("todos");
    expect(collection!.array).toHaveLength(2);
    expect(collection!.array).toContain(
      recordOf(ownerOf(row, list)!.memoizedProps)!.value,
    );
    expect(renderingComponentOf(list)).toBe(collection!.fiber);
  });

  it("reads this commit's array after a re-render, not the previous one", () => {
    const list = container.querySelector("ul")!;
    const before = collectionOf(list)!.array as Todo[];
    expect(before.map((t) => t.completed)).toEqual([false, true]);

    const checkbox = container.querySelector("input")!;
    flushSync(() => checkbox.click());

    const after = collectionOf(list)!.array as Todo[];
    expect(after).not.toBe(before);
    expect(after.map((t) => t.completed)).toEqual([true, true]);
    expect(collectionOf(list, "todos")!.array).toBe(after);
    expect(collectionOf(list, "missing")).toBeNull();
  });

  it("survives a StrictMode remount, where the expando points at an alternate", () => {
    const strict = document.createElement("div");
    document.body.append(strict);
    const strictRoot = createRoot(strict);
    try {
      flushSync(() =>
        strictRoot.render(
          <StrictMode>
            <App
              initial={[{ id: "c", title: "Read book", completed: false }]}
            />
          </StrictMode>,
        ),
      );
      const list = strict.querySelector("ul")!;
      flushSync(() => strict.querySelector("input")!.click());
      expect(
        (collectionOf(list)!.array as Todo[]).map((t) => t.completed),
      ).toEqual([true]);
    } finally {
      flushSync(() => strictRoot.unmount());
      strict.remove();
    }
  });
});

describe("hand-made expandos", () => {
  it("walks a fiber chain built by hand to the array prop", () => {
    const record = { id: "1", title: "Hand made", done: false };
    const app = componentFiber(
      () => null,
      { todos: [record], children: [] },
      null,
    );
    const item = componentFiber(() => null, { todo: record }, app);
    const list = document.createElement("ul");
    const hostFiber: FiberLike = {
      tag: HOST_COMPONENT,
      type: "ul",
      return: item,
      child: null,
      sibling: null,
      alternate: null,
      memoizedProps: {},
      stateNode: list,
    };
    attach(list, hostFiber, { className: "list" });

    expect(propsOf(list)).toEqual({ className: "list" });
    expect(collectionOf(list)).toEqual({
      fiber: app,
      prop: "todos",
      array: [record],
    });
    expect(renderingComponentOf(list)).toBe(item);
    expect(ownerOf(list, list)).toBe(item);
  });

  it("skips children and arrays of React elements, and honours a pinned prop name", () => {
    const record = { id: "1" };
    const element = {
      $$typeof: Symbol.for("react.element"),
      type: "li",
      props: {},
    };
    const app = componentFiber(
      () => null,
      {
        children: [record],
        rendered: [element],
        rows: [record],
        other: [record],
      },
      null,
    );
    const list = document.createElement("ul");
    attach(
      list,
      {
        tag: HOST_COMPONENT,
        type: "ul",
        return: app,
        child: null,
        sibling: null,
        alternate: null,
        memoizedProps: {},
        stateNode: list,
      },
      {},
    );

    expect(collectionOf(list)!.prop).toBe("rows");
    expect(collectionOf(list, "other")!.array).toEqual([record]);
    expect(collectionOf(list, "rendered")).toBeNull();
  });

  it("stops the owner walk at the element it was told to stop at", () => {
    const item = componentFiber(() => null, { todo: { id: "1" } }, null);
    const list = document.createElement("ul");
    const row = document.createElement("li");
    list.append(row);
    item.stateNode = list;
    attach(
      row,
      {
        tag: HOST_COMPONENT,
        type: "li",
        return: item,
        child: null,
        sibling: null,
        alternate: null,
        memoizedProps: {},
        stateNode: row,
      },
      {},
    );
    // The only component above the row is the one whose stateNode is the list.
    expect(ownerOf(row, list)).toBeNull();
  });

  it("picks the current fiber of a pair the root has swapped", () => {
    const make = (): { host: FiberLike; root: FiberLike } => {
      const rootFiber: FiberLike = {
        tag: HOST_ROOT,
        type: null,
        return: null,
        child: null,
        sibling: null,
        alternate: null,
        memoizedProps: null,
        stateNode: null,
      };
      const host: FiberLike = {
        tag: HOST_COMPONENT,
        type: "div",
        return: rootFiber,
        child: null,
        sibling: null,
        alternate: null,
        memoizedProps: {},
        stateNode: null,
      };
      rootFiber.child = host;
      return { host, root: rootFiber };
    };
    const a = make();
    const b = make();
    a.host.alternate = b.host;
    b.host.alternate = a.host;
    a.root.alternate = b.root;
    b.root.alternate = a.root;

    a.root.stateNode = { current: a.root };
    b.root.stateNode = a.root.stateNode;
    expect(currentFiber(a.host)).toBe(a.host);

    (a.root.stateNode as { current: FiberLike }).current = b.root;
    expect(currentFiber(a.host)).toBe(b.host);
  });

  it("returns the fiber unchanged when it has no alternate or the walk throws", () => {
    const lone = componentFiber(() => null, {}, null);
    expect(currentFiber(lone)).toBe(lone);
    const hostile = {
      get alternate(): never {
        throw new Error("placeholder: unreadable fiber");
      },
    } as unknown as FiberLike;
    expect(currentFiber(hostile)).toBe(hostile);
  });
});

describe("isRecord", () => {
  it("accepts a plain object with an identity key and rejects everything else", () => {
    expect(isRecord({ id: "1" })).toBe(true);
    expect(isRecord({ _id: 1 })).toBe(true);
    expect(isRecord({ key: "k" })).toBe(true);
    expect(isRecord({ uuid: "u" })).toBe(true);
    expect(isRecord({ title: "no identity" })).toBe(false);
    expect(isRecord([{ id: "1" }])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord("id")).toBe(false);
    expect(isRecord(document.createElement("li"))).toBe(false);
    expect(isRecord({ $$typeof: Symbol.for("react.element"), id: "1" })).toBe(
      false,
    );
  });

  it("recordOf picks the first record-shaped prop, or nothing", () => {
    expect(
      recordOf({ label: "x", todo: { id: "1" }, other: { id: "2" } }),
    ).toEqual({
      prop: "todo",
      value: { id: "1" },
    });
    expect(recordOf({ label: "x" })).toBeNull();
    expect(recordOf(null)).toBeNull();
  });
});
