# tool-schema Specification

## Purpose
Schema helpers give every package one way to serialise, fingerprint, close, validate and lint a tool descriptor, so registration decisions and dev warnings are the same whoever builds the descriptor.

## Requirements

### Requirement: Stable serialisation
`stableStringify(value)` SHALL sort object keys at every level, drop `undefined` members, match `JSON.stringify` on primitives, arrays with holes and `toJSON`, and throw a `TypeError` on circular structures and BigInt values.

#### Scenario: Key order
- **WHEN** `{ b: 1, a: { d: 2, c: undefined } }` is serialised
- **THEN** the result is `{"a":{"d":2},"b":1}`

#### Scenario: Circular input
- **WHEN** an object that references itself is serialised
- **THEN** a `TypeError` is thrown

### Requirement: Fingerprints and sizes
`fingerprintOf(def)` SHALL depend only on `name`, `title`, `description`, `inputSchema`, `annotations` and `exposedTo`, ignoring key order and `execute`; `descriptorBytes(def)` SHALL be the UTF-8 length of the descriptor as a host serialises it; `utf8ByteLength` SHALL count UTF-8 bytes.

#### Scenario: Agent-visible fields only
- **WHEN** two descriptors differ only in `execute` and key order, and a third differs in `title`
- **THEN** the first two fingerprints are equal and the third differs

#### Scenario: UTF-8
- **WHEN** a descriptor description contains `é`
- **THEN** `descriptorBytes` counts two bytes for it

### Requirement: Closed object schemas
`withClosedObject(schema)` SHALL add `additionalProperties: false` to a top-level object schema that does not state it and SHALL return every other schema unchanged (same reference).

#### Scenario: Already stated
- **WHEN** a schema states `additionalProperties: true`
- **THEN** the same object is returned

### Requirement: Typed schema helper
`defineSchema<Args>(schema)` SHALL return the same object and carry `Args` at the type level so that `ArgsOf<typeof schema>` is `Args`; a plain schema SHALL yield `Record<string, unknown>`.

#### Scenario: Type carried
- **WHEN** `const s = defineSchema<{ id: string }>({...})` is declared
- **THEN** `expectTypeOf<ArgsOf<typeof s>>().toEqualTypeOf<{ id: string }>()` passes and `s` is the input object

### Requirement: Validation
`validate(schema, args)` SHALL check `type` (single or list), `required`, `properties`, `additionalProperties` (boolean or schema), `enum`, `const`, `minLength`/`maxLength`, `minimum`/`maximum`, `items`, `minItems`/`maxItems`; SHALL report issues with a JSON-pointer-like `path`, a `code` and a message; SHALL ignore unknown keywords; and SHALL accept everything when no schema is given.

#### Scenario: Nested issue
- **WHEN** `{ items: [{ id: 1 }] }` is validated against a schema requiring string `items[].id`
- **THEN** the result is `{ ok: false, issues: [{ path: "/items/0/id", code: "type", ... }] }`

#### Scenario: additionalProperties as a schema
- **WHEN** extra members are validated against `additionalProperties: { type: "number" }`
- **THEN** a string extra member is an `additionalProperties`-scoped `type` issue and a number passes

### Requirement: Dev lint
`lintTool(def)` SHALL report `error` issues for a name outside `^[A-Za-z0-9_.-]{1,128}$` and for a missing description, and `warn` issues for a description over 500 characters (over 2,048: ChatGPT truncates), an `inputSchema` over 16,384 bytes, a top-level object schema without `additionalProperties`, and a name matching `get|list|search|read|find` without `readOnlyHint: true`. The limits SHALL be exported as `DESCRIPTOR_LIMITS`.

#### Scenario: Errors
- **WHEN** `{ name: "bad name", description: "" }` is linted
- **THEN** two `error` issues are reported: `invalid-name` and `missing-description`

#### Scenario: Warnings
- **WHEN** `get_items` with a 600-character description, a 20 KB schema without `additionalProperties` and no annotations is linted
- **THEN** `long-description`, `large-schema`, `open-object-schema` and `read-only-hint` warnings are reported
