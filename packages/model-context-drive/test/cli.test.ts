// The `mcd` commands, driven against the stub through an injected launcher, so
// what is checked here is the command line, the two streams and the exit code
// rather than a browser.
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import type { CliDeps } from "../src/cli.js";
import type { Session } from "../src/launch.js";
import type { Transcript } from "../src/types.js";
import { stubWebmcp } from "./stub.js";
import type { StubToolOptions, StubWebmcp } from "./stub.js";

const URL = "http://localhost:3000";

const CLAIM_SCHEMA = JSON.stringify({
  type: "object",
  properties: { id: { type: "string" }, as: { type: "string" } },
});

const claimed = {
  ok: true,
  item: { id: "t4", assignee: { kind: "machine", name: "Claude Code" } },
};

const CLAIM: StubToolOptions = {
  name: "item.claim",
  inputSchema: CLAIM_SCHEMA,
  result: { status: "Completed", output: claimed },
};

interface Harness {
  deps: CliDeps;
  webmcp: StubWebmcp;
  out: string[];
  err: string[];
  closed: () => number;
  transcript: () => Transcript;
}

const harness = (
  tools: readonly StubToolOptions[] = [CLAIM],
  extra: Partial<CliDeps> = {},
): Harness => {
  const webmcp = stubWebmcp(tools);
  const out: string[] = [];
  const err: string[] = [];
  let closes = 0;
  const session: Session = {
    url: URL,
    browser: "Chrome/152.0.0.0",
    // The CLI never reads the page; a QA script importing `launch` does.
    page: undefined as unknown as Session["page"],
    webmcp,
    consoleErrors: [],
    close: async () => {
      closes += 1;
    },
  };
  return {
    webmcp,
    out,
    err,
    closed: () => closes,
    transcript: () => JSON.parse(out[out.length - 1] as string) as Transcript,
    deps: {
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
      launch: async () => session,
      env: {},
      ...extra,
    },
  };
};

/** Waits for a condition the CLI reaches on its own timeline. */
const until = async (predicate: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 500 && !predicate(); attempt += 1)
    await new Promise((resolve) => setTimeout(resolve, 1));
  if (!predicate()) throw new Error("the CLI never reached the expected state");
};

describe("agent-drivers: Commands and exit codes", () => {
  it("prints the transcript on stdout and the progress on stderr, and exits 0 after list", async () => {
    const test = harness();

    const code = await runCli(["list", URL], test.deps);

    expect(code).toBe(0);
    expect(test.out).toHaveLength(1);
    const transcript = test.transcript();
    expect(transcript.url).toBe(URL);
    expect(transcript.browser).toBe("Chrome/152.0.0.0");
    expect(transcript.tools.map((tool) => tool.name)).toEqual(["item.claim"]);
    expect(transcript.ok).toBe(true);
    expect(test.err.join("\n")).toContain("mcd list http://localhost:3000");
    expect(test.err.join("\n")).toContain("1 tools: item.claim");
    expect(test.closed()).toBe(1);
  });

  it("calls one tool with the JSON argument and exits 0", async () => {
    const test = harness();

    const code = await runCli(
      ["call", URL, "item.claim", '{"id":"t4"}'],
      test.deps,
    );

    expect(code).toBe(0);
    expect(test.transcript().calls).toMatchObject([
      {
        tool: "item.claim",
        input: { id: "t4" },
        status: "Completed",
        result: claimed,
      },
    ]);
    expect(test.webmcp.inputs).toEqual([{ id: "t4" }]);
  });

  it("calls a tool with no argument at all", async () => {
    const test = harness();

    expect(await runCli(["call", URL, "item.claim"], test.deps)).toBe(0);
    expect(test.transcript().calls[0]?.input).toEqual({});
  });

  it("exits 1 and still prints the transcript when a run script's expect fails", async () => {
    const script = JSON.stringify([
      { call: "item.claim", input: { id: "t4" } },
      { expect: "/item/assignee/kind", equals: "human" },
    ]);
    const test = harness([CLAIM], { readFile: async () => script });

    const code = await runCli(["run", URL, "steps.json"], test.deps);

    expect(code).toBe(1);
    const transcript = test.transcript();
    expect(transcript.ok).toBe(false);
    expect(transcript.checks).toEqual([
      {
        pointer: "/item/assignee/kind",
        equals: "human",
        actual: "machine",
        ok: false,
      },
    ]);
    expect(test.closed()).toBe(1);
  });

  it("exits 1 when a run script calls a tool the page does not list", async () => {
    const test = harness([CLAIM], {
      readFile: async () =>
        JSON.stringify([{ list: true }, { call: "item.close" }]),
    });

    expect(await runCli(["run", URL, "steps.json"], test.deps)).toBe(1);
    expect(test.transcript().calls[0]?.missing).toBe(true);
  });

  it("exits 0 when a run script's expect passes", async () => {
    const script = JSON.stringify([
      { list: true },
      { call: "item.claim", input: { id: "t4" } },
      { wait: 0 },
      { expect: "/item/assignee/kind", equals: "machine" },
    ]);
    const test = harness([CLAIM], { readFile: async () => script });

    expect(await runCli(["run", URL, "steps.json"], test.deps)).toBe(0);
    expect(test.transcript().checks[0]?.ok).toBe(true);
  });

  it("exits 2 when the browser could not be reached, and prints nothing on stdout", async () => {
    const test = harness([CLAIM], {
      launch: async () => {
        throw new Error(
          "Chrome for Testing was not found. Pass --chrome <path> or set CHROME_PATH",
        );
      },
    });

    const code = await runCli(["list", URL], test.deps);

    expect(code).toBe(2);
    expect(test.out).toEqual([]);
    expect(test.err.join("\n")).toContain("CHROME_PATH");
  });

  it("exits 2 on an unknown command, a missing url, a bad option and a malformed input", async () => {
    const cases: string[][] = [
      ["fly", URL],
      ["list"],
      ["list", URL, "--nope"],
      ["call", URL, "item.claim", "{not json}"],
      ["call", URL],
      ["run", URL],
    ];

    for (const argv of cases) {
      const test = harness();
      expect(await runCli(argv, test.deps), argv.join(" ")).toBe(2);
      expect(test.out, argv.join(" ")).toEqual([]);
    }
  });

  it("exits 2 when the steps file is not a JSON array of steps", async () => {
    const test = harness([CLAIM], {
      readFile: async () => JSON.stringify([{ hop: 2 }]),
    });

    expect(await runCli(["run", URL, "steps.json"], test.deps)).toBe(2);
    expect(test.err.join("\n")).toContain("none of list, call, wait or expect");
  });

  it("reads the Chrome binary from --chrome and turns headless off for --headful", async () => {
    const seen: { url?: string; chrome?: string; headless?: boolean } = {};
    const test = harness([CLAIM]);
    const deps: CliDeps = {
      ...test.deps,
      launch: async (url, options) => {
        seen.url = url;
        seen.chrome = options.chrome;
        seen.headless = options.headless;
        return (await (test.deps.launch as NonNullable<CliDeps["launch"]>)(
          url,
          options,
        )) as Session;
      },
    };

    await runCli(["list", URL, "--chrome", "/opt/chrome", "--headful"], deps);

    expect(seen).toEqual({ url: URL, chrome: "/opt/chrome", headless: false });
  });
});

