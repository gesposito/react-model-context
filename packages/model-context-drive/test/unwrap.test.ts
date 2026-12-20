// The transcript's normalisation layer: what the browser hands over is a
// string on Chrome 152 and an object on later builds, and a tool's payload can
// sit inside an MCP content envelope. Everything below is the shape the
// transcript promises a reader, whichever browser produced it.
import { describe, expect, it } from "vitest";
import {
  createTranscript,
  describeTool,
  parseSchema,
  unwrapResult,
} from "../src/transcript.js";
import type { WebmcpTool } from "../src/types.js";

const stubTool = (
  overrides: Partial<WebmcpTool> & { name: string },
): WebmcpTool => ({
  execute: async () => ({ status: "success", output: "{}" }),
  ...overrides,
});

describe("agent-drivers: Transcript shape - result unwrapped", () => {
  it("parses a JSON string output", () => {
    expect(unwrapResult('{"ok":true,"count":2}')).toEqual({
      ok: true,
      count: 2,
    });
  });

  it("parses the text of a content envelope", () => {
    expect(unwrapResult({ content: [{ text: '{"ok":true}' }] })).toEqual({
      ok: true,
    });
  });

  it("parses a stringified content envelope, the shape Chrome 152 returns", () => {
    const output = JSON.stringify({
      content: [{ text: JSON.stringify({ ok: true }) }],
    });

    expect(unwrapResult(output)).toEqual({ ok: true });
  });

  it("keeps the envelope's text when the text is not JSON", () => {
    expect(unwrapResult({ content: [{ text: "claimed t4" }] })).toBe(
      "claimed t4",
    );
  });

  it("keeps a plain string that is not JSON", () => {
    expect(unwrapResult("claimed t4")).toBe("claimed t4");
  });

  it("passes an object, an array and null through", () => {
    const object = { ok: true };

    expect(unwrapResult(object)).toEqual(object);
    expect(unwrapResult([1, 2])).toEqual([1, 2]);
    expect(unwrapResult(null)).toBeNull();
    expect(unwrapResult(undefined)).toBeUndefined();
  });

  it("passes an envelope with no text through", () => {
    expect(unwrapResult({ content: [] })).toEqual({ content: [] });
    expect(unwrapResult({ content: [{ type: "image" }] })).toEqual({
      content: [{ type: "image" }],
    });
  });
});

describe("agent-drivers: Transcript shape - schema string is parsed", () => {
  it("parses an inputSchema the browser reports as a JSON string", () => {
    const schema = { type: "object", properties: { id: { type: "string" } } };

    expect(parseSchema(JSON.stringify(schema))).toEqual(schema);
  });

  it("passes an inputSchema the browser reports as an object through", () => {
    const schema = { type: "object", properties: {} };

    expect(parseSchema(schema)).toEqual(schema);
  });

  it("keeps a string that is not JSON, and reports a missing schema as null", () => {
    expect(parseSchema("not a schema")).toBe("not a schema");
    expect(parseSchema(undefined)).toBeNull();
  });

  it("records a tool with its schema parsed, and null where the browser said nothing", () => {
    const described = describeTool(
      stubTool({
        name: "item.claim",
        description: "Claim an item",
        inputSchema: '{"type":"object","properties":{"id":{"type":"string"}}}',
        annotations: { readOnly: false },
      }),
    );

    expect(described).toEqual({
      name: "item.claim",
      description: "Claim an item",
      inputSchema: { type: "object", properties: { id: { type: "string" } } },
      annotations: { readOnly: false },
    });
    expect(describeTool(stubTool({ name: "item.list" }))).toEqual({
      name: "item.list",
      description: null,
      inputSchema: null,
      annotations: null,
    });
  });
});

describe("agent-drivers: Transcript shape - the empty transcript", () => {
  it("carries every key a drive fills in, and starts ok", () => {
    const transcript = createTranscript({
      url: "http://localhost:3000",
      browser: "Chrome/152.0.0.0",
    });

    expect(transcript).toEqual({
      url: "http://localhost:3000",
      browser: "Chrome/152.0.0.0",
      tools: [],
      calls: [],
      events: [],
      checks: [],
      consoleErrors: [],
      ok: true,
    });
  });

  it("defaults the url to empty and the browser to null", () => {
    expect(createTranscript()).toMatchObject({
      url: "",
      browser: null,
      ok: true,
    });
  });
});
