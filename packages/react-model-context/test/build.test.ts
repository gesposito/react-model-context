// @vitest-environment node
//
// The published bundle must carry 'use client' on both entries: esbuild drops
// the directive of a bundled entry, so tsup's `use-client-directive` plugin
// puts it back per chunk. The plugin is exercised here directly, so the check
// does not need a build artefact.
import { describe, expect, it } from "vitest";
import config from "../tsup.config";

type RenderChunk = (
  code: string,
  chunk: { entryPoint?: string },
) => { code: string } | undefined;

const resolved =
  typeof config === "function"
    ? undefined
    : Array.isArray(config)
      ? config[0]
      : config;
const plugin = resolved?.plugins?.[0];
if (!plugin || typeof plugin.renderChunk !== "function")
  throw new Error("tsup config has no renderChunk plugin");
const renderChunk = plugin.renderChunk as unknown as RenderChunk;

describe("use-client-directive", () => {
  it("prefixes the chunk of every client entry", () => {
    expect(plugin.name).toBe("use-client-directive");
    expect(
      renderChunk("export {};\n", {
        entryPoint: "/repo/packages/react-model-context/src/index.ts",
      })?.code,
    ).toBe("'use client';\nexport {};\n");
    expect(
      renderChunk("export {};\n", {
        entryPoint: "/repo/packages/react-model-context/src/jsx/index.ts",
      })?.code,
    ).toBe("'use client';\nexport {};\n");
  });

  it("leaves a shared chunk and an already-prefixed entry alone", () => {
    expect(renderChunk("export {};\n", {})).toBeUndefined();
    expect(
      renderChunk("export {};\n", { entryPoint: "src/other.ts" }),
    ).toBeUndefined();
    expect(
      renderChunk("'use client';\nexport {};\n", {
        entryPoint: "src/index.ts",
      }),
    ).toBeUndefined();
  });
});
