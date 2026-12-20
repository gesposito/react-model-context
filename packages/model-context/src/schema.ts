// JSON Schema helpers for tool descriptors: an explicit typing helper (the
// caller names the argument type, nothing is inferred from the schema), a
// small validator for the subset of JSON Schema that tool inputs use, stable
// serialisation for fingerprints, and the dev-time lint run at registration.
// Nothing here touches the browser.
import {
  TOOL_NAME_PATTERN,
  type JsonSchema,
  type ToolDefinition,
} from "./types";

// ---- typing helper ----------------------------------------------------------

declare const ARGS: unique symbol;

/**
 * A JSON Schema carrying the TypeScript type of the arguments it describes.
 * The type is phantom: `defineSchema<Args>(schema)` returns the same object.
 */
export type TypedSchema<Args> = JsonSchema & { readonly [ARGS]?: Args };

/** Argument type carried by a `TypedSchema`; plain schemas yield `Record<string, unknown>`. */
export type ArgsOf<S> = S extends { readonly [ARGS]?: infer Args }
  ? unknown extends Args
    ? Record<string, unknown>
    : Args
  : Record<string, unknown>;

/**
 * Tags a JSON Schema with the argument type the tool's `execute` receives.
 * The schema is returned unchanged; only the type is attached.
 *
 * @example
 * const schema = defineSchema<{ id: string }>({
 *   type: "object",
 *   properties: { id: { type: "string" } },
 *   required: ["id"],
 *   additionalProperties: false,
 * });
 */
export function defineSchema<Args = Record<string, unknown>>(
  schema: JsonSchema,
): TypedSchema<Args> {
  return schema as TypedSchema<Args>;
}

// ---- stable serialisation --------------------------------------------------

/**
 * `JSON.stringify` with object keys sorted at every level, so that two
 * descriptors that differ only in key order produce the same fingerprint.
 * `undefined` members are dropped like `JSON.stringify` does.
 */
export function stableStringify(value: unknown): string {
  const seen = new Set<object>();
  const walk = (input: unknown): string | undefined => {
    if (input === null) return "null";
    switch (typeof input) {
      case "string":
        return JSON.stringify(input);
      case "number":
        return Number.isFinite(input) ? String(input) : "null";
      case "boolean":
        return input ? "true" : "false";
      case "bigint":
        throw new TypeError(
          "stableStringify: BigInt values are not serialisable.",
        );
      case "object":
        break;
      default:
        return undefined;
    }
    const object = input as object;
    if (typeof (object as { toJSON?: unknown }).toJSON === "function") {
      return walk((object as { toJSON(): unknown }).toJSON());
    }
    if (seen.has(object))
      throw new TypeError("stableStringify: circular structure.");
    seen.add(object);
    let out: string;
    if (Array.isArray(object)) {
      out = `[${object.map((item) => walk(item) ?? "null").join(",")}]`;
    } else {
      const parts: string[] = [];
      for (const key of Object.keys(object).sort()) {
        const serialized = walk((object as Record<string, unknown>)[key]);
        if (serialized !== undefined)
          parts.push(`${JSON.stringify(key)}:${serialized}`);
      }
      out = `{${parts.join(",")}}`;
    }
    seen.delete(object);
    return out;
  };
  return walk(value) ?? "null";
}

/** UTF-8 byte length of a string. */
export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The parts of a descriptor the agent sees; changing any of them requires a re-registration. */
export interface FingerprintInput {
  name: string;
  title?: string;
  description: string;
  inputSchema?: JsonSchema;
  annotations?: ToolDefinition["annotations"];
  exposedTo?: string[];
}

/** Content fingerprint of the agent-visible parts of a descriptor (sorted-key, order-insensitive). */
export function fingerprintOf(input: FingerprintInput): string {
  return stableStringify({
    name: input.name,
    title: input.title,
    description: input.description,
    inputSchema: input.inputSchema,
    annotations: input.annotations,
    exposedTo: input.exposedTo,
  });
}

/**
 * UTF-8 size of the descriptor as a host would serialise it (`name`, `title`,
 * `description`, `inputSchema`, `annotations`).
 */
export function descriptorBytes(def: FingerprintInput): number {
  return utf8ByteLength(
    JSON.stringify({
      name: def.name,
      title: def.title,
      description: def.description,
      inputSchema: def.inputSchema,
      annotations: def.annotations,
    }),
  );
}

/**
 * Returns the schema with `additionalProperties: false` added to a top-level
 * object schema that does not state it; every other schema is returned as is.
 */
