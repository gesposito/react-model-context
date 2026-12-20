import { defineConfig, type Options } from "tsup";

const HOOKS_ENTRY = "src/index.ts";
const JSX_ENTRY = "src/jsx/index.ts";
const PANEL_ENTRY = "src/panel/index.ts";
const AUTO_ENTRY = "src/auto/index.ts";

// Every entry of this package exports React hooks, components or the JSX
// attribute types, so all of them carry the 'use client' directive in the
// published bundle.
const CLIENT_ENTRIES = [HOOKS_ENTRY, JSX_ENTRY, PANEL_ENTRY, AUTO_ENTRY];

// esbuild drops the 'use client' directive of a bundled entry, so the client
// chunks get it back here. A per-chunk plugin keeps this a single build (tsup
// runs an array of configs concurrently, which would race `clean`). The rollup
// treeshake pass runs after user plugins and strips directives, so it stays
// off; esbuild's own tree shaking still applies (ESM, `sideEffects: false`).
const useClientDirective: NonNullable<Options["plugins"]>[number] = {
  name: "use-client-directive",
  renderChunk(code, chunk) {
    const entry = chunk.entryPoint;
    if (
      !entry ||
      !CLIENT_ENTRIES.some((candidate) => entry.endsWith(candidate))
    )
      return undefined;
    if (code.startsWith("'use client'") || code.startsWith('"use client"'))
      return undefined;
    return { code: `'use client';\n${code}` };
  },
};

export default defineConfig({
  entry: {
    index: HOOKS_ENTRY,
    "jsx/index": JSX_ENTRY,
    "panel/index": PANEL_ENTRY,
    "auto/index": AUTO_ENTRY,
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
  external: [
    "react",
    "react-dom",
    "react-dom/client",
    "react/jsx-runtime",
    "model-context",
    "model-context/testing",
    "model-context-auto",
  ],
  plugins: [useClientDirective],
});