describe("agent-drivers: Machine actor by default", () => {
  it("adds the actor to a call's input when --as is given", async () => {
    const test = harness();

    const code = await runCli(
      ["call", URL, "item.claim", '{"id":"t4"}', "--as", "Claude Code"],
      test.deps,
    );

    expect(code).toBe(0);
    expect(test.transcript().calls[0]?.input).toEqual({
      id: "t4",
      as: "Claude Code",
    });
    expect(test.webmcp.inputs).toEqual([{ id: "t4", as: "Claude Code" }]);
  });

  it("adds the actor to every call of a run script", async () => {
    const script = JSON.stringify([
      { call: "item.claim", input: { id: "t4" } },
      { call: "item.claim", input: { id: "t5" } },
    ]);
    const test = harness([CLAIM], { readFile: async () => script });

    await runCli(["run", URL, "steps.json", "--as", "Claude Code"], test.deps);

    expect(test.webmcp.inputs).toEqual([
      { id: "t4", as: "Claude Code" },
      { id: "t5", as: "Claude Code" },
    ]);
  });

  it("adds no actor by default", async () => {
    const test = harness();

    await runCli(["call", URL, "item.claim", '{"id":"t4"}'], test.deps);

    expect(test.transcript().calls[0]?.input).toEqual({ id: "t4" });
  });
});

describe("agent-drivers: Watch reports events until interrupted", () => {
  it("prints each event as one JSON line as it arrives, then the transcript", async () => {
    const interrupt = new AbortController();
    const test = harness([CLAIM], { signal: interrupt.signal });

    const running = runCli(["watch", URL], test.deps);
    await until(() => test.webmcp.listenerCount("toolsadded") > 0);
    test.webmcp.emit("toolsadded", { tools: [{ name: "item.claim" }] });
    test.webmcp.emit("toolinvoked", {
      id: "c1",
      tool: { name: "item.claim" },
      input: { id: "t4" },
    });
    interrupt.abort();
    const code = await running;

    expect(code).toBe(0);
    expect(test.out).toHaveLength(3);
    expect(JSON.parse(test.out[0] as string)).toMatchObject({
      type: "toolsadded",
      tools: ["item.claim"],
    });
    expect(JSON.parse(test.out[1] as string)).toMatchObject({
      type: "toolinvoked",
      tool: "item.claim",
      input: { id: "t4" },
    });
    const transcript = test.transcript();
    expect(transcript.events.map((event) => event.type)).toEqual([
      "toolsadded",
      "toolinvoked",
    ]);
    expect(transcript.tools.map((tool) => tool.name)).toEqual(["item.claim"]);
    expect(test.closed()).toBe(1);
  });

  it("returns as soon as the interrupt has already fired", async () => {
    const interrupt = new AbortController();
    interrupt.abort();
    const test = harness([CLAIM], { signal: interrupt.signal });

    expect(await runCli(["watch", URL], test.deps)).toBe(0);
    expect(test.transcript().events).toEqual([]);
  });
});
