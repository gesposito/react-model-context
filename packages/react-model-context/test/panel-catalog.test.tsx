// What a product tells the panel about its tools: groups in display order
// with their counts, badges and chips on the rows, the reason a tool that is
// off shows, and the capabilities the page withholds on purpose.
import { cleanup, render, waitFor } from "@testing-library/react";
import { useEffect, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  defineSchema,
  ModelContextProvider,
  useWebMCPTool,
  type ToolAnnotations,
} from "../src/index";
import { AgentPanel, type PanelCatalog } from "../src/panel/index";
import {
  createFakeModelContext,
  type FakeModelContext,
} from "model-context/testing";

const HOST = "rmc-agent-panel";

const SCHEMA = defineSchema<{ text?: string }>({
  type: "object",
  properties: { text: { type: "string" } },
  additionalProperties: false,
});

const host = (): HTMLElement => {
  const found = document.querySelector<HTMLElement>(HOST);
  if (!found) throw new Error("no panel host");
  return found;
};

const root = (): ShadowRoot => {
  const shadow = host().shadowRoot;
  if (!shadow) throw new Error("no shadow root");
  return shadow;
};

const q = (selector: string): HTMLElement => {
  const found = root().querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`no ${selector} in the panel`);
  return found;
};

const qa = (selector: string): string[] =>
  [...root().querySelectorAll(selector)].map((el) => el.textContent ?? "");

const toolNames = (): string[] => qa(".rmc-tool .rmc-tool-name");

const rowOf = (name: string): HTMLElement => {
  const found = [...root().querySelectorAll<HTMLElement>(".rmc-tool")].find(
    (el) => el.querySelector(".rmc-tool-name")?.textContent === name,
  );
  if (!found) throw new Error(`no row for ${name}`);
  return found;
};

const badgesOf = (name: string): string[] =>
  [...rowOf(name).querySelectorAll(".rmc-badge")].map(
    (el) => el.textContent ?? "",
  );

const whyOf = (name: string): string | undefined =>
  rowOf(name).querySelector(".rmc-why")?.textContent ?? undefined;

const scopeTitles = (): string[] =>
  [...root().querySelectorAll(".rmc-scope")].map((el) =>
    (el.firstChild?.textContent ?? "").trim(),
  );

function Tool({
  name,
  annotations,
}: {
  name: string;
  annotations?: ToolAnnotations;
}) {
  useWebMCPTool(
    annotations
      ? {
          name,
          description: "placeholder description",
          inputSchema: SCHEMA,
          annotations,
          execute: () => ({ ok: true }),
        }
      : {
          name,
          description: "placeholder description",
          inputSchema: SCHEMA,
          execute: () => ({ ok: true }),
        },
    { owner: "Tool" },
  );
  return null;
}

/** A tool with the enabled switch a <ToolScope> would provide. */
function ScopedTool({ name, enabled }: { name: string; enabled: boolean }) {
  useWebMCPTool(
    {
      name,
      description: "placeholder description",
      inputSchema: SCHEMA,
      execute: () => ({ ok: true }),
    },
    { enabled, owner: "ScopedTool" },
  );
  return null;
}

/** Mounts `second` after `delayMs`, so its group goes live well after the first. */
function Staggered({
  first,
  second,
  delayMs,
}: {
  first: ReactNode;
  second: ReactNode;
  delayMs: number;
}) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setLate(true), delayMs);
    return () => clearTimeout(id);
  }, [delayMs]);
  return (
    <>
      {first}
      {late ? second : null}
    </>
  );
}

