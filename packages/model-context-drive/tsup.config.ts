import { defineConfig } from "tsup";

// Two entries: `index` is what a QA script imports, `cli` is what `bin/mcd.mjs`
// loads. puppeteer-core stays external so the bin resolves the pinned copy
// installed beside the package instead of a bundled one.
export default defineConfig({
  entry: {
    index: "src/index.ts",
    cli: "src/cli.ts",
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
  external: ["puppeteer-core"],
});
