// Client parity: the same page derives the same tool set on every client the
// fake reproduces. The three presets differ in how a registration is
// acknowledged, whether a toolchange event exists, how execute is called and,
// on the ChatGPT shim, in a host-side budget that cuts the page off after ten
// tool-set changes.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FakePreset } from "model-context/testing";
import { App, CORE, FULL, setup, start, teardown } from "./support/todomvc";

const PRESETS: FakePreset[] = ["chrome152", "chrome153", "chatgpt"];

beforeEach(() => {
  location.hash = "";
});

afterEach(teardown);

describe("Client parity", () => {
  it.each(PRESETS)(
    "registers the same sorted tool names on the %s preset",
    async (preset) => {
      const h = await setup(preset);
      await h.render(<App />);
      const controller = start(h);
      await h.fake.settle();

      expect(h.names().sort()).toEqual(CORE);
      expect(
        controller
          .tools()
          .map((tool) => tool.name)
          .sort(),
      ).toEqual(CORE);

      const added = await h.call("add_todo", { text: "Buy milk" });
      expect(added.ok).toBe(true);
      await h.fake.settle();

      expect(h.names().sort()).toEqual(FULL);
      expect(h.fake.budget.disabled).toBe(false);
      expect(h.warn).toEqual([]);
    },
  );

  it("derives one tool set the three presets agree on, byte for byte", async () => {
    const seen: string[] = [];
    for (const preset of PRESETS) {
      const h = await setup(preset);
      await h.render(
        <App initial={[{ id: "a", title: "One", completed: false }]} />,
      );
      start(h);
      await h.fake.settle();
      seen.push(
        JSON.stringify(
          h.fake.tools().map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
          })),
        ),
      );
      await teardown();
    }
    expect(seen[1]).toBe(seen[0]);
    expect(seen[2]).toBe(seen[0]);
  });
});
