# react-model-context

WebMCP (`document.modelContext`) packages for the web, planned and built spec-first with [OpenSpec](https://github.com/Fission-AI/OpenSpec).

| package                        | what it is                                                                                                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/model-context`       | framework-free core: registry, client adapters, change budget, activity feed, schema helpers, testing fakes (`./testing`)                                            |
| `packages/react-model-context` | React 19 bindings: provider, hooks, `<Tool>`, `<ToolScope>`, declarative forms (`./jsx`), collaboration layer, agent panel (`./panel`), auto-mode wrapper (`./auto`) |
| `packages/model-context-auto`  | derives tools from the live DOM; standalone bundle, HUD and bookmarklet                                                                                              |
| `packages/model-context-drive` | not published to npm: drives a page's tools from outside the tab through DevTools; the `mcd` command and its JSON transcript                                         |

Nothing is published to npm yet. Consumers install with `bun link` or a packed tarball (`bun pm pack` in a package directory).

The demo site that vendors these packages lives in the `withreact` repository and runs at https://webmcp.withreact.com.

## Working in this repo

```bash
bun install
bun run build       # every package
bun run test        # every package (vitest + jsdom)
bun run typecheck   # bun check in every package
bun run lint        # oxlint
bun run format      # bun fmt
bun run check       # typecheck, format check, lint, then the tests
bun run spec        # openspec validate --all --strict
```

`mise.toml` pins Bun 1.4.5 and Node 26, and `bunfig.toml` installs only versions published at least 7 days ago, as exact versions. TypeScript is 7.0.2; each package also installs TypeScript 6 under the `typescript` name, because tsup's declaration build loads the TypeScript API, which TypeScript 7 does not ship. `lint` allows oxlint's `unicorn(no-useless-spread)`: the loops it reports iterate a copy of a set or map whose entries the loop adds or removes. `bun fmt` leaves the package READMEs and `docs/` as written: their examples are laid out by hand, and the readme tests parse the package READMEs' tables.

The plan lives in `openspec/`: `openspec/config.yaml` carries the project context, `openspec/changes/<name>/` carries one proposal, its delta specs, design and tasks per change. Build order: `core-registry` → `react-bindings` → `agent-collaboration` → `auto-derive` → `agent-panel` → `machine-agent-tooling`. In Claude Code, `/openspec-apply-change <name>` implements a change against its tasks and `/openspec-archive-change <name>` folds its delta into `openspec/specs/`.

[`docs/machine-agents.md`](docs/machine-agents.md) covers the other caller of a page's tools: a process outside the tab, through `mcd` or through `chrome-devtools-mcp`.

An earlier prototype proved the design; it is not part of this repository. Each change ports function by function against its spec, never by copying files.

## License

MIT — see [LICENSE](LICENSE).
