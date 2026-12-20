// The page the engine's tests derive from: a TodoMVC rendered by react-dom in
// jsdom. It is the shape every scenario of the `auto-engine` spec describes — a
// keyed list from an array prop, an entry field with onKeyDown, a bulk
// checkbox, hash filter links and a page-level button — plus the harness that
// puts a registry and a client fake around it.
//
// Tool calls go through the fake's executeTool the way a page-side caller
// would, so React processes the synthesised events outside act(); the act
// environment flag the shared setup turns on is off for every file that
// imports this one.
import React, {
  memo,
  useCallback,
  useReducer,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import {
  createRegistry,
  type Registry,
  type RegistryOptions,
} from "model-context";
import {
  createFakeModelContext,
  type FakeModelContext,
  type FakePreset,
} from "model-context/testing";
import {
  startAutoTools,
  type AutoToolsController,
  type StartAutoToolsOptions,
} from "../../src/engine";

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = false;

export const sleep = (ms = 0): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export interface Todo {
  id: string;
  title: string;
  completed: boolean;
}

type Action =
  | { type: "add"; title: string }
  | { type: "update"; id: string; title: string }
  | { type: "remove"; id: string }
  | { type: "toggle"; id: string }
  | { type: "toggleAll"; completed: boolean }
  | { type: "clearCompleted" };

let nextId = 1;
const placeholderId = (): string => `placeholder-id-${nextId++}`;

const reducer = (state: Todo[], action: Action): Todo[] => {
  switch (action.type) {
    case "add":
      return state.concat({
        id: placeholderId(),
        title: action.title,
        completed: false,
      });
    case "update":
      return state.map((t) =>
        t.id === action.id ? { ...t, title: action.title } : t,
      );
    case "remove":
      return state.filter((t) => t.id !== action.id);
    case "toggle":
      return state.map((t) =>
        t.id === action.id ? { ...t, completed: !t.completed } : t,
      );
    case "toggleAll":
      return state.map((t) =>
        t.completed === action.completed
          ? t
          : { ...t, completed: action.completed },
      );
    case "clearCompleted":
      return state.filter((t) => !t.completed);
  }
};

const subscribeHash = (listener: () => void): (() => void) => {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
};
const readRoute = (): string => location.hash.replace(/^#/, "") || "/";

function Entry(props: {
  onSubmit: (value: string) => void;
  label: string;
  placeholder?: string;
  defaultValue?: string;
  onBlur?: (value: string) => void;
  editing?: boolean;
}) {
  const {
    onSubmit,
    label,
    placeholder,
    defaultValue,
    onBlur,
    editing = false,
  } = props;
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== "Enter") return;
      const value = event.currentTarget.value.trim();
      if (!editing && value.length === 0) return;
      onSubmit(value);
      if (!editing) event.currentTarget.value = "";
    },
    [onSubmit, editing],
  );
  const handleBlur = useCallback(
    (event: React.FocusEvent<HTMLInputElement>) =>
      onBlur?.(event.currentTarget.value.trim()),
    [onBlur],
  );
  return (
    <input
      className={editing ? "edit" : "new-todo"}
      type="text"
      aria-label={label}
      placeholder={placeholder}
      defaultValue={defaultValue}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    />
  );
}

const Item = memo(function Item({
  todo,
  dispatch,
}: {
  todo: Todo;
  dispatch: React.Dispatch<Action>;
}) {
  const [editing, setEditing] = useState(false);
  const commit = useCallback(
    (title: string) => {
      if (!editing) return;
      setEditing(false);
      if (title.length === 0) dispatch({ type: "remove", id: todo.id });
      else dispatch({ type: "update", id: todo.id, title });
    },
    [editing, dispatch, todo.id],
  );
  return (
    <li
      className={`${todo.completed ? "completed" : ""} ${editing ? "editing" : ""}`.trim()}
    >
      <div className="view">
        <input
          className="toggle"
          type="checkbox"
          checked={todo.completed}
          onChange={() => dispatch({ type: "toggle", id: todo.id })}
        />
        <label onDoubleClick={() => setEditing(true)}>{todo.title}</label>
        <button
          className="destroy"
          aria-label="Delete todo"
          onClick={() => dispatch({ type: "remove", id: todo.id })}
        />
      </div>
      {editing && (
        <Entry
          editing
          onSubmit={commit}
          onBlur={commit}
          label="Edit todo"
          defaultValue={todo.title}
        />
      )}
    </li>
  );
});

