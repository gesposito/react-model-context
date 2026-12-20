// `drive` against a stub `page.webmcp`: the transcript it builds, the order it
// runs steps in, what it does with a tool the page never listed, and where the
// machine actor is allowed to go.
import { describe, expect, it } from "vitest";
import { drive } from "../src/drive.js";
import type { Step, TranscriptEvent } from "../src/types.js";
import { stubClock, stubWebmcp } from "./stub.js";

/** The schema Chrome 152 hands over: a JSON string, not an object. */
const CLAIM_SCHEMA = JSON.stringify({
  type: "object",
  additionalProperties: false,
  properties: { id: { type: "string" }, as: { type: "string" } },
  required: ["id"],
});

/** A tool whose schema has no `as`, so the actor must stay out of its input. */
const LIST_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { open: { type: "boolean" } },
};

const claimed = {
  ok: true,
  item: { id: "t4", assignee: { kind: "machine", name: "Claude Code" } },
};

describe("agent-drivers: Transcript shape", () => {
  it("records the url, the browser and every listed tool with its schema parsed", async () => {
    const webmcp = stubWebmcp([
      {
        name: "item.claim",
        description: "Claim an item",
        inputSchema: CLAIM_SCHEMA,
        annotations: { readOnly: false },
      },
      { name: "item.list", inputSchema: LIST_SCHEMA },
    ]);

    const transcript = await drive(webmcp, [{ list: true }], {
      url: "http://localhost:3000",
      browser: "Chrome/152.0.0.0",
    });

    expect(transcript.url).toBe("http://localhost:3000");
    expect(transcript.browser).toBe("Chrome/152.0.0.0");
    expect(transcript.tools[0]).toEqual({
      name: "item.claim",
      description: "Claim an item",
      inputSchema: JSON.parse(CLAIM_SCHEMA),
      annotations: { readOnly: false },
    });
    expect(transcript.tools[1]).toEqual({
      name: "item.list",
      description: null,
      inputSchema: LIST_SCHEMA,
      annotations: null,
    });
    expect(transcript.ok).toBe(true);
  });

  it("unwraps a call's result out of the JSON string and the content envelope, and keeps the status verbatim", async () => {
    const webmcp = stubWebmcp([
      {
        name: "item.claim",
        result: {
          status: "success",
          output: JSON.stringify({
            content: [{ text: JSON.stringify({ ok: true }) }],
          }),
        },
      },
    ]);

    const transcript = await drive(webmcp, [
      { call: "item.claim", input: { id: "t4" } },
    ]);

    expect(transcript.calls).toHaveLength(1);
    expect(transcript.calls[0]).toMatchObject({
      tool: "item.claim",
      input: { id: "t4" },
      status: "success",
      result: { ok: true },
      errorText: null,
    });
    expect(transcript.ok).toBe(true);
  });

  it("records the four events with a millisecond offset", async () => {
    const clock = stubClock();
    const webmcp = stubWebmcp([{ name: "item.claim" }]);
    const streamed: TranscriptEvent[] = [];
    const running = drive(webmcp, [{ wait: 10 }], {
      now: clock.now,
      sleep: clock.sleep,
      onEvent: (event) => streamed.push(event),
    });

    webmcp.emit("toolsadded", {
      tools: [{ name: "item.claim" }, { name: "item.list" }],
    });
    clock.advance(25);
    webmcp.emit("toolinvoked", {
      id: "c1",
      tool: { name: "item.claim" },
      input: { id: "t4" },
    });
    clock.advance(15);
    webmcp.emit("toolresponded", {
      id: "c1",
      call: { tool: { name: "item.claim" } },
      status: "Completed",
      output: '{"ok":true}',
    });
    clock.advance(5);
    webmcp.emit("toolsremoved", { tools: [{ name: "item.list" }] });
    const transcript = await running;

    // The `wait: 10` step is where the drive is suspended while the stub fires,
    // so every offset below is 10 ms plus what the test advanced by.
    expect(transcript.events).toEqual([
      { at: 10, type: "toolsadded", tools: ["item.claim", "item.list"] },
      {
        at: 35,
        type: "toolinvoked",
        id: "c1",
        tool: "item.claim",
        input: { id: "t4" },
      },
      {
        at: 50,
        type: "toolresponded",
        id: "c1",
        tool: "item.claim",
        status: "Completed",
        output: '{"ok":true}',
        errorText: null,
      },
      { at: 55, type: "toolsremoved", tools: ["item.list"] },
    ]);
    expect(streamed).toEqual(transcript.events);
  });

  it("copies the console errors the launcher collected, and drops its listeners when it is done", async () => {
    const webmcp = stubWebmcp([{ name: "item.claim" }]);
    const consoleErrors = ["TypeError: boom"];

    const transcript = await drive(webmcp, [{ list: true }], { consoleErrors });

    expect(transcript.consoleErrors).toEqual(["TypeError: boom"]);
    consoleErrors.push("later");
    expect(transcript.consoleErrors).toEqual(["TypeError: boom"]);
    expect(webmcp.listenerCount("toolinvoked")).toBe(0);
  });
});

