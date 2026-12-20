// @vitest-environment node
//
// The README against the source it documents: every option of
// `StartAutoToolsOptions` and every data attribute the standalone reads has a
// row in its table, the bookmarklet is there for a reader to copy, and the
// sections that carry the guard's rules and the browser requirement say them.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

const readme = read("README.md");
const engine = read("src/engine.ts");
const standalone = read("src/standalone.ts");
const dom = read("src/dom.ts");

/** The attribute names of the `MARKUP_ATTRIBUTES` array, in the order they are declared. */
const vocabulary = (): string[] => {
  const start = dom.indexOf("export const MARKUP_ATTRIBUTES");
  const body = dom.slice(start, dom.indexOf("] as const", start));
  return [...body.matchAll(/"(data-webmcp[\w-]*)"/g)].map((match) => match[1]!);
};

const section = (heading: string): string => {
  const start = readme.indexOf(`\n## ${heading}\n`);
  if (start < 0) throw new Error(`no "${heading}" section in the README`);
  const rest = readme.slice(start + 1);
  const end = rest.indexOf("\n## ", 1);
  return end < 0 ? rest : rest.slice(0, end);
};

/** Keys of an `export interface X {}` block, as documented properties (`name?:`). */
const interfaceKeys = (source: string, name: string): string[] => {
  const start = source.indexOf(`export interface ${name} {`);
  if (start < 0) throw new Error(`no interface ${name}`);
  const body = source.slice(start, source.indexOf("\n}", start));
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1]!);
};

/** First column of every row of the first markdown table in `text`, unwrapped from its backticks. */
const tableRows = (text: string): string[] => {
  const rows: string[] = [];
  let inTable = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("|")) {
      inTable = true;
      const match = /^\| `([^`]+)` \|/.exec(line);
      if (match) rows.push(match[1]!);
    } else if (inTable) break;
  }
  return rows;
};

describe("README: Auto mode", () => {
  it("gives every option of StartAutoToolsOptions a row in the options table", () => {
    const options = interfaceKeys(engine, "StartAutoToolsOptions");
    expect(options).toContain("maxTools");
    const auto = section("Auto mode");
    const table = auto.slice(auto.indexOf("| Option | Meaning | Default |"));
    expect(tableRows(table).sort()).toEqual([...options].sort());
  });

  it("names every tool kind the engine derives", () => {
    const auto = section("Auto mode");
    for (const tool of [
      "list_<items>",
      "add_<item>",
      "set_filter",
      "set_<item>_<flag>",
      "edit_<item>",
      "delete_<item>",
    ]) {
      expect(auto, `${tool} is undocumented`).toContain(`\`${tool}\``);
    }
    expect(auto).toContain(
      "four tools from an empty list and seven once a row exists",
    );
  });

  it("states the result shape, every failure code and the annotations", () => {
    const auto = section("Auto mode");
    const codes = /export type AutoErrorCode =([\s\S]*?);/.exec(engine)![1]!;
    for (const code of [...codes.matchAll(/"(\w+)"/g)].map(
      (match) => match[1]!,
    )) {
      expect(auto, `error code ${code} is undocumented`).toContain(
        `\`${code}\``,
      );
    }
    expect(auto).toContain("untrustedContentHint");
    expect(auto).toContain("readOnlyHint");
    expect(auto).toContain("consequentialHint");
    expect(auto).toContain('data-webmcp="ignore"');
  });

  it("gives every attribute of the markup vocabulary a row in its table, and says what the modes do", () => {
    const auto = section("Auto mode");
    const table = auto.slice(auto.indexOf("| Attribute | On | Meaning |"));
    expect(tableRows(table)).toEqual(vocabulary());
    expect(auto).toContain('`mode: "opt-in"` turns the default around');
    expect(auto).toContain("`<form toolname>`");
    // Several engines on one page: disjoint roots and a prefix each.
    expect(auto).toContain("disjoint `root`s");
  });

  it("writes down the four rules of the guard, priority order included", () => {
    const guard = section("Auto mode");
    expect(guard).toContain("### The guard on a growing tool set");
    expect(guard).toContain("keyed by the element they came from");
    expect(guard).toContain("digit runs");
    expect(guard).toContain('reason: "capped"');
    expect(guard).toContain('reason: "gone"');
    expect(guard).toContain("two consecutive scans");
    expect(guard).toContain("page-level buttons in document order");
    expect(guard).toContain("yields it");
  });

  it("carries the measured cost of a scan and of settling", () => {
    const cost = section("Auto mode");
    expect(cost).toContain("### Cost");
    expect(cost).toContain("Chrome for Testing 153");
    for (const measured of ["6.4 ms", "12 ms", "4.6 ms", "428 ms", "6.3 ms"]) {
      expect(cost, `${measured} is not in the Cost section`).toContain(
        measured,
      );
    }
    // What a notification actually costs: a claim lookup per slot, and a claim
    // lookup is a walk of the registry's holders rather than an index read.
    expect(cost).toContain("names holding a slot");
    expect(cost).toContain("live holders");
  });

  it("carries what reading the markup adds to a scan", () => {
    const cost = section("Auto mode");
    expect(cost.replace(/\s+/g, " ")).toContain(
      "a second `closest` per candidate",
    );
    expect(cost).toContain("form[toolname]");
    for (const measured of ["19 ms", "18 ms", "4.9 ms", "4.2 ms"]) {
      expect(cost, `${measured} is not in the Cost section`).toContain(
        measured,
      );
    }
  });

  it("says an authored tool of the same name wins and hands the name back", () => {
    const overrides = section("Authored tools replace derived ones by name");
    expect(overrides).toContain('reason: "overridden"');
    expect(overrides).toContain("returns");
    expect(overrides).toContain("prefix");
  });
});

describe("README: Standalone bundle and bookmarklet", () => {
  const bundle = section("Standalone bundle and bookmarklet");

  it("gives every data attribute the standalone reads a row in its table", () => {
    const documented = tableRows(
      bundle.slice(bundle.indexOf("| Attribute | Value | Default |")),
    );
    const read = [...standalone.matchAll(/^\/\/\s{3}(data-[\w-]+)\s/gm)].map(
      (match) => match[1]!,
    );
    expect(read).toHaveLength(5);
    expect(documented.sort()).toEqual([...read].sort());
  });

  it("carries a bookmarklet that loads the hosted bundle with a cache buster", () => {
    const bookmarklet = /^javascript:.*$/m.exec(bundle)?.[0];
    expect(bookmarklet, "no bookmarklet in the README").toBeDefined();
    expect(bookmarklet).toContain("createElement('script')");
    expect(bookmarklet).toContain("/auto.js?");
    expect(bookmarklet).toContain("Date.now()");
    expect(bookmarklet).toContain("head.append(s)");
  });

  it("names the browser requirement and what window.__webmcpAuto exposes", () => {
    expect(bundle).toContain("chrome://flags/#enable-webmcp-testing");
    expect(bundle).toContain("origin-trial token");
    expect(bundle).toContain(
      "`{ alive, reinjections, version, tools(), stop(), registry }`",
    );
    expect(bundle).toContain("dist/standalone.global.js");
    expect(bundle).toContain("<rmc-auto-hud>");
  });
});
