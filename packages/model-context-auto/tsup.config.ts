import { defineConfig } from "tsup";

// The library entry only; the browser bundle is a separate `bun build` step
// (`build:standalone`) because it is an IIFE that inlines the core instead of
// importing it.
export default defineConfig({
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  // tsup sets `baseUrl` in its declaration build, which TypeScript 6 (the
  // `typescript` package tsup loads) rejects as deprecated (TS5101).
  dts: { compilerOptions: { ignoreDeprecations: "6.0" } },
  sourcemap: true,
  clean: true,
  splitting: true,
  treeshake: false,
  target: "es2022",
  external: ["model-context", "model-context/testing"],
});
