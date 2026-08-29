## Why

Browser agents (Chrome, the ChatGPT desktop app) are one caller of a page's tools; the other is a process outside the page - a coding agent in a terminal - reaching the open tab through DevTools. The prototype proved that path twice on the Handoff tracker: Puppeteer's `page.webmcp` on Chrome for Testing 152 and 153 (list, invoke, and the `toolsadded`/`toolsremoved`/`toolinvoked`/`toolresponded` events) and `chrome-devtools-mcp --categoryExperimentalWebmcp` over a debugging port (`list_webmcp_tools`, `execute_webmcp_tool`). Every product's QA in the demo repo re-implements that driver ad hoc (two QA scripts, six probe scripts). One small driver package makes the machine-agent path a command, and its transcript the artifact a QA run and the video both use.

## What Changes

- New private workspace package `model-context-drive` (bin `mcd`, not published): `mcd list <url>`, `mcd call <url> <tool> [json]`, `mcd watch <url>` and `mcd run <url> <script.json>` on Chrome for Testing through `puppeteer-core`'s `page.webmcp`, printing a JSON transcript (tools with parsed schemas, calls with status/duration/unwrapped result, the four events, console errors).
- The core of the driver is a `drive(webmcp, steps)` function that takes a `page.webmcp`-like object, so its contract is unit-tested with a stub in vitest; the browser launch is a thin shell around it.
- `docs/machine-agents.md`: the Chrome for Testing setup (`--enable-features=WebMCP`), the `chrome-devtools-mcp` recipe (`--categoryExperimentalWebmcp --browserUrl http://127.0.0.1:<port>`; relaunch the browser with `--remote-debugging-port`), and the Claude Code MCP config snippet.
- `scripts/devtools-mcp-proof.mjs`: the stdio JSON-RPC proof (initialize → tools/list → select page → list tools → execute) kept as a runnable example, not a test.

## Capabilities

### New Capabilities
- `agent-drivers`: the transcript contract and the commands of the driver.

### Modified Capabilities
- none.

## Impact

- New `packages/model-context-drive` with `puppeteer-core` as a dependency; Chrome for Testing is located through `CHROME_PATH` or `--chrome`, never downloaded by the package.
- The demo repo's `qa-drivers` change consumes the package (vendored tarball) instead of copying scripts.
- Root scripts: `bun run drive -- list http://localhost:3000`.

## Non-goals

- Downloading browsers, CI orchestration, screenshots (a QA script does that with the same page object).
- Driving the ChatGPT desktop app (no API; the shim's limits are documented in `client-adapters`).
- A test that needs a real Chrome in `bun run test`; the browser shell is verified by a manual run recorded in the docs.
