// @vitest-environment node
//
// The `react-model-context/auto` subpath as a consumer gets it: the tsup entry,
// the exports map and the built bundle itself. The test builds this package
// (and the engine package it imports at runtime) when `dist` is missing or
// older than `src/`, then imports the emitted entry, so a source export that
// never reaches the bundle fails here.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import config from "../tsup.config";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const enginePackageRoot = fileURLToPath(
  new URL("../../model-context-auto", import.meta.url),
);
const entryPath = join(packageRoot, "dist/auto/index.js");
const typesPath = join(packageRoot, "dist/auto/index.d.ts");

const newestMtime = (dir: string): number => {
  let newest = 0;
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    newest = Math.max(
      newest,
      item.isDirectory() ? newestMtime(path) : statSync(path).mtimeMs,
    );
  }
  return newest;
};

const stale = (root: string, artefacts: string[]): boolean =>
  artefacts.some((path) => !existsSync(path)) ||
  statSync(artefacts[0]!).mtimeMs < newestMtime(join(root, "src"));

const build = (root: string): void => {
  execFileSync("bun", ["run", "build"], {
    cwd: root,
    stdio: "ignore",
    timeout: 300_000,
  });
};

// The built entry imports `model-context-auto` by name, which resolves to that
// package's own dist.
const engineArtefacts = [
  join(enginePackageRoot, "dist/index.js"),
  join(enginePackageRoot, "dist/index.d.ts"),
];
if (stale(enginePackageRoot, engineArtefacts)) build(enginePackageRoot);
if (stale(packageRoot, [entryPath, typesPath])) build(packageRoot);

const resolved =
  typeof config === "function"
    ? undefined
    : Array.isArray(config)
      ? config[0]
      : config;
const manifest = JSON.parse(
  readFileSync(join(packageRoot, "package.json"), "utf8"),
) as {
  exports: Record<string, { types: string; import: string }>;
  dependencies: Record<string, string>;
};

describe("the auto subpath", () => {
  it("is a tsup entry, an export of the package and a workspace dependency on the engine", () => {
    expect(
      (resolved?.entry as Record<string, string> | undefined)?.["auto/index"],
    ).toBe("src/auto/index.ts");
    expect(manifest.exports["./auto"]).toEqual({
      types: "./dist/auto/index.d.ts",
      import: "./dist/auto/index.js",
    });
    expect(manifest.dependencies["model-context-auto"]).toBe("workspace:*");
    expect(resolved?.external).toContain("model-context-auto");
  });

  it("builds to dist/auto/index.js and .d.ts with the source entry's exports", async () => {
    expect(existsSync(entryPath)).toBe(true);
    expect(existsSync(typesPath)).toBe(true);
    const built = (await import(pathToFileURL(entryPath).href)) as Record<
      string,
      unknown
    >;
    const source = (await import("../src/auto/index")) as Record<
      string,
      unknown
    >;
    expect(Object.keys(built).sort()).toEqual(Object.keys(source).sort());
    expect(built.SCOPE_ATTRIBUTE).toBe("data-rmc-auto-scope");
  });

  it("carries the 'use client' directive", () => {
    expect(readFileSync(entryPath, "utf8").startsWith("'use client';")).toBe(
      true,
    );
  });
});