describe("panel catalog", () => {
  let fake: FakeModelContext;

  beforeEach(() => {
    fake = createFakeModelContext({ preset: "chrome153" });
  });

  afterEach(() => {
    cleanup();
  });

  const mount = (children: ReactNode, catalog?: PanelCatalog) =>
    render(
      <ModelContextProvider modelContext={fake.modelContext} dev={false}>
        {children}
        <AgentPanel catalog={catalog} showConsole={false} />
      </ModelContextProvider>,
    );

  describe("Groups", () => {
    it("renders the groups in order with their live count", async () => {
      const catalog: PanelCatalog = {
        groups: [
          { key: "core", title: "core" },
          { key: "vote", title: "phase · vote", hint: "vote phase" },
          { key: "selection", title: "selection" },
        ],
        entries: [
          { name: "board.snapshot", group: "core" },
          { name: "board.clear", group: "core" },
          { name: "vote.cast", group: "vote" },
          { name: "selection.move", group: "selection" },
        ],
      };
      mount(
        <>
          <Tool name="board.snapshot" />
          <Tool name="board.clear" />
          <ScopedTool name="vote.cast" enabled={false} />
          <Tool name="selection.move" />
        </>,
        catalog,
      );
      await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("3"));
      expect(scopeTitles()).toEqual(["core", "selection", "not right now"]);
      expect(qa(".rmc-scope-meta")).toEqual(["2 on", "1 on"]);
    });

    it("titles an undeclared group key after the key and leaves an entry without a group ungrouped", async () => {
      mount(
        <>
          <Tool name="board.snapshot" />
          <Tool name="loose.tool" />
        </>,
        {
          entries: [
            { name: "board.snapshot", group: "core" },
            { name: "loose.tool" },
          ],
        },
      );
      await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("2"));
      // No `groups` declared the key, so the group is titled after it; the entry without one joins the ungrouped tools.
      expect(scopeTitles()).toEqual(["not in the catalog", "core"]);
      expect(toolNames()).toEqual(["loose.tool", "board.snapshot"]);
    });

    it("reads `appeared N s ago` while a group's first tool is new", async () => {
      const catalog: PanelCatalog = {
        groups: [
          { key: "core", title: "core" },
          { key: "vote", title: "phase · vote" },
        ],
        entries: [
          { name: "board.snapshot", group: "core" },
          { name: "vote.cast", group: "vote" },
        ],
      };
      mount(
        <Staggered
          first={<Tool name="board.snapshot" />}
          second={<Tool name="vote.cast" />}
          delayMs={1700}
        />,
        catalog,
      );
      await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
      // At mount every group is as old as the panel itself, so each reads its count.
      expect(qa(".rmc-scope-meta")).toEqual(["1 on"]);
      await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("2"), {
        timeout: 4000,
      });
      await waitFor(
        () => expect(root().querySelector(".rmc-scope-fresh")).not.toBeNull(),
        { timeout: 4000 },
      );
      expect(q(".rmc-scope-fresh").textContent).toMatch(/^appeared \d+ s ago$/);
      expect(qa(".rmc-scope-meta")).toEqual(["1 on"]);
    });
  });

  describe("Entries", () => {
    it("draws the catalog tag ahead of the badges", async () => {
      mount(<Tool name="selection.move" />, {
        entries: [
          { name: "selection.move", tag: "3 notes", badges: ["destructive"] },
        ],
      });
      await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
      expect(badgesOf("selection.move")).toEqual(["3 notes", "destructive"]);
      expect(
        rowOf("selection.move").querySelector(".rmc-badge-tag")?.textContent,
      ).toBe("3 notes");
      expect(
        rowOf("selection.move").querySelector(".rmc-badge-danger")?.textContent,
      ).toBe("destructive");
    });

    it("draws every declared badge and, for a tool the catalog does not name, the browser's annotations", async () => {
      mount(
        <>
          <Tool name="board.clear" />
          <Tool name="timer.start" />
          <Tool name="list_todos" annotations={{ readOnlyHint: true }} />
          <Tool name="wipe" annotations={{ consequentialHint: true }} />
          <Tool name="plain" />
        </>,
        {
          entries: [
            { name: "board.clear", badges: ["asks-you", "destructive"] },
            { name: "timer.start", badges: ["form"] },
          ],
        },
      );
      await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("5"));
      expect(badgesOf("board.clear")).toEqual(["asks you", "destructive"]);
      expect(badgesOf("timer.start")).toEqual(["form · you press start"]);
      expect(badgesOf("list_todos")).toEqual(["read-only"]);
      expect(badgesOf("wipe")).toEqual(["consequential"]);
      expect(badgesOf("plain")).toEqual([]);
    });
  });

  describe("Reasons for tools that are off", () => {
    it("shows the entry's note, then the group's hint, then the registry status", async () => {
      const catalog: PanelCatalog = {
        groups: [{ key: "vote", title: "phase · vote", hint: "vote phase" }],
        entries: [
          { name: "vote.cast", group: "vote" },
          { name: "vote.tally", group: "vote", note: "after collecting" },
          { name: "extra.off" },
        ],
      };
      mount(
        <>
          <ScopedTool name="vote.cast" enabled={false} />
          <ScopedTool name="vote.tally" enabled={false} />
          <ScopedTool name="extra.off" enabled={false} />
        </>,
        catalog,
      );
      await waitFor(() => expect(toolNames()).toHaveLength(3));
      expect(scopeTitles()).toEqual(["not right now"]);
      expect(whyOf("vote.cast")).toBe("vote phase");
      expect(whyOf("vote.tally")).toBe("after collecting");
      // Neither an entry note nor a group hint: the registry's status speaks.
      expect(whyOf("extra.off")).toBe("scope off");
    });
  });

  describe("Withheld", () => {
    it("lists the names the page never registers under never with their reason", async () => {
      mount(<Tool name="board.snapshot" />, {
        entries: [{ name: "board.snapshot" }],
        withheld: [{ name: "board.decide", why: "deciding stays human" }],
      });
      await waitFor(() => expect(q(".rmc-big-num").textContent).toBe("1"));
      expect(scopeTitles()).toEqual(["not in the catalog", "never"]);
      expect(whyOf("board.decide")).toBe("deciding stays human");
      expect(rowOf("board.decide").getAttribute("data-status")).toBe(
        "withheld",
      );
    });

    it("replaces the withheld list with withheldNote and titles the ungrouped tools", async () => {
      mount(<Tool name="todo.add" />, {
        ungroupedTitle: "derived",
        withheldNote:
          "nothing is withheld: the deriver registers whatever it can click",
        withheld: [{ name: "board.decide", why: "deciding stays human" }],
      });
      await waitFor(() => expect(toolNames()).toEqual(["todo.add"]));
      expect(scopeTitles()).toEqual(["derived"]);
      expect(q(".rmc-scope-note").textContent).toContain("nothing is withheld");
      expect(root().querySelector(".rmc-scope-off")).toBeNull();
    });

    it("heads the tools it does not name `tools` without entries and `not in the catalog` with them", async () => {
      mount(<Tool name="todo.add" />);
      await waitFor(() => expect(toolNames()).toEqual(["todo.add"]));
      expect(scopeTitles()).toEqual(["tools"]);
      cleanup();

      mount(<Tool name="todo.add" />, {
        entries: [{ name: "other.tool", group: "core" }],
      });
      await waitFor(() => expect(toolNames()).toEqual(["todo.add"]));
      expect(scopeTitles()).toEqual(["not in the catalog"]);
    });
  });
});
