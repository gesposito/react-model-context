// @vitest-environment node
//
// The `react-model-context/panel` subpath as a consumer gets it: the tsup
// entry, the exports map and the built bundle itself. The test builds the
// package when `dist/panel` is missing or older than `src/`, then imports the
// emitted entry, so a source export that never reaches the bundle fails here.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import config from "../tsup.config";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const entryPath = join(packageRoot, "dist/panel/index.js");
const typesPath = join(packageRoot, "dist/panel/index.d.ts");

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

const stale = (): boolean =>
  !existsSync(entryPath) ||
  !existsSync(typesPath) ||
  statSync(entryPath).mtimeMs < newestMtime(join(packageRoot, "src"));

if (stale())
  execFileSync("bun", ["run", "build"], {
    cwd: packageRoot,
    stdio: "ignore",
    timeout: 300_000,
  });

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
};

describe("the panel subpath", () => {
  it("is a tsup entry and an export of the package", () => {
    expect(
      (resolved?.entry as Record<string, string> | undefined)?.["panel/index"],
    ).toBe("src/panel/index.ts");
    expect(manifest.exports["./panel"]).toEqual({
      types: "./dist/panel/index.d.ts",
      import: "./dist/panel/index.js",
    });
  });

  it("builds to dist/panel/index.js and .d.ts with the source entry's exports", async () => {
    expect(existsSync(entryPath)).toBe(true);
    expect(existsSync(typesPath)).toBe(true);
    const built = (await import(pathToFileURL(entryPath).href)) as Record<
      string,
      unknown
    >;
    const source = (await import("../src/panel/index")) as Record<
      string,
      unknown
    >;
    expect(Object.keys(built).sort()).toEqual(Object.keys(source).sort());
    expect(built.HOST_TAG).toBe("rmc-agent-panel");
  });

  it("carries the 'use client' directive", () => {
    expect(readFileSync(entryPath, "utf8").startsWith("'use client';")).toBe(
      true,
    );
  });
});