describe("agent-drivers: Steps run in order and stop on a missing tool", () => {
  it("runs list, call, wait and expect in the order they are given", async () => {
    const clock = stubClock();
    const webmcp = stubWebmcp([
      {
        name: "item.claim",
        inputSchema: CLAIM_SCHEMA,
        result: { status: "Completed", output: claimed },
      },
    ]);
    const order: string[] = [];
    const steps: Step[] = [
      { list: true },
      { call: "item.claim", input: { id: "t4" } },
      { wait: 300 },
      { expect: "/item/assignee/kind", equals: "machine" },
    ];

    const transcript = await drive(webmcp, steps, {
      now: clock.now,
      sleep: clock.sleep,
      onProgress: (line) => order.push(line),
    });

    expect(order).toEqual([
      "1 tools: item.claim",
      "call item.claim Completed (0 ms)",
      "wait 300 ms",
      'expect /item/assignee/kind = "machine" ok',
    ]);
    expect(transcript.tools).toHaveLength(1);
    expect(transcript.calls).toHaveLength(1);
    expect(transcript.checks).toHaveLength(1);
    expect(transcript.ok).toBe(true);
  });

  it("records a call to a tool the browser does not list as missing and turns ok false without throwing", async () => {
    const webmcp = stubWebmcp([{ name: "item.list" }]);

    const transcript = await drive(webmcp, [
      { list: true },
      { call: "item.claim", input: { id: "t4" } },
    ]);

    expect(transcript.calls).toEqual([
      {
        tool: "item.claim",
        input: { id: "t4" },
        status: null,
        ms: 0,
        errorText: null,
        result: null,
        missing: true,
      },
    ]);
    expect(transcript.ok).toBe(false);
  });

  it("keeps running the steps after a missing tool", async () => {
    const webmcp = stubWebmcp([
      {
        name: "item.list",
        result: { status: "Completed", output: { ok: true } },
      },
    ]);

    const transcript = await drive(webmcp, [
      { call: "item.claim" },
      { call: "item.list" },
    ]);

    expect(transcript.calls.map((call) => call.tool)).toEqual([
      "item.claim",
      "item.list",
    ]);
    expect(transcript.calls[1]?.result).toEqual({ ok: true });
  });

  it("keeps ok true when an expect matches a pointer of the last result", async () => {
    const webmcp = stubWebmcp([
      { name: "item.claim", result: { status: "Completed", output: claimed } },
    ]);

    const transcript = await drive(webmcp, [
      { call: "item.claim", input: { id: "t4" } },
      { expect: "/item/assignee/kind", equals: "machine" },
    ]);

    expect(transcript.checks).toEqual([
      {
        pointer: "/item/assignee/kind",
        equals: "machine",
        actual: "machine",
        ok: true,
      },
    ]);
    expect(transcript.ok).toBe(true);
  });

  it("turns ok false when an expect misses, and records what it found instead", async () => {
    const webmcp = stubWebmcp([
      { name: "item.claim", result: { status: "Completed", output: claimed } },
    ]);

    const transcript = await drive(webmcp, [
      { call: "item.claim" },
      { expect: "/item/assignee/kind", equals: "human" },
    ]);

    expect(transcript.checks).toEqual([
      {
        pointer: "/item/assignee/kind",
        equals: "human",
        actual: "machine",
        ok: false,
      },
    ]);
    expect(transcript.ok).toBe(false);
  });

  it("reads an array index, an escaped token, the whole result and a path that runs out", async () => {
    const output = { ok: true, notes: [{ "a/b": "escaped" }] };
    const webmcp = stubWebmcp([
      { name: "item.claim", result: { status: "Completed", output } },
    ]);

    const transcript = await drive(webmcp, [
      { call: "item.claim" },
      { expect: "/notes/0/a~1b", equals: "escaped" },
      { expect: "", equals: output },
      { expect: "/notes/9/kind", equals: undefined },
    ]);

    expect(transcript.checks.map((check) => check.ok)).toEqual([
      true,
      true,
      true,
    ]);
    expect(transcript.ok).toBe(true);
  });

  it("records a call whose execute rejects as an error, and turns ok false", async () => {
    const webmcp = stubWebmcp([
      { name: "item.claim", rejects: new Error("detached frame") },
    ]);

    const transcript = await drive(webmcp, [{ call: "item.claim" }]);

    expect(transcript.calls[0]).toMatchObject({
      status: "Error",
      errorText: "Error: detached frame",
      result: null,
    });
    expect(transcript.ok).toBe(false);
  });

  it("turns ok false on the Error and Canceled statuses DevTools reports, and on an errorText", async () => {
    const statuses = stubWebmcp([
      { name: "a", result: { status: "Error" } },
      { name: "b", result: { status: "Canceled" } },
      {
        name: "c",
        result: { status: "Completed", errorText: "the page said no" },
      },
      { name: "d", result: { status: "Completed", output: { ok: true } } },
    ]);

    for (const tool of ["a", "b", "c"]) {
      expect((await drive(statuses, [{ call: tool }])).ok, tool).toBe(false);
    }
    expect((await drive(statuses, [{ call: "d" }])).ok).toBe(true);
  });

  it("sees the tools the page registered between two steps", async () => {
    const webmcp = stubWebmcp([{ name: "item.list" }]);

    const transcript = await drive(webmcp, [
      { list: true },
      { call: "item.claim" },
    ]);
    webmcp.setTools([
      { name: "item.list" },
      { name: "item.claim", result: { status: "Completed", output: claimed } },
    ]);
    const second = await drive(webmcp, [
      { list: true },
      { call: "item.claim" },
    ]);

    expect(transcript.calls[0]?.missing).toBe(true);
    expect(second.tools.map((tool) => tool.name)).toEqual([
      "item.list",
      "item.claim",
    ]);
    expect(second.calls[0]?.missing).toBeUndefined();
    expect(second.ok).toBe(true);
  });

  it("keeps recording events after the steps until the until signal aborts", async () => {
    const clock = stubClock();
    const webmcp = stubWebmcp([{ name: "item.claim" }]);
    const controller = new AbortController();
    const running = drive(webmcp, [{ list: true }], {
      until: controller.signal,
      now: clock.now,
      sleep: clock.sleep,
    });

    await Promise.resolve();
    clock.advance(120);
    webmcp.emit("toolsadded", { tools: [{ name: "item.claim" }] });
    controller.abort();
    const transcript = await running;

    expect(transcript.events).toEqual([
      { at: 120, type: "toolsadded", tools: ["item.claim"] },
    ]);
  });
});

