// @vitest-environment node
//
// The README's "Panel" section against the panel's own source: every prop of
// `AgentPanelProps` has a row in the props table, every theme and layout key
// its custom property, and the catalog example names the parts a product
// fills in.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

const readme = read("README.md");
const source = read("src/panel/panel.tsx");

const section = (heading: string): string => {
  const start = readme.indexOf(`\n## ${heading}\n`);
  if (start < 0) throw new Error(`no "${heading}" section in the README`);
  const rest = readme.slice(start + 1);
  const end = rest.indexOf("\n## ", 1);
  return end < 0 ? rest : rest.slice(0, end);
};

const panel = section("Panel");

/** Keys of an `export interface X {}` block, as documented properties (`name?:`). */
const interfaceKeys = (name: string, from: string = source): string[] => {
  const start = from.indexOf(`export interface ${name}`);
  if (start < 0) throw new Error(`no interface ${name}`);
  const body = from.slice(start, from.indexOf("\n}", start));
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1]!);
};

/** A section as one line, so an assertion on prose is not broken by its wrapping. */
const flat = (text: string): string => text.replace(/\s+/g, " ");

/** Values of a `const X: Record<...> = { key: "--rmc-…" }` map. */
const varMap = (name: string): string[] => {
  const start = source.indexOf(`const ${name}: Record<`);
  if (start < 0) throw new Error(`no map ${name}`);
  const body = source.slice(start, source.indexOf("\n};", start));
  return [...body.matchAll(/"(--rmc-[\w-]+)"/g)].map((match) => match[1]!);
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

describe("README: the Panel section", () => {
  it("gives every prop of AgentPanelProps a row in the props table", () => {
    const props = interfaceKeys("AgentPanelProps");
    expect(props).toContain("describeResult");
    const table = panel.slice(panel.indexOf("| Prop | Default | Meaning |"));
    expect(tableRows(table).slice(0, props.length).sort()).toEqual(
      [...props].sort(),
    );
  });

  it("documents the catalog with an example a product can copy", () => {
    const example = panel.slice(
      panel.indexOf("```ts\nconst catalog: PanelCatalog"),
      panel.indexOf("```\n\nGroups render"),
    );
    expect(example).toContain("groups: [");
    expect(example).toContain(
      '{ key: "vote", title: "phase · vote", hint: "vote phase" }',
    );
    expect(example).toContain("entries: [");
    expect(example).toContain('badges: ["asks-you", "destructive"]');
    expect(example).toContain("sample: {");
    expect(example).toContain('note: "after collecting"');
    expect(example).toContain('tag: "3 notes"');
    expect(example).toContain(
      'withheld: [{ name: "board.decide", why: "deciding stays human" }]',
    );
    expect(example).toContain("ungroupedTitle:");
    expect(example).toContain("withheldNote:");
  });

  it("names the custom property of every theme and layout key", () => {
    for (const property of [
      ...varMap("THEME_VARS"),
      ...varMap("LAYOUT_VARS"),
    ]) {
      expect(panel, `${property} is undocumented`).toContain(`\`${property}\``);
    }
    for (const key of interfaceKeys("PanelTheme")) {
      expect(panel, `theme key ${key} is undocumented`).toContain(`\`${key}\``);
    }
    // The layout keys are documented under the prop they belong to.
    for (const key of interfaceKeys("PanelLayout")) {
      expect(panel, `layout key ${key} is undocumented`).toContain(
        `\`layout.${key}\``,
      );
    }
  });

  it("documents the host's state attributes, the view model and the vanilla mount", () => {
    expect(panel).toContain('data-state="open" | "closed" | "peek"');
    expect(panel).toContain('data-placement="right" | "left" | "sheet"');
    expect(panel).toContain("**`useToolsView(registry?)`**");
    expect(panel).toContain("describeClient(registry.client)");
    expect(panel).toContain("executeRegisteredTool(context, tool, input)");
    expect(panel).toContain(
      "mountAgentPanel(document.body, { registry, defaultOpen: true })",
    );
    expect(panel).toContain("panel.update(");
    expect(panel).toContain("panel.unmount()");
  });

  it("lists the panel among the package's entry points", () => {
    expect(section("Install")).toContain("| `react-model-context/panel` |");
  });
});

describe("README: the Auto mode section", () => {
  const auto = section("Auto mode");
  const autoSource = read("src/auto/index.ts");
  const engineSource = read("../model-context-auto/src/engine.ts");

  it("gives every prop of AutoToolsProps a row in the props table", () => {
    const own = interfaceKeys("AutoToolsProps", autoSource);
    // The rest of the props are the engine options the component forwards.
    const forwarded = interfaceKeys(
      "StartAutoToolsOptions",
      engineSource,
    ).filter((key) => key !== "registry");
    const table = auto.slice(auto.indexOf("| Prop | Meaning | Default |"));
    expect(tableRows(table).sort()).toEqual([...own, ...forwarded].sort());
  });

  it("gives every attribute of the markup vocabulary a row in its table, and documents AutoScope", () => {
    const dom = read("../model-context-auto/src/dom.ts");
    const start = dom.indexOf("export const MARKUP_ATTRIBUTES");
    const declared = [
      ...dom
        .slice(start, dom.indexOf("] as const", start))
        .matchAll(/"(data-webmcp[\w-]*)"/g),
    ].map((match) => match[1]!);
    const table = auto.slice(auto.indexOf("| Attribute | On | Meaning |"));
    expect(tableRows(table)).toEqual(declared);
    expect(auto).toContain('`mode="opt-in"` turns the default around');
    expect(auto).toContain("<AutoScope derive>");
    // Several wrappers on one page: disjoint subtrees and a prefix each.
    expect(flat(auto)).toContain("disjoint `subtree`s and a `prefix` each");
  });

  it("says which props restart the deriver and which is read live", () => {
    expect(flat(auto)).toContain("restarts the deriver");
    expect(flat(auto)).toContain("`onTool` is read live");
  });

  it("keeps the wording the docs agreed on", () => {
    expect(flat(auto)).toContain(
      "One import and one wrapper, no other app code",
    );
    expect(auto).not.toContain("no code");
    expect(auto).not.toContain("any React app");
  });

  it("documents the override, the limits and the guard", () => {
    expect(auto).toContain('reason: "overridden"');
    expect(auto).toContain("untrustedContentHint");
    expect(auto).toContain('data-webmcp="ignore"');
    expect(flat(auto)).toContain("keeps the tool it first produced");
    expect(flat(auto)).toContain("`maxTools` caps the set");
    expect(flat(auto)).toContain("gone for two scans");
  });

  it("points at the standalone bundle and names the browser requirement", () => {
    expect(auto).toContain("### Standalone bundle and bookmarklet");
    expect(auto).toContain("chrome://flags/#enable-webmcp-testing");
    expect(auto).toContain("window.__webmcpAuto");
  });

  it("lists the auto subpath among the package's entry points", () => {
    expect(section("Install")).toContain("| `react-model-context/auto` |");
  });
});
