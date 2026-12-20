// The read-only snapshot tool: forced hints, an input schema that tolerates
// stray members, a result read at call time and no browser call for a
// re-render.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import { createRegistry, type Registry } from "model-context";
import {
  createFakeModelContext,
  type FakeModelContext,
} from "model-context/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ToolScope } from "../src/components";
import { ModelContextProvider } from "../src/context";
import { useSnapshotTool } from "../src/snapshot";

describe("Snapshot tool", () => {
  let fake: FakeModelContext;
  let registry: Registry;

  const settle = () => act(async () => fake.settle());

  beforeEach(() => {
    fake = createFakeModelContext({ preset: "chrome152" });
    registry = createRegistry({
      modelContext: fake.modelContext,
      dev: true,
      warn: () => {},
    });
  });

  afterEach(() => {
    cleanup();
    registry.dispose();
  });

  function Board() {
    const [notes, setNotes] = useState(["a"]);
    useSnapshotTool("get_board", () => ({ notes, revision: notes.length }), {
      description: "Everything on the board.",
      title: "Board",
      annotations: {
        readOnlyHint: false,
        untrustedContentHint: false,
        consequentialHint: false,
      },
    });
    return (
      <button
        type="button"
        onClick={() => setNotes((previous) => [...previous, "b"])}
      >
        add
      </button>
    );
  }

  it("forces readOnlyHint and untrustedContentHint even when the caller unsets them", async () => {
    render(
      <ModelContextProvider registry={registry}>
        <Board />
      </ModelContextProvider>,
    );
    await settle();
    expect(fake.calls.register[0]!.tool.annotations).toEqual({
      readOnlyHint: true,
      untrustedContentHint: true,
      consequentialHint: false,
    });
    // Chrome 152 reflects the two hints it knows; `consequentialHint` lands from 153.
    const listed = fake.tools().find((tool) => tool.name === "get_board")!;
    expect(listed.annotations).toMatchObject({
      readOnlyHint: true,
      untrustedContentHint: true,
    });
    expect(listed.title).toBe("Board");
  });

  it("answers with the live snapshot, ignores stray arguments and costs no browser call on a re-render", async () => {
    render(
      <ModelContextProvider registry={registry}>
        <Board />
      </ModelContextProvider>,
    );
    await settle();
    await act(async () => {
      await expect(fake.executeTool("get_board", {})).resolves.toEqual({
        notes: ["a"],
        revision: 1,
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByText("add"));
    });
    await act(async () => {
      await expect(
        fake.executeTool("get_board", { stray: 1 }),
      ).resolves.toEqual({
        notes: ["a", "b"],
        revision: 2,
      });
    });
    expect(fake.calls.register).toHaveLength(1);
    expect(fake.calls.abort).toHaveLength(0);
    await settle();
  });

  it("joins its name under the enclosing scope", async () => {
    render(
      <ModelContextProvider registry={registry}>
        <ToolScope prefix="board">
          <Board />
        </ToolScope>
      </ModelContextProvider>,
    );
    await settle();
    expect(fake.tools().map((tool) => tool.name)).toEqual(["board.get_board"]);
    await act(async () => {
      await expect(fake.executeTool("board.get_board", {})).resolves.toEqual({
        notes: ["a"],
        revision: 1,
      });
    });
  });
});
