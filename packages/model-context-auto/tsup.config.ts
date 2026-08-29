import { defineConfig } from "tsup";

// The library entry only; the browser bundle is a separate `bun build` step
// (`build:standalone`) because it is an IIFE that inlines the core instead of
// importing it.
export default defineConfig({
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  splitting: true,
  treeshake: false,
  target: "es2022",
  external: ["model-context", "model-context/testing"],
});