export function withClosedObject(
  schema: JsonSchema | undefined,
): JsonSchema | undefined {
  if (!schema || schema.type !== "object" || "additionalProperties" in schema)
    return schema;
  return { ...schema, additionalProperties: false };
}

// ---- validation -------------------------------------------------------------

export interface ValidationIssue {
  /** JSON-pointer-like path of the offending value (`""` for the root, `"/items/0/id"` below). */
  path: string;
  code:
    | "type"
    | "required"
    | "enum"
    | "const"
    | "minLength"
    | "maxLength"
    | "minimum"
    | "maximum"
    | "minItems"
    | "maxItems"
    | "additionalProperties";
  message: string;
}

export type ValidationResult =
  { ok: true; issues?: undefined } | { ok: false; issues: ValidationIssue[] };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Own-property test. `in` answers for every `Object.prototype` member as well,
 * so an argument named `constructor` or `__proto__` would read as a declared
 * property and walk past `additionalProperties: false`.
 */
const hasOwn = (target: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(target, key);

const matchesType = (type: string, value: unknown): boolean => {
  switch (type) {
    case "object":
      return isPlainObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return true;
  }
};

const sameJson = (a: unknown, b: unknown): boolean =>
  stableStringify(a) === stableStringify(b);

const describeValue = (value: unknown): string =>
  value === null ? "null" : Array.isArray(value) ? "array" : typeof value;

function check(
  schema: JsonSchema,
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): void {
  const expected = schema.type;
  if (typeof expected === "string" || Array.isArray(expected)) {
    const types = (Array.isArray(expected) ? expected : [expected]).filter(
      (t): t is string => typeof t === "string",
    );
    if (types.length > 0 && !types.some((t) => matchesType(t, value))) {
      issues.push({
        path,
        code: "type",
        message: `expected ${types.join(" | ")}, received ${describeValue(value)}`,
      });
      return;
    }
  }
  if (
    Array.isArray(schema.enum) &&
    !schema.enum.some((candidate) => sameJson(candidate, value))
  ) {
    issues.push({
      path,
      code: "enum",
      message: `expected one of ${JSON.stringify(schema.enum)}`,
    });
  }
  if ("const" in schema && !sameJson(schema.const, value)) {
    issues.push({
      path,
      code: "const",
      message: `expected ${JSON.stringify(schema.const)}`,
    });
  }
  if (typeof value === "string") {
    if (
      typeof schema.minLength === "number" &&
      value.length < schema.minLength
    ) {
      issues.push({
        path,
        code: "minLength",
        message: `expected at least ${schema.minLength} characters`,
      });
    }
    if (
      typeof schema.maxLength === "number" &&
      value.length > schema.maxLength
    ) {
      issues.push({
        path,
        code: "maxLength",
        message: `expected at most ${schema.maxLength} characters`,
      });
    }
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      issues.push({
        path,
        code: "minimum",
        message: `expected >= ${schema.minimum}`,
      });
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      issues.push({
        path,
        code: "maximum",
        message: `expected <= ${schema.maximum}`,
      });
    }
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      issues.push({
        path,
        code: "minItems",
        message: `expected at least ${schema.minItems} items`,
      });
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      issues.push({
        path,
        code: "maxItems",
        message: `expected at most ${schema.maxItems} items`,
      });
    }
    if (isPlainObject(schema.items)) {
      value.forEach((item, index) =>
        check(schema.items as JsonSchema, item, `${path}/${index}`, issues),
      );
    }
  }
  if (isPlainObject(value)) {
    const properties = isPlainObject(schema.properties)
      ? schema.properties
      : {};
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === "string" && !hasOwn(value, key)) {
          issues.push({
            path: `${path}/${key}`,
            code: "required",
            message: `missing required property "${key}"`,
          });
        }
      }
    }
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (hasOwn(value, key) && isPlainObject(propertySchema)) {
        check(propertySchema, value[key], `${path}/${key}`, issues);
      }
    }
    const additional = schema.additionalProperties;
    if (additional === false || isPlainObject(additional)) {
      for (const key of Object.keys(value)) {
        if (hasOwn(properties, key)) continue;
        if (additional === false) {
          issues.push({
            path: `${path}/${key}`,
            code: "additionalProperties",
            message: `unexpected property "${key}"`,
          });
        } else {
          check(additional, value[key], `${path}/${key}`, issues);
        }
      }
    }
  }
}

