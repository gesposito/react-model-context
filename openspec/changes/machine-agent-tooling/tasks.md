Estimate: 5 h

## 1. Package

- [x] 1.1 Create `packages/model-context-drive` (private, `bin/mcd.mjs`, `puppeteer-core` 25.9.x dep, tsup + vitest) and verify `bun run build` emits `dist/index.js` and `bun run mcd --help` prints the four commands

## 2. Driver core

- [ ] 2.1 Implement `unwrapResult`, `parseSchema` and the transcript builder and verify test/unwrap.test.ts covers string JSON, `content[0].text`, pass-through and the schema-string case
- [ ] 2.2 Implement `drive(webmcp, steps, options)` (list, call, wait, expect, missing tool, `--as` merge when the schema declares `as`, event recording with offsets) and verify test/drive.test.ts covers every scenario of the `agent-drivers` spec with a stub `WebmcpLike`

## 3. Browser shell and CLI

- [ ] 3.1 Implement `launch(url, options)` around `puppeteer-core` (`--chrome`/`CHROME_PATH`, WebMCP feature flag, fresh profile, viewport) and the `mcd` commands with exit codes and stderr progress, and verify test/cli.test.ts runs the CLI against the stub through an injected launcher (exit 0/1/2, stdout is the transcript, watch streams lines)
- [ ] 3.2 Run `mcd list` and `mcd call` against a local page on Chrome for Testing 152 and 153 and record the two transcripts in `docs/machine-agents.md` (manual verification; the doc names the browser versions)

## 4. Docs and proof

- [ ] 4.1 Write `docs/machine-agents.md` (Chrome for Testing setup, `mcd` usage, `chrome-devtools-mcp --categoryExperimentalWebmcp --browserUrl` recipe, Claude Code MCP config) and port `scripts/devtools-mcp-proof.mjs` with `--url`/`--chrome`/`--port` flags; verify by running the proof once and pasting its `ok: true` summary into the doc
