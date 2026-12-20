import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests and typecheck read the sibling core from its source, so neither waits
// for its build; the bundle keeps `model-context` external and resolves it
// through the workspace dependency.
const coreSource = (path: string): string =>
  fileURLToPath(new URL(`../model-context/${path}`, import.meta.url));
const autoSource = (path: string): string =>
  fileURLToPath(new URL(`../model-context-auto/${path}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^model-context\/testing$/,
        replacement: coreSource("src/testing/index.ts"),
      },
      { find: /^model-context$/, replacement: coreSource("src/index.ts") },
      { find: /^model-context-auto$/, replacement: autoSource("src/index.ts") },
    ],
  },
  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["../model-context/test/setup.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
