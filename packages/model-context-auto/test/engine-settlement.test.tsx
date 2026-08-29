// What settling costs after boot. Every registration the engine makes is
// acknowledged by the client, and every acknowledgement notifies the registry;
// a notification can only change what the registry knows, so the engine answers
// it by re-reading the claims and nothing else. The scan keeps the DOM half —
// the opt-out subtree — to itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setup, start, teardown } from "./support/todomvc";

beforeEach(() => {
  location.hash = "";
});

afterEach(teardown);

/** A page of nothing but page-level buttons: every intent the engine holds is one of them. */
function Buttons({ labels }: { labels: string[] }) {
  return (
    <div>
      {labels.map((label) => (
        <button key={label} onClick={() => {}}>
          {label}
        </button>
      ))}
    </div>
  );
}

// Forty labels that share no slug and carry no digit, so each one is an intent
// of its own and the digit fold never merges two of them.
const letter = (index: number): string => String.fromCharCode(97 + index);
const forty = Array.from({ length: 40 }, (_, index) => `Action ${letter(Math.floor(index / 5))}${letter(index % 5)}`);

describe("Registry notifications cost no DOM work", () => {
  it("reads no DOM while the client acknowledges the tools it just registered", async () => {
    const h = await setup();
    await h.render(<Buttons labels={forty} />);

    const controller = start(h, { maxTools: 40 });
    // The spies go up between the boot scan and the first acknowledgement, so
    // everything they see belongs to the settlement path.
    const closest = vi.spyOn(Element.prototype, "closest");
    const queryDocument = vi.spyOn(Document.prototype, "querySelectorAll");
    const queryElement = vi.spyOn(Element.prototype, "querySelectorAll");
    const isClaimed = vi.spyOn(h.registry, "isClaimed");
    try {
      await h.fake.settle();

      expect(isClaimed.mock.calls.length).toBeGreaterThanOrEqual(40);
      expect(closest).not.toHaveBeenCalled();
      expect(queryDocument).not.toHaveBeenCalled();
      expect(queryElement).not.toHaveBeenCalled();
    } finally {
      isClaimed.mockRestore();
      queryElement.mockRestore();
      queryDocument.mockRestore();
      closest.mockRestore();
    }

    expect(h.names()).toHaveLength(40);
    expect(controller.tools()).toHaveLength(40);
    expect(controller.tools().every((tool) => tool.status === "registered" && tool.reason === null)).toBe(true);
  });

  it("still reads the opt-out subtree on the scan path", async () => {
    const h = await setup();
    await h.render(<Buttons labels={["Undo"]} />);
    const controller = start(h);
    await h.fake.settle();
    expect(h.names()).toEqual(["undo"]);

    const closest = vi.spyOn(Element.prototype, "closest");
    try {
      controller.rescan();
      expect(closest).toHaveBeenCalled();
    } finally {
      closest.mockRestore();
    }
  });
});