/**
 * Validates `args` against `schema`. Covers the subset tool inputs use:
 * `type` (single or list), `required`, `properties`, `additionalProperties`
 * (boolean or schema), `enum`, `const`, `minLength`/`maxLength`,
 * `minimum`/`maximum`, `items`, `minItems`/`maxItems`. Unknown keywords are
 * ignored. No schema means every input is valid.
 */
export function validate(
  schema: JsonSchema | undefined,
  args: unknown,
): ValidationResult {
  if (!schema) return { ok: true };
  const issues: ValidationIssue[] = [];
  check(schema, args, "", issues);
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

// ---- dev lint ---------------------------------------------------------------

/** Host limits the lint reports against. Chrome guidance and the ChatGPT shim's constants. */
export const DESCRIPTOR_LIMITS = Object.freeze({
  /** Chrome guidance: keep descriptions short. */
  descriptionWarnChars: 500,
  /** ChatGPT slices descriptions longer than this. */
  descriptionMaxChars: 2048,
  /** ChatGPT drops schemas above this from the tool summary. */
  schemaMaxBytes: 16_384,
  /** ChatGPT cuts the page off when the tool set exceeds this. */
  totalDescriptorMaxBytes: 65_536,
  /** ChatGPT lists at most this many tools. */
  maxTools: 100,
});

export interface LintIssue {
  level: "error" | "warn";
  code:
    | "invalid-name"
    | "missing-description"
    | "long-description"
    | "large-schema"
    | "open-object-schema"
    | "read-only-hint";
  message: string;
}

const READ_ONLY_NAME = /(^|[._-])(get|list|search|read|find)($|[._-])/;

/**
 * Dev-time checks on a descriptor. `error` issues make registration fail
 * without a browser call (the browser would reject them too); `warn` issues
 * are advisory.
 */
export function lintTool(def: FingerprintInput): LintIssue[] {
  const issues: LintIssue[] = [];
  if (typeof def.name !== "string" || !TOOL_NAME_PATTERN.test(def.name)) {
    issues.push({
      level: "error",
      code: "invalid-name",
      message: `Tool name ${JSON.stringify(def.name)} must match ${TOOL_NAME_PATTERN} (1-128 chars of A-Z a-z 0-9 _ . -).`,
    });
  }
  if (typeof def.description !== "string" || def.description.length === 0) {
    issues.push({
      level: "error",
      code: "missing-description",
      message: `Tool ${JSON.stringify(def.name)} needs a non-empty description.`,
    });
  } else if (def.description.length > DESCRIPTOR_LIMITS.descriptionMaxChars) {
    issues.push({
      level: "warn",
      code: "long-description",
      message: `Tool ${JSON.stringify(def.name)} has a ${def.description.length}-char description; ChatGPT truncates at ${DESCRIPTOR_LIMITS.descriptionMaxChars}.`,
    });
  } else if (def.description.length > DESCRIPTOR_LIMITS.descriptionWarnChars) {
    issues.push({
      level: "warn",
      code: "long-description",
      message: `Tool ${JSON.stringify(def.name)} has a ${def.description.length}-char description; keep it under ${DESCRIPTOR_LIMITS.descriptionWarnChars} characters.`,
    });
  }
  if (def.inputSchema) {
    const bytes = utf8ByteLength(JSON.stringify(def.inputSchema));
    if (bytes > DESCRIPTOR_LIMITS.schemaMaxBytes) {
      issues.push({
        level: "warn",
        code: "large-schema",
        message: `Tool ${JSON.stringify(def.name)} has a ${bytes}-byte inputSchema; ChatGPT drops schemas above ${DESCRIPTOR_LIMITS.schemaMaxBytes} bytes.`,
      });
    }
    if (
      def.inputSchema.type === "object" &&
      !("additionalProperties" in def.inputSchema)
    ) {
      issues.push({
        level: "warn",
        code: "open-object-schema",
        message: `Tool ${JSON.stringify(def.name)} has an object inputSchema without additionalProperties; the registry registers it as additionalProperties: false.`,
      });
    }
  }
  if (
    typeof def.name === "string" &&
    READ_ONLY_NAME.test(def.name) &&
    def.annotations?.readOnlyHint !== true
  ) {
    issues.push({
      level: "warn",
      code: "read-only-hint",
      message: `Tool ${JSON.stringify(def.name)} looks read-only; set annotations.readOnlyHint: true so agents can call it without confirmation.`,
    });
  }
  return issues;
}
