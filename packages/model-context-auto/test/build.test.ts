// @vitest-environment node
//
// The two artefacts a consumer gets: the ESM library entry with its types, and
// the browser bundle. The bundle is an IIFE that has to run from a plain
// `<script>` tag on a page nobody can edit, so it may carry no import and no
// require, and it inlines the core instead of resolving it at runtime. The test
// builds the package when `dist/` is missing or older than `src/`.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const entryPath = join(packageRoot, "dist/index.js");
const typesPath = join(packageRoot, "dist/index.d.ts");
const bundlePath = join(packageRoot, "dist/standalone.global.js");

/**
 * Budget for the browser bundle. It carries the registry, the schema, activity
 * and detection helpers it registers through, the deriver and the panel; React
 * is never in it.
 */
const MAX_BUNDLE_BYTES = 64 * 1024;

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
  [entryPath, typesPath, bundlePath].some((path) => !existsSync(path)) ||
  statSync(entryPath).mtimeMs < newestMtime(join(packageRoot, "src"));

if (stale())
  execFileSync("bun", ["run", "build"], {
    cwd: packageRoot,
    stdio: "ignore",
    timeout: 300_000,
  });

describe("the build", () => {
  it("emits the ESM entry and its types", () => {
    expect(existsSync(entryPath)).toBe(true);
    expect(existsSync(typesPath)).toBe(true);
  });

  it("emits a standalone bundle with no import and no require", () => {
    expect(existsSync(bundlePath)).toBe(true);
    const bundle = readFileSync(bundlePath, "utf8");
    expect(bundle).not.toMatch(/\bimport\s*[({*'"]/);
    expect(bundle).not.toMatch(/\brequire\s*\(/);
    expect(bundle).not.toMatch(/\bexport\s*[{*]/);
  });

  it("bundles no copy of React", () => {
    const bundle = readFileSync(bundlePath, "utf8");
    expect(bundle).not.toContain("react-dom");
    expect(bundle).not.toContain("createRoot");
    expect(bundle).not.toContain("ReactDOM");
    // What it does carry is the name of the expando it reads off the page.
    expect(bundle).toContain("__reactFiber$");
  });

  it("keeps the standalone bundle under the size budget", () => {
    expect(statSync(bundlePath).size).toBeLessThan(MAX_BUNDLE_BYTES);
  });
});
