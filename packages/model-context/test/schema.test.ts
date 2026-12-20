import { describe, expect, expectTypeOf, it } from "vitest";
import {
  DESCRIPTOR_LIMITS,
  defineSchema,
  descriptorBytes,
  fingerprintOf,
  lintTool,
  stableStringify,
  utf8ByteLength,
  validate,
  withClosedObject,
  type ArgsOf,
} from "../src/schema";

describe("tool-schema: Stable serialisation", () => {
  it("sorts keys at every level and drops undefined members", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: undefined } })).toBe(
      '{"a":{"d":2},"b":1}',
    );
    const a = stableStringify({
      b: 1,
      a: { d: [1, { z: 1, y: 2 }], c: undefined },
    });
    const b = stableStringify({ a: { d: [1, { y: 2, z: 1 }] }, b: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"d":[1,{"y":2,"z":1}]},"b":1}');
  });

  it("matches JSON.stringify on primitives, arrays with holes and toJSON", () => {
    expect(stableStringify([undefined, () => 1, NaN, "x"])).toBe(
      '[null,null,null,"x"]',
    );
    expect(stableStringify(new Date(0))).toBe(JSON.stringify(new Date(0)));
    expect(stableStringify(undefined)).toBe("null");
    expect(stableStringify("x")).toBe(JSON.stringify("x"));
    expect(stableStringify(1)).toBe("1");
    expect(stableStringify(true)).toBe("true");
    expect(stableStringify(null)).toBe("null");
  });

  it("throws a TypeError on circular input", () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(() => stableStringify(loop)).toThrow(TypeError);
  });

  it("throws a TypeError on BigInt values", () => {
    expect(() => stableStringify({ n: 1n })).toThrow(TypeError);
  });
});

describe("tool-schema: Fingerprints and sizes", () => {
  it("depends on the agent-visible fields only, ignoring execute and key order", () => {
    const base = {
      name: "placeholder_get",
      description: "d",
      inputSchema: { type: "object", properties: { a: {} } },
    };
    const reordered = {
      inputSchema: { properties: { a: {} }, type: "object" },
      description: "d",
      name: "placeholder_get",
    };
    const withExecute = { ...base, execute: () => 1 } as typeof base;
    expect(fingerprintOf(base)).toBe(fingerprintOf(reordered));
    expect(fingerprintOf(withExecute)).toBe(fingerprintOf(base));
    expect(fingerprintOf({ ...base, title: "t" })).not.toBe(
      fingerprintOf(base),
    );
    expect(
      fingerprintOf({ ...base, exposedTo: ["https://placeholder.test"] }),
    ).not.toBe(fingerprintOf(base));
    expect(
      fingerprintOf({ ...base, annotations: { readOnlyHint: true } }),
    ).not.toBe(fingerprintOf(base));
  });

  it("counts UTF-8 bytes of the descriptor as a host serialises it", () => {
    expect(descriptorBytes({ name: "a", description: "é" })).toBe(
      new TextEncoder().encode(JSON.stringify({ name: "a", description: "é" }))
        .length,
    );
    expect(descriptorBytes({ name: "a", description: "é" })).toBe(
      descriptorBytes({ name: "a", description: "e" }) + 1,
    );
    expect(utf8ByteLength("é")).toBe(2);
    expect(utf8ByteLength("abc")).toBe(3);
  });
});

describe("tool-schema: Closed object schemas", () => {
  it("adds additionalProperties: false only to a top-level object schema that omits it", () => {
    expect(withClosedObject({ type: "object" })).toEqual({
      type: "object",
      additionalProperties: false,
    });
    expect(withClosedObject({ type: "string" })).toEqual({ type: "string" });
    expect(withClosedObject(undefined)).toBeUndefined();
  });

  it("returns the same reference when additionalProperties is already stated", () => {
    const stated = { type: "object", additionalProperties: true };
    expect(withClosedObject(stated)).toBe(stated);
    const other = { type: "array", items: { type: "string" } };
    expect(withClosedObject(other)).toBe(other);
  });
});