describe("agent-drivers: Machine actor by default", () => {
  it("adds as to the input of a call whose schema declares it", async () => {
    const webmcp = stubWebmcp([
      {
        name: "item.claim",
        inputSchema: CLAIM_SCHEMA,
        result: { status: "Completed", output: claimed },
      },
    ]);

    const transcript = await drive(
      webmcp,
      [{ call: "item.claim", input: { id: "t4" } }],
      { as: "Claude Code" },
    );

    expect(transcript.calls[0]?.input).toEqual({ id: "t4", as: "Claude Code" });
    expect(webmcp.inputs).toEqual([{ id: "t4", as: "Claude Code" }]);
  });

  it("leaves the input alone when the schema does not declare as, so additionalProperties false is never broken", async () => {
    const webmcp = stubWebmcp([
      { name: "item.list", inputSchema: LIST_SCHEMA },
    ]);

    const transcript = await drive(
      webmcp,
      [{ call: "item.list", input: { open: true } }],
      { as: "Claude Code" },
    );

    expect(transcript.calls[0]?.input).toEqual({ open: true });
    expect(webmcp.inputs).toEqual([{ open: true }]);
  });

  it("leaves the input alone when the browser reported no schema at all", async () => {
    const webmcp = stubWebmcp([{ name: "item.claim" }]);

    const transcript = await drive(
      webmcp,
      [{ call: "item.claim", input: { id: "t4" } }],
      { as: "Claude Code" },
    );

    expect(transcript.calls[0]?.input).toEqual({ id: "t4" });
  });

  it("keeps an actor the caller wrote into the input", async () => {
    const webmcp = stubWebmcp([
      { name: "item.claim", inputSchema: CLAIM_SCHEMA },
    ]);

    const transcript = await drive(
      webmcp,
      [{ call: "item.claim", input: { id: "t4", as: "the human" } }],
      { as: "Claude Code" },
    );

    expect(transcript.calls[0]?.input).toEqual({ id: "t4", as: "the human" });
  });

  it("adds nothing when no actor is given, which is the default", async () => {
    const webmcp = stubWebmcp([
      { name: "item.claim", inputSchema: CLAIM_SCHEMA },
    ]);

    const transcript = await drive(webmcp, [
      { call: "item.claim", input: { id: "t4" } },
    ]);

    expect(transcript.calls[0]?.input).toEqual({ id: "t4" });
  });
});