function Main({
  todos,
  dispatch,
  route,
}: {
  todos: Todo[];
  dispatch: React.Dispatch<Action>;
  route: string;
}) {
  const visible = todos.filter((t) =>
    route === "/active"
      ? !t.completed
      : route === "/completed"
        ? t.completed
        : true,
  );
  return (
    <main className="main" hidden={todos.length === 0}>
      <input
        className="toggle-all"
        type="checkbox"
        id="toggle-all"
        checked={visible.length > 0 && visible.every((t) => t.completed)}
        onChange={(event) =>
          dispatch({ type: "toggleAll", completed: event.target.checked })
        }
      />
      <label htmlFor="toggle-all">Toggle All Input</label>
      <ul className="todo-list">
        {visible.map((todo) => (
          <Item key={todo.id} todo={todo} dispatch={dispatch} />
        ))}
      </ul>
    </main>
  );
}

function Footer({
  todos,
  dispatch,
  route,
}: {
  todos: Todo[];
  dispatch: React.Dispatch<Action>;
  route: string;
}) {
  const active = todos.filter((t) => !t.completed).length;
  const completed = todos.length - active;
  return (
    <footer className="footer" hidden={todos.length === 0}>
      <span className="todo-count">{`${active} items left!`}</span>
      <ul className="filters">
        <li>
          <a className={route === "/" ? "selected" : ""} href="#/">
            All
          </a>
        </li>
        <li>
          <a className={route === "/active" ? "selected" : ""} href="#/active">
            Active
          </a>
        </li>
        <li>
          <a
            className={route === "/completed" ? "selected" : ""}
            href="#/completed"
          >
            Completed
          </a>
        </li>
      </ul>
      <button
        className="clear-completed"
        hidden={completed === 0}
        onClick={() => dispatch({ type: "clearCompleted" })}
      >
        Clear completed
      </button>
    </footer>
  );
}

export function App({
  initial = [],
  children,
}: {
  initial?: Todo[];
  children?: React.ReactNode;
}) {
  const [todos, dispatch] = useReducer(reducer, initial);
  const route = useSyncExternalStore(subscribeHash, readRoute, () => "/");
  const add = useCallback(
    (title: string) => dispatch({ type: "add", title }),
    [],
  );
  return (
    <>
      <header className="header">
        <h1>todos</h1>
        <Entry
          onSubmit={add}
          label="New Todo Input"
          placeholder="What needs to be done?"
        />
      </header>
      <Main todos={todos} dispatch={dispatch} route={route} />
      <Footer todos={todos} dispatch={dispatch} route={route} />
      {children}
    </>
  );
}

/** The four tools an empty list yields, and the seven a list with a row yields. */
export const CORE = ["add_todo", "clear_completed", "list_todos", "set_filter"];
export const FULL = [
  ...CORE,
  "delete_todo",
  "edit_todo",
  "set_todo_completed",
].sort();

export interface Harness {
  fake: FakeModelContext;
  registry: Registry;
  container: HTMLDivElement;
  root: Root;
  /** Renders synchronously, then lets the effects and the fake's acks land. */
  render(element: React.ReactElement): Promise<void>;
  /** Tool names the client currently lists. */
  names(): string[];
  /** Calls a tool the way a page-side caller does, through the fake. */
  call(name: string, args?: Record<string, unknown>): Promise<any>;
  /** The rendered rows, as the page shows them. */
  titles(): Array<{ title: string; completed: boolean }>;
  warn: string[];
}

const harnesses: Harness[] = [];
const controllers: AutoToolsController[] = [];

export async function setup(
  preset: FakePreset = "chrome152",
  registryOptions: Partial<RegistryOptions> = {},
): Promise<Harness> {
  const fake = createFakeModelContext({ preset });
  const warn: string[] = [];
  const registry = createRegistry({
    modelContext: fake.modelContext,
    dev: true,
    warn: (message) => warn.push(message),
    ...registryOptions,
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const harness: Harness = {
    fake,
    registry,
    container,
    root,
    warn,
    async render(element) {
      flushSync(() => root.render(element));
      await sleep(0);
    },
    names: () => fake.tools().map((tool) => tool.name),
    call: (name, args = {}) => fake.executeTool(name, args),
    titles: () =>
      [...container.querySelectorAll("ul.todo-list > li")].map((li) => ({
        title: li.querySelector("label")!.textContent ?? "",
        completed: li.classList.contains("completed"),
      })),
  };
  harnesses.push(harness);
  return harness;
}

export function start(
  harness: Harness,
  options: Partial<StartAutoToolsOptions> = {},
): AutoToolsController {
  const controller = startAutoTools({
    registry: harness.registry,
    root: harness.container,
    ...options,
  });
  controllers.push(controller);
  return controller;
}

/** Tears down every harness and controller this file handed out. */
export async function teardown(): Promise<void> {
  for (const controller of controllers.splice(0)) controller.stop();
  for (const harness of harnesses.splice(0)) {
    flushSync(() => harness.root.unmount());
    harness.registry.dispose();
    harness.container.remove();
  }
  await sleep(0);
}
