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
  dts: true,
  sourcemap: true,
  clean: true,
  splitting: true,
  treeshake: false,
  target: "es2022",
  external: ["puppeteer-core"],
});