describe("tool-schema: Typed schema helper", () => {
  it("returns the input object and carries the argument type", () => {
    const input = {
      type: "object",
      properties: { id: { type: "string" }, count: { type: "integer" } },
      required: ["id"],
    };
    const schema = defineSchema<{ id: string; count?: number }>(input);
    expect(schema).toBe(input);
    expectTypeOf<ArgsOf<typeof schema>>().toEqualTypeOf<{
      id: string;
      count?: number;
    }>();
  });

  it("yields Record<string, unknown> for a plain schema", () => {
    const plain = { type: "object" } as const;
    expectTypeOf<ArgsOf<typeof plain>>().toEqualTypeOf<
      Record<string, unknown>
    >();
    const args: ArgsOf<typeof plain> = { anything: 1 };
    expect(args.anything).toBe(1);
  });
});

describe("tool-schema: Validation", () => {
  const schema = {
    type: "object",
    properties: {
      id: { type: "string", minLength: 1, maxLength: 5 },
      kind: { type: "string", enum: ["a", "b"] },
      count: { type: "integer", minimum: 0, maximum: 10 },
      flag: { type: ["boolean", "null"] },
      tags: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        maxItems: 2,
      },
      nested: {
        type: "object",
        properties: { v: { const: 1 } },
        required: ["v"],
        additionalProperties: false,
      },
    },
    required: ["id"],
    additionalProperties: false,
  };

  it.each([
    ["minimal", { id: "x" }],
    [
      "full",
      {
        id: "abc",
        kind: "a",
        count: 3,
        flag: null,
        tags: ["t"],
        nested: { v: 1 },
      },
    ],
  ])("accepts %s valid input", (_label, args) => {
    expect(validate(schema, args)).toEqual({ ok: true });
  });

  it.each([
    ["missing required", {}, "/id", "required"],
    ["wrong type", { id: 1 }, "/id", "type"],
    ["root not object", "x", "", "type"],
    ["minLength", { id: "" }, "/id", "minLength"],
    ["maxLength", { id: "toolong" }, "/id", "maxLength"],
    ["enum", { id: "x", kind: "c" }, "/kind", "enum"],
    ["integer", { id: "x", count: 1.5 }, "/count", "type"],
    ["minimum", { id: "x", count: -1 }, "/count", "minimum"],
    ["maximum", { id: "x", count: 11 }, "/count", "maximum"],
    ["type list", { id: "x", flag: "no" }, "/flag", "type"],
    ["items", { id: "x", tags: [1] }, "/tags/0", "type"],
    ["minItems", { id: "x", tags: [] }, "/tags", "minItems"],
    ["maxItems", { id: "x", tags: ["a", "b", "c"] }, "/tags", "maxItems"],
    [
      "additionalProperties",
      { id: "x", extra: 1 },
      "/extra",
      "additionalProperties",
    ],
    ["nested required", { id: "x", nested: {} }, "/nested/v", "required"],
    ["nested const", { id: "x", nested: { v: 2 } }, "/nested/v", "const"],
    [
      "nested additional",
      { id: "x", nested: { v: 1, w: 1 } },
      "/nested/w",
      "additionalProperties",
    ],
  ])(
    "rejects %s with a JSON-pointer-like path and a code",
    (_label, args, path, code) => {
      const result = validate(schema, args);
      expect(result.ok).toBe(false);
      expect(result.issues).toContainEqual(
        expect.objectContaining({ path, code, message: expect.any(String) }),
      );
    },
  );

  it("reports a nested issue at /items/0/id", () => {
    const nested = {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
          },
        },
      },
    };
    const result = validate(nested, { items: [{ id: 1 }] });
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual([
      expect.objectContaining({ path: "/items/0/id", code: "type" }),
    ]);
  });

  it("validates additionalProperties given as a schema", () => {
    const open = { type: "object", additionalProperties: { type: "number" } };
    expect(validate(open, { a: 1 })).toEqual({ ok: true });
    const bad = validate(open, { a: "x" });
    expect(bad.ok).toBe(false);
    expect(bad.issues).toContainEqual(
      expect.objectContaining({ path: "/a", code: "type" }),
    );
  });

  it.each([
    "constructor",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "__proto__",
  ])(
    "rejects an extra property named %s, an Object.prototype member",
    (key) => {
      const args = JSON.parse(`{"id":"x",${JSON.stringify(key)}:1}`);
      const result = validate(schema, args);
      expect(result.ok).toBe(false);
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          path: `/${key}`,
          code: "additionalProperties",
        }),
      );
    },
  );

  it("reads a property named after an Object.prototype member from the input alone", () => {
    const named = {
      type: "object",
      properties: { toString: { type: "string" } },
      required: ["toString"],
    };
    const missing = validate(named, {});
    expect(missing.ok).toBe(false);
    expect(missing.issues).toEqual([
      expect.objectContaining({ path: "/toString", code: "required" }),
    ]);
    expect(validate(named, { toString: "x" })).toEqual({ ok: true });
  });

  it("accepts everything without a schema and ignores unknown keywords", () => {
    expect(validate(undefined, 42)).toEqual({ ok: true });
    expect(
      validate({ type: "object", pattern: "x", format: "uuid" }, {}),
    ).toEqual({ ok: true });
  });
});

