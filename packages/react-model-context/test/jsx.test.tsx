// The declarative entry: the `toolname` attribute family compiles on the
// intrinsic elements and reaches the DOM, and `useAgentSubmit` follows the
// React 19 bridge order (preventDefault, respondWith, then the handler in a
// transition) for an agent submit while a human submit passes through.
import { act, cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { renderToString } from "react-dom/server";
import {
  createRegistry,
  type AgentActivityEntry,
  type Registry,
} from "model-context";
import { createFakeModelContext } from "model-context/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelContextProvider } from "../src/context";
import {
  useAgentSubmit,
  type AgentSubmitEvent,
  type AgentSubmitOptions,
} from "../src/jsx/index";

/** A submit event shaped like Chrome's agent-invoked one, recording the order of the bridge calls. */
function agentSubmitEvent(order: string[]) {
  const event = new Event("submit", {
    bubbles: true,
    cancelable: true,
  }) as AgentSubmitEvent & {
    responded: Promise<unknown> | null;
  };
  let responded: Promise<unknown> | null = null;
  Object.defineProperty(event, "agentInvoked", { value: true });
  Object.defineProperty(event, "respondWith", {
    value: (promise: Promise<unknown>) => {
      order.push("respondWith");
      responded = promise;
    },
  });
  Object.defineProperty(event, "responded", { get: () => responded });
  const original = event.preventDefault.bind(event);
  Object.defineProperty(event, "preventDefault", {
    value: () => {
      order.push("preventDefault");
      original();
    },
  });
  return event;
}

function TimerForm({
  order,
  handler,
  options,
}: {
  order: string[];
  handler?: (form: HTMLFormElement) => unknown;
  options?: AgentSubmitOptions;
}) {
  const [started, setStarted] = useState<string | null>(null);
  const onSubmit = useAgentSubmit(async (form) => {
    order.push("handler");
    const minutes = String(new FormData(form).get("minutes") ?? "");
    setStarted(minutes);
    return handler ? handler(form) : { ok: true, minutes };
  }, options);
  return (
    <form
      toolname="start_timer"
      tooltitle="Start timer"
      tooldescription="Starts the phase timer."
      toolautosubmit=""
      onSubmit={onSubmit}
      data-testid="form"
    >
      <input
        name="minutes"
        defaultValue="5"
        toolparamtitle="Minutes"
        toolparamdescription="Minutes on the clock"
      />
      <select
        name="sound"
        defaultValue="bell"
        toolparamtitle="Sound"
        toolparamdescription="Sound at the end"
      >
        <option value="bell">bell</option>
      </select>
      <textarea
        name="note"
        defaultValue=""
        toolparamtitle="Note"
        toolparamdescription="Shown under the timer"
      />
      <button type="submit">Start</button>
      <output data-testid="started">{started ?? "-"}</output>
    </form>
  );
}

/** The form of the feed scenario: one `minutes` field and nothing else. */
function MinutesForm({
  handler,
}: {
  handler?: (form: HTMLFormElement) => unknown;
}) {
  const onSubmit = useAgentSubmit((form) =>
    handler ? handler(form) : { ok: true },
  );
  return (
    <form
      toolname="start_timer"
      tooldescription="Starts the phase timer."
      onSubmit={onSubmit}
      data-testid="minimal"
    >
      <input
        name="minutes"
        defaultValue="5"
        toolparamdescription="Minutes on the clock"
      />
    </form>
  );
}

afterEach(() => {
  cleanup();
});

describe("declarative-forms", () => {
  describe("Attribute types", () => {
    it("renders the toolname attribute family to the DOM unchanged", () => {
      render(<TimerForm order={[]} />);
      const form = screen.getByTestId("form");
      expect(form.getAttribute("toolname")).toBe("start_timer");
      expect(form.getAttribute("tooltitle")).toBe("Start timer");
      expect(form.getAttribute("tooldescription")).toBe(
        "Starts the phase timer.",
      );
      expect(form.getAttribute("toolautosubmit")).toBe("");
      const input = form.querySelector("input")!;
      expect(input.getAttribute("toolparamtitle")).toBe("Minutes");
      expect(input.getAttribute("toolparamdescription")).toBe(
        "Minutes on the clock",
      );
      expect(
        form.querySelector("select")!.getAttribute("toolparamdescription"),
      ).toBe("Sound at the end");
      expect(
        form.querySelector("textarea")!.getAttribute("toolparamdescription"),
      ).toBe("Shown under the timer");
    });
  });

  describe("Agent submit is answered through respondWith", () => {
    it("prevents, responds, then runs the handler in a transition and resolves with its result", async () => {
      const order: string[] = [];
      render(<TimerForm order={order} />);
      const event = agentSubmitEvent(order);
      await act(async () => {
        screen.getByTestId("form").dispatchEvent(event);
      });
      expect(order).toEqual(["preventDefault", "respondWith", "handler"]);
      expect(event.defaultPrevented).toBe(true);
      await expect(event.responded).resolves.toEqual({
        ok: true,
        minutes: "5",
      });
      expect(screen.getByTestId("started").textContent).toBe("5");
    });

    it("resolves with null when the handler returns undefined", async () => {
      const order: string[] = [];
      render(<TimerForm order={order} handler={() => undefined} />);
      const event = agentSubmitEvent(order);
      await act(async () => {
        screen.getByTestId("form").dispatchEvent(event);
      });
      await expect(event.responded).resolves.toBeNull();
    });
  });

  describe("Handler errors become data", () => {
    it("answers a thrown error as ok:false with the error's name as code", async () => {
      const order: string[] = [];
      render(
        <TimerForm
          order={order}
          handler={() => {
            throw new TypeError("bad");
          }}
        />,
      );
      const event = agentSubmitEvent(order);
      await act(async () => {
        screen.getByTestId("form").dispatchEvent(event);
      });
      await expect(event.responded).resolves.toEqual({
        ok: false,
        error: { code: "TypeError", message: "bad" },
      });
    });

    it("maps a thrown error through onError, and a throwing onError becomes the mapper's failure", async () => {
      const order: string[] = [];
      const view = render(
        <TimerForm
          order={order}
          handler={() => {
            throw new Error("nope");
          }}
          options={{
            onError: (error) => ({ mapped: String((error as Error).message) }),
          }}
        />,
      );
      const mapped = agentSubmitEvent(order);
      await act(async () => {
        screen.getByTestId("form").dispatchEvent(mapped);
      });
      await expect(mapped.responded).resolves.toEqual({ mapped: "nope" });

      view.rerender(
        <TimerForm
          order={order}
          handler={() => {
            throw new Error("nope");
          }}
          options={{
            onError: () => {
              throw new RangeError("mapper failed");
            },
          }}
        />,
      );
      const thrown = agentSubmitEvent(order);
      await act(async () => {
        screen.getByTestId("form").dispatchEvent(thrown);
      });
      await expect(thrown.responded).resolves.toEqual({
        ok: false,
        error: { code: "RangeError", message: "mapper failed" },
      });
    });
  });

  describe("Human submit passes through", () => {
    it("does not prevent the event, never calls respondWith and runs onHumanSubmit", async () => {
      const order: string[] = [];
      const onHumanSubmit = vi.fn();
      render(<TimerForm order={order} options={{ onHumanSubmit }} />);
      const event = new Event("submit", { bubbles: true, cancelable: true });
      await act(async () => {
        screen.getByTestId("form").dispatchEvent(event);
      });
      expect(order).toEqual([]);
      expect(event.defaultPrevented).toBe(false);
      expect(onHumanSubmit).toHaveBeenCalledTimes(1);
    });
  });

  describe("Agent submits appear in the activity feed", () => {
    let registry: Registry;

    beforeEach(() => {
      const fake = createFakeModelContext({ preset: "chrome152" });
      registry = createRegistry({
        modelContext: fake.modelContext,
        dev: false,
      });
    });

    afterEach(() => {
      registry.dispose();
    });

    it("opens an entry under the form's toolname and settles it with the result", async () => {
      render(
        <ModelContextProvider registry={registry}>
          <MinutesForm />
        </ModelContextProvider>,
      );
      const event = agentSubmitEvent([]);
      await act(async () => {
        screen.getByTestId("minimal").dispatchEvent(event);
        await event.responded;
      });
      const feed: readonly AgentActivityEntry[] =
        registry.activity.getSnapshot();
      expect(feed).toHaveLength(1);
      expect(feed[0]).toMatchObject({
        tool: "start_timer",
        args: '{"minutes":"5"}',
        status: "ok",
        invocationId: null,
      });
    });

    it("summarises a file field as [file <name>]", async () => {
      const file = new File(["x"], "notes.txt", { type: "text/plain" });
      const realFormData = globalThis.FormData;
      class StubFormData {
        entries(): Array<[string, string | File]> {
          return [
            ["minutes", "5"],
            ["doc", file],
          ];
        }
      }
      globalThis.FormData = StubFormData as unknown as typeof FormData;
      try {
        render(
          <ModelContextProvider registry={registry}>
            <MinutesForm handler={() => ({ ok: true })} />
          </ModelContextProvider>,
        );
        const event = agentSubmitEvent([]);
        await act(async () => {
          screen.getByTestId("minimal").dispatchEvent(event);
          await event.responded;
        });
        expect(registry.activity.getSnapshot()[0]?.args).toBe(
          '{"doc":"[file notes.txt]","minutes":"5"}',
        );
      } finally {
        globalThis.FormData = realFormData;
      }
    });
  });

  describe("Server render", () => {
    it("renders a form using useAgentSubmit to a string with its toolname attribute", () => {
      const html = renderToString(<TimerForm order={[]} />);
      expect(html).toContain('toolname="start_timer"');
      expect(html).toContain('toolautosubmit=""');
    });
  });
});