describe("tool-schema: Dev lint", () => {
  it("reports an invalid name and a missing description as errors", () => {
    const issues = lintTool({ name: "bad name", description: "" });
    expect(
      issues
        .filter((issue) => issue.level === "error")
        .map((issue) => issue.code)
        .sort(),
    ).toEqual(["invalid-name", "missing-description"]);
    expect(
      lintTool({ name: "a".repeat(129), description: "d" }),
    ).toContainEqual(
      expect.objectContaining({ level: "error", code: "invalid-name" }),
    );
    expect(
      lintTool({
        name: "ok.name-1_x",
        description: "d",
        annotations: { readOnlyHint: true },
      }),
    ).toEqual([]);
  });

  it("warns on long descriptions, large schemas, open object schemas and read-only-looking names", () => {
    const issues = lintTool({
      name: "get_items",
      description: "x".repeat(600),
      inputSchema: {
        type: "object",
        properties: { pad: { description: "y".repeat(20_000) } },
      },
    });
    expect(issues.map((issue) => issue.code).sort()).toEqual([
      "large-schema",
      "long-description",
      "open-object-schema",
      "read-only-hint",
    ]);
    expect(issues.every((issue) => issue.level === "warn")).toBe(true);
    expect(
      lintTool({
        name: "list_x",
        description: "d",
        annotations: { readOnlyHint: true },
      }),
    ).toEqual([]);
    expect(lintTool({ name: "search_x", description: "d" })).toContainEqual(
      expect.objectContaining({ code: "read-only-hint" }),
    );
    expect(lintTool({ name: "forget_x", description: "d" })).toEqual([]);
    expect(
      lintTool({
        name: "x",
        description: "x".repeat(DESCRIPTOR_LIMITS.descriptionMaxChars + 1),
      }),
    ).toContainEqual(
      expect.objectContaining({
        code: "long-description",
        message: expect.stringContaining("truncates"),
      }),
    );
  });

  it("exports the limits it reports against as DESCRIPTOR_LIMITS", () => {
    expect(DESCRIPTOR_LIMITS).toMatchObject({
      descriptionWarnChars: 500,
      descriptionMaxChars: 2048,
      schemaMaxBytes: 16_384,
      totalDescriptorMaxBytes: 65_536,
    });
    expect(Object.isFrozen(DESCRIPTOR_LIMITS)).toBe(true);
  });
});
